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
