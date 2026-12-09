# Changelog

## 1.21.0

### Added

- Single tiles and icons can be styled, for example a battery tile that turns green while the
  vacuum charges. Each tile and icon now has a stable attribute with its id (`data-tile-id`,
  `data-icon-id`, `data-menu-id`, `data-entity`) and new CSS variables set its colours
  (`--map-card-tile-*`, `--map-card-icon-*`). See
  [Styling individual tiles and icons](docs/css_variables.md#styling-individual-tiles-and-icons).
- Tiles and icons can change colour with an entity's state, without card-mod: `color_rules` picks
  colours by conditions, for example a battery tile that is green while charging and red below
  20 %. See [Colour rules](docs/configuration.md#colour-rules).
- Conditions can compare numbers with `above` and `below`, as in Home Assistant, for example to
  show a tile only while the battery is below 20 %.

### Fixed

- A condition with `value: false` or `value: 0` now matches; before, it was ignored and never met.
- Tiles without a configured icon show Home Assistant's default icon for their entity instead of an
  empty space.
- In the card editor's preview, hovering a tile or icon without an id no longer shows
  "tile_id: undefined" or "icon_id: undefined".

## 1.20.2

### Fixed

- Maps that paint rooms in pale pastel colours (such as roomba_v4) outline and select the right
  room again. Before, a tap could pick the wrong room or no room at all.
- A no-go zone drawn over a room's wall no longer cuts the room short: the room is outlined and
  selected by its whole floor, including the part under the zone.

## 1.20.1

### Fixed

- Rooms where the map shows the outside colour inside them (such as the area under a bed on
  roborock_custom_map) are outlined and selected by their real floor again.

## 1.20.0

### Added

- Icons, tiles, dropdown buttons, the preset name and map taps that run straight away now show
  that they are working. If Home Assistant takes longer than a moment, the control shows a
  spinner, and when the command is accepted it shows a check mark for two seconds.
- If Home Assistant has not answered after 15 seconds, a line under the control says so, for
  example "Start: still waiting for Home Assistant".
- If every device the control acts on is unavailable, it says so, for example "Vacuum
  unavailable, nothing changed", instead of seemingly doing nothing.
- In the card editor, "Copied!" and "Config set!" now show on the button you pressed instead of
  in a notification. If something goes wrong, the reason appears under the buttons, and when the
  browser blocks copying, the text is shown in a field so you can copy it by hand.

## 1.19.0

### Changed

- The card no longer sends messages to Home Assistant's notification at the bottom of the window,
  which was easy to miss on a tall dashboard or a phone. What came of an action now shows on the
  card, next to the control you tapped.
- When the run button cannot start, it grows into a pill that says why: a neutral "Select
  something on the map first" hint, or a red "Vacuum unavailable, nothing sent", "Selected rooms
  aren't on the map" or "Couldn't send". After "Couldn't send", tap the pill to read Home
  Assistant's reason. While a command is being sent, the button is labelled "Sending…" and a
  second tap is ignored.
- When an icon or tile action fails, the icon or tile turns red and a bubble beside it says what
  failed ("Couldn't run Start") and why.
- Map taps that run straight away, and preset activation, report how they went in a pill in the
  map's corner.
- When generating icons and tiles fails, the card shows a warning that stays until a generation
  succeeds.
- Messages never cover the map's controls, only one shows at a time, and they go away on Esc, a
  tap or scroll elsewhere, or a change of selection. Tapping a message, or the control it belongs
  to, shows the reason or closes it; it never repeats the action. Screen readers announce each
  message.

### Fixed

- Failures that were only reported in the window notification, such as a failed tile action or
  icon generation, are no longer missed.

## 1.18.3

### Fixed

- The map refresh control no longer looks broken. Instead of a spinning icon and a Home Assistant
  notification at the bottom of the window, the control itself grows into a pill that says
  "Refreshing map…", then how it went: "Map updated", "Already up to date", "No new map yet",
  "Refresh is taking long", or "Couldn't refresh the map". When it failed, tap the pill to see why.
  The result stays long enough to read, then the control returns to its round icon.
- "Already up to date" appears as soon as the map extractor answers, about a second sooner than
  before, and a quick download no longer keeps the control spinning for 20 seconds.
- A failed refresh is no longer missed when the map extractor's button becomes unavailable
  together with the map: the failure is still shown.
- The clearest feedback needs Better Xiaomi Cloud Map Extractor `v1.0.12` or later, which reports
  why a download failed. `v1.0.13` also notices an unchanged map faster.

## 1.18.2

### Fixed

- The map refresh control no longer spins for 30 seconds and stops without a word. It stops as
  soon as the map extractor has downloaded the map, and a short notification says how it went:
  the map was updated, it was already up to date, or it could not be refreshed. If the extractor
  does not answer within 20 seconds, the notification says the refresh is taking too long. The
  clearest feedback needs Better Xiaomi Cloud Map Extractor `v1.0.12` or later: it downloads on
  every press, and when a download fails the notification shows the extractor's reason.

## 1.18.1

### Fixed

- The map refresh control no longer asks you to enable the map extractor's "Force map update"
  button first. Administrators no longer see a dimmed set-up control: the refresh icon appears
  next to the lock whenever that button is there, and nothing is shown when it is not. Better
  Xiaomi Cloud Map Extractor `v1.0.11` and later enable the button by default and no longer hide
  it, also on existing installs.

## 1.18.0

### Added

- A refresh control on the map, next to the lock, for maps from Xiaomi Cloud Map Extractor or
  Better Xiaomi Cloud Map Extractor (#139). Map extractors skip downloads while the vacuum is
  docked, so a map you edited in the vendor app stayed old until the next run. The control presses
  the extractor's "Force map update" button and spins until the new map arrives. That button entity
  is disabled in Home Assistant by default: an admin sees a dimmed control that opens its settings
  so it can be enabled, and other users see no control until it is. `map_source.refresh_button:
  false` hides it, and `map_source.refresh_button: { entity: button.x }` presses another button or
  `input_button`. Pairs with Better Xiaomi Cloud Map Extractor v1.0.9.

## 1.17.1

### Fixed

- After you start cleaning a zone you drew, the map shows only that zone, as a plain outline with
  its size, and no longer puts a new editable zone with its controls next to it. The new zone comes
  back once the vacuum is done. While the vacuum is cleaning or returning, `+` does nothing, the same
  way room taps are blocked during a room run. Before the vacuum reports the start, or while it is
  paused, `+` replaces the zone that was sent.

## 1.17.0

### Added

- `icon.pinned: true` on a room in `predefined_selections` keeps the room's icon at the `x`/`y` you
  configured, even for rooms the card places itself from the map camera, the map colours or an
  area (#136). Before, the card always moved such an icon to the room's centre, where it could
  cover the dock or the robot. The room's name moves under the pinned icon, and
  `room_label_offsets` still applies. Without `pinned` nothing changes.

## 1.16.1

### Added

- `room_names` hides one room's name with `false` (#133), for example `"23": false`. The room stays
  selectable and shows like a room without a name.
- A number is accepted as a room name in `room_names`, and renaming a configured room that has no
  `label` now gives it one.

## 1.16.0

### Added

- `room_names` on a `ROOM` mode renames a room without configuring it (#133). It works for rooms
  from the map camera, rooms traced from the map colours, area rooms and configured rooms alike;
  only the displayed name changes. Useful when the map camera publishes placeholder names such as
  `房间1`.

### Fixed

- A room whose name is made only of invisible characters (such as a zero-width space) no longer
  shows an empty pill. It counts as a room without a name, like a blank one.

## 1.15.0

### Added

- `room_label_offsets` entries take an optional `unit: map` (#126). The offsets are then pixels of
  the map image instead of screen pixels, so a name nudged once stays in the same place on the map
  on a wide desktop card and a narrow phone card, at any zoom and rotation. Without `unit`, or with
  `unit: px`, offsets work exactly as before.

### Fixed

- Another card's `fire-dom-event` actions no longer make this card throw an error.
- The editor's copy buttons now work when Home Assistant is opened over plain `http`.
- The card no longer adds extra page-wide listeners each time a hold action reconnects.

## 1.14.0

### Fixed

- Room outlines on Valetudo maps now follow the real room shape (#77). The Valetudo map camera
  publishes each room as a rough convex outline, which on L-shaped or notched rooms crossed walls
  into the neighbouring rooms, so outlines overlapped and taps could select the wrong room. The
  card now traces those rooms from the map colours and uses the trace when it agrees with the
  published outline, keeping the published outline otherwise. Room names sit at the centre of the
  traced room. Other cameras that publish their own room outlines get the same correction; cameras
  that publish only room bounds are unchanged.

## 1.13.0

### Added

- `room_label_offsets` on a `ROOM` mode nudges any room's name pill by screen pixels (`offset_x`,
  `offset_y`) without configuring the room (#126). It works for camera-metadata, colour-detected,
  area-mapped and configured rooms alike, moves only the name pill (and its badge when selected),
  and leaves outlines, icons, tap targets and offered rooms unchanged.
- `map_source.room_outlines` now also accepts `"selected"` and `"never"` (#124): `"selected"` hides
  idle and hover outlines so rooms are outlined only when selected, part of a started run or stale;
  `"never"` hides room outlines even when selected or running while keeping rooms tappable, keeping
  the selected fill (`--map-card-room-outline-fill-color-selected`) and badged pill (or selected
  icon), and keeping the red stale outline on stale rooms. `true` (default) and `false` keep their
  existing behaviour.

## 1.12.0

### Added

- `map_source.room_outlines: false` hides the card's room outlines for a map image that already
  draws its walls (#124). A room is then outlined only while it is selected, part of a started run
  or stale, and, with a mouse or trackpad, while the pointer is over it. Rooms stay tappable, and the
  outlines keep their `--map-card-room-outline-*` colours. The default is unchanged.

## 1.11.0

### Added

- A `ROOM` mode that cleans Home Assistant areas (`vacuum.clean_area`) now draws each area with the
  outlines and names of the camera rooms Home Assistant maps it to, on core Roborock, Tasshack
  Dreame and Valetudo over MQTT (#120). A tap anywhere inside an area's rooms selects that area,
  multi-room areas draw all of their rooms, and a `vacuum.clean_area` mode without
  `predefined_selections` offers every mapped area on the current floor automatically. Re-mapping
  areas or switching floors updates the card without a reload, and selected areas that have no
  segments mapped are named in a warning before the run.

### Fixed

- Configured `ROOM` ids that are Home Assistant area ids (for `vacuum.clean_area`) are no longer
  marked stale against the camera's segment ids, so area modes clean as configured while deleted
  areas and renumbered segment ids are still reported (#120).
- A room marked only by its icon (no label, or `map_source.room_labels: false`) now keeps its icon
  when selected and during a started run, recoloured with `--map-card-room-icon-color-selected` and
  `--map-card-room-icon-background-color-selected`, instead of replacing the icon with a bare
  checkmark pill. When `cleaning_order` is on, the order number sits at the icon's corner. A room
  with no outline also keeps its icon clickable so it can be deselected by tapping it again.

## 1.10.0

### Fixed

- Room names on the map are no longer cut by the border of the room next door. A name that reaches
  across a wall now sits on top of every room's outline.
- After a run was refused (for example "No selection provided"), a run that goes through now takes
  that message back, instead of showing it next to the green check.

### Changed

- A drawn zone is easy to see on any floor: a solid outline and a light tint in your theme's primary
  colour, edged in the card's background colour, instead of a white dashed line on a white fill. Its
  label is the same pill as the room names, with the zone's number and its size. The old
  `--map-card-manual-rectangle-description-*` theme variables no longer apply.

## 1.9.0

### Changed

- The run button shows what happened right where you tapped: a spinner while the command is on its
  way, then a check (green) when Home Assistant accepted it or a cross (red) when it was refused or
  failed. The colours follow your theme and can be set with `--map-card-run-success-color` and
  `--map-card-run-failure-color`.
- The card's messages (why a run was refused, why it failed) now appear in Home Assistant's own
  notification on the screen instead of at the bottom of the card, where they were easy to miss. A
  failure stays longer and can be dismissed. An accepted run needs no message.

## 1.8.0

### Changed

- A zone mode opens with a zone already on the map, ready to drag, resize and run. Before, the map
  stayed empty until you found the `+` button. `+` still adds more zones, up to the mode's
  `max_selections`. A zone you delete stays deleted until you open the mode again, clear the
  selection or start a run.

## 1.7.0

### Added

- Turnable zones on Viomi robots. The new `vacuum_clean_zone_rotatable` mode draws zones with a
  rotate handle, so a zone can follow a wall at 45° or any other angle; it snaps to 45° steps on the
  way. The robot cleans the turned rectangle. It is available for `tykarol/ViomiVacuumV8`
  (`viomi_vacuum_v8.clean_area`), `KrzysztofHajdamowicz/miio2`, `marotoweb/viomi SE` and, for Viomi
  models, `al-one/Xiaomi MIoT`, which so far had no zone mode that works without your own
  `service_call_schema`. Other vacuums only clean boxes, so they keep the plain zone
  ([which vacuums](docs/platforms.md#rotated-zones-per-platform)).
- `selection_type: MANUAL_ROTATABLE_RECTANGLE` sends each zone as its four corners, for your own
  map modes.
- `service_call_schema` can be a list of calls. They are sent in order, and a call Home Assistant
  refuses stops the rest.

## 1.6.0

### Added

- `live_path: true` draws the robot and the path it drives during a run over the map, from the
  position the integration reports (`vacuum_position` on the map camera, as Tasshack/dreame-vacuum
  and the Xiaomi Cloud Map Extractor publish it). The path stays after docking, survives a page
  reload and starts again with the next run. It follows the map when the camera image shifts, and
  through zoom and rotation. `live_path.entity` and `live_path.attribute` read the position from
  another entity, which also puts the path on a static floorplan. Style it with the
  `--map-card-live-path-*` variables.

## 1.5.2

### Fixed

- Label names and badge numbers are centred on their letters instead of the font's line box, so
  they sit in the middle of the pill whatever the font's ascent and descent.

## 1.5.1

### Fixed

- Room, point and rectangle labels show again in Safari and in the Home Assistant iOS and macOS
  apps. 1.5.0 drew them away from the map there, so the map showed no labels at all.

## 1.5.0

### Changed

- Every label on the map now uses one style, the room pill. Unselected rooms, predefined points and
  predefined rectangles show the pill without a badge, and selecting adds the badge (the room's
  number in the cleaning order, or a checkmark). The plain white outlined text labels are gone.
- The `--map-card-room-label-color(-selected)` and
  `--map-card-predefined-{point,rectangle}-label-color(-selected)` variables are removed. Every
  label takes its colours from `--map-card-room-pill-*`, and the card keeps the text readable.

### Added

- `map_source.room_labels: false` hides the card's room names when the map image already shows
  them (some integrations draw names into the map). A selected room keeps its badge.

## 1.4.3

### Fixed

- Switching to another preset no longer brings back a room selection that was on hold while the
  previous preset's camera had no room list. Floors often reuse room ids, so the card could show a
  room on the new floor as selected, and Start would have cleaned it, before the new preset finished
  loading.
- The editor's vacuum, platform and camera pickers fall back to plain dropdowns when Home
  Assistant's `ha-select` element is missing, instead of showing empty boxes, and switch to
  `ha-select` as soon as it loads.
- Two layout examples in the configuration docs now use `custom:better-xiaomi-vacuum-map-card`.

## 1.4.2

### Fixed

- Start on a vacuum that is unavailable (offline, or a dead battery after a failed dock) no longer
  reports success and shows a run that never started. Nothing is sent, the card says the vacuum is
  unavailable, and the selection stays for when it is back.

## 1.4.1

### Fixed

- The warning that lists stale room ids wraps instead of cutting off after the first id, so every
  id reads in a narrow card.
- A stale room's `!` marker stays visible next to a selected room's pill, never under it or over
  its name, and stays inside its room at every zoom and rotation. It follows the label font size,
  in any unit, as soon as the theme changes it.

## 1.4.0

### Changed

- The card has its own type, `custom:better-xiaomi-vacuum-map-card`, so it can be installed next to
  the original Xiaomi Vacuum Map Card. Existing `custom:xiaomi-vacuum-map-card` dashboards keep
  working while the original card is not installed, and the remembered map view and room run carry
  over. New cards from the card picker and the editor use the new type. See
  [Migrating from `custom:xiaomi-vacuum-map-card`](docs/configuration.md#migrating-from-customxiaomi-vacuum-map-card).
- The README's Marketplace button opens the repository in the right category; the old link was
  refused by Home Assistant.

### Fixed

- Two touching rooms that share a fill colour and interlock (two L-shaped rooms around a hallway)
  keep their own floor, including a piece a cleaning path cuts off, so a tap selects the room you
  tapped. Maps where this already worked are unchanged.

## 1.3.0

### Changed

- `layout: horizontal` stacks the controls under the map when the card is narrower than 400 px
  (the narrowest sections-view column, a phone, a sidebar), instead of squeezing the map to a
  thumbnail beside a clipped controls column. The switch follows the card's own width, not the
  window's. See [Layout](docs/configuration.md#layout).
- In a sections view the card takes exactly the height you give it with the resize handle or
  `grid_options`; it no longer forces at least three rows. A side-by-side card in a taller cell
  gives the extra height to the controls instead of leaving it empty. See
  [Resizing the card in a sections view](docs/configuration.md#resizing-the-card-in-a-sections-view).

### Fixed

- An empty key in the card YAML (`icons:`, `id:`, `map:` with nothing after it) no longer crashes
  the card; it counts as not set, and a required field left empty is reported by name.
- `map_view.reset` sent to a card in a hidden dashboard view no longer stores a view stuck in the
  map's top-left corner; the reset is applied when the card is shown.
- A room selection whose rooms have all left the camera map (after a re-map) is named in a warning
  and Start refuses to send an empty room list. Picking a room that is on the map clears it, and a
  room that comes back in the next camera update returns to the selection. A selection never
  carries over to a different camera. See [Selection lifetime](docs/configuration.md#selection-lifetime).
- Renaming an entity, device, area or floor, or changing an entity's icon in Home Assistant, updates
  the card's tiles and icons without a page reload.
- Tile generation no longer fails for a vacuum whose registry entries include an entity without an
  icon.

## 1.2.3

### Fixed

- In the Home Assistant Mac app (WebKit), deselecting a room whose pill reached over other rooms
  left the part of the pill over those rooms on screen. The pill's drawing box now covers the map,
  so removing it repaints all of it.

## 1.2.2

### Changed

- A selected room's pill sits exactly where the room's label was, centred on it, instead of above
  it like a tooltip, and it no longer has a pointer at the bottom. See
  [Selected room label](docs/configuration.md#selected-room-label).

## 1.2.1

### Fixed

- On a card with one preset per floor, a started room run is shown and locks the rooms only on the
  floor it was started on. Other floors' rooms could not be selected while the vacuum was cleaning,
  and where they shared the run's room ids (multi-floor Xiaomi, Roborock and Dreame maps do) they
  showed the run's pills. See [Selected room label](docs/configuration.md#selected-room-label).

## 1.2.0

### Changed

- A selected room's name turns into a pill, as in the Xiaomi Home app: a round badge next to the
  room name, with a small pointer at the room. The badge shows the room's place in the cleaning
  order where the platform follows it, and a checkmark elsewhere. Rooms of a started run keep their
  pills; a room with an icon shows the pill instead of the icon while selected. The pill follows
  the theme (light in a light theme, dark in a dark one), stays readable on every room colour, and
  its colours can be changed with the `--map-card-room-pill-*` CSS variables; whatever they are set
  to, the name and the badge glyph stay at 4.5:1 contrast or better. See
  [Selected room label](docs/configuration.md#selected-room-label).

### Fixed

- With the map locked, a press that slid off the card and was released there made the card drop the
  next room tap as if it ended a drag.

## 1.1.0

### Added

- A card added from the card picker uses the vacuum's own integration as its platform (Xiaomi Miio,
  Roborock core, Dreame, Xiaomi MIoT, Neato, Roomba, Deebot) and the map of the vacuum's own device,
  instead of always Xiaomi Miio and the first calibrated camera in the instance.
- Without `map_modes`, a camera that publishes `rooms` adds the platform's room mode to the
  defaults, so rooms can be cleaned without generating a config. Platforms whose room template
  needs hand-written variables or takes room names keep their defaults. A camera that is briefly
  unavailable keeps the mode and the selection.

### Changed

- Rooms are numbered only where the integration makes the vacuum clean them in the order they
  are sent: Valetudo, ValetudoRE (segments) and roomba_plus. On every other platform, including
  Xiaomi Miio, Roborock, Dreame and Viomi, and in modes with their own service call, the vacuum
  chooses its own route, so the selected rooms are highlighted without numbers. Set
  `cleaning_order: true` on a ROOM map mode to show the numbers anyway (it does not change the
  order the vacuum cleans in), or `false` to hide them. See
  [cleaning order per platform](docs/platforms.md#cleaning-order-per-platform).
- A run is no longer locked while the vacuum is paused or `unavailable`; a tap starts a new
  selection.
- `id_type: string` now sends room ids as strings; it had no effect before. A mode that sets it while
  its integration needs numbers now sends `"13"` instead of `13`: remove `id_type` or set it to
  `number`.

### Fixed

- A zoomed map keeps showing the same place when the card changes width: after a window resize,
  a phone rotation or a sections-view column change, and when a remembered view is reopened at
  another width. Before, the saved position was in screen pixels and could leave mostly empty
  space in view.
- A camera that updates faster than its map image downloads (a slow mobile connection, a chatty
  camera) no longer keeps the map from drawing: the card lets the current image finish loading,
  for at most five seconds, then fetches the newest one.
- A card that renders while Home Assistant has it detached keeps its map image instead of
  switching to the "disconnected" placeholder.
- A selection stays as the user made it: rooms, zones, points and drawn shapes, with their order
  and numbers, survive the card rebuilding them. An item drops out only when it disappears from the
  map or the configuration, and the rest keep their order.
  - A room, zone or point with a `state_entity` that changes outside the card no longer clears the
    rest of the selection or re-selects a `default_state` item the user deselected. It now joins
    the selection at the end when its entity turns on, and leaves when it turns off.
  - Zones and points read from an entity (`zones: sensor.x.attributes.zones`) follow that entity
    instead of staying as they were when the mode opened.
  - A room the camera stops reporting leaves the selection and its badge even when the map colours
    cannot be read, and a new room appears.
  - Setting the card configuration again (editor preview, dashboard re-render) keeps the current
    preset, mode and selection instead of returning to the first preset and mode with nothing
    selected. A `default_state` the editor newly sets still applies.
  - A camera or zone/point entity that is briefly unavailable (a Home Assistant restart) does not
    clear the selection: its items come back in their place when it returns.
  - `max_selections` holds when a `state_entity` item turns on outside the card or the limit is
    lowered: the items selected first are kept.
  - After a run clears the selection, the map shows it cleared right away.
- Invalid YAML (a scalar where a list belongs, a `null` list item, an unknown or numeric
  `selection_type`) shows a message naming the field instead of breaking the card. An empty key
  still counts as absent.
- A card that once had an old-style or invalid configuration renders again once the configuration
  is fixed, without reloading the page.
- A tile no longer shows `unavailable h`, `undefined h` or `NaN h`: a value that is not a number is
  shown as Home Assistant shows the state, without the unit. Numbers follow the user's number
  format (`1,5 h`).
- Duration tiles of Xiaomi Miio, humbertogontijo Roborock, Hypfer Valetudo, Deebot and Neatsvor
  convert from the unit the sensor reports, so a changed display unit no longer shows wrong hours.
- Deebot's total cleaning time tile is no longer dropped behind the cleaning time tile.
- A tile whose `icon_source` entity, or an icon whose condition entity, was removed no longer
  breaks the card.
- Room metadata with a broken entry, numeric strings, an empty name or a list instead of a mapping
  no longer breaks the map or uses list positions as room ids.
- The editor opens on frontends without card helpers, and clearing the camera field no longer
  throws.
- A templated service call (`evaluate_data_as_template`) works again with a selection inside a quoted
  Jinja string, such as `'[[selection]]' | from_json`. The Roomba room mode and the Valetudo RE saved
  zone mode failed with a template syntax error since 1.0.2.
- A service call that Home Assistant rejects keeps the selection and shows the error once (Home
  Assistant's own notification is turned off for the card's calls, and its translated message is
  shown). Before, the selection was cleared before Home Assistant answered.
- A second tap while a run is still being sent shows "Already sending" instead of sending the run
  twice, also for templated modes that wait for Home Assistant to render.
- Preset activation, the switch behind a selection's `state_entity`, and icon and tile service
  actions show an error when Home Assistant rejects them, instead of failing silently.
- Icon and tile actions written as `perform-action` (Home Assistant's current format) are performed;
  only `call-service` worked before.
- Valetudo's predefined go-to point sends its coordinates as numbers; Valetudo rejected the strings.
- The Deebot templates send room ids and zone coordinates in the format the running Home Assistant
  expects: lists from 2026.3 (where a `"13,14"` string was split into single characters, so room and
  zone cleaning did nothing), comma-separated strings before.
- The `send_command` room mode sends room ids read from the camera as numbers.
- The setup platforms' run button creates a notification with the coordinates; Home Assistant
  rejected the call before.
- `[[point_x]]` and `[[point_y]]` are filled for a point mode with `INTERNAL` repeats.
- Rooms that share a fill colour are all detected. Valetudo and Dreame colour rooms from a
  four-colour palette, and Xiaomi Cloud Map Extractor's default palette repeats colours, so only
  one room per colour was drawn and selectable from the map before. A room never extends into
  another room's area, so a narrow room or a closet next to a same-coloured room keeps its own
  taps.
- Tapping the robot, the charger, a room icon or name, furniture or a no-go zone drawn over a room
  selects that room, including the robot on a doorway between two rooms and the docked robot at
  a wall. Taps on the map's background still select nothing.
- The room name and order badge of an L- or U-shaped room are drawn on the room, not on the
  neighbouring room or the space inside its bend.
- A room the map colours did not reveal no longer takes taps meant for a detected room its outline
  overlaps, and a detected room no longer takes taps meant for it.
- While the vacuum cleans, a newer map snapshot of the same rooms reuses the room detection
  instead of tracing every room again.
- A room whose metadata outline is broken but whose bounds are usable keeps its bounds, a
  configured room whose metadata entry is unusable keeps its configured outline instead of
  vanishing, and room colour detection reads the metadata the same way as the rest of the card
  (numeric text, lists keyed by room id).
- The run shows the rooms that were sent, even if a room was tapped while Home Assistant was still
  answering the call.
- `unavailable` or `unknown` from a polling integration no longer ends a run mid-clean.
- Only `cleaning` reported after **Start** counts as the start of a run. The previous job's
  `cleaning` or `returning`, still shown by a lagging integration, or an update that only changes
  an attribute, no longer locks the rooms or lets a lagging `docked` end the run before the vacuum
  begins.
- A run that never starts ends after three minutes even when Home Assistant sends no further
  update, also after a reload.
- Several cards or tabs showing the same vacuum show the same run, and a card no longer deletes a
  run another card started.
- A run is shown only in the ROOM mode it was started from.
- While a start is pending, the icons treat the vacuum as cleaning, so the play icon does not offer
  a full clean during the ~30 s a polling integration needs to report the start; a new `docked` or
  `error` report shows the real state again at once.

### Documentation

- `id_type` and Jinja templates in `service_call_schema` are documented, and the Deebot page names the
  service it calls.

## 1.0.7

### Fixed

- Rooms are no longer locked after the vacuum has returned to the dock: a run ends as soon as the
  vacuum is docked, idle or in error. Before the vacuum reports that it started, a tap on a room
  starts a new selection instead of being refused.
- Dragging, pinching or rotating the map no longer selects the room under the pointer.

### Documentation

- Removed the one-room-at-a-time script recipe. A per-installation script is not a fix; the docs
  state that some vacuums (Viomi V8) ignore the room order instead.

## 1.0.6

### Fixed

- Tapping a cleaning path, or a small marker drawn over a room, selects that room. A path that
  crossed a room no longer shrinks the room's highlight to one side of it: gaps up to 8 px that
  the map draws over a room's colour are treated as part of the room.

## 1.0.5

### Fixed

- A run that docks between rooms keeps its order and lock: the run ends only once the vacuum has
  stayed out of `cleaning`, `paused` and `returning` for 90 seconds, and the card ends it on time
  even without a further state change.

### Documentation

- The one-room-at-a-time script waits until the vacuum has docked before sending the next room
  (the Viomi V8 ignores a room command while heading home) and resends a room that does not start.

## 1.0.4

### Changed

- During a run the rooms keep exactly the look they had when selected; the separate dashed style is
  gone.

### Fixed

- Rooms cannot be tapped while a run is in progress, so the cleaning order on the map cannot change
  until the vacuum is done.

## 1.0.3

### Fixed

- The cleaning order stays on the map after **Start**: the rooms of the run keep their numbers,
  with a dashed outline, until the vacuum is done. A reload keeps them.

### Documentation

- How to clean rooms in a fixed order on vacuums that plan their own route (Viomi V8): a script
  that sends one room at a time, started from the card.

## 1.0.2

### Added

- Agent problem reports: a user's AI agent collects, redacts and files a card problem with the
  [report-problem skill](.agents/skills/report-problem/SKILL.md); valid reports are labelled
  `agent-report`, and leaked tokens are removed from issues and comments automatically. See
  [Report a problem](docs/report-a-problem.md).

### Fixed

- Selected rooms keep the order they were clicked in when the live map refreshes, instead of
  falling back to room-id order.
- A ROOM mode with `evaluate_data_as_template` runs again with room ids from the camera metadata;
  a template error now shows a failure message instead of the run button doing nothing.

## 1.0.1

### Fixed

- The map viewport is transparent instead of Home Assistant's secondary grey, so a map with
  transparent or near-white areas blends into the card in light and dark themes. Set
  `--map-card-zoomer-background` to keep a visible frame.

## 1.0.0

First release of this fork under its own name and version line, based on upstream `v2.4.2`.

### Added

- Cleaning-order badges on selected rooms.
- `map_view` default view with a reset control and the `map_view.reset` action.
- `layout: horizontal` and sections-view grid sizing.
- Automatic room mapping from camera metadata and map colours.
- Persisted map view and rotation, with two-finger rotation.
- Transparent near-white map pixels and high-contrast room labels.

### Changed

- The camera snapshot reloads on a camera change or about once per five seconds instead of on every
  entity update, and stops while the tab is hidden.
- One scoped entity-registry lookup per vacuum, cached per device, replaces downloading the whole
  registry.
- Tile translations match regardless of case; labels, sensor durations and the return-to-base icon
  follow Home Assistant.
- Incomplete configurations and invalid dynamic selections produce validation messages instead of
  exceptions.
- The editor no longer mutates Home Assistant's frozen configuration, scopes room requests to the
  card being edited, and keeps a single rooms mode across repeated generation.
- Rooms removed by a re-map are marked, warned about and excluded from service calls.
- Editor controls follow the frontend: `ha-input` with an `ha-textfield` fallback, and labelled
  switches when `ha-formfield` is absent.

### Fixed

- Zoom and rotation are applied once to the image and its overlays, so room outlines stay aligned.
- A long mode name in the horizontal layout ellipsizes inside the controls column instead of being
  clipped without an ellipsis.
