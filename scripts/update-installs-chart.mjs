#!/usr/bin/env node
/*
 * Generates light and dark SVG adoption charts from stable GitHub releases.
 *
 * Includes only stable releases that were the latest release for at least 24 hours (which
 * excludes both brand-new releases <24h old and short-lived releases superseded within 24h),
 * while displaying total downloads across all stable releases in the header pill.
 *
 * Usage: node scripts/update-installs-chart.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_REPO = "Igloczek/lovelace-better-xiaomi-vacuum-map-card";
const DEFAULT_ASSET = "xiaomi-vacuum-map-card.js";
const DAY_MS = 24 * 60 * 60 * 1000;

const PALETTES = {
    dark: {
        bg: "#0d1117",
        border: "#30363d",
        title: "#f0f6fc",
        subtitle: "#8b949e",
        grid: "#21262d",
        axis: "#8b949e",
        line: "#41bdf5",
        fillTop: "rgba(65, 189, 245, 0.34)",
        fillBot: "rgba(65, 189, 245, 0.02)",
        dotStroke: "#0d1117",
        value: "#e6edf3",
        pillBg: "#161b22",
        pillBorder: "#30363d",
        pillText: "#58a6ff",
    },
    light: {
        bg: "#ffffff",
        border: "#d0d7de",
        title: "#1f2328",
        subtitle: "#656d76",
        grid: "#eaeef2",
        axis: "#656d76",
        line: "#0969da",
        fillTop: "rgba(9, 105, 218, 0.22)",
        fillBot: "rgba(9, 105, 218, 0.01)",
        dotStroke: "#ffffff",
        value: "#1f2328",
        pillBg: "#f6f8fa",
        pillBorder: "#d0d7de",
        pillText: "#0969da",
    },
};

function escapeXml(value) {
    return String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&apos;");
}

function releaseDownloads(release, assetName) {
    const assets = Array.isArray(release.assets) ? release.assets : [];
    return assets
        .filter(asset => !assetName || asset.name === assetName)
        .reduce((sum, asset) => sum + (Number(asset.download_count) || 0), 0);
}

/**
 * Selects stable releases that remained the latest stable release for at least `minLiveMs`
 * (and were published at least `minLiveMs` before `nowMs`). Also returns the total download
 * count across all stable releases.
 */
export function selectChartReleases(
    releases,
    { nowMs = Date.now(), minLiveMs = DAY_MS, assetName = DEFAULT_ASSET } = {},
) {
    const stable = releases
        .filter(release => !release.draft && !release.prerelease)
        .map(release => {
            const iso = release.published_at || release.created_at;
            return {
                tag: release.tag_name,
                date: typeof iso === "string" ? iso.slice(5, 10) : "",
                publishedMs: Date.parse(iso),
                downloads: releaseDownloads(release, assetName),
            };
        })
        .filter(release => Number.isFinite(release.publishedMs))
        .sort((a, b) => a.publishedMs - b.publishedMs);

    const totalDownloads = stable.reduce((sum, release) => sum + release.downloads, 0);
    const points = [];
    for (let i = 0; i < stable.length; i++) {
        const current = stable[i];
        const nextMs = i + 1 < stable.length ? stable[i + 1].publishedMs : nowMs;
        if (nowMs - current.publishedMs >= minLiveMs && nextMs - current.publishedMs >= minLiveMs) {
            points.push({
                tag: current.tag,
                date: current.date,
                downloads: current.downloads,
            });
        }
    }

    return { points, totalDownloads };
}

function niceStep(maxValue) {
    if (maxValue <= 25) return 5;
    if (maxValue <= 50) return 10;
    if (maxValue <= 125) return 25;
    if (maxValue <= 250) return 50;
    if (maxValue <= 500) return 100;
    if (maxValue <= 1000) return 200;
    const magnitude = 10 ** Math.floor(Math.log10(maxValue / 5));
    return Math.ceil(maxValue / 5 / magnitude) * magnitude;
}

function buildLinePath(coords, plotTop, plotBottom) {
    if (coords.length === 0) return "";
    if (coords.length < 3) {
        return coords.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
    }
    let d = `M${coords[0].x.toFixed(1)},${coords[0].y.toFixed(1)}`;
    for (let i = 0; i < coords.length - 1; i++) {
        const p0 = coords[Math.max(0, i - 1)];
        const p1 = coords[i];
        const p2 = coords[i + 1];
        const p3 = coords[Math.min(coords.length - 1, i + 2)];
        const cp1x = p1.x + (p2.x - p0.x) / 6;
        const cp1y = Math.min(plotBottom, Math.max(plotTop, p1.y + (p2.y - p0.y) / 6));
        const cp2x = p2.x - (p3.x - p1.x) / 6;
        const cp2y = Math.min(plotBottom, Math.max(plotTop, p2.y - (p3.y - p1.y) / 6));
        d += ` C${cp1x.toFixed(1)},${cp1y.toFixed(1)} ${cp2x.toFixed(1)},${cp2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`;
    }
    return d;
}

export function renderInstallsSvg({
    points,
    totalDownloads,
    theme = "light",
    title = "Installs per release",
    subtitle = "Stable releases live ≥ 24h · updated daily",
    width = 690,
    height = 220,
}) {
    const c = PALETTES[theme] || PALETTES.light;
    const pad = { top: 54, right: 28, bottom: 42, left: 46 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;
    const plotBottom = pad.top + plotH;

    const pillText = `${totalDownloads.toLocaleString("en-US")} total downloads`;
    const pillW = Math.max(138, pillText.length * 6.8 + 22);
    const pillX = width - 18 - pillW;

    let body = "";
    if (points.length === 0) {
        body = `<text x="${(width / 2).toFixed(1)}" y="${(pad.top + plotH / 2).toFixed(1)}" text-anchor="middle" fill="${c.subtitle}" font-size="12">Waiting for the first release to reach 24 hours</text>`;
    } else {
        const maxRaw = Math.max(...points.map(p => p.downloads), 10);
        const step = niceStep(maxRaw);
        const yMax = Math.ceil((maxRaw * 1.12) / step) * step;

        const inset = points.length <= 12 ? 20 : 10;
        const usableW = Math.max(1, plotW - inset * 2);
        const coords = points.map((p, i) => {
            const x =
                points.length === 1 ? pad.left + plotW / 2 : pad.left + inset + (i / (points.length - 1)) * usableW;
            const y = plotBottom - (p.downloads / yMax) * plotH;
            return { ...p, x, y };
        });

        const gridLines = [];
        for (let v = 0; v <= yMax; v += step) {
            const y = plotBottom - (v / yMax) * plotH;
            gridLines.push(
                `    <line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${width - pad.right}" y2="${y.toFixed(1)}" stroke="${c.grid}" stroke-width="1" />`,
                `    <text x="${pad.left - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="${c.axis}" font-size="10.5">${v}</text>`,
            );
        }

        const linePath = buildLinePath(coords, pad.top, plotBottom);
        const areaPath =
            coords.length >= 2
                ? `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${plotBottom.toFixed(1)} L${coords[0].x.toFixed(1)},${plotBottom.toFixed(1)} Z`
                : "";

        const maxLabels = 9;
        const stride = Math.max(1, Math.ceil(coords.length / maxLabels));
        const showDates = coords.length <= 10;
        const xLabels = coords
            .map((p, i) => {
                const show = i === 0 || i === coords.length - 1 || i % stride === 0;
                if (!show) return "";
                if (i !== coords.length - 1 && coords[coords.length - 1].x - p.x < 52) return "";
                const tagLine = `    <text x="${p.x.toFixed(1)}" y="${(plotBottom + 17).toFixed(1)}" text-anchor="middle" fill="${c.axis}" font-size="10.5">${escapeXml(p.tag)}</text>`;
                const dateLine =
                    showDates && p.date
                        ? `\n    <text x="${p.x.toFixed(1)}" y="${(plotBottom + 30).toFixed(1)}" text-anchor="middle" fill="${c.axis}" font-size="9.5" opacity="0.72">${escapeXml(p.date)}</text>`
                        : "";
                return tagLine + dateLine;
            })
            .filter(Boolean);

        const showAllValues = coords.length <= 12;
        const dotRadius = coords.length > 16 ? 2.8 : 4.2;
        const dots = coords.map((p, i) => {
            const showVal = showAllValues || i === coords.length - 1 || p.downloads === maxRaw;
            const circle = `    <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${dotRadius}" fill="${c.line}" stroke="${c.dotStroke}" stroke-width="1.8" />`;
            const label = showVal
                ? `\n    <text x="${p.x.toFixed(1)}" y="${(p.y - 9).toFixed(1)}" text-anchor="middle" fill="${c.value}" font-size="11" font-weight="600">${p.downloads}</text>`
                : "";
            return circle + label;
        });

        body = [
            ...gridLines,
            areaPath ? `    <path d="${areaPath}" fill="url(#installs-grad-${theme})" />` : "",
            linePath
                ? `    <path d="${linePath}" fill="none" stroke="${c.line}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" />`
                : "",
            ...dots,
            ...xLabels,
        ]
            .filter(Boolean)
            .join("\n");
    }

    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeXml(title)}">
  <defs>
    <linearGradient id="installs-grad-${theme}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${c.fillTop}" />
      <stop offset="100%" stop-color="${c.fillBot}" />
    </linearGradient>
  </defs>
  <rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="10" fill="${c.bg}" stroke="${c.border}" />
  <g font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif">
    <text x="18" y="24" fill="${c.title}" font-size="13.5" font-weight="600">${escapeXml(title)}</text>
    <text x="18" y="40" fill="${c.subtitle}" font-size="11">${escapeXml(subtitle)}</text>
    <rect x="${pillX.toFixed(1)}" y="13" width="${pillW.toFixed(1)}" height="22" rx="11" fill="${c.pillBg}" stroke="${c.pillBorder}" />
    <text x="${(pillX + pillW / 2).toFixed(1)}" y="27.5" text-anchor="middle" fill="${c.pillText}" font-size="11" font-weight="600">${escapeXml(pillText)}</text>
${body}
  </g>
</svg>
`;
}

async function fetchAllReleases(repo, token) {
    const releases = [];
    let page = 1;
    while (true) {
        const url = `https://api.github.com/repos/${repo}/releases?per_page=100&page=${page}`;
        const headers = {
            Accept: "application/vnd.github+json",
            "User-Agent": "better-xiaomi-vacuum-map-card-installs-chart",
        };
        if (token) headers.Authorization = `Bearer ${token}`;
        const response = await fetch(url, { headers });
        if (!response.ok) {
            throw new Error(`GitHub API ${response.status} ${response.statusText} for ${url}`);
        }
        const batch = await response.json();
        if (!Array.isArray(batch) || batch.length === 0) break;
        releases.push(...batch);
        if (batch.length < 100) break;
        page += 1;
    }
    return releases;
}

async function main() {
    const repo = process.env.GITHUB_REPOSITORY || DEFAULT_REPO;
    const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "";
    const assetName = process.env.INSTALLS_CHART_ASSET || DEFAULT_ASSET;
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
    const mediaDir = path.join(root, "docs", "media");

    const releases = await fetchAllReleases(repo, token);
    const { points, totalDownloads } = selectChartReleases(releases, { assetName });

    fs.mkdirSync(mediaDir, { recursive: true });
    for (const theme of ["light", "dark"]) {
        const svg = renderInstallsSvg({ points, totalDownloads, theme });
        fs.writeFileSync(path.join(mediaDir, `installs-${theme}.svg`), svg, "utf8");
    }

    console.log(`Installs chart updated: ${points.length} release(s) live >= 24h, ${totalDownloads} total downloads.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main().catch(error => {
        console.error(error);
        process.exit(1);
    });
}
