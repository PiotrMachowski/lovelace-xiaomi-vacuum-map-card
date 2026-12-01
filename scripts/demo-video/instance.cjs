#!/usr/bin/env node
/**
 * Starts or stops the demo-video Home Assistant (`compose.yaml` next to this file).
 *
 * It runs the container as the user the e2e harness picks (`test/e2e/support/container-user.cjs`):
 * your uid:gid on rootful Docker, so the files Home Assistant writes into `ha/config` stay yours,
 * root on rootless Docker. It also creates `ha/config/www` before Home Assistant starts, because
 * Home Assistant serves `/local` only when that folder exists at startup; `setup.cjs` copies the
 * card there.
 *
 * Usage: node scripts/demo-video/instance.cjs up|down
 */
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const { CONTAINER_USER_VARIABLE, containerUser } = require("../../test/e2e/support/container-user.cjs");

const COMPOSE_FILE = path.join(__dirname, "compose.yaml");
const action = process.argv[2];
const commands = { up: ["up", "-d"], down: ["down", "--remove-orphans"] };
if (!commands[action]) {
    console.error("usage: node scripts/demo-video/instance.cjs up|down");
    process.exit(2);
}

const user = containerUser();
if (action === "up") {
    fs.mkdirSync(path.join(__dirname, "ha", "config", "www"), { recursive: true });
    console.log(`starting the demo Home Assistant as ${user}`);
}
execFileSync("docker", ["compose", "-f", COMPOSE_FILE, ...commands[action]], {
    stdio: "inherit",
    env: { ...process.env, [CONTAINER_USER_VARIABLE]: user },
});
