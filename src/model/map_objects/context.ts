import { MousePosition } from "./mouse-position";
import { PredefinedMultiRectangle } from "./predefined-multi-rectangle";
import { Room } from "./room";
import { PredefinedPoint } from "./predefined-point";
import { ManualRectangle } from "./manual-rectangle";
import { CoordinatesConverter } from "./coordinates-converter";
import { RoomOutlinesMode, TranslatableString } from "../../types/types";
import { resolveRoomPillPalette, RoomPillPalette } from "../room-pill-palette";

const DEFAULT_ROOM_PILL_PALETTE = resolveRoomPillPalette({ background: "", text: "", badge: "" });

export class Context {
    constructor(
        public readonly scale: () => number,
        public readonly realScale: () => number,
        public readonly mousePositionCalculator: (_: MouseEvent | TouchEvent) => MousePosition,
        public readonly update: () => void,
        public readonly selectionChanged: () => void,
        public readonly coordinatesConverter: () => CoordinatesConverter | undefined,
        public readonly selectedManualRectangles: () => ManualRectangle[],
        public readonly selectedPredefinedRectangles: () => PredefinedMultiRectangle[],
        public readonly selectedRooms: () => Room[],
        public readonly selectedPredefinedPoint: () => PredefinedPoint[],
        public readonly roundingEnabled: () => boolean,
        public readonly coordinatesToMetersDivider: () => number,
        public readonly maxSelections: () => number,
        public readonly cssEvaluator: (_: string) => string,
        public readonly runImmediately: () => Promise<boolean>,
        public readonly localize: (_: TranslatableString) => string,
        public readonly getState: (_: string) => string,
        /** Toggles a `state_entity`; false when it was refused and nothing was sent. */
        public readonly toggleEntity: (_: string) => boolean | void,
        /** Room ids of the run in progress, in cleaning order; empty when no run is shown. */
        public readonly activeRoomOrder: () => string[] = () => [],
        /** True while the vacuum is working through a started run: room taps are ignored. */
        public readonly roomsLocked: () => boolean = () => false,
        /** Drops a started run that the vacuum has not picked up yet, before a new selection. */
        public readonly dismissActiveRun: () => void = () => undefined,
        /**
         * True when the current mode's platform cleans rooms in the order they are sent, so the
         * rooms show their position in that order. Elsewhere a number would promise an order the
         * vacuum does not follow.
         */
        public readonly showRoomOrder: () => boolean = () => true,
        /** Colours of the label pill, resolved from the theme with readable contrast. */
        public readonly roomPillPalette: () => RoomPillPalette = () => DEFAULT_ROOM_PILL_PALETTE,
        /**
         * True when the live camera metadata lists the room id. A room whose id is gone cannot be
         * cleaned, so it is drawn as stale even before the card rebuilds its rooms. Without room
         * metadata everything is available: the configured rooms are the documented fallback.
         */
        public readonly roomAvailable: (_: string) => boolean = () => true,
        /**
         * The shared map rotation in degrees, the one `#map-zoomer-content` applies. A room needs
         * it to place an upright overlay in a room-relative position: the screen direction "up"
         * is a rotated direction in map coordinates.
         */
        public readonly mapRotation: () => number = () => 0,
        /**
         * False when the preset's `map_source.room_labels` is off: the map image already names the
         * rooms, so the card draws no room names of its own (a selected room keeps its badge).
         */
        public readonly showRoomLabels: () => boolean = () => true,
        /**
         * Controls when room outlines are drawn (`map_source.room_outlines`):
         * `true` always draws them; `false` hides them while idle (shown on hover, selection, active
         * run, or stale); `"selected"` hides idle and hover outlines; `"never"` hides outlines even
         * when selected or running (stale rooms still keep their red stale outline).
         */
        public readonly roomOutlinesMode: () => RoomOutlinesMode = () => true,
    ) {}

    public roundMap([x, y]: PointArrayNotation): PointArrayNotation {
        if (this.roundingEnabled()) {
            return [Math.round(x), Math.round(y)];
        } else {
            return [x, y];
        }
    }
}
