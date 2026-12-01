/**
 * The user the harness Home Assistant containers run as, so the files they write into the
 * bind-mounted checkout (`ha/config/.storage`, `www`, `artifacts`) belong to the person running the
 * scripts and the host-side steps can read, rewrite and `git clean` them.
 *
 * - **Rootful Docker on Linux** maps container uids to host uids one to one. The image's default
 *   root wrote root-owned files, and `setup.cjs`, `connect-github.cjs` and the reset then failed
 *   with EACCES. The container runs as the invoking `uid:gid` instead; the image's s6-overlay init
 *   supports a non-root user (it takes over `/run` itself) and Home Assistant only writes `/config`.
 * - **Rootless Docker (and rootless Podman)** maps container root to the invoking user, so root is
 *   already the owner on the host. Another uid would land on a sub-uid the user cannot write, so it
 *   keeps `0:0`.
 * - **Docker Desktop (macOS, Windows)** shares files through its VM, which writes as the host user
 *   whatever uid the container uses, so either works; the invoking user is used where Node has one.
 *
 * `XVMC_CONTAINER_USER` overrides the choice (for example `0:0`). The resolved value is exported in
 * the environment children inherit, so `docker info` runs once per command.
 */
const { execFileSync } = require("node:child_process");

const VARIABLE = "XVMC_CONTAINER_USER";
const ROOT_USER = "0:0";

/** True when the daemon reports rootless mode (`name=rootless` in its security options). */
function daemonIsRootless() {
    try {
        const options = execFileSync("docker", ["info", "--format", "{{json .SecurityOptions}}"], {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
            timeout: 30_000,
        });
        return /name=rootless/.test(options);
    } catch {
        // No daemon answering: compose will fail with its own message. Root keeps the old behaviour.
        return true;
    }
}

/**
 * The choice itself, without side effects: an override wins, then root for a root caller, a platform
 * without uids (Windows) or a rootless daemon, otherwise the caller's `uid:gid`.
 */
function chooseContainerUser({ override, uid, gid, rootless }) {
    if (override) return override;
    if (uid === undefined || uid === 0 || rootless()) return ROOT_USER;
    return `${uid}:${gid}`;
}

function containerUser() {
    const user = chooseContainerUser({
        override: process.env[VARIABLE],
        uid: process.getuid?.(),
        gid: process.getgid?.(),
        rootless: daemonIsRootless,
    });
    process.env[VARIABLE] = user;
    return user;
}

module.exports = { CONTAINER_USER_VARIABLE: VARIABLE, chooseContainerUser, containerUser };
