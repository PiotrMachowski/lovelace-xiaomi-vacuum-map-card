# CSS variables

*Better Xiaomi Vacuum Map Card* keeps the upstream CSS variable names, so existing themes and
`card_mod` snippets keep working. The variables below can be set on the card:

```css
--map-card-primary-color
--map-card-primary-text-color
--map-card-secondary-color
--map-card-secondary-text-color
--map-card-tertiary-color
--map-card-tertiary-text-color
--map-card-disabled-text-color
--map-card-zoomer-background
--map-card-ripple-color
--map-card-big-radius
--map-card-small-radius
--map-card-predefined-point-icon-wrapper-size
--map-card-predefined-point-icon-size
--map-card-predefined-point-icon-color
--map-card-predefined-point-icon-color-selected
--map-card-predefined-point-icon-background-color
--map-card-predefined-point-icon-background-color-selected
--map-card-predefined-point-label-font-size
--map-card-manual-point-radius
--map-card-manual-point-line-color
--map-card-manual-point-fill-color
--map-card-manual-point-line-width
--map-card-manual-path-point-radius
--map-card-manual-path-point-line-color
--map-card-manual-path-point-fill-color
--map-card-manual-path-point-line-width
--map-card-manual-path-line-color
--map-card-manual-path-line-width
--map-card-live-path-color
--map-card-live-path-opacity
--map-card-live-path-width
--map-card-live-path-robot-color
--map-card-live-path-robot-outline-color
--map-card-predefined-rectangle-line-width
--map-card-predefined-rectangle-line-color
--map-card-predefined-rectangle-fill-color
--map-card-predefined-rectangle-line-color-selected
--map-card-predefined-rectangle-fill-color-selected
--map-card-predefined-rectangle-line-segment-line
--map-card-predefined-rectangle-line-segment-gap
--map-card-predefined-rectangle-icon-wrapper-size
--map-card-predefined-rectangle-icon-size
--map-card-predefined-rectangle-icon-color
--map-card-predefined-rectangle-icon-color-selected
--map-card-predefined-rectangle-icon-background-color
--map-card-predefined-rectangle-icon-background-color-selected
--map-card-predefined-rectangle-label-font-size
--map-card-manual-rectangle-line-width
--map-card-manual-rectangle-line-color
--map-card-manual-rectangle-fill-color
--map-card-manual-rectangle-line-color-selected
--map-card-manual-rectangle-fill-color-selected
--map-card-manual-rectangle-line-segment-line
--map-card-manual-rectangle-line-segment-gap
--map-card-manual-rectangle-halo-color
--map-card-manual-rectangle-halo-width
--map-card-manual-rectangle-delete-circle-radius
--map-card-manual-rectangle-delete-circle-line-color
--map-card-manual-rectangle-delete-circle-fill-color
--map-card-manual-rectangle-delete-circle-line-color-selected
--map-card-manual-rectangle-delete-circle-fill-color-selected
--map-card-manual-rectangle-delete-circle-line-width
--map-card-manual-rectangle-delete-icon-color
--map-card-manual-rectangle-delete-icon-color-selected
--map-card-manual-rectangle-resize-circle-radius
--map-card-manual-rectangle-resize-circle-line-color
--map-card-manual-rectangle-resize-circle-fill-color
--map-card-manual-rectangle-resize-circle-line-color-selected
--map-card-manual-rectangle-resize-circle-fill-color-selected
--map-card-manual-rectangle-resize-circle-line-width
--map-card-manual-rectangle-resize-icon-color
--map-card-manual-rectangle-resize-icon-color-selected
--map-card-room-outline-line-color
--map-card-room-outline-line-width
--map-card-room-outline-line-segment-line
--map-card-room-outline-line-segment-gap
--map-card-room-outline-fill-color
--map-card-room-outline-line-color-selected
--map-card-room-outline-fill-color-selected
--map-card-room-icon-wrapper-size
--map-card-room-icon-size
--map-card-room-icon-color
--map-card-room-icon-color-selected
--map-card-room-icon-background-color
--map-card-room-icon-background-color-selected
--map-card-room-label-font-size
--map-card-room-label-outline-color
--map-card-room-label-outline-width
--map-card-room-pill-background-color
--map-card-room-pill-text-color
--map-card-room-pill-badge-color
--map-card-room-pill-badge-text-color
--map-card-run-failure-color
--map-card-run-success-color
--map-card-toast-successful-icon-color
--map-card-toast-unsuccessful-icon-color
--map-card-transitions-duration
--map-card-tile-background-color
--map-card-tile-color
--map-card-tile-title-color
--map-card-tile-icon-color
--map-card-tile-value-color
--map-card-icon-color
--map-card-icon-background-color
```

A drawn zone is outlined and tinted in the theme's primary colour, over a halo in the card's background
colour (`--map-card-manual-rectangle-halo-*`) so it reads on white floor and on coloured rooms alike. Its
label is the same pill as the room names: the zone's number in the badge, its size as the text. Set
`--map-card-manual-rectangle-line-segment-gap` above `0px` for a dashed outline.

The run button turns `--map-card-run-success-color` (default: the theme's `--success-color`) with a
check when Home Assistant accepts a run. When a run is refused or fails, the button grows into a pill
that says why, on `--map-card-run-failure-color` (default: the theme's `--error-color`) with a cross,
and Home Assistant's reason is one tap away. "Select something on the map first" is a hint, so it
keeps the button's own colour. A failed icon, tile or preset action turns that control the failure
colour and says why beside it.

Icons, tiles, the preset's name and the map's taps show the same care while their service call is
out: past 300 ms an icon fills with the run button's colours (`--map-card-primary-color` under
`--map-card-primary-text-color`) under its spinner, a tile wears a ring and the preset's name a tint
of the primary colour (deepened so it stands out from the card), and an accepted call turns the
same fill, ring or tint to the success colour with a check for 2 s. The success colour is
`--map-card-run-success-color`, deepened when needed so the check stays readable. In the card editor, `--map-card-toast-successful-icon-color` and
`--map-card-toast-unsuccessful-icon-color` colour the icons of the results shown below its buttons.

Every map label is a pill coloured by the `--map-card-room-pill-*` variables; the
`*-label-font-size` variables set the size of each kind of label. The room label outline variables
now only outline the `!` marker of a stale room.

The map viewport (`--map-card-zoomer-background`) is transparent by default, so a map with
transparent or near-white areas blends into the card's own background. Set the variable to a color
when you want a visible frame around the map instead.

The `--map-card-room-pill-*` variables colour every label on the map; see
[Map labels](configuration.md#selected-room-label). The card keeps their text readable
whatever they are set to.

## Styling individual tiles and icons

Every tile and icon carries a stable attribute that names it, so a style can target one of them, for
example to colour the battery tile green while the vacuum charges. Use these attributes, not the
card's internal class names, which may change between versions.

| Attribute | On | Value |
|---|---|---|
| `data-tile-id` | a tile | its [`tile_id`](configuration.md#tile-list-entry-options) |
| `data-entity` | a tile | its `entity` |
| `data-icon-id` | an icon, and each entry of an icon menu | its [`icon_id`](configuration.md#icon-list-entry-options); a menu's entries get the menu's `icon_id`, `_` and the lower-cased value (`fan_speed_turbo`) |
| `data-menu-id` | an icon menu's button | its `menu_id` |

An attribute is left out when the tile or icon has no such id.

To find the ids, open the card in the dashboard editor and hover a tile or icon in the preview: its
tooltip shows its `tile_id`, `icon_id` or `menu_id`. Generated tiles and icons have ids too (the
generated battery tile is `battery_level`, the start icon `start_cleanup`).

Set these variables on one tile or icon, or on the whole card:

| Variable | Default | Colours |
|---|---|---|
| `--map-card-tile-background-color` | `--map-card-tertiary-color` | a tile's background |
| `--map-card-tile-color` | `--map-card-tertiary-text-color` | a tile's text and icon |
| `--map-card-tile-title-color` | the tile's colour | a tile's title |
| `--map-card-tile-icon-color` | the tile's colour | a tile's icon |
| `--map-card-tile-value-color` | the tile's colour | a tile's value |
| `--map-card-icon-color` | the icon bar's colour | an icon or a menu's button |
| `--map-card-icon-background-color` | transparent | an icon or a menu's button |

A control that is working, done or failed still shows its busy, success or failure colours over
these.

The card has no YAML option for this: use [card-mod](https://github.com/thomasloven/lovelace-card-mod),
a separate install, which also lets the style follow an entity with a template. A battery tile
that turns green while the vacuum charges:

```yaml
card_mod:
  style: |
    {% if state_attr('sensor.roomba_battery', 'charging') %}
    [data-tile-id="battery"] {
      --map-card-tile-icon-color: green;
      --map-card-tile-value-color: green;
    }
    {% endif %}
```

The same tile coloured by its level, red below 20 %:

```yaml
card_mod:
  style: |
    {% if states('sensor.roomba_battery') | int(100) < 20 %}
    [data-tile-id="battery"] {
      --map-card-tile-icon-color: var(--error-color);
      --map-card-tile-value-color: var(--error-color);
    }
    {% endif %}
```

A theme can set these variables too, but a theme applies them to every tile and icon on every
card, with no conditions.

A start icon on a red background:

```yaml
card_mod:
  style: |
    [data-icon-id="start_cleanup"] {
      --map-card-icon-background-color: var(--error-color);
      --map-card-icon-color: white;
    }
```
