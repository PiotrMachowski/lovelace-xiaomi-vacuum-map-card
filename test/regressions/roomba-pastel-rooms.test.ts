/**
 * Issue #154: a Roomba (roomba_v4) map whose rooms are pastel fills on a near-white background,
 * with opaque pink no-go zones. The Living Room was traced as the no-go zone over its edge, because
 * the zone's pink was the only large fill saturated enough to count as a room colour. The fixture
 * is the reporter's map (`test/fixtures/roomba-154/`).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";

import { CoordinatesConverter } from "../../src/model/map_objects/coordinates-converter";
import { RoomColorDetection, RoomColorDetector } from "../../src/model/room-color-detector";
import type { MapExtractorRoom, PointType } from "../../src/types/types";

const FIXTURE = join(__dirname, "..", "fixtures", "roomba-154");
const png = PNG.sync.read(readFileSync(join(FIXTURE, "map.png")));
const image = { width: png.width, height: png.height, data: new Uint8ClampedArray(png.data) };
const attributes = JSON.parse(readFileSync(join(FIXTURE, "camera.json"), "utf8")).attributes;
const rooms = attributes.rooms as Record<string, MapExtractorRoom>;
const converter = new CoordinatesConverter(attributes.calibration_points);

const NO_GO_FILL = [254, 202, 202];

function sameColor(index: number, rgb: number[]): boolean {
    return [0, 1, 2].every(channel => image.data[index * 4 + channel] === rgb[channel]);
}

function inside(polygon: PointType[], x: number, y: number): boolean {
    let result = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const [xi, yi] = polygon[i];
        const [xj, yj] = polygon[j];
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) result = !result;
    }
    return result;
}

/** The pixels of the 4-connected patch of one colour that contains `at`. */
function patchAt(at: [number, number]): number[] {
    const { width, height } = image;
    const start = at[1] * width + at[0];
    const rgb = [0, 1, 2].map(channel => image.data[start * 4 + channel]);
    const seen = new Uint8Array(width * height);
    const queue = [start];
    seen[start] = 1;
    for (let head = 0; head < queue.length; head++) {
        const index = queue[head];
        const x = index % width;
        for (const next of [index - 1, index + 1, index - width, index + width]) {
            if (next < 0 || next >= seen.length || seen[next]) continue;
            if (Math.abs((next % width) - x) > 1 || !sameColor(next, rgb)) continue;
            seen[next] = 1;
            queue.push(next);
        }
    }
    return queue;
}

function outlineOf(detection: RoomColorDetection | undefined, id: string): PointType[] {
    const region = detection?.regions.find(candidate => candidate.id === id);
    if (!region) throw new Error(`room ${id} was not detected (${detection?.regions.map(r => r.id).join(", ")})`);
    return region.outline;
}

function share(outline: PointType[], pixels: number[]): number {
    const { width } = image;
    const enclosed = pixels.filter(index => inside(outline, (index % width) + 0.5, Math.floor(index / width) + 0.5));
    return enclosed.length / pixels.length;
}

describe("Roomba pastel map with opaque no-go zones (#154)", () => {
    const detection = RoomColorDetector.detectFromImageData(image, rooms, converter);
    const noGo: number[] = [];
    for (let index = 0; index < image.width * image.height; index++) if (sameColor(index, NO_GO_FILL)) noGo.push(index);

    it("traces the Living Room over its whole floor and not over the no-go zone at its edge", () => {
        const outline = outlineOf(detection, "1");
        expect(share(outline, patchAt([900, 250])), "Living Room floor").toBeGreaterThan(0.97);
        expect(share(outline, noGo), "no-go zones").toBeLessThan(0.01);
    });

    it("selects the Living Room anywhere on its floor, and nothing on a no-go zone", () => {
        for (const [x, y] of [
            [900, 250],
            [1350, 120],
            [1200, 400],
            [650, 550],
        ] as const)
            expect(RoomColorDetector.roomIdAt(detection!, x, y), `tap at ${x},${y}`).toBe("1");
        expect(RoomColorDetector.roomIdAt(detection!, 1000, 530), "tap on the zone").toBeUndefined();
        expect(RoomColorDetector.roomIdAt(detection!, 1415, 1000), "tap on the other zone").toBeUndefined();
    });

    it("traces every room with a visible floor over it, and none over a no-go zone", () => {
        const floors: Record<string, [number, number]> = {
            "3": [250, 700], // Dining Room
            "4": [250, 250], // Kitchen
            "5": [510, 300], // Entryway
            "6": [700, 680], // Hallway
        };
        Object.entries(floors).forEach(([id, at]) => {
            const outline = outlineOf(detection, id);
            expect(share(outline, patchAt(at)), `room ${id} floor`).toBeGreaterThan(0.97);
            expect(share(outline, noGo), `room ${id} over a zone`).toBeLessThan(0.01);
        });
    });

    it("keeps Ari's Room, whose floor is wholly under the opaque zone, inside its own bounds", () => {
        // Nothing of its floor is visible, so its outline is its camera bounds or the zone that
        // covers them; either way it must not reach the Living Room or the Hallway.
        const region = detection?.regions.find(candidate => candidate.id === "2");
        const outline = region?.outline ?? [];
        const [left, top] = converter.vacuumToMap(rooms["2"].x0 as number, rooms["2"].y1 as number);
        const [right, bottom] = converter.vacuumToMap(rooms["2"].x1 as number, rooms["2"].y0 as number);
        outline.forEach(([x, y]) => {
            expect(x).toBeGreaterThanOrEqual(left - 12);
            expect(x).toBeLessThanOrEqual(right + 12);
            expect(y).toBeGreaterThanOrEqual(top - 12);
            expect(y).toBeLessThanOrEqual(bottom + 12);
        });
        expect(RoomColorDetector.roomIdAt(detection!, 1150, 950)).toBe("2");
    });
});
