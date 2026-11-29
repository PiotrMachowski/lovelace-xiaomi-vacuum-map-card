import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { HassEntity } from "home-assistant-js-websocket";
import { PNG } from "pngjs";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ACTIVE_ROOM_RUN_STORE_KEY } from "../../src/const";
import { getRoomsConfig } from "../../src/card/rooms";
import { normalizeConfig } from "../../src/config-normalization";
import { validateConfig } from "../../src/config-validators";
import { MapMode } from "../../src/model/map_mode/map-mode";
import { RoomColorDetector } from "../../src/model/room-color-detector";
import type { MapModeConfig, RoomConfig, XiaomiVacuumMapCardConfig } from "../../src/types/types";
import type { CardHandle, MockHass } from "../harness";
import type { MockHassOptions } from "../harness/hass";
import {
    areaRegistry,
    fixtureConfig,
    fixtureStates,
    loadSyntheticFixture,
    mockHass,
    mountCard,
    roomQuery,
    settle,
    useHarnessClock,
} from "../harness";

/**
 * `icon.pinned` (#136): a room's configured icon stays at its configured `x`/`y`.
 *
 * A room the card places itself (the camera's `rooms` metadata, a colour detection, an area drawn
 * from the area mapping) had its configured icon moved to the room's centre: only `icon.name`
 * survived. In an L-shaped room that centre can sit on the charger, and the icon covered the robot
 * and the dock with no way to move it (`room_label_offsets` moves only the name).
 *
 * The suite missed it because every fixture put a room's icon and label on the same point, so no test
 * could tell which one the card used. The apartment fixture now has `icon-points.json`: a point on
 * open floor of four rooms, away from the centre the card gives their labels.
 */

const APARTMENT = join(__dirname, "..", "fixtures", "apartment");
const CAMERA = JSON.parse(readFileSync(join(APARTMENT, "camera.json"), "utf8")) as HassEntity;
const ICON_POINTS = JSON.parse(readFileSync(join(APARTMENT, "icon-points.json"), "utf8")) as Record<
    string,
    { image: [number, number]; vacuum: [number, number] }
>;
const FLOOR = JSON.parse(readFileSync(join(APARTMENT, "floor.json"), "utf8")) as Record<
    string,
    Array<[number, number]>
>;
const png = PNG.sync.read(readFileSync(join(APARTMENT, "map.png")));
const MAP = { width: png.width, height: png.height, data: new Uint8ClampedArray(png.data) };
const VACUUM = "vacuum.roborock_s7";
const CORRIDOR = "13";
const SALON = "11";

/** A room's pinned icon at the fixture's icon point for it. */
function pinned(id: string, name = "mdi:fridge", pin: boolean | "absent" = true) {
    const [x, y] = ICON_POINTS[id].vacuum;
    return { name, x, y, ...(pin === "absent" ? {} : { pinned: pin }) };
}

/** Image pixels to the camera's vacuum metres (20 px per metre, y up, 216 px high). */
const toVacuum = ([x, y]: [number, number]): [number, number] => [x / 20, (216 - y) / 20];

function cardConfig(
    mode: Partial<MapModeConfig> = {},
    extra: Partial<XiaomiVacuumMapCardConfig> = {},
): XiaomiVacuumMapCardConfig {
    return {
        ...fixtureConfig(loadSyntheticFixture()),
        map_source: { camera: CAMERA.entity_id },
        map_modes: [{ template: "vacuum_clean_segment", max_selections: 10, ...mode } as MapModeConfig],
        tiles: [],
        icons: [],
        persist_map_view: false,
        ...extra,
    } as XiaomiVacuumMapCardConfig;
}

function hassWith(camera: HassEntity = CAMERA, registry?: unknown[], areas?: MockHassOptions["areas"]): MockHass {
    const bundle = loadSyntheticFixture();
    return mockHass({
        states: { ...fixtureStates(bundle), [camera.entity_id]: camera },
        entities: (registry ?? bundle.registry) as never,
        ...(areas ? { areas } : {}),
    });
}

/**
 * Mounts the card on the apartment map. `detect: true` traces the rooms from the fixture PNG (happy-dom
 * has no canvas pixels); `false` leaves the rooms drawn from the camera's metadata only.
 */
async function mount(config: XiaomiVacuumMapCardConfig, options: { detect?: boolean; hass?: MockHass } = {}) {
    useHarnessClock();
    vi.restoreAllMocks();
    if (options.detect === false) vi.spyOn(RoomColorDetector, "detect").mockReturnValue(undefined);
    else
        vi.spyOn(RoomColorDetector, "detect").mockImplementation((_image, rooms, converter) =>
            RoomColorDetector.detectFromImageData(MAP, rooms, converter),
        );
    const card = await mountCard(config, options.hass ?? hassWith());
    mounted.push(card);
    await card.fireMapLoad({ width: MAP.width, height: MAP.height });
    await settle(card.element);
    return card;
}

const mounted: CardHandle[] = [];

function roomConfig(card: CardHandle, id: string): RoomConfig {
    const room = card.element.selectableRooms.find(candidate => String(candidate.toVacuum()) === id);
    if (!room) throw new Error(`room ${id} is not selectable`);
    return (room as unknown as { _config: RoomConfig })._config;
}

/** Where the room's icon is drawn, in scaled map pixels. */
function drawnIcon(card: CardHandle, id: string): [number, number] {
    const icon = roomQuery(card.shadowRoot, id, ".room-icon-wrapper")?.closest("foreignObject");
    if (!icon) throw new Error(`room ${id} draws no icon`);
    return [parseFloat(icon.getAttribute("x")!), parseFloat(icon.getAttribute("y")!)];
}

/** A vacuum point in scaled map pixels, as the card draws it. */
function scaledPoint(card: CardHandle, [x, y]: [number, number]): [number, number] {
    const [mx, my] = card.element.coordinatesConverter!.vacuumToMap(x, y);
    return [mx * card.element.realScale, my * card.element.realScale];
}

function expectNear(actual: [number, number], expected: [number, number], message?: string): void {
    expect(actual[0], message).toBeCloseTo(expected[0], 0);
    expect(actual[1], message).toBeCloseTo(expected[1], 0);
}

/** The pill's origin (the point it turns around), its screen offset and its name. */
function pill(card: CardHandle, id: string): { origin: [number, number]; offset: [number, number]; name: string } {
    const anchor = roomQuery(card.shadowRoot, id, ".room-pill-anchor") as SVGGElement | null;
    if (!anchor) throw new Error(`room ${id} has no pill`);
    const value = (name: string) => parseFloat(anchor.style.getPropertyValue(name));
    return {
        origin: [value("--room-pill-x"), value("--room-pill-y")],
        offset: [value("--room-pill-offset-x"), value("--room-pill-offset-y")],
        name: anchor.querySelector(".room-pill-name")?.textContent?.trim() ?? "",
    };
}

function selectedIds(card: CardHandle): string[] {
    return card.element.selectedRooms.map(room => String(room.toVacuum()));
}

async function clickIcon(card: CardHandle, id: string): Promise<void> {
    const icon = roomQuery(card.shadowRoot, id, ".room-icon-wrapper");
    if (!icon) throw new Error(`room ${id} draws no icon`);
    icon.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    await settle(card.element);
}

/** Taps the map at an image pixel through the card's own room hit-test. */
async function tapImage(card: CardHandle, [x, y]: [number, number]): Promise<void> {
    vi.spyOn(card.element, "_getMousePosition").mockReturnValue({
        x: (x + 0.5) * card.element.realScale,
        y: (y + 0.5) * card.element.realScale,
    } as never);
    const target = card.shadowRoot.getElementById("svg-wrapper") ?? card.shadowRoot.querySelector("svg")!;
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
    await settle(card.element);
}

afterEach(async () => {
    for (const card of mounted.splice(0)) await card.cleanup();
    window.localStorage.removeItem(ACTIVE_ROOM_RUN_STORE_KEY);
    vi.restoreAllMocks();
});

describe("icon.pinned on a colour-detected room (#136)", () => {
    it("draws the icon at its configured point; without pinned it stays at the detected centre", async () => {
        const plain = await mount(
            cardConfig({ predefined_selections: [{ id: CORRIDOR, icon: pinned(CORRIDOR, "mdi:fridge", "absent") }] }),
        );
        expect(plain.element.roomColorDetection?.regions.map(region => region.id)).toContain(CORRIDOR);
        const centreOf = (target: CardHandle) =>
            scaledPoint(target, [roomConfig(target, CORRIDOR).label!.x, roomConfig(target, CORRIDOR).label!.y]);
        const centre = centreOf(plain);
        // Today's behaviour is kept: x/y are ignored, the icon sits on the detected centre.
        expectNear(drawnIcon(plain, CORRIDOR), centre);
        const notPinned = await mount(
            cardConfig({ predefined_selections: [{ id: CORRIDOR, icon: pinned(CORRIDOR, "mdi:fridge", false) }] }),
        );
        expectNear(drawnIcon(notPinned, CORRIDOR), centreOf(notPinned));

        const card = await mount(cardConfig({ predefined_selections: [{ id: CORRIDOR, icon: pinned(CORRIDOR) }] }));
        const expected = scaledPoint(card, ICON_POINTS[CORRIDOR].vacuum);
        expect(Math.hypot(expected[0] - centre[0], expected[1] - centre[1])).toBeGreaterThan(20);
        expectNear(drawnIcon(card, CORRIDOR), expected);
        // The name follows the icon and sits under it, as under any configured icon.
        const name = pill(card, CORRIDOR);
        expectNear(name.origin, expected);
        expect(name.offset).toEqual([0, 35]);
        expect(name.name).toBe("Korytarz");
        // The outline is still the detected one.
        expect(card.element.selectableRooms.find(room => String(room.toVacuum()) === CORRIDOR)?.hasImageOutline).toBe(
            true,
        );
    });

    it("leaves every other room where it was", async () => {
        const plain = await mount(cardConfig());
        const card = await mount(cardConfig({ predefined_selections: [{ id: CORRIDOR, icon: pinned(CORRIDOR) }] }));
        for (const id of ["10", "11", "12", "14", "15", "16", "17", "18"]) {
            expect(pill(card, id), `room ${id}`).toEqual(pill(plain, id));
        }
    });
});

describe("icon.pinned on a room drawn from the camera's metadata only", () => {
    it("draws the icon at its configured point and the name under it", async () => {
        const plain = await mount(
            cardConfig({ predefined_selections: [{ id: SALON, icon: pinned(SALON, "mdi:sofa", "absent") }] }),
            { detect: false },
        );
        expect(plain.element.roomColorDetection).toBeUndefined();
        const label = roomConfig(plain, SALON).label!;
        expectNear(drawnIcon(plain, SALON), scaledPoint(plain, [label.x, label.y]));

        const card = await mount(
            cardConfig({ predefined_selections: [{ id: SALON, icon: pinned(SALON, "mdi:sofa") }] }),
            {
                detect: false,
            },
        );
        const expected = scaledPoint(card, ICON_POINTS[SALON].vacuum);
        expectNear(drawnIcon(card, SALON), expected);
        expect(pill(card, SALON)).toEqual({ origin: expect.anything(), offset: [0, 35], name: "Salon" });
        expectNear(pill(card, SALON).origin, expected);
    });
});

describe("icon.pinned on a configured room", () => {
    /** The apartment camera without `rooms`: the card draws the configured rooms only. */
    const noRooms = { ...CAMERA, attributes: { ...CAMERA.attributes, rooms: undefined } } as HassEntity;
    const outline = FLOOR[CORRIDOR].map(toVacuum);
    // A configured room's label point, different from the icon point.
    const label = { text: "Hall", x: 7, y: 7.5, offset_x: 4, offset_y: -6 };

    it("draws the icon at its own point instead of the label point, and the label stays", async () => {
        const plain = await mount(
            cardConfig({
                predefined_selections: [{ id: CORRIDOR, icon: pinned(CORRIDOR, "mdi:door", "absent"), label, outline }],
            }),
            { hass: hassWith(noRooms), detect: false },
        );
        // Today a configured room's icon is drawn at its label point.
        expectNear(drawnIcon(plain, CORRIDOR), scaledPoint(plain, [label.x, label.y]));

        const card = await mount(
            cardConfig({
                predefined_selections: [{ id: CORRIDOR, icon: pinned(CORRIDOR, "mdi:door"), label, outline }],
            }),
            { hass: hassWith(noRooms), detect: false },
        );
        const icon = scaledPoint(card, ICON_POINTS[CORRIDOR].vacuum);
        expectNear(drawnIcon(card, CORRIDOR), icon);
        expect(roomConfig(card, CORRIDOR).label).toEqual(label);
        // The pill turns around the icon and steps to its configured point and offsets.
        const at = scaledPoint(card, [label.x, label.y]);
        const name = pill(card, CORRIDOR);
        expectNear(name.origin, icon);
        expectNear(name.offset, [at[0] - icon[0] + 4, at[1] - icon[1] - 6]);
        expect(name.name).toBe("Hall");
    });

    it("puts a name from room_names under a pinned icon of a room without a label", async () => {
        const card = await mount(
            cardConfig({
                predefined_selections: [{ id: CORRIDOR, icon: pinned(CORRIDOR, "mdi:door"), outline }],
                room_names: { [CORRIDOR]: "Flur" },
            }),
            { hass: hassWith(noRooms), detect: false },
        );
        const icon = scaledPoint(card, ICON_POINTS[CORRIDOR].vacuum);
        expectNear(drawnIcon(card, CORRIDOR), icon);
        expect(pill(card, CORRIDOR).offset).toEqual([0, 35]);
        expect(pill(card, CORRIDOR).name).toBe("Flur");
    });
});

describe("icon.pinned with room_label_offsets and room_names", () => {
    const pinnedCorridor = [{ id: CORRIDOR, icon: pinned(CORRIDOR) }];

    it("stacks a px offset on the step under the pinned icon", async () => {
        const card = await mount(
            cardConfig({
                predefined_selections: pinnedCorridor,
                room_label_offsets: { [CORRIDOR]: { offset_x: -10, offset_y: 5 } },
            }),
        );
        expect(pill(card, CORRIDOR).offset).toEqual([-10, 40]);
        expectNear(drawnIcon(card, CORRIDOR), scaledPoint(card, ICON_POINTS[CORRIDOR].vacuum));
    });

    it("moves the pill's anchor by a map offset and leaves the pinned icon", async () => {
        const base = await mount(cardConfig({ predefined_selections: pinnedCorridor }));
        const card = await mount(
            cardConfig({
                predefined_selections: pinnedCorridor,
                room_label_offsets: { [CORRIDOR]: { offset_x: 6, offset_y: -4, unit: "map" } },
            }),
        );
        const scale = card.element.realScale;
        expect(pill(card, CORRIDOR).origin[0]).toBeCloseTo(pill(base, CORRIDOR).origin[0] + 6 * scale, 5);
        expect(pill(card, CORRIDOR).origin[1]).toBeCloseTo(pill(base, CORRIDOR).origin[1] - 4 * scale, 5);
        expect(pill(card, CORRIDOR).offset).toEqual([0, 35]);
        expect(drawnIcon(card, CORRIDOR)).toEqual(drawnIcon(base, CORRIDOR));
    });

    it("renames the name under the pinned icon, or hides it and keeps the icon", async () => {
        const renamed = await mount(
            cardConfig({ predefined_selections: pinnedCorridor, room_names: { [CORRIDOR]: "Flur" } }),
        );
        expect(pill(renamed, CORRIDOR).name).toBe("Flur");
        expect(pill(renamed, CORRIDOR).offset).toEqual([0, 35]);

        const hidden = await mount(
            cardConfig({ predefined_selections: pinnedCorridor, room_names: { [CORRIDOR]: false } }),
        );
        expect(roomQuery(hidden.shadowRoot, CORRIDOR, ".room-pill-anchor")).toBeNull();
        expectNear(drawnIcon(hidden, CORRIDOR), scaledPoint(hidden, ICON_POINTS[CORRIDOR].vacuum));
    });
});

describe("icon.pinned with room_labels: false and cleaning_order", () => {
    it("puts the order badge at the pinned icon's corner", async () => {
        const card = await mount(
            cardConfig(
                { predefined_selections: [{ id: CORRIDOR, icon: pinned(CORRIDOR) }], cleaning_order: true },
                { map_source: { camera: CAMERA.entity_id, room_labels: false } },
            ),
        );
        await clickIcon(card, CORRIDOR);
        expect(selectedIds(card)).toEqual([CORRIDOR]);
        const icon = scaledPoint(card, ICON_POINTS[CORRIDOR].vacuum);
        expectNear(drawnIcon(card, CORRIDOR), icon);
        const badge = pill(card, CORRIDOR);
        expectNear(badge.origin, icon);
        // Up and to the right of the icon, as for any icon-only room.
        expect(badge.offset[0]).toBeGreaterThan(0);
        expect(badge.offset[1]).toBeLessThan(0);
        expect(badge.offset[0]).toBeCloseTo(-badge.offset[1], 5);
    });
});

describe("a pinned icon inside another room", () => {
    // The corridor's icon pinned onto the storage room (Schowek, 14) next to it. Without names the
    // icon stays on the map while selected, so it can be tapped twice.
    const ON_STORAGE: [number, number] = [181, 108];
    const BESIDE_ICON: [number, number] = [168, 102];
    const icon = { name: "mdi:door", x: toVacuum(ON_STORAGE)[0], y: toVacuum(ON_STORAGE)[1], pinned: true };
    const noNames = { map_source: { camera: CAMERA.entity_id, room_labels: false } };

    it("toggles its own room once, and a tap beside it selects the other room", async () => {
        const card = await mount(cardConfig({ predefined_selections: [{ id: CORRIDOR, icon }] }, noNames));
        expectNear(drawnIcon(card, CORRIDOR), scaledPoint(card, toVacuum(ON_STORAGE)));
        await clickIcon(card, CORRIDOR);
        // The storage room under the icon is not selected too.
        expect(selectedIds(card)).toEqual([CORRIDOR]);
        await clickIcon(card, CORRIDOR);
        expect(selectedIds(card)).toEqual([]);
        await tapImage(card, BESIDE_ICON);
        expect(selectedIds(card)).toEqual(["14"]);
    });

    it("in an area drawn from the mapping, toggles its own area once", async () => {
        const { hass, mode } = areaSetup({
            korytarz: { id: "korytarz", icon },
            schowek: { id: "schowek" },
        });
        const card = await mount(areaCardConfig(mode, noNames), { hass });
        const korytarz = card.element.selectableRooms.find(room => String(room.toVacuum()) === "korytarz");
        expect(korytarz?.segments.length).toBe(1);
        expectNear(drawnIcon(card, "korytarz"), scaledPoint(card, toVacuum(ON_STORAGE)));
        await clickIcon(card, "korytarz");
        expect(selectedIds(card)).toEqual(["korytarz"]);
        await clickIcon(card, "korytarz");
        expect(selectedIds(card)).toEqual([]);
        await tapImage(card, BESIDE_ICON);
        expect(selectedIds(card)).toEqual(["schowek"]);
    });
});

/** Areas over the apartment: Korytarz is the corridor (13), Schowek the storage room (14), Salon 11. */
function areaSetup(configured: Record<string, RoomConfig> = {}) {
    const areas = areaRegistry([
        ["korytarz", "Korytarz"],
        ["schowek", "Schowek"],
        ["salon", "Salon"],
    ]);
    const segments = [
        { id: "0_11", name: "Salon", group: "Map 0" },
        { id: "0_13", name: "Korytarz", group: "Map 0" },
        { id: "0_14", name: "Schowek", group: "Map 0" },
    ];
    const registry = [
        {
            entity_id: VACUUM,
            unique_id: "roborock_s7",
            device_id: "device-roborock-s7",
            platform: "roborock",
            name: null,
            original_name: "Roborock S7",
            options: {
                vacuum: {
                    area_mapping: { korytarz: ["0_13"], schowek: ["0_14"], salon: ["0_11"] },
                    last_seen_segments: segments,
                },
            },
        },
        ...loadSyntheticFixture().registry.filter(entry => entry.entity_id !== VACUUM),
    ];
    return {
        hass: hassWith(CAMERA, registry, areas),
        mode: { predefined_selections: Object.values(configured) },
    };
}

function areaCardConfig(
    mode: Partial<MapModeConfig>,
    extra: Partial<XiaomiVacuumMapCardConfig> = {},
): XiaomiVacuumMapCardConfig {
    return {
        ...fixtureConfig(loadSyntheticFixture()),
        map_source: { camera: CAMERA.entity_id },
        vacuum_platform: "Roborock",
        map_modes: [
            {
                name: "Areas",
                icon: "mdi:broom",
                selection_type: "ROOM",
                max_selections: 10,
                service_call_schema: {
                    service: "vacuum.clean_area",
                    service_data: { entity_id: "[[entity_id]]", cleaning_area_id: "[[selection]]" },
                },
                ...mode,
            } as MapModeConfig,
        ],
        tiles: [],
        icons: [],
        persist_map_view: false,
        ...extra,
    } as XiaomiVacuumMapCardConfig;
}

describe("icon.pinned on an area drawn from the area mapping", () => {
    it("draws the icon at its configured point and the area's name under it", async () => {
        const plainSetup = areaSetup({ salon: { id: "salon", icon: pinned(SALON, "mdi:sofa", "absent") } });
        const plain = await mount(areaCardConfig(plainSetup.mode), { hass: plainSetup.hass });
        const plainIcon = drawnIcon(plain, "salon");
        const label = roomConfig(plain, "salon").label!;
        expectNear(plainIcon, scaledPoint(plain, [label.x, label.y]));

        const { hass, mode } = areaSetup({ salon: { id: "salon", icon: pinned(SALON, "mdi:sofa") } });
        const card = await mount(areaCardConfig(mode), { hass });
        const icon = scaledPoint(card, ICON_POINTS[SALON].vacuum);
        expectNear(drawnIcon(card, "salon"), icon);
        expect(Math.hypot(icon[0] - plainIcon[0], icon[1] - plainIcon[1])).toBeGreaterThan(20);
        const name = pill(card, "salon");
        expectNear(name.origin, icon);
        expect(name.offset).toEqual([0, 35]);
        expect(name.name).toBe("Salon");
        // Still drawn from the camera room the mapping assigns it.
        expect(card.element.selectableRooms.find(room => String(room.toVacuum()) === "salon")?.segments.length).toBe(1);
    });

    it("moves a configured area label with the pinned icon, keeping its text and offsets", async () => {
        const label = { text: "Living", x: 0, y: 0, offset_x: 3, offset_y: 20 };
        const { hass, mode } = areaSetup({ salon: { id: "salon", icon: pinned(SALON, "mdi:sofa"), label } });
        const card = await mount(areaCardConfig(mode), { hass });
        const icon = scaledPoint(card, ICON_POINTS[SALON].vacuum);
        expectNear(drawnIcon(card, "salon"), icon);
        const name = pill(card, "salon");
        expectNear(name.origin, icon);
        expect(name.offset).toEqual([3, 20]);
        expect(name.name).toBe("Living");
    });
});

describe("a stale room with a pinned icon", () => {
    it("is drawn at its pinned icon and stays unselectable", async () => {
        const outline = FLOOR[CORRIDOR].map(toVacuum);
        const card = await mount(
            cardConfig({ predefined_selections: [{ id: 99, icon: pinned(CORRIDOR, "mdi:door"), outline }] }),
        );
        const stale = card.element.selectableRooms.find(room => String(room.toVacuum()) === "99");
        expect(stale?.stale).toBe(true);
        expectNear(drawnIcon(card, "99"), scaledPoint(card, ICON_POINTS[CORRIDOR].vacuum));
        await clickIcon(card, "99").catch(() => undefined);
        expect(selectedIds(card)).toEqual([]);
    });
});

describe("icon.pinned configuration", () => {
    const withRooms = (predefined_selections: unknown[], extra: Record<string, unknown> = {}) =>
        ({
            ...fixtureConfig(loadSyntheticFixture()),
            map_modes: [{ template: "vacuum_clean_segment", predefined_selections, ...extra } as MapModeConfig],
        }) as XiaomiVacuumMapCardConfig;
    const icon = { name: "mdi:fridge", x: 1, y: 2 };

    it("accepts true and false on a room's icon", () => {
        expect(validateConfig(withRooms([{ id: 1, icon: { ...icon, pinned: true } }]))).toEqual([]);
        expect(validateConfig(withRooms([{ id: 1, icon: { ...icon, pinned: false } }]))).toEqual([]);
    });

    it("rejects anything else on a room's icon, by field", () => {
        for (const value of ["yes", "true", 1, [true], { a: 1 }]) {
            const errors = validateConfig(withRooms([{ id: 1, icon: { ...icon, pinned: value } }]));
            expect(errors.length, String(value)).toBe(1);
            expect(JSON.stringify(errors), String(value)).toContain("icon.pinned must be true or false");
        }
    });

    it("treats an empty key as absent", () => {
        for (const value of [null, ""]) {
            const config = normalizeConfig(withRooms([{ id: 1, icon: { ...icon, pinned: value } }]));
            expect(validateConfig(config)).toEqual([]);
            const mode = config.map_modes![0] as MapModeConfig;
            expect("pinned" in (mode.predefined_selections![0] as RoomConfig).icon!).toBe(false);
        }
    });

    it("is an ignored key on a point or a zone icon", () => {
        expect(
            validateConfig({
                ...fixtureConfig(loadSyntheticFixture()),
                map_modes: [
                    {
                        template: "vacuum_goto_predefined",
                        predefined_selections: [{ position: [1, 2], icon: { ...icon, pinned: "yes" } }],
                    } as unknown as MapModeConfig,
                    {
                        template: "vacuum_clean_zone_predefined",
                        predefined_selections: [{ zones: [[1, 2, 3, 4]], icon: { ...icon, pinned: 7 } }],
                    } as unknown as MapModeConfig,
                ],
            } as XiaomiVacuumMapCardConfig),
        ).toEqual([]);
    });

    it("is kept in an exported mode config", () => {
        const selections = [{ id: 1, icon: { ...icon, pinned: true } }];
        const mode = new MapMode(
            "Roborock",
            { template: "vacuum_clean_segment", predefined_selections: selections },
            "en",
        );
        expect(mode.toMapModeConfig().predefined_selections).toEqual(selections);
    });

    it("is never emitted by the generated rooms config", async () => {
        const card = await mount(cardConfig({ predefined_selections: [{ id: CORRIDOR, icon: pinned(CORRIDOR) }] }));
        const rooms = getRoomsConfig(card.element)!.rooms;
        expect(rooms.length).toBe(9);
        for (const room of rooms) expect("pinned" in room.icon!, `room ${room.id}`).toBe(false);
    });
});
