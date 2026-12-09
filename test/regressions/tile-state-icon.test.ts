import { describe, expect, it } from "vitest";

import { Tile } from "../../src/components/tile";
import type { HomeAssistantFixed } from "../../src/types/fixes";
import type { TileConfig } from "../../src/types/types";
import { fixtureHass, loadSyntheticFixture } from "../harness";

// Registers the element; esbuild would otherwise elide a type-only import.
void Tile;

const VACUUM = "vacuum.roborock_s7";

interface StateIconProps {
    hass?: unknown;
    stateObj?: unknown;
    icon?: string | null;
}

/**
 * Home Assistant's `ha-state-icon` draws an entity's domain and state icon only from `hass` and
 * `stateObj`: without them a tile with no configured icon, on an entity without an `icon` attribute,
 * drew an empty 0×0 icon (the real glyph is proven in `test/e2e/specs/tile-icon.spec.ts`). The card
 * used to set `state`, a property the element does not have, and no `hass` at all.
 */
async function stateIcon(config: TileConfig): Promise<{ props: StateIconProps; hass: HomeAssistantFixed }> {
    const hass = fixtureHass(loadSyntheticFixture()) as unknown as HomeAssistantFixed;
    const tile = document.createElement("better-xvmc-tile") as Tile;
    Object.assign(tile, {
        config,
        hass,
        isInEditor: false,
        onAction: () => () => undefined,
        internalVariables: {},
    });
    document.body.appendChild(tile);
    await tile.updateComplete;
    const element = tile.querySelector("ha-state-icon") as (HTMLElement & StateIconProps) | null;
    expect(element, "the tile renders Home Assistant's state icon").not.toBeNull();
    return { props: element!, hass };
}

describe("tile state icon", () => {
    it("hands Home Assistant the hass and the entity, so it can draw the entity's default icon", async () => {
        const { props, hass } = await stateIcon({ entity: VACUUM } as TileConfig);
        expect(props.hass).toBe(hass);
        expect(props.stateObj).toBe(hass.states[VACUUM]);
        // No icon of its own: Home Assistant chooses it.
        expect(props.icon ?? null).toBeNull();
    });

    it("keeps a configured icon in front of the entity's icon", async () => {
        const { props, hass } = await stateIcon({ entity: VACUUM, icon: "mdi:robot-vacuum-variant" } as TileConfig);
        expect(props.icon).toBe("mdi:robot-vacuum-variant");
        expect(props.stateObj).toBe(hass.states[VACUUM]);
    });
});
