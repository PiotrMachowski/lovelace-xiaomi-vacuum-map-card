/**
 * Room detection under no-go zones drawn over a room's edge (issue #154).
 *
 * The map extractors draw a no-go zone last, over the floor, the walls and the outside: a
 * translucent red fill composited over whatever is below, usually with a solid outline. A zone
 * that reaches over a room's wall leaves part of the room's floor in a blended colour that is no
 * room's fill and is not enclosed by the room on every side, so the trace must not stop at the
 * zone. The scenes paint the realistic apartment (`test/fixtures/apartment/generate.cjs`) with
 * zones added and score the traced outline against the floor each room paints (`floor.json`).
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { CoordinatesConverter } from "../src/model/map_objects/coordinates-converter";
import { RoomColorDetection, RoomColorDetector } from "../src/model/room-color-detector";
import type { MapExtractorRoom, PointType } from "../src/types/types";

type Points = Array<[number, number]>;
type Rect = [number, number, number, number];
interface NoGoZone {
    rect: Rect;
    fill?: [number, number, number];
    alpha?: number;
    border?: boolean | [number, number, number, number];
}

interface Scene {
    noGoZones?: NoGoZone[];
    outside?: [number, number, number, number];
    rects?: Array<{ rect: Rect; color: [number, number, number, number] }>;
}

const FIXTURE = join(__dirname, "fixtures", "apartment");
const apartment = createRequire(import.meta.url)(join(FIXTURE, "generate.cjs")) as {
    renderApartment(options?: Scene): { width: number; height: number; data: Uint8Array };
};
const FLOOR = JSON.parse(readFileSync(join(FIXTURE, "floor.json"), "utf8")) as Record<string, Points>;
const ATTRIBUTES = JSON.parse(readFileSync(join(FIXTURE, "camera.json"), "utf8")).attributes;
const ROOMS = ATTRIBUTES.rooms as Record<string, MapExtractorRoom>;

function detect(scene: Scene): RoomColorDetection | undefined {
    const png = apartment.renderApartment(scene);
    const image = { width: png.width, height: png.height, data: new Uint8ClampedArray(png.data) };
    const converter = new CoordinatesConverter(ATTRIBUTES.calibration_points);
    return RoomColorDetector.detectFromImageData(image, ROOMS, converter);
}

/** Even-odd test at a point, the fill rule `fillPolygon` paints with. */
function inside(polygon: ReadonlyArray<readonly [number, number]>, x: number, y: number): boolean {
    let result = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const [xi, yi] = polygon[i];
        const [xj, yj] = polygon[j];
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) result = !result;
    }
    return result;
}

/** The floor pixels (by centre) of room `id`, optionally only those inside `within`. */
function floorPixels(id: string, within?: Rect): Array<[number, number]> {
    const floor = FLOOR[id];
    const xs = floor.map(point => point[0]);
    const ys = floor.map(point => point[1]);
    const pixels: Array<[number, number]> = [];
    for (let y = Math.min(...ys); y < Math.max(...ys); y++)
        for (let x = Math.min(...xs); x < Math.max(...xs); x++) {
            if (!inside(floor, x + 0.5, y + 0.5)) continue;
            if (within && (x < within[0] || x > within[2] || y < within[1] || y > within[3])) continue;
            pixels.push([x, y]);
        }
    return pixels;
}

function outlineOf(detection: RoomColorDetection | undefined, id: string): PointType[] {
    const region = detection?.regions.find(candidate => candidate.id === id);
    if (!region) throw new Error(`room ${id} was not detected (${detection?.regions.map(r => r.id).join(", ")})`);
    return region.outline;
}

/** Share of the given pixels whose centre the room's traced outline encloses. */
function covered(outline: PointType[], pixels: Array<[number, number]>): number {
    return pixels.filter(([x, y]) => inside(outline, x + 0.5, y + 0.5)).length / pixels.length;
}

/** Pixels the traced outline encloses that are no floor of the room (walls aside, a 1 px band). */
function spill(outline: PointType[], id: string): number {
    const floor = FLOOR[id];
    const xs = outline.map(point => point[0]);
    const ys = outline.map(point => point[1]);
    let count = 0;
    for (let y = Math.floor(Math.min(...ys)); y < Math.ceil(Math.max(...ys)); y++)
        for (let x = Math.floor(Math.min(...xs)); x < Math.ceil(Math.max(...xs)); x++) {
            if (!inside(outline, x + 0.5, y + 0.5)) continue;
            const near = [-1, 0, 1].some(dy => [-1, 0, 1].some(dx => inside(floor, x + dx + 0.5, y + dy + 0.5)));
            if (!near) count++;
        }
    return count;
}

// Zones over room walls, as a user draws one to keep the robot off a doorway or a rug at a wall:
// over the Salon's (11) outer wall, reaching outside the flat; over the wall it shares with the
// kitchen (10, the same green); over the wall it shares with the corridor (13); over the bedroom's
// (17) chamfered corner.
const ZONES: Record<string, Rect> = {
    "the Salon's outer wall": [0, 120, 45, 165],
    "the Salon's wall shared with a same-coloured kitchen": [40, 35, 95, 85],
    "the Salon's wall shared with the corridor": [95, 90, 140, 135],
    "the bedroom's chamfered corner": [255, 2, 303, 50],
};

// How the extractors draw a zone: the cloud map extractor's default (a red fill at alpha 127 and a
// solid red outline), a fill without an outline, and lighter and denser fills.
const STYLES: Record<string, Omit<NoGoZone, "rect">> = {
    "translucent fill with a solid outline": {},
    "translucent fill without an outline": { border: false },
    "light translucent fill": { alpha: 0.3, border: false },
    "dense translucent fill with an outline": { alpha: 0.75 },
};

const OPAQUE_OUTSIDE: [number, number, number, number] = [19, 87, 148, 255];

/** Every room keeps the floor the zone covers, and nobody takes another room's floor. */
function expectFloorsKept(detection: RoomColorDetection | undefined, zone: Rect): void {
    const rooms = Object.keys(FLOOR);
    rooms.forEach(id => {
        const outline = outlineOf(detection, id);
        const underZone = floorPixels(id, zone);
        if (underZone.length >= 20)
            expect(covered(outline, underZone), `room ${id}: floor under the zone`).toBeGreaterThan(0.97);
        expect(covered(outline, floorPixels(id)), `room ${id}: whole floor`).toBeGreaterThan(0.99);
        expect(spill(outline, id), `room ${id}: outline beyond its floor`).toBeLessThan(40);
        rooms
            .filter(other => other !== id && floorPixels(other, zone).length > 0)
            .forEach(other =>
                expect(covered(outline, floorPixels(other, zone)), `room ${id} over room ${other}`).toBeLessThan(0.01),
            );
    });
}

describe("no-go zones over a room's edge (#154)", () => {
    it("traces every room of the plain apartment over its whole floor", () => {
        expectFloorsKept(detect({}), [0, 0, 303, 215]);
    });

    Object.entries(ZONES).forEach(([where, rect]) => {
        Object.entries(STYLES).forEach(([style, options]) => {
            it(`keeps the floor under a zone over ${where}: ${style}`, () => {
                expectFloorsKept(detect({ noGoZones: [{ rect, ...options }] }), rect);
            });
        });
        it(`keeps the floor under a zone over ${where} on an opaque outside`, () => {
            expectFloorsKept(detect({ noGoZones: [{ rect }], outside: OPAQUE_OUTSIDE }), rect);
        });
    });

    it("keeps the floor under several zones at once", () => {
        const zones = Object.values(ZONES).map(rect => ({ rect }));
        const detection = detect({ noGoZones: zones });
        Object.values(ZONES).forEach(rect => expectFloorsKept(detection, rect));
    });

    it("does not take a block against a wall that only looks like a tinted floor", () => {
        // A solid block in a colour halfway between the Salon's green and the wall, against its
        // outer wall: a blend of the two, but nothing tints the wall beside it, so it is no overlay
        // and the Salon is traced around it, as without the overlay pass.
        const block: Rect = [10, 120, 40, 160];
        const detection = detect({ rects: [{ rect: block, color: [88, 150, 127, 255] }] });
        expect(covered(outlineOf(detection, "11"), floorPixels("11", block))).toBeLessThan(0.05);
    });
});
