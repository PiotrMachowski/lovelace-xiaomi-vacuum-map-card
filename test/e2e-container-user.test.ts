import { createRequire } from "node:module";

import { describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const { chooseContainerUser } = require("./e2e/support/container-user.cjs") as {
    chooseContainerUser: (input: { override?: string; uid?: number; gid?: number; rootless: () => boolean }) => string;
};

/**
 * On rootful Docker the harness Home Assistant ran as root and left root-owned `.storage` and
 * `artifacts` in the checkout, so `setup.cjs`, `connect-github.cjs` and the reset failed with EACCES.
 */
describe("e2e container user", () => {
    it("runs as the invoking user on rootful Docker", () => {
        expect(chooseContainerUser({ uid: 1000, gid: 1000, rootless: () => false })).toBe("1000:1000");
        expect(chooseContainerUser({ uid: 501, gid: 20, rootless: () => false })).toBe("501:20");
    });

    it("keeps root on rootless Docker, where container root is the invoking user", () => {
        expect(chooseContainerUser({ uid: 1000, gid: 1000, rootless: () => true })).toBe("0:0");
    });

    it("keeps root for a root caller or a platform without uids, without asking the daemon", () => {
        const rootless = vi.fn(() => false);
        expect(chooseContainerUser({ uid: 0, gid: 0, rootless })).toBe("0:0");
        expect(chooseContainerUser({ rootless })).toBe("0:0");
        expect(rootless).not.toHaveBeenCalled();
    });

    it("honours an explicit override", () => {
        expect(chooseContainerUser({ override: "0:0", uid: 1000, gid: 1000, rootless: () => false })).toBe("0:0");
    });
});
