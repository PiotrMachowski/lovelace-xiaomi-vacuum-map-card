# Agent guide

## North star and autonomy

This is a Home Assistant custom card, not a nuclear plant: in the worst case someone starts their vacuum from another app or rolls back a version. The maintainer does not know every feature, does not own every vacuum, and does not want to study every user request.

**Default to 99% automation.** Agents and the **Chief of staff** own decisions, implementation, pull request review, merging and releases on their own — without asking the maintainer — as long as a change:

1. **is not breaking** (existing YAML, dashboards, element names and workflows keep working unchanged),
2. **does not drastically change UX** for existing users (opt-in options or clear, non-disruptive refinements), and
3. **cannot make the overall experience or quality worse** (proven by red-first tests, full local checks, and Chromium + WebKit pixel proof for overlays; no brittle hacks or bloat).

Priorities, in order:

1. **Never break existing setups** (`FORK.md` compatibility promise).
2. **Real-browser reliability** (especially WebKit — Safari and the Home Assistant iOS/macOS apps).
3. **Low friction for users** (sensible defaults, clean opt-in options, no `card-mod` workarounds needed for common asks).
4. **Test-first, CI green** (every bug adds a red-first test and closes the gap in the suite).

## Chief of staff

A standing pinned thread titled `Chief of staff` owns day-to-day delivery for this repository, backed by a daily scheduled sweep (`Chief of staff (daily sweep)`). It reviews and merges open pull requests, decides on feature and follow-up proposals, launches and steers `Build #N` and other worker threads, follows up on pre-release beta feedback, has merged work published as a pre-release, delegates hotfixes and leaves stable releases to the weekly Friday release ("Releases ship weekly"), then checks their result, has `ROADMAP.md` kept current, and settles completed threads.

- **`Chief of staff` only orchestrates; it never does the work itself.** Every task runs in its own top-level thread, launched with `thread_launch` (a worktree from `origin/master`) or by a scheduled task, with a full brief: weekly runs, deep reviews, builds, workers, code, docs, releases (changelog, demo-video check, tag, release notes, asset check), GitHub comments, CI fixes, investigations, and edits to `AGENTS.md` or `ROADMAP.md`. Never start work as a `delegate_task` child of `Chief of staff`: stopping its thread kills its children. (A thread that changes the API still spawns its own council reviewer, under "API changes go through a council".) It keeps only: reading threads, pull requests, CI and issues; deciding; briefing and steering threads; reviewing hand-offs and a pull request's design and diff; merging a reviewed pull request whose checks have passed; settling threads; and talking to the maintainer and the sister `Chief of staff`.
- Triage and build threads hand ready pull requests, reporter beta confirmations and design calls to `Chief of staff` (`t3_thread_search` for `Chief of staff`), not to the maintainer.
- `Chief of staff` only escalates to the maintainer for the ~1% calls under "Who decides what ships". Routine merges, opt-in features and releases do not ask for approval.
- **Keep `master` CI green.** Check `master`'s CI after every push and every release, including `Validate HACS` once the release asset is uploaded (it fails while a release has no `xiaomi-vacuum-map-card.js`). A red check is never a harmless side effect: re-run it or delegate the fix at once.
- **Don't stall on a silent reporter.** When the likely cause of an open issue can be reproduced in the fixtures, start a build of the fix instead of waiting for user data; ask for data only for what cannot be reproduced locally.
- **Threads report to `Chief of staff` only when it matters; it follows them.** Each `Triage #N`, `Build #N`, worker and sweep thread messages `Chief of staff` (`t3_thread_send`) only when it finishes, is blocked or needs a decision, with its thread link, the issue or PR, and the result in a few lines. No "started" reports, milestone updates or acknowledgements; a daily sweep that found nothing to act on settles without messaging. `Chief of staff` keeps `t3_thread_wait` on the threads it launched so their end wakes it (no polling), and acts on what it sees: it steers drift from these rules, stops duplicated work, merges what is ready, revives a failed thread and settles a finished one. Before launching new work, it reads the current threads.
- **Keep token use and messaging low.** Every message, from any thread and from `Chief of staff` to the maintainer or the sister `Chief of staff`, is short and says only what the reader needs to act on.
- **Sync every maintainer instruction with the sister project.** The `Chief of staff` of Better Xiaomi Cloud Map Extractor (`Igloczek/better-xiaomi-cloud-map-extractor`) runs that project under the same rules. Whenever the maintainer gives either Chief of staff a new rule, correction or way of working, that Chief of staff sends it to the other in the same turn, unprompted (`t3_thread_send`): the instruction in his words, what changed (commit SHAs, scheduled-task changes) and what the other must do. The other adopts it and replies with its own commits. The maintainer never has to say "send this to the other one" or check that it arrived. Only project-specific instructions stay local. **Never reuse a cached or remembered thread ID for the sister `Chief of staff`**: threads can be migrated across fleet machines or replaced. Always locate the live, unsettled (`settled: false`) `Chief of staff` thread for the sister repository (`Igloczek/better-xiaomi-cloud-map-extractor` / `Igloczek/lovelace-better-xiaomi-vacuum-map-card`) across both the local environment and every reachable linked environment (`t3_environment_links` → `t3_project_list` + `t3_thread_list` with `settled: false` and `titleContains: "Chief of staff"`), and pass its `environmentId` and `threadId` to `t3_thread_send`. Never send to a settled thread.
- **Never wait on a PR you haven't looked at.** Before ending any turn, and before saying you are waiting for something, `Chief of staff` lists open pull requests (`gh pr list`) and reads the latest state of the threads it is waiting on. A ready PR is reviewed and merged in that turn, not left for a hand-off message that may never arrive.
- **Lead the communication.** Every message to a reporter, a build thread or the maintainer states the concrete result and the next step: what shipped (version, link), the exact config to try, test steps, and what to send back. "An agent has started working on it" is not a comment.
- **Settle and revive.** Every `Triage #N`, `Build #N`, worker or sweep thread settles itself (`t3_thread_organize`, `settle`) and removes its clean worktree once its work and hand-off are done. The daily sweep checks `master` CI and revives webhook triage threads whose run failed (for example on a quota limit), so no outside comment is dropped.

## GitHub comments

Agents post on GitHub through the maintainer's account, so readers must be able to tell them apart from the maintainer.

- **Mark every autonomous comment.** Any comment an agent posts on its own (triage, build, `Chief of staff`, beta notices, release updates, closing comments) starts with:

  ```markdown
  <!-- triage-agent -->
  > 🤖 **AI agent reply.** This is automated delivery, not the maintainer. They may check this issue later.
  ```

  (A triage run says `automated triage`.) A comment the maintainer approved word for word is theirs and needs no marker.
- **Every comment moves the issue forward.** No passive acknowledgements ("recorded, leaving open"). Ship what is confirmed right away, even if only one model or case is confirmed on a multi-model issue.
- **One status comment per issue or PR.** An issue or PR gets at most one agent status comment (beta, build, release or progress). Later updates edit that comment (`gh api -X PATCH repos/<owner>/<repo>/issues/comments/<id>`) instead of posting a new one; a new comment is posted only to answer a user's new question. Keep it to a few lines with the current state: what shipped (version and link), or the one current beta, how to install it, what to send back and that replying gets a fresh build. State what changed and why, never how it was decided.
- **Close shipped issues, never silently.** A pre-release does not close an issue: it stays open until its fix ships in a stable release. When a fix ships in a stable release, edit the status comment to name the version (with its link), what was verified, and that replying with a problem on that version reopens it, then close the issue as `completed`. Closing is a status update: don't post a separate closing comment.
- **Never merge or ship an external contributor's PR silently.** Always post a marked AI agent thank-you comment with its status, version, and release link.
- **Release notes are for users.** Write GitHub release notes in plain English under `### Added` / `### Fixed` about what changed for users, not internal jargon.

## Fork relationship

- This repository is Igloczek's fork of `PiotrMachowski/lovelace-xiaomi-vacuum-map-card`; upstream remains the base for general development.
- Keep the current differences from upstream and the upstream-sync instructions in [`FORK.md`](FORK.md). Read it before changing fork-specific behavior or syncing upstream. Every row under **Active differences** is a preservation criterion for an upstream import.
- Add every intentional fork-only feature or fix to `FORK.md`, including what it changes and why. When upstream absorbs it, prove equivalence with the tests and move the row to **Superseded differences** with the upstream commit.
- `FORK.md`, `ROADMAP.md`, `CHANGELOG.md` and `docs/` record what changed and why, never how it was decided (no reviewer models, council runs or rounds): that belongs in the pull request hand-off.
- [`ROADMAP.md`](ROADMAP.md) holds planned work and postponed items; [`CHANGELOG.md`](CHANGELOG.md) holds released changes. Do not keep a record of completed work in a standing document.
- For an upstream sync, follow [`.agents/skills/sync-upstream/SKILL.md`](.agents/skills/sync-upstream/SKILL.md). Its [fork-differences checklist](.agents/skills/sync-upstream/fork-differences.md) maps each active difference to the files that implement it and the test that proves it. Never delete a fork test, `FORK.md` row, a documentation anchor, or the sync skill to make an import pass.
- The issue tracker is triaged by the issue triage agent (`Igloczek/issue-triage-agent`, private): a T3 webhook task on the maintainer's Mac runs its procedure for each new issue or comment, one thread per issue. What it needs to know about this project is in [`.github/triage.md`](.github/triage.md), and this project's end-to-end cases are in `.github/triage-e2e/`. No workflow comments on or edits issues; `.github/workflows/triage-e2e-file.yml` only files `triage-test` issues for that project's end-to-end test.
- In a fresh clone, configure the original repository as `upstream` before attempting a sync; this checkout already has that remote configured.

## Project map

- This is a TypeScript/Lit custom card for Home Assistant. The card element is `src/xiaomi-vacuum-map-card.ts`: its state, Lit lifecycle, `render()` and the Home Assistant card API. Behaviour lives in `src/card/`, one module per area, as functions that take the card:
  - `presets.ts` presets, calibration, internal variables; `selection.ts` modes, the selection and the drawing context; `rooms.ts` camera room metadata, stale ids, colour detection and room taps; `active-run.ts` the started run on the map; `run.ts` the run button and service calls; `events.ts` window/editor events; `map-view.ts` zoom, pan, rotation and the stored map view; `map-refresh.ts` the camera snapshot URL and refresh timing; `render.ts` controls, warnings and toasts; `registry.ts` registry-change re-renders and the generated icon/tile refresh; `styles.ts` the card CSS.
- Add new behaviour to the module for its area, or a new module, not to the card class. Keep the card class to wiring. A card member that modules need is not `private`; tests reach a few internals through thin delegates on the class (`_getSelection`, `_restoreMapView`, `_rotateMap`, ...), keep those when you move code.
- Map models and geometry live in `src/model/`; configuration types are in `src/types/` and validation is in `src/config-validators.ts`. Empty YAML keys are normalised away in `src/config-normalization.ts` before anything reads the configuration; keep that pass in front of validation and rendering when adding a config field.
- Read `CONTRIBUTING.md` for platform-template and translation workflows. Update `docs/configuration.md` and `docs/platforms.md` when user-facing configuration or behavior changes; the README describes the card's current capabilities, install and usage.

## Feedback on the card

- Feedback about a card action is shown on the card, at the control that started it, never only in a Home Assistant toast. The window's snackbar is easy to miss on a tall dashboard or a phone.
- Every control changes state while it works and when it finishes, with the same care as the run button. A busy state says what is happening. The result says how it went: done, nothing changed, or the failure and its reason. It stays long enough to read, then the control returns to rest. Keep it accessible (labels, a live region, the keyboard) and respect reduced motion. Spinning an icon is not enough.
- Show the result as soon as the data allows, with no fixed waits. Decide from the service call's answer and the state already present. Measure where the time goes before adding a delay. A remaining timeout is a safety bound for a call that never answers, not a pause on the normal path.

## Map geometry

- Keep vacuum coordinates, calibrated map coordinates, source-image pixels, and CSS layout pixels distinct. Use `CoordinatesConverter` and the `MapObject` conversion helpers instead of mixing spaces.
- `realScale` converts source-image pixels to the canvas's untransformed layout size. `mapScale` is the pinch-zoom scale. The canvas and SVG overlays share the `#map-zoomer-content` transform.
- Use `calculateRealScale()` for the base image scale. `getBoundingClientRect()` includes CSS zoom and rotation and can apply a transform twice to overlays when an image reloads.
- `RoomColorDetector` returns image-pixel room outlines. Camera `rooms` metadata supplies room IDs and names; preserve configured room selections as a fallback when detection is unavailable.
- When changing map rendering, verify overlays and room hit-testing at multiple zoom levels and rotations.
- Verify every map overlay in **WebKit** as well as Chromium. WebKit is the engine of Safari and the Home Assistant iOS and macOS apps, and it paints HTML inside an SVG `foreignObject` away from its layout box when that HTML is positioned, transformed or filtered, while `getBoundingClientRect` still reports the right place. 1.5.0 shipped labels that every Chromium check passed and the Home Assistant app never showed. Put placement on the SVG element around the `foreignObject`, never on the HTML inside it, and prove an overlay by its pixels (`test/visual/paint.spec.ts`, the WebKit project of `npm run test:e2e`), not by its box. Keep rotation behavior in the shared map transform; add a manual rotation control only when the requested feature calls for one.

## Fixes are for every user

- Fix problems in the card, for every supported platform and vacuum. A report from one user's vacuum is a sample of a general bug: find the general cause and check the other platform templates and selection types for it.
- Never create or change scripts, automations, helpers, integrations or other configuration in a user's Home Assistant, including the maintainer's own instance, to make the card work. A workaround that lives in one installation fixes nothing for anyone else.
- A user's Home Assistant is for reproducing and verifying: read state, render templates, and drive the dashboard the way a user would. Installing a released card version to verify it is fine. Ask before changing the user's dashboard card configuration, and do not use it to work around a card bug.
- When a vacuum or integration cannot do what a feature needs (for example it ignores the room order), say so, and solve it in the card for all affected platforms or document the limitation; do not ship a per-installation workaround as the fix.

## Verification

`scripts/verify` is the one entrypoint for local checks, and the Build workflow runs the same command, so add a new CI check to the script, not to `build.yml`.

- `scripts/verify` (or `--full`): format check, documentation links, `npx tsc --noEmit`, `npm test` (all Vitest files, including the map-scale check) and `npm run build` (type-aware oxlint, bundle, version stamp), run in parallel; logs are printed only for a failing step. Add `--with-visual` for the Playwright visual suite (`--ignore-snapshots` on the host; `VERIFY_VISUAL_SNAPSHOTS=1` in the CI image) and `--with-e2e` for `npm run test:e2e:fresh`.
- `scripts/verify --changed`: format, lint, type check and `vitest run --changed origin/master` (`VERIFY_BASE` overrides the ref). Use it while iterating and run the full mode once on the final head.
- Vitest is the critical path (50–90 s of a full run on the shared VM, depending on its load; everything else finishes in under 10 s alongside it). `--changed` only saves time for leaf modules and says when no test file was affected; files tests read rather than import (fixtures, language and platform-template JSON) are listed in `forceRerunTriggers` in `vitest.config.ts` and re-run everything, so add a new runtime-read path there. It saves little for core code: anything the card element imports, which is most of `src/`, re-runs nearly every test file. The slowest file is `test/regressions/platform-defaults.test.ts` (about 30 s alone: it mounts every platform template four times).
- On Linux the script puts `TMPDIR` on `/dev/shm` and removes it on exit, and unsets `DISPLAY`.

## Local checks

- `scripts/verify` covers the unit and DOM tests (`npm test`, Vitest with a happy-dom harness); run `npm run test:e2e:fresh` (or `scripts/verify --with-e2e`) for the real-Home-Assistant suite (see `test/e2e/README.md`). The fresh runner resets the gitignored HA state, recreates the instance and runs the whole documented sequence; `npm run test:e2e` alone targets an already prepared instance and re-authenticates a stale saved token (or fails fast with the reset command). Give parallel worktrees their own `E2E_CONTAINER`, `E2E_HA_PORT` and `COMPOSE_PROJECT_NAME`; a custom port (or container) derives its own container and compose project, so scripts never touch another checkout's instance (see the isolation table in `test/e2e/README.md`).
- Leave no container running. `npm run test:e2e:fresh` tears its instance down unless you pass `--keep`; if you keep one, or start one by hand (`docker compose up`, the demo-video instance), stop it with `npm run e2e:down` or `docker compose ... down` as soon as you are done with it, pass or fail, and never hand work back or delete a worktree with its instance still up. Before handing back, run `npm run e2e:prune` to remove instances whose worktree is gone (it never touches a live worktree's). See "Leaving nothing running" in `test/e2e/README.md`.
- The individual steps behind `scripts/verify`, for running one alone: `npm run check:map-scale` (the zoom/rotation scale regression check, also part of `npm test`), `npm run check:docs` (documentation links), `npm run build` (oxlint and the Rolldown bundle) and `npx tsc --noEmit` (type check).
- Run `npm run format` (oxfmt) before committing; CI fails on unformatted files. Lit template contents are deliberately not formatted.
- Use `npm start` for the development bundle. `CONTRIBUTING.md` documents loading it into a Home Assistant instance.
- Run each check once per head. When a check has already passed locally on the exact commit (unit tests, build, the visual suite in the CI image, the real-HA e2e suite), merge without waiting for CI's copy of it, and say which local run it rests on. Wait only for checks that ran nowhere else; the HACS and manifest `validate` jobs take under a minute.
  - While iterating, run only the affected spec. Squash or rebase first, then run the full e2e and visual suites once, on the final tree.
  - A squash, rebase or docs-only edit that leaves `src/`, the tests and the built bundle unchanged keeps the earlier results: check `git diff --stat <tested>..HEAD -- src test` is empty and the bundle hash matches, cite the earlier run in the hand-off, and don't re-run the full suites.
  - When a known flaky test that is already being fixed fails, re-run that test alone, not the full suite, and name it in the hand-off.
- The visual suite needs the CI Docker image only to regenerate baselines (`test/visual/README.md`). On Apple Silicon that image is emulated and takes about five minutes a pass, so regenerate and prove stability in one container invocation, and run the cheap checks (`npm test`, `npx playwright test --ignore-snapshots`, a single spec on the host) first, so a wrong assertion fails in seconds instead of costing an emulated pass. When no baseline changes, the `visual` label's CI run (about two minutes) is enough on its own.

## Every bug improves the test suite

A bug that reached a user is also a bug in the test suite: the suite let it through. Fix both, so the
suite grows with every bug and the same class of problem cannot come back.

- **Red first.** Before fixing, write a test that reproduces the bug and fails on the current code. Prove it: run it against the unfixed code (or the last release) and see it fail, then fix and see it pass. A test that was never red proves nothing.
- **Find the gap, not only the case.** Ask why the suite missed it and close that gap for the whole class: a fixture too tidy to show it (three separated rectangles cannot show a label cut by a neighbour's border), a check that reads layout instead of pixels, one browser engine instead of Chromium and WebKit, a mock where the real Home Assistant behaves differently, a zoom, rotation or theme never tried. Extend the fixture, harness or helper so every later test gets the coverage too.
- **Test where the bug lives.** Logic in the Vitest DOM suite, rendering by its pixels in the visual suite in Chromium and WebKit, anything that depends on Home Assistant in the real-instance e2e suite. A bug that crossed levels gets a test at each.
- **Keep fixtures real.** New map tests use the realistic floor plan (`test/fixtures/apartment/`, camera `camera.apartment_map` in both the visual harness and the e2e instance): rooms sharing walls, irregular shapes, long and non-ASCII names, unnamed rooms, furniture and paths. When a user's map shows something the fixtures lack (a shape, a colour scheme, metadata, a platform's quirk), add it to the fixture's generator so it stays covered.
- **Report what testing turns up.** A realistic fixture finds problems beyond the one being fixed (labels of small neighbouring rooms overlapping each other). Fix them when they are in scope; otherwise name them to the maintainer instead of fixing them silently or leaving them unmentioned.
- **Never weaken the suite to pass.** Do not delete, loosen or skip a test to make a change pass; a test that needs updating keeps what it proved. A flaky test is a bug of its own.
- In the hand-off or report, name the test that was red before the fix and the gap in the suite it closes.

## API changes go through a council

The card's API is everything users write or depend on: configuration keys and their shapes, accepted values and special values, defaults, template variables, events, element names, service call schemas and the agent-report format. An API lives for years and cannot be taken back without breaking someone, so no API shape ships on one agent's judgement. No cheap, dirty, lazy or sloppy additions: an option bolted on beside a similar one, a magic value, one more top-level key where an existing structure should grow, or a shape that only fits the one issue that asked for it.

- **Any agent that adds or changes the API convenes a council before building it**, whether it is triage proposing a shape, a build thread, the sweep or `Chief of staff`. It spawns Gemini 4 Neon at medium (`delegate_task` with target `{providerInstanceId: "antigravity", model: "gemini-4-neon", options: {thought_level: "medium"}}`, role `"review"`) as an **adversarial reviewer**; do not use Fable for councils. Brief it with the problem, the user's request, the code and the existing options around it. Don't send your conclusion: the reviewer forms its own view first.
- **Debate it thoroughly.** The reviewer attacks the proposal: consistency with the existing options and upstream, how it composes with neighbouring options, edge cases, naming, discoverability, a future second or third request in the same area, migration and what a user would get wrong. Answer each objection or change the design, and send the revised design back to the same reviewer for another round. Stop only when the reviewer has no remaining objection that holds. When the two of you cannot agree, the question goes to the maintainer as a bucket 3 decision.
- **Nothing reaches users before the council.** Don't post an API shape on GitHub, start a build on it or merge it before the council has agreed. A pull request that adds or changes API names its council run (who reviewed it and the objections that changed the design) in the hand-off to `Chief of staff`. `Chief of staff` does not merge an API change without one, and reviews the shape itself, not only the tests.

## Who decides what ships

Agents drive this project end to end: they investigate, reproduce, decide option names and shapes, build, test, review, merge and release without waiting to be asked. Sort every change into one of these three buckets:

1. **Agents decide, merge and ship (~99% of work).** Bug fixes, additive opt-in configuration options, platform/template fixes, documentation, and non-disruptive UX refinements. Pick the cleanest design yourself, prove it with red-first tests and the checks in "Verification" and "Local checks" (`scripts/verify`, plus the e2e and visual suites where they apply) on the exact head (including Chromium + WebKit pixel proof for map overlays), and merge — directly for a clear bug, or via `Chief of staff` review for new options and refinements — without asking the maintainer, as long as the change is **not breaking**, does **not drastically change UX**, and **cannot make overall experience or quality worse**.
2. **Needs real-hardware confirmation first: pre-release.** Use this only when a change genuinely depends on a vacuum model, firmware or integration we cannot simulate or prove locally. Keep the pull request open, publish a `vX.Y+1.0-beta.N` pre-release (the next minor) from its head ("GitHub releases"), and ask the reporter's AI agent to test it. Once they confirm it works, `Chief of staff` merges it without asking the maintainer, and it ships in the next Friday release. Do **not** hold a locally proven, card-only opt-in option behind a beta or maintainer queue just because it adds a config key or UI polish.
3. **Escalate to the maintainer (~1% of work).** Build or propose it, then stop and ask the maintainer in chat (never on GitHub) **only** when a change:
   - is **breaking** (removes or renames config keys, drops compatibility, or changes defaults in a way that breaks existing dashboards),
   - **drastically changes UX** (a major visual/layout overhaul or changing how the card works for everyone), or
   - **risks degrading overall experience or quality** (high maintenance burden, questionable trade-offs, or changing the fork's compatibility promise or scope).

**What an escalation hand-off contains.** Keep it in the chat with the maintainer, never on GitHub: do not post hand-offs, screenshots or summaries as pull request or issue comments, and keep pull request descriptions short. GitHub comments are only for external contributors. Present it with the chat's built-in visualization tools (a rendered HTML page with before/after images side by side, or embedded images) so the maintainer can decide in a minute:

- The problem and the change in one short paragraph, written for a user, not as a diff summary.
- What it looks like (when visual): before and after screenshots, or a short recording for motion or interaction, in Chromium and WebKit, captured from the real-HA e2e instance (kept in the scratchpad).
- The risk or trade-off that triggered escalation, the alternatives considered, your recommendation, and what you would change if they say no.
- What is proven: the tests and checks that passed on the head, and anything not verified.

End with a single question the maintainer can answer yes or no, or by picking one option.

**Releases ship weekly.** Merging does not mean releasing; this card is for home use, and every stable release makes users install an update and restart Home Assistant.

- **A stable release ships only on Fridays**, from the scheduled task `Weekly release (Friday)` ("Weekly release (Friday)" under "GitHub releases"), or as a hotfix.
- **Hotfix ASAP** only for something absolutely urgent, breaking or critical for users: the card does not render, configuration is lost, a run cleans the wrong room, or a security problem. `Chief of staff` launches it in its own thread at once and it ships alone, without waiting for Friday. It is a patch when the release that just shipped caused it; otherwise it takes the next minor ("Release numbering").
- **Everything else** merges to `master` and goes out as a pre-release `vX.Y+1.0-beta.N` built from `master` (the next free `N`; several merges may share one beta). Each affected issue's single status comment is edited to give the beta, how to install it, and that it ships as a stable release next Friday (with the date). The issue stays open until the stable release ships.
- Bucket 2 betas of open pull requests, waiting for hardware confirmation, work as described under "GitHub releases".
- Only changes escalated under bucket 3 wait for maintainer approval before merging and releasing.

## GitHub releases

- `.github/workflows/release.yml` builds and uploads `xiaomi-vacuum-map-card.js` when a GitHub release is published. Check that workflow when changing release packaging.
- Run `gh` in the authorized local environment, outside the sandbox.
- The built-in browser (`preview_*` tools) is signed in to the maintainer's GitHub account. When the API refuses an action you are already allowed to take, or the action exists only in the web UI (re-requesting a review on `hacs/default`, a UI-only control), do it there yourself instead of asking the maintainer. The rules for GitHub comments still apply, and close the tab when you are done.
- A release that touches the UI in any way (anything the card shows or how it moves: layout, controls, colours, icons, wording, overlays, animations) ships a re-recorded README demo video. Before tagging, rebuild from the commit being released, re-record `docs/media/demo.mp4` and regenerate `docs/media/demo.webp` ([`scripts/demo-video/README.md`](scripts/demo-video/README.md)), check the frames, and commit both to master. `npm run check:demo-video` fails while `src/` has changed since the last release tag and the video has not; pass `-- --no-ui-change` only when no listed change is visible in the card, and say why in the release note/log. When in doubt, re-record.
- **Markdown-only edits (`*.md`) go straight to `master`.** Push pure markdown updates directly to `master` without opening a PR or running the test suite (`npm run check:docs` is enough when links changed).
- **Release numbering** (`vX.Y.Z` tags, in sequence from the last stable release, `gh release list --limit 1`). Read everything since the last stable tag (`git log <tag>..origin/master` and the `CHANGELOG.md` entries) before picking the number:
  - **Minor by default.** Every stable release bumps the minor version, `vX.Y+1.0`, whatever the batch contains: fixes, dependency updates, maintenance or features.
  - **Patch only for an urgent hotfix.** A patch, `vX.Y.Z+1`, only fixes something the release that just shipped broke for users: the card no longer renders, configuration is lost, a run cleans the wrong room, or another regression that release introduced. It contains only that hotfix. Any other hotfix (an older bug or a security problem) also ships alone, as the next minor. The Friday release is never a patch.
  - **Major only for breaking changes**, `vX+1.0.0`, and only with the maintainer's approval (bucket 3 under "Who decides what ships").
  - Open pre-releases never decide the stable version. A stable release may overtake a beta's number; the beta stays as it is, and a later fresh beta takes the next version's `-beta.N`. A beta uses the next minor version (`vX.Y+1.0-beta.N`); only a beta of a hotfix uses the next patch.
  - Every release hand-off states the bump (minor, patch hotfix or major) and why: for a patch, the regression it fixes and the release that introduced it.

  Upstream's legacy tags were deleted; never skip a version to dodge a stale tag — delete the stale tag instead. Check that the tag is free (`git ls-remote --tags origin vX.Y.Z`) before `gh release create`: on an existing tag it publishes that old commit and no release workflow run follows.
- **Delete stale pre-releases and their tags** (`gh release delete <tag> --yes --cleanup-tag`): betas whose changes are now in a stable release (every `master` beta once the Friday release ships), betas replaced by a newer beta, and betas of closed PRs. GitHub Releases keeps only stable releases and betas of open PRs still waiting for a tester. A stable release never deletes or rebuilds an open PR's beta: it stays as it is until a fresh build is requested or its PR ships. The Friday release does this cleanup; a newer beta deletes the one it replaces at once.
- A change we cannot verify ourselves (a vendor's robot or an integration we do not run) goes out as a pre-release first: keep the PR open, tag `vX.Y+1.0-beta.N` for the next minor version on the PR head (the next `N` that is free: parallel build threads share the numbering; push the tag first because `gh release create` rejects a branch commit as `--target`), publish it with `--prerelease` so the stable release stays Latest, and check the uploaded asset carries the change. Then ask the reporter on the issue to have their AI agent install it, test it and report back: a short prompt linking that comment, manual install and revert steps (edit the existing resource, never add a second copy), concrete test steps and what to report. Once confirmed, `Chief of staff` merges it without waiting for maintainer approval, and it ships in the next Friday release. A stable release does not rebuild an open pre-release PR: its beta stays as it is, and the agent edits the issue's status comment to say so and that the tester can reply to get a fresh build. A fresh beta (the PR rebased onto the latest stable, the next free `N`) is built only when a tester or the maintainer asks for one, so testers are not pushed to reinstall builds they did not request.

### Weekly release (Friday)

The scheduled task `Weekly release (Friday)` ships the week's stable release. Each Friday it:

1. **Takes stock:** `git log <last tag>..origin/master`, open pull requests, open betas, and running agent threads. A pull request that is ready is reviewed and merged first; one that is not waits for next week.
2. **Refactors and cleans up**, without breaking anything: the code merged that week and anything messy it touches. Tests cover each change; behaviour and the API never change.
3. **Updates dependencies** (`npm outdated`): safe bumps are applied. A major bump that breaks something is postponed and named in the report.
4. **Checks security:** `npm audit`, Dependabot alerts, and no secrets in the bundle or the repository.
5. **Runs the full test suite on the final head:** `scripts/verify --with-visual --with-e2e`, with the visual suite in the CI image and WebKit included.
6. **Checks the demo video** (`npm run check:demo-video`), re-recording it when the UI changed.
7. **Releases** under "Release numbering": minor by default, never a patch on Friday, major only with the maintainer's approval.
8. **Writes the `CHANGELOG.md` entry and the release notes.**
9. **Confirms** the uploaded `xiaomi-vacuum-map-card.js` asset and that `Validate HACS` and the rest of `master` CI pass.
10. **Closes the shipped issues** by editing their status comment ("Close shipped issues").
11. **Deletes stale pre-releases** ("Delete stale pre-releases"), keeping betas of open PRs still waiting for a tester.
12. **Reports to `Chief of staff`:** the version and link, what shipped, the refactoring, dependency and security results, anything postponed, and the betas kept.

When nothing has merged since the last release, it skips the release and reports that.
