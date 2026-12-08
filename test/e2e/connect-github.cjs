#!/usr/bin/env node
/**
 * Connects a GitHub account to Home Assistant's Marketplace on the end-to-end instance.
 *
 * Home Assistant 2026.11 blocks the HACS custom integration and ships the Marketplace instead. A
 * fresh Marketplace needs a GitHub account before it can add a custom repository; the interactive
 * device flow cannot run in a headless test, so this writes the token into the Marketplace config
 * entry exactly where the flow stores it, then asks for a restart.
 *
 * The token comes from GITHUB_TOKEN (or `gh auth token` when that is available) and is written only
 * to `test/e2e/ha/config/.storage`, which is gitignored. It is never part of the repository.
 *
 * Usage: GITHUB_TOKEN=... node test/e2e/connect-github.cjs [--restart]
 */
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const { compose, describeInstance, freshAccessToken, request, waitForApi } = require("./support/harness.cjs");

const CONFIG = path.join(__dirname, "ha", "config");
const ENTRIES = path.join(CONFIG, ".storage", "core.config_entries");

/**
 * Home Assistant writes its config-entry store shortly after startup, not when the websocket is
 * ready. A fresh instance that has just been onboarded can still be flushing it, so wait for the
 * file instead of failing the whole sequence on a first-start race.
 */
async function waitForEntries({ timeoutMs = 60_000, intervalMs = 500 } = {}) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (fs.existsSync(ENTRIES)) return;
        await new Promise(resolve => setTimeout(resolve, intervalMs));
    }
    throw new Error(
        `${ENTRIES} did not appear within ${timeoutMs / 1000}s; start Home Assistant and run ` +
            `test/e2e/setup.cjs first`,
    );
}

/**
 * Waits until the running instance has created its Marketplace config entry.
 *
 * Marketplace creates the entry from a system discovery flow, and Home Assistant holds discovery
 * flows until it has finished starting (`RUNNING`). `/api/` answers, and onboarding succeeds, long
 * before that: on this harness the instance was still `NOT_RUNNING` for up to ~10 s after
 * `setup.cjs` finished. Stopping it in that window meant the entry was never created, and the old
 * wait then polled the file of a stopped instance for 60 s. So ask the live instance first; the
 * store is read only after Home Assistant has the entry (and has flushed it on shutdown).
 */
async function waitForLiveMarketplaceEntry({ timeoutMs = 120_000, intervalMs = 500 } = {}) {
    const started = Date.now();
    const deadline = started + timeoutMs;
    const token = await freshAccessToken();
    const headers = { authorization: `Bearer ${token}` };
    let state = "unknown";
    let last = "no answer yet";
    while (Date.now() < deadline) {
        try {
            const config = await request("/api/config", { headers }, { timeoutMs: 5_000 });
            if (config.status === 200) state = config.body?.state ?? state;
            const entries = await request(
                "/api/config/config_entries/entry?domain=marketplace",
                { headers },
                { timeoutMs: 5_000 },
            );
            if (entries.status === 200 && Array.isArray(entries.body) && entries.body.length > 0) {
                console.log(
                    `Home Assistant ${state}; marketplace config entry ${entries.body[0].entry_id} ` +
                        `ready after ${((Date.now() - started) / 1000).toFixed(1)}s`,
                );
                return entries.body[0].entry_id;
            }
            last = entries.status === 200 ? "no marketplace entry yet" : `entries HTTP ${entries.status}`;
        } catch (error) {
            last = error?.cause?.code || error?.message || String(error);
        }
        await new Promise(resolve => setTimeout(resolve, intervalMs));
    }
    throw new Error(
        `Home Assistant did not create its marketplace config entry within ${timeoutMs / 1000}s ` +
            `(core state ${state}, ${last}). Marketplace creates it from a system flow once Home ` +
            `Assistant reaches RUNNING; check the container log for a startup stage that hangs.`,
    );
}

/**
 * Reads the stored Marketplace entry. Called once the live instance has the entry: under a running
 * instance the store is written within Home Assistant's one-second save delay, and a stopped one
 * flushed it on shutdown, so a short bound is enough and a miss is a real error.
 */
async function readStoredMarketplaceEntry(entryId, { timeoutMs = 15_000, intervalMs = 250 } = {}) {
    const deadline = Date.now() + timeoutMs;
    let last = "the file has no marketplace entry";
    while (Date.now() < deadline) {
        try {
            const data = JSON.parse(fs.readFileSync(ENTRIES, "utf8"));
            const entries = data.data?.entries;
            const marketplace = Array.isArray(entries)
                ? entries.find(entry => entry.domain === "marketplace" && entry.entry_id === entryId)
                : undefined;
            if (marketplace) return { data, marketplace };
            last = "the file has no marketplace entry";
        } catch (error) {
            last = error.message;
        }
        await new Promise(resolve => setTimeout(resolve, intervalMs));
    }
    throw new Error(
        `Home Assistant reported marketplace config entry ${entryId}, but ${ENTRIES} did not hold it ` +
            `within ${timeoutMs / 1000}s (${last}); the store was not flushed`,
    );
}

function tokenFromEnvironment() {
    if (process.env.GITHUB_TOKEN) return process.env.GITHUB_TOKEN.trim();
    try {
        return execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim();
    } catch {
        throw new Error("no GitHub token: set GITHUB_TOKEN or log in with `gh auth login`");
    }
}

async function main() {
    await waitForEntries();
    const token = tokenFromEnvironment();
    console.log(describeInstance());

    const wantsRestart = process.argv.includes("--restart");
    const entryId = await waitForLiveMarketplaceEntry();
    // Stop first: Home Assistant rewrites the config-entry store while it runs, so a token written
    // under a live instance can be overwritten on shutdown. Read the store only after it stopped,
    // otherwise the shutdown write is lost. The compose project is the one this instance belongs to,
    // so a renamed container is not left running with an old token while another project restarts.
    if (wantsRestart) compose(["stop", "homeassistant"], { stdio: "inherit" });

    const { data, marketplace } = await readStoredMarketplaceEntry(entryId);
    marketplace.data = { ...(marketplace.data ?? {}), token };

    fs.writeFileSync(ENTRIES, JSON.stringify(data, null, 2));
    // Keep the token off disk anywhere else, including logs.
    console.log(`marketplace GitHub token written to the ignored state file for entry ${marketplace.entry_id}`);

    if (wantsRestart) {
        compose(["start", "homeassistant"], { stdio: "inherit" });
        const status = await waitForApi({ timeoutMs: 180_000 });
        console.log(`Home Assistant back at ${status === 401 ? "/api/ (unauthenticated, ready)" : "/api/"}`);
    }
}

main().catch(error => {
    console.error(error);
    process.exit(1);
});
