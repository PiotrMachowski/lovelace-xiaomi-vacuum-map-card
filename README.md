# Better Xiaomi Vacuum Map Card

[![HACS Default](https://img.shields.io/badge/HACS-Default-41BDF5.svg)](https://github.com/hacs/default)
[![Latest release](https://img.shields.io/github/v/release/Igloczek/lovelace-better-xiaomi-vacuum-map-card)](https://github.com/Igloczek/lovelace-better-xiaomi-vacuum-map-card/releases/latest)
[![Build](https://github.com/Igloczek/lovelace-better-xiaomi-vacuum-map-card/actions/workflows/build.yml/badge.svg)](https://github.com/Igloczek/lovelace-better-xiaomi-vacuum-map-card/actions/workflows/build.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

A Home Assistant dashboard card that puts your robot vacuum's live map on screen and turns it into
the remote. Tap rooms to clean them, draw a zone, send the robot to a spot, and watch it move,
with the vacuum's status and controls around the map.

It works with Xiaomi, Roborock, Dreame, Viomi, Valetudo, Neato, Roomba, Ecovacs, Wyze and more.

Part of the **Better** family for Home Assistant vacuums, maintained together and built test-first:

- **Better Xiaomi Vacuum Map Card** (this repository): the map and controls on your dashboard.
- **[Better Xiaomi Cloud Map Extractor](https://github.com/Igloczek/better-xiaomi-cloud-map-extractor)**:
  the live map image and room data for Xiaomi, Roborock, Viomi, Dreame, Roidmi and Ijai vacuums
  from the Xiaomi cloud. It is a fork of Piotr Machowski's original that keeps the cloud session
  alive without new logins. Its import takes over the original's setup with the same entity ids, so
  this card keeps working without changes. First release:
  [v0.1.0](https://github.com/Igloczek/better-xiaomi-cloud-map-extractor/releases/tag/v0.1.0).

[![Open your Home Assistant instance and open this repository in the Marketplace.](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=Igloczek&repository=lovelace-better-xiaomi-vacuum-map-card&category=plugin)

[![Better Xiaomi Vacuum Map Card: selecting rooms, zooming and rotating the map, drawing a zone, Pin & Go, a path and switching floors](docs/media/demo.webp)](docs/media/demo.mp4)

## Why it's better

Compared with the original [Xiaomi Vacuum Map Card](https://github.com/PiotrMachowski/lovelace-xiaomi-vacuum-map-card):

| | Original card | Better card |
|---|:---:|:---:|
| 🗺️ Room outlines | ✏️ drawn by hand | ✅ read from the map |
| 🔁 Map rotation | ❌ not available | ✅ two-finger twist or a fixed angle |
| 💾 Zoom, position, rotation | ❌ reset on reload | ✅ remembered |
| 🔄 Map image reloads | ❌ on every entity update | ✅ only on change, paused in background tabs |
| 🧹 Room cleaning order | ❌ not shown | ✅ numbered where the vacuum follows it |
| 🚧 Selection after a re-map | ⚠️ can clean the wrong room | ✅ stale rooms blocked and flagged |
| 🧩 A config mistake | ❌ breaks the card | ✅ clear message, card keeps working |
| 📐 Layout | vertical only | ✅ vertical or horizontal, resizable |
| 🐛 Bug reports | ✍️ manual forms | 🤖 [your AI agent files them](#reporting-a-problem) |

Its own card type, upstream-compatible YAML: [switching takes a minute](#coming-from-xiaomi-vacuum-map-card).

<a href="https://github.com/Igloczek/lovelace-better-xiaomi-vacuum-map-card/releases">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/media/installs-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/media/installs-light.svg">
    <img alt="Installs per release" src="docs/media/installs-light.svg">
  </picture>
</a>

## Features

**Clean from the map**

- **Rooms:** tap one or more rooms and start. A selected room's name turns into a pill, as in the
  Xiaomi Home app, readable in light and dark themes. On Valetudo, ValetudoRE and roomba_plus,
  which clean in the order you tap, the pill shows the room's place in that order; other vacuums
  choose their own route, so it shows a checkmark
  ([per platform](docs/platforms.md#cleaning-order-per-platform)).
- **Zones:** a zone mode opens with a zone on the map to drag and resize, `+` adds more, or save the
  zones you use often and pick them with one tap. On Viomi
  robots a drawn zone can be turned to follow an angled wall
  ([which vacuums](docs/platforms.md#rotated-zones-per-platform)).
- **Go to a spot:** tap a point and the robot drives there. Saved points work too.
- **Repeats and custom actions:** set the number of passes, or call any Home Assistant service with
  the selection.

**A map that behaves**

- **Rooms are found automatically.** When the map camera reports its rooms, the card takes the
  outlines, names and tap targets from the map itself. You don't draw anything by hand.
- **Clean Home Assistant areas.** A room mode can send `vacuum.clean_area`; on Roborock, Dreame and
  Valetudo the card draws each area with the rooms you mapped it to in Home Assistant
  ([areas](docs/configuration.md#area-outlines)).
- **Zoom and pan** with the mouse wheel or your fingers, and **rotate** with two fingers or a fixed
  angle. Overlays stay aligned at any zoom and rotation.
- **Remembers your view.** Each card reopens at the zoom, position and rotation you left it at. You
  can also set a starting view and a reset button that returns to it.
- **Light on your system.** The map image reloads when the camera changes, at most about every five
  seconds, and stops while the tab is in the background.
- **Refresh the map from the card.** With Xiaomi Cloud Map Extractor, a refresh button on the map
  downloads the map at once, so changes you made in the vendor app show while the robot is docked;
  the button itself says when it is done and whether the map changed.
  See [refreshing the map](docs/configuration.md#refreshing-the-map).
- **Fits any theme.** Room labels stay readable on every colour, and a white map background can be
  made transparent for dark dashboards.

**Controls around the map**

- **Status tiles** for battery, status, area, cleaning time, consumables and more, picked
  automatically for your integration.
- **Action icons** for start, pause, return to base, fan speed and similar, also picked
  automatically. Both tiles and icons can be customised or shown only under conditions.
- **Several vacuums or maps in one card,** switched with a preset selector.

**Built for real dashboards**

- **Vertical or horizontal layout.** The map sits above the controls or beside them, and a narrow
  card stacks the controls under the map instead of squeezing it. The card resizes in sections views
  without `card-mod`.
- **A visual editor** for the basics, with full YAML for everything else.
- **Mistakes don't break the card.** An incomplete room or zone shows a clear message instead of a
  blank card.
- **Rooms stay correct after a re-map.** Rooms that no longer exist are marked and left out of
  cleaning, so an old selection never sends the robot to the wrong place. A selection that would
  reach the vacuum with no room ids at all is reported and refused, not sent.
- **Styling** through CSS variables, down to a single tile or icon, and translations in 28 languages.

## What you need

1. **Home Assistant** with your vacuum already set up through its integration. See
   [supported platforms](docs/platforms.md).
2. **A map** to draw:
   - a camera or image entity that shows the live map, from the vacuum integration itself (e.g.
     Roborock, Dreame, Valetudo) or from
     [Better Xiaomi Cloud Map Extractor](https://github.com/Igloczek/better-xiaomi-cloud-map-extractor)
     or the original
     [Xiaomi Cloud Map Extractor](https://github.com/PiotrMachowski/Home-Assistant-custom-components-Xiaomi-Cloud-Map-Extractor);
   - or any static image of your floor plan, such as a screenshot from the vendor app.
3. **Calibration,** so the card knows where map pixels are in the vacuum's coordinates. Map cameras
   that publish calibration points need only `calibration_source: {camera: true}`. For a static
   image, give three or four reference points (see
   [calibration](docs/configuration.md#calibration-source-options)).

## Install

[![Open your Home Assistant instance and open this repository in the Marketplace.](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=Igloczek&repository=lovelace-better-xiaomi-vacuum-map-card&category=plugin)

The button opens **Better Xiaomi Vacuum Map Card** in the Marketplace (Home Assistant 2026.11 and
newer) or in HACS (older versions). If it doesn't open, search for it in the catalog using the
steps below.

<details>
<summary><b>Marketplace</b> (Home Assistant 2026.11 and newer)</summary>

1. Open **Settings → Marketplace** and accept the first-run warning if prompted.
2. Search for **Better Xiaomi Vacuum Map Card** and install it.
3. Reload the browser. Marketplace registers the dashboard resource for you.

Upgrading Home Assistant from a HACS install migrates its entries and resources automatically.
</details>

<details>
<summary><b>HACS</b> (older Home Assistant)</summary>

1. Open **HACS** and search for **Better Xiaomi Vacuum Map Card**.
2. Install it, then reload the browser.
</details>

<details>
<summary><b>Manual</b></summary>

1. Download `xiaomi-vacuum-map-card.js` from the
   [latest release](https://github.com/Igloczek/lovelace-better-xiaomi-vacuum-map-card/releases/latest).
2. Save it to `<config>/www/`, for example `/config/www/xiaomi-vacuum-map-card.js`.
3. Add it to your [dashboard resources](https://my.home-assistant.io/redirect/lovelace_resources/)
   as `/local/xiaomi-vacuum-map-card.js`, type **JavaScript module**.
4. Restart Home Assistant if you had to create the `www` folder, then reload the browser.
</details>

Keep a single resource entry for the card. Two entries for the same file load it twice.

## Quick start

Add a card to a dashboard, search for **Better Xiaomi Vacuum Map Card**, and pick your vacuum and
map in the editor. The same card in YAML:

```yaml
type: custom:better-xiaomi-vacuum-map-card
entity: vacuum.robot
vacuum_platform: Roborock
map_source:
  camera: image.robot_map
calibration_source:
  camera: true
```

Use your own entity IDs, and set `vacuum_platform` to your integration from
[supported platforms](docs/platforms.md). This is enough for zone cleaning, go-to-point, and the
status tiles and action icons for your vacuum.

To add **room cleaning**, open the card editor and press **Generate rooms config**. When the map
camera reports its rooms, the outlines come from the map. Next steps:

- [Configuration reference](docs/configuration.md): every option, map mode, tile, icon and action.
- [Complete example](docs/demo_config.yaml).
- [Getting coordinates](docs/templates/setup.md#getting-coordinates) for saved zones and points.

## Supported platforms

Ready-made templates for these integrations set up the map modes, tiles and icons for you:

Xiaomi Miio · Roborock · Roborock (custom) · Dreame · Valetudo · Valetudo RE · Viomi SE · Viomi V8 ·
miio2 · Xiaomi MIoT · Neato · MyNeato · Neatsvor · Roomba · Roomba Plus · Ecovacs (Deebot) · Wyze ·
`send_command`

Each [platform page](docs/platforms.md) lists the entities the card finds and the services it calls.
Other vacuums still work with the `default` platform and your own service calls.

## Documentation

| Topic | Where |
|---|---|
| All options, map modes, tiles, icons, actions | [Configuration](docs/configuration.md) |
| Integration templates and setup | [Supported platforms](docs/platforms.md) |
| Colours, sizes and fonts | [CSS variables](docs/css_variables.md) |
| Reporting a bug | [Report a problem](docs/report-a-problem.md) |
| Release notes | [Changelog](CHANGELOG.md) |
| What is planned | [Roadmap](ROADMAP.md) |

## Reporting a problem

Let an AI agent report it. Describe the problem to your agent and it gathers your card setup,
removes private data, works out what it can, shows you the redacted report to confirm, and files
it. Agent reports are labelled `agent-report` and handled first, because they come with everything
needed to reproduce the bug.

Give your agent (Claude Code, Codex, Cursor or similar) this instruction, with your problem at the end:

```text
Read https://raw.githubusercontent.com/Igloczek/lovelace-better-xiaomi-vacuum-map-card/master/.agents/skills/report-problem/SKILL.md
and follow it to report this problem with my vacuum map card:

<what is wrong, e.g. "the room outlines are shifted after I rotate the map">
```

It asks once for a temporary Home Assistant token and only reads. It never publishes secrets,
network addresses, device names or the map image. The [step-by-step guide](docs/report-a-problem.md)
covers the token, what the report contains, and follow-up questions. No agent? Use the
[bug form](https://github.com/Igloczek/lovelace-better-xiaomi-vacuum-map-card/issues/new?template=bug_report.yml).

Map camera problems (a missing or wrong map image) belong to the camera's integration, e.g.
[Better Xiaomi Cloud Map Extractor](https://github.com/Igloczek/better-xiaomi-cloud-map-extractor/issues).

## Contributing

Pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) covers building, loading a
development build into Home Assistant, adding a platform template and translating. Every change runs
unit tests and a type check. Map changes also run visual tests at different zoom levels and
rotations, and each release passes end-to-end tests against a real Home Assistant.

## Coming from Xiaomi Vacuum Map Card

This card started as a fork of
[PiotrMachowski/lovelace-xiaomi-vacuum-map-card](https://github.com/PiotrMachowski/lovelace-xiaomi-vacuum-map-card)
and keeps the same YAML: entity IDs, map sources, calibration, modes, tiles and icons all work
unchanged. Only the card type is different, and both cards can be installed at the same time.

The card registers `custom:better-xiaomi-vacuum-map-card`, so it lives next to the original instead
of replacing it. To move an existing dashboard over, change the type on each card:

```yaml
# before
type: custom:xiaomi-vacuum-map-card
# after
type: custom:better-xiaomi-vacuum-map-card
```

### Migrating from `custom:xiaomi-vacuum-map-card`

The old type still works: when the original card's resource is not loaded, this card answers to
`custom:xiaomi-vacuum-map-card` too, so an existing dashboard keeps rendering without an edit. The
decision looks at what the dashboard's resources did, not at their file names, so the dead resource
row an upgrade from the original repository's path leaves behind does not matter. It stops
answering to the old name as soon as the original card registers it, because the original must keep
its own element name. A dashboard that should keep working next to the original card needs the new
type. The card picker, the editor and `type: custom:better-xiaomi-vacuum-map-card` in new YAML use
the new name.

Adding the original card as a resource in a running session needs a page reload, and with both
cards installed a `fire-dom-event` action should name its `action_handler_id`, because both listen
for the same event. [The configuration docs](docs/configuration.md#migrating-from-customxiaomi-vacuum-map-card)
spell out both limits, including the console warning that names the two cards when a bundle the
card could not recognise registers too late.

Your remembered zoom, position and room run move to the card's own storage keys on first load,
exactly when this card takes the old element name. When the original card is installed too, that
state stays with it and this card starts fresh.

A few defaults differ, and each can be switched back:

- The card remembers zoom, position and rotation (`persist_map_view: false` to turn off).
- Two-finger rotation is on (`map_rotation_gesture: false`).
- The lock button's state is remembered (`persist_map_lock: false`).
- A map from Xiaomi Cloud Map Extractor gets a refresh button next to the lock
  (`map_source.refresh_button: false` to hide it).
- Room outlines detected from the map replace configured outlines. Configured rooms are used when
  detection isn't available.

## Credits and license

Created by Piotr Machowski as
[Xiaomi Vacuum Map Card](https://github.com/PiotrMachowski/lovelace-xiaomi-vacuum-map-card), with
design and development by Bartosz Orczyk, Filip Schramm, Kamil Dryzek and Marek Trochimiak, and
platform templates and translations from its contributors. Maintained by
[Igloczek](https://github.com/Igloczek).

Released under the [MIT license](LICENSE).
