import {
    ActionConfig,
    ActionHandlerEvent,
    LovelaceCard,
    LovelaceCardConfig,
    LovelaceCardEditor,
} from "custom-card-helpers";
import { ACTION_HANDLER_CUSTOM_ELEMENT_NAME, CARD_CUSTOM_ELEMENT_NAME, EDITOR_CUSTOM_ELEMENT_NAME } from "../const";
import { XiaomiVacuumMapCardActionHandler } from "../action-handler-directive";
import { XiaomiVacuumMapCard } from "../xiaomi-vacuum-map-card";
import { Tile } from "../components/tile";

declare global {
    interface HTMLElementTagNameMap {
        [CARD_CUSTOM_ELEMENT_NAME]: XiaomiVacuumMapCard;
        [EDITOR_CUSTOM_ELEMENT_NAME]: LovelaceCardEditor;
        [ACTION_HANDLER_CUSTOM_ELEMENT_NAME]: XiaomiVacuumMapCardActionHandler;
        "hui-error-card": LovelaceCard;
        "better-xvmc-tile": Tile;
    }
}

export type RectangleType = [PointType, PointType, PointType, PointType];
export type ZoneType = [number, number, number, number];
export type ZoneWithRepeatsType = [number, number, number, number, number];
export type PointType = [number, number];
export type OutlineType = PointType[];
export type PointWithRepeatsType = [number, number, number];
export type PredefinedSelectionConfig = PredefinedZoneConfig | PredefinedPointConfig | RoomConfig;
export type TranslatableString = string | [string, string, string];
export type Language = string | undefined;
export type ReplacedKey = string | Record<string, unknown> | number | unknown[];
export type VariablesStorage = Record<string, ReplacedKey>;
export type KeyReplacer = (key: string) => ReplacedKey;
export type LovelaceDomEvent = CustomEvent<Record<string, never>>;
export type DropdownIconActionConfig = DropdownEntryIconActionConfig[];
export type ActionHandlerFunction = (_?: ActionHandlerEvent) => void;
export type ActionHandlerFunctionCreator = (_: ActionableObjectConfig) => ActionHandlerFunction;

export type EntityRegistryEntry = {
    entity_id: string;
    original_icon: string;
    icon?: string;
    unique_id: string;
    disabled_by?: string;
};

/**
 * How the card arranges the map and the controls below/beside it.
 *
 * `vertical` is the upstream arrangement and the default: map first, then modes, icons and tiles.
 * `horizontal` puts the map and the controls side by side, with the controls column scrolling
 * inside the card when it is taller than the map.
 */
export type CardLayout = "vertical" | "horizontal";

/**
 * The subset of Home Assistant's `LovelaceGridOptions` this card returns from `getGridOptions()`.
 *
 * HA's interface is declared in `home-assistant/frontend` at `src/panels/lovelace/types.ts`:
 * `columns?: number | "full"`, `rows?: number | "auto"`, `max_columns?`, `min_columns?`,
 * `min_rows?` and `max_rows?`. Sections divide a section into 12 columns, and `computeCardGridSize`
 * in `src/panels/lovelace/common/compute-card-grid-size.ts` defaults a missing `columns` to 12 and
 * a missing `rows` to `"auto"`, so an auto-height cell fits the card's content. The vertical layout
 * omits `rows` and the row clamps, keeping that default (issue #943 is fixed by the card filling
 * the cell it is given, not by requesting a numeric height). Only the horizontal layout asks for a
 * numeric default height; it deliberately has neither `max_rows` nor `min_rows`, so a user's
 * `grid_options` override can make the card as tall or as short as they need (HA merges the card's
 * values with `grid_options` before clamping, so any clamp the card returned would survive the
 * user's own choice).
 */
export interface CardGridOptions {
    columns?: number | "full";
    rows?: number | "auto";
    max_columns?: number;
    min_columns?: number;
    min_rows?: number;
    max_rows?: number;
}

export interface XiaomiVacuumMapCardConfig extends LovelaceCardConfig, CardPresetConfig {
    readonly title?: string;
    readonly layout?: CardLayout;
    readonly additional_presets?: CardPresetConfig[];
    readonly language?: Language;
    readonly debug?: boolean;
    readonly action_handler_id?: string;
    readonly persist_map_view?: boolean;
    readonly persist_map_lock?: boolean;
    readonly map_view_storage_key?: string;
    readonly map_view?: MapViewConfig;
}

/**
 * The view the card starts at when nothing is stored for it, and returns to on reset.
 *
 * Every field is optional. An omitted field keeps its neutral value — scale 1, no offset, the
 * preset's `map_rotation` — so `map_view: {scale: 2.5}` is a complete configuration. A field that
 * is present must be a finite number and `scale` must be inside the card's zoom range; anything
 * else is reported by the config validation instead of being applied.
 */
export interface MapViewConfig {
    readonly scale?: number;
    readonly x?: number;
    readonly y?: number;
    readonly rotation?: number;
}

export interface CardPresetConfig extends ConditionalObjectConfig {
    readonly preset_name?: string;
    readonly entity: string;
    readonly vacuum_platform?: string;
    readonly map_source: MapSourceConfig;
    readonly map_locked?: boolean;
    readonly two_finger_pan?: boolean;
    readonly map_rotation?: number;
    readonly map_rotation_gesture?: boolean;
    readonly calibration_source?: CalibrationSourceConfig;
    readonly icons?: IconActionConfig[];
    readonly append_icons?: boolean;
    readonly tiles?: TileConfig[];
    readonly append_tiles?: boolean;
    readonly map_modes?: MapModeConfig[];
    readonly activate?: ServiceCallSchemaConfig;
    readonly activate_on_switch?: boolean;
    readonly clean_selection_on_start?: boolean;
    readonly internal_variables?: VariablesStorage;
    /** Draws the robot's position and the path it drove; `true` reads the camera's `vacuum_position`. */
    readonly live_path?: boolean | LivePathConfig;
}

export interface LivePathConfig {
    /** The entity whose attribute holds the position; defaults to `map_source.camera`. */
    readonly entity?: string;
    /** The attribute holding `{x, y, a}` or `[x, y, a]` in vacuum coordinates; defaults to `vacuum_position`. */
    readonly attribute?: string;
}

export type RoomOutlinesMode = boolean | "selected" | "never";

export interface MapSourceConfig {
    readonly camera?: string;
    readonly image?: string;
    readonly crop?: MapCroppingConfig;
    readonly transparent_background?: boolean;
    /** False when the map image already names the rooms: the card then draws no room names. */
    readonly room_labels?: boolean;
    /**
     * Controls when room outlines are drawn: `true` (default) always draws them; `false` shows
     * them only on hover (with a hover-capable pointer), when selected / part of a run, or when
     * stale; `"selected"` hides idle and hover outlines (selected, running and stale rooms stay
     * outlined); `"never"` hides outlines even when selected or running (rooms stay tappable with
     * their selected fill and badged pill/icon, and stale rooms keep their red stale outline).
     */
    readonly room_outlines?: RoomOutlinesMode;
    /**
     * The map refresh control on the map. `true` (default) shows it when the camera is a map
     * extractor's with a "Force map update" button on its device (or, for an admin, a set-up control
     * while that button is disabled); `false` never shows it; `{entity}` shows it and presses that
     * `button` or `input_button` entity.
     */
    readonly refresh_button?: boolean | MapRefreshButtonConfig;
}

export interface MapRefreshButtonConfig {
    /** A `button` or `input_button` entity whose press makes the camera download a new map. */
    readonly entity: string;
}

export interface CalibrationSourceConfig {
    readonly camera?: boolean;
    readonly identity?: boolean;
    readonly platform?: string;
    readonly entity?: string;
    readonly attribute?: string;
    readonly calibration_points?: CalibrationPoint[];
}

export interface MapModeConfig {
    readonly template?: string;
    readonly name?: string;
    readonly icon?: string;
    readonly run_immediately?: boolean;
    readonly coordinates_rounding?: boolean;
    readonly id_type?: "number" | "string";
    readonly coordinates_to_meters_divider?: number;
    readonly selection_type?: string;
    readonly max_selections?: number;
    /**
     * ROOM modes: the platform cleans the rooms in the order they are sent, so the card numbers
     * them. Platform templates set it where the integration is known to follow the order.
     */
    readonly cleaning_order?: boolean;
    readonly repeats_type?: string;
    readonly max_repeats?: number;
    /** One service call, or a list of them sent in order (stopping at the first that fails). */
    readonly service_call_schema?: ServiceCallSchemaConfig | ServiceCallSchemaConfig[];
    /**
     * Set by platform templates and kept in an exported config: the schema to use on an older Home
     * Assistant, for an integration whose service changed its payload format. The first entry whose
     * `before_ha_version` is newer than the running Home Assistant wins. A user's own
     * `service_call_schema` replaces a template's legacy schemas; it only has legacy schemas of its own.
     */
    readonly legacy_service_call_schemas?: LegacyServiceCallSchemaConfig[];
    readonly predefined_selections?: PredefinedSelectionConfig[];
    /**
     * ROOM modes: a screen-pixel nudge for the label of each room id the mode draws, added to the
     * offset the card already gives that label. It moves only the label, for camera, detected, area
     * and configured rooms alike, without configuring the room (#126).
     */
    readonly room_label_offsets?: { readonly [roomId: string]: RoomLabelOffsetConfig };
    /**
     * ROOM modes: the name shown for each room id the mode draws, replacing the camera's, the area's
     * or the configured name. Only the displayed name changes, for camera, detected, area and
     * configured rooms alike (#133). `false` hides the room's name (the room stays drawn and
     * selectable, like a room without one). A blank entry is ignored, like an empty key.
     */
    readonly room_names?: { readonly [roomId: string]: string | number | false };
    readonly variables?: VariablesStorage;
}

export interface RoomLabelOffsetConfig {
    readonly offset_x?: number;
    readonly offset_y?: number;
    /**
     * `px` (the default): screen pixels added to the label's offset, the same size at any card width
     * and zoom. `map`: pixels of the map image, moving the point the label is anchored on, so the
     * nudge scales with the card width and zoom and turns with the map.
     */
    readonly unit?: "px" | "map";
}

export interface LegacyServiceCallSchemaConfig {
    readonly before_ha_version: string;
    readonly service_call_schema: ServiceCallSchemaConfig;
}

export interface PlatformTemplate {
    readonly map_modes: {
        readonly default_templates: string[];
        readonly templates: { [templateName: string]: MapModeConfig };
    };
    readonly tiles?: {
        readonly from_attributes?: TileFromAttributeTemplate[];
        readonly from_sensors?: TileFromSensorTemplate[];
    };
    readonly icons?: IconTemplate[];
    readonly calibration_points?: CalibrationPoint[];
    readonly internal_variables?: VariablesStorage;
}

export interface TileTemplate extends TileConfig {
    readonly translation_keys?: Array<string>;
    readonly duration_unit?: string;
}

export interface TileFromAttributeTemplate extends TileTemplate {
    readonly attribute: string;
    readonly icon: string;
}

export interface TileFromSensorTemplate extends TileTemplate {
    readonly unique_id_regex: string;
}

export interface IconTemplate extends Omit<IconActionConfig, "icon"> {
    readonly type: "single" | "menu";
}

export interface SingleIconTemplate extends IconTemplate {
    readonly type: "single";
    readonly icon: string;
    readonly unique_id_regex: string;
}

export interface MenuIconTemplate extends IconTemplate {
    readonly type: "menu";
    readonly menu_id: string;
    readonly icon?: string;
    readonly unique_id_regex: string;
    readonly current_value_attribute?: string;
    readonly available_values_attribute: string;
    readonly icon_mapping?: Record<string, string>;
    readonly value_translation_keys?: Record<string, string>;
}

export interface IconActionConfig extends ActionableObjectConfig, ConditionalObjectConfig {
    readonly type?: "menu" | "single";
    readonly icon_id?: string;
    readonly icon?: string;
    readonly tooltip?: string;
    readonly order?: number;
    readonly menu_id?: string;
    readonly replace_config?: boolean;
    readonly label?: string;
    readonly color_rules?: IconColorRuleConfig[];
    /** The CSS variables of its first matching colour rule, resolved by `IconsWrapper.preprocessIcons`. */
    readonly colorVariables?: ColorVariables;
}

export interface MenuIconActionConfig extends IconActionConfig {
    readonly type: "menu";
    readonly menu_id: string;
    readonly entity: string;
    readonly current_value_attribute?: string;
    readonly available_values_attribute: string;
    readonly icon_mapping?: Record<string, string>;
    readonly value_translation_keys?: Record<string, string>;
}

export interface DropdownEntryIconActionConfig extends IconActionConfig {
    readonly isSelected: boolean;
}

export interface TileConfig extends ActionableObjectConfig, ConditionalObjectConfig {
    readonly tile_id?: string;
    readonly label?: string;
    readonly tooltip?: string;
    readonly icon?: string;
    readonly icon_source?: string;
    readonly internal_variable?: string;
    readonly entity?: string;
    readonly attribute?: string;
    readonly unit?: string;
    readonly multiplier?: number;
    readonly precision?: number;
    readonly translations?: Record<string, string>;
    readonly replace_config?: boolean;
    readonly order?: number;
    readonly color_rules?: TileColorRuleConfig[];
}

/** One entry of `color_rules`: the first whose `conditions` are all met colours the control. */
export interface IconColorRuleConfig extends ConditionalObjectConfig {
    readonly color?: string;
    readonly background_color?: string;
}

export interface TileColorRuleConfig extends IconColorRuleConfig {
    readonly title_color?: string;
    readonly icon_color?: string;
    readonly value_color?: string;
}

/** CSS custom property name -> value, applied inline on a control. */
export type ColorVariables = Readonly<Record<string, string>>;

export interface ActionableObjectConfig {
    readonly tap_action?: ActionConfig;
    readonly hold_action?: ActionConfig;
    readonly double_tap_action?: ActionConfig;
    readonly variables?: VariablesStorage;
    readonly remove?: boolean;
}

export interface ConditionalObjectConfig {
    readonly conditions?: ConditionConfig[];
}

export interface ConditionConfig {
    readonly entity?: string;
    readonly internal_variable?: string;
    readonly attribute?: string;
    readonly value?: string;
    readonly value_not?: string;
    readonly above?: number;
    readonly below?: number;
}

export interface CalibrationPoint {
    readonly vacuum: Point;
    readonly map: Point;
}

export interface Point {
    readonly x: number;
    readonly y: number;
}

export interface PredefinedSelectionCommonConfig {
    readonly label?: LabelConfig;
    readonly icon?: IconConfig;
    readonly variables?: VariablesStorage;
    readonly default_state?: SelectionState;
    readonly state_entity?: string;
}

export interface PredefinedZoneConfig extends PredefinedSelectionCommonConfig {
    readonly zones: ZoneType[] | string;
}

export interface PredefinedPointConfig extends PredefinedSelectionCommonConfig {
    readonly position: PointType | string;
}

export interface RoomConfig extends PredefinedSelectionCommonConfig {
    readonly id: number | string;
    readonly outline?: OutlineType;
    readonly icon?: RoomIconConfig;
}

export interface LabelConfig {
    readonly text: string;
    readonly x: number;
    readonly y: number;
    readonly offset_x?: number;
    readonly offset_y?: number;
}

export interface IconConfig {
    readonly name: string;
    readonly x: number;
    readonly y: number;
}

/**
 * A room's icon. `pinned: true` draws it at its configured `x`/`y` even where the card places the
 * room itself (camera `rooms` metadata, colour detection, an area drawn from the area mapping), which
 * otherwise moves the icon to the room's centre (#136).
 */
export interface RoomIconConfig extends IconConfig {
    readonly pinned?: boolean;
}

export interface ServiceCallSchemaConfig {
    readonly service: string;
    readonly service_data?: Record<string, unknown>;
    readonly target?: Record<string, unknown>;
    readonly evaluate_data_as_template?: boolean;
}

export interface MapCroppingConfig {
    readonly top?: number;
    readonly bottom?: number;
    readonly left?: number;
    readonly right?: number;
}

export interface MapExtractorRoom {
    readonly x0: number | undefined;
    readonly y0: number | undefined;
    readonly x1: number | undefined;
    readonly y1: number | undefined;
    readonly outline: OutlineType | undefined;
    readonly name: string | undefined;
    readonly icon: string | undefined;
    readonly x: number | undefined;
    readonly y: number | undefined;
}

export interface RoomConfigRequestEventData {
    readonly entity?: string;
    readonly camera?: string;
    readonly requestId?: string;
}

export interface RoomConfigEventData {
    readonly modeIndex: number;
    readonly rooms: Array<RoomConfig>;
    // Identifies which card's entity this response belongs to. EVENT_ROOM_CONFIG_GET and
    // EVENT_ROOM_CONFIG are dispatched on `window` with no built-in scoping: with more than one
    // card mounted every card receives the broadcast request and every one replies. This field lets
    // the editor reject another card's answer. See _handleRoomsConfigGet/_handleRoomConfig.
    readonly entity: string | undefined;
    readonly camera?: string;
    // Echoes the request id from RoomConfigRequestEventData so only the editor that asked accepts
    // the response, even when two editors configure the same entity/camera.
    readonly requestId?: string;
}

export interface EntityConfig {
    entity: string;
    attribute?: string;
    unit?: string;
}

export enum ActionType {
    CLEANING_START = "cleaning.start",
    INTERNAL_VARIABLE_SET = "internal_variable.set",
    MAP_MODE_NEXT = "map_mode.next",
    MAP_MODE_PREVIOUS = "map_mode.previous",
    MAP_MODE_SET = "map_mode.set",
    MAP_VIEW_RESET = "map_view.reset",
    REPEATS_DECREMENT = "repeats.decrement",
    REPEATS_INCREMENT = "repeats.increment",
    REPEATS_SET = "repeats.set",
    SELECTION_CLEAR = "selection.clear",
}

export enum SelectionState {
    SELECTED = "selected",
    UNSELECTED = "unselected",
}
