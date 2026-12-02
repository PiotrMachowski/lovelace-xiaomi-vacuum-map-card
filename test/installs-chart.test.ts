import { describe, expect, it } from "vitest";
// @ts-expect-error -- plain ESM Node script without declaration file
import { renderInstallsSvg, selectChartReleases } from "../scripts/update-installs-chart.mjs";

const NOW = Date.parse("2026-12-02T12:00:00Z");

function release(tag: string, publishedAt: string, downloads: number, overrides: Record<string, unknown> = {}) {
    return {
        tag_name: tag,
        published_at: publishedAt,
        draft: false,
        prerelease: false,
        assets: [{ name: "xiaomi-vacuum-map-card.js", download_count: downloads }],
        ...overrides,
    };
}

describe("selectChartReleases", () => {
    it("keeps only stable releases that stayed latest for at least 24 hours", () => {
        const releases = [
            release("v1.18.0", "2026-12-01T16:00:00Z", 159), // <24h old -> excluded
            release("v1.17.1", "2026-12-01T14:00:00Z", 12), // superseded in 2h -> excluded
            release("v1.17.0", "2026-11-29T13:00:00Z", 199), // live 49h -> included
            release("v1.16.1-beta.1", "2026-11-28T10:00:00Z", 50, { prerelease: true }), // prerelease -> excluded
            release("v1.16.1", "2026-11-27T20:30:00Z", 137), // live 40.5h -> included
            release("v1.16.0", "2026-11-27T20:00:00Z", 5), // superseded in 30m -> excluded
            release("v1.15.0-draft", "2026-11-26T00:00:00Z", 99, { draft: true }), // draft -> excluded
            release("v1.14.0", "2026-11-25T10:00:00Z", 74), // live 58h -> included
        ];

        const { points, totalDownloads } = selectChartReleases(releases, { nowMs: NOW });

        expect(points).toEqual([
            { tag: "v1.14.0", date: "11-25", downloads: 74 },
            { tag: "v1.16.1", date: "11-27", downloads: 137 },
            { tag: "v1.17.0", date: "11-29", downloads: 199 },
        ]);
        // Total includes every stable release (including <24h and superseded), excluding drafts/prereleases.
        expect(totalDownloads).toBe(159 + 12 + 199 + 137 + 5 + 74);
    });

    it("ignores unrelated assets when assetName is set", () => {
        const releases = [
            release("v1.0.0", "2026-11-10T00:00:00Z", 42, {
                assets: [
                    { name: "xiaomi-vacuum-map-card.js", download_count: 42 },
                    { name: "source.zip", download_count: 500 },
                ],
            }),
        ];

        const { points, totalDownloads } = selectChartReleases(releases, { nowMs: NOW });
        expect(points).toEqual([{ tag: "v1.0.0", date: "11-10", downloads: 42 }]);
        expect(totalDownloads).toBe(42);
    });
});

describe("renderInstallsSvg", () => {
    it("renders valid light and dark SVGs with release labels and total pill", () => {
        const points = [
            { tag: "v1.10.0", date: "11-16", downloads: 29 },
            { tag: "v1.14.0", date: "11-25", downloads: 74 },
            { tag: "v1.17.0", date: "11-29", downloads: 199 },
        ];

        for (const theme of ["light", "dark"]) {
            const svg = renderInstallsSvg({ points, totalDownloads: 876, theme });
            expect(svg).toContain("<svg ");
            expect(svg).toContain("876 total downloads");
            expect(svg).toContain("v1.10.0");
            expect(svg).toContain("v1.17.0");
            expect(svg).toContain(">199<");
            expect(svg).not.toContain("NaN");
            expect(svg).not.toContain("Infinity");
        }
    });

    it("handles 0, 1, and many points without NaN", () => {
        const empty = renderInstallsSvg({ points: [], totalDownloads: 0, theme: "light" });
        expect(empty).toContain("Waiting for the first release");
        expect(empty).not.toContain("NaN");

        const single = renderInstallsSvg({
            points: [{ tag: "v1.0.0", date: "11-14", downloads: 25 }],
            totalDownloads: 25,
            theme: "dark",
        });
        expect(single).toContain("v1.0.0");
        expect(single).toContain(">25<");
        expect(single).not.toContain("NaN");

        const many = Array.from({ length: 24 }, (_, i) => ({
            tag: `v1.${i}.0`,
            date: `11-${String((i % 28) + 1).padStart(2, "0")}`,
            downloads: (i + 1) * 15,
        }));
        const dense = renderInstallsSvg({ points: many, totalDownloads: 4500, theme: "light" });
        expect(dense).toContain("v1.0.0");
        expect(dense).toContain("v1.23.0");
        expect(dense).not.toContain("NaN");
    });
});
