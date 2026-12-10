# Issue triage

This repository is triaged by the issue triage agent (`Igloczek/issue-triage-agent`, private).
Its procedure applies; this file adds what is specific to Better Xiaomi Vacuum Map Card.

- **Maintainer:** `Igloczek`
- **Docs:** `README.md`, `docs/configuration.md`, `docs/platforms.md` and `docs/templates/`,
  `docs/report-a-problem.md`; released changes in `CHANGELOG.md`, fork-only behaviour in `FORK.md`.
- **Roadmap:** `ROADMAP.md`
- **Releases:** `gh release list` (a version a user names may not exist).

## Reproducing

A run may use the unit tests (`npm test`), the visual harness, and the real-Home-Assistant e2e
instance (`test/e2e/README.md`): give the instance its own port and container, and stop it when
done. It never touches the maintainer's own Home Assistant. A fix thread follows `AGENTS.md`.

## Building, shipping, and Chief of staff

This repository is run ~99% autonomously (see `AGENTS.md`). Triage decides sensible config names,
option shapes and opt-in enhancements itself instead of bouncing routine design questions to the
maintainer.

- **API shapes go through a council first:** before proposing a new or changed option, value or
  event on GitHub or starting a build on it, convene the adversarial Gemini 4 Neon (medium) council described in
  "API changes go through a council" in `AGENTS.md`.
- **Report only when it matters:** message `Chief of staff` (`t3_thread_send`) only when the triage
  run finishes, is blocked or needs a decision, with this thread's link, the issue and the result in a
  few lines; no "started" reports or milestone updates. A build thread you start does the same
  ("Threads report to `Chief of staff` only when it matters" in `AGENTS.md`).
- **Build what is safe and sensible:** when a bug reproduces or a feature/follow-up request is real,
  non-breaking, does not drastically change UX and cannot degrade overall quality, start a
  `Build #<number>` top-level thread (`thread_launch`, a worktree from `origin/master`); it reports to
  the repository's standing `Chief of staff` thread (`t3_thread_search` for `Chief of staff`) when
  it finishes, is blocked or needs a decision.
- **Locally proven changes ship autonomously:** a build thread follows `AGENTS.md`, proves the
  change with red-first tests and Chromium + WebKit visual / real-HA checks, opens a pull request,
  and hands it to `Chief of staff` for review and merge — without waiting for maintainer approval.
  Never promise an immediate stable release: a merged fix goes out as a pre-release built from
  `master`, and the issue's status comment gives that beta and the date of the next Friday stable
  release ("Releases ship weekly" in `AGENTS.md`). Something absolutely urgent, breaking or critical
  (the card does not render, lost configuration, a run cleaning the wrong room, a security problem)
  is handed to `Chief of staff` as a hotfix.
- **Hardware/integrations we do not own:** if the change genuinely cannot be verified without the
  reporter's vacuum or integration, the build thread ships a `vX.Y+1.0-beta.N` pre-release (the next
  minor) on the pull request head ("GitHub releases" in `AGENTS.md`) and asks the reporter's AI agent to
  install, test and report back in the issue's one agent status comment. A newer beta or build
  edits that comment instead of adding another.
- **Follow-ups and beta replies:** when a user replies to confirm a pre-release, report a problem
  with a beta, provide requested data, or ask for a concrete non-breaking follow-up on a closed
  issue, route the summary (in your own words) to the existing `Build #<number>` thread or to
  `Chief of staff` so it is acted on without involving the maintainer.
- **Fresh beta requests:** open pre-release PRs are not rebuilt after each stable release. When a
  tester asks for a fresh beta build, route the request to `Chief of staff`, which delegates the
  rebuild (the PR rebased onto the latest stable, published as the next free beta).
- **Escalate only the ~1%:** leave a decision for the maintainer only when a change is breaking,
  drastically changes UX for everyone, or risks degrading overall quality/experience. Otherwise,
  settle the triage thread (`t3_thread_organize` `settle`) once your work and hand-off are done.

## Comments

Follow "GitHub comments" in `AGENTS.md`: every comment an agent posts starts with the
`<!-- triage-agent -->` AI-agent marker and moves the issue forward (no passive acknowledgements).
An issue or PR gets at most one agent status comment (beta, build, release or progress); later
updates edit it, and a new comment is posted only to answer a user's new question. Keep it short
and state what changed and why, never how it was decided. A shipped issue is closed as `completed`
after its status comment is edited to name the release, never silently and never with a separate
closing comment.
Don't wait on a silent reporter when the cause can be reproduced in the fixtures: start a build.

## Project-specific rules

- **Bugs** need the card configuration, the camera's `calibration_points`, the vacuum integration
  and its version, and the browser console error. When reproducing needs the user's setup data,
  give them the report-problem prompt from `docs/report-a-problem.md`: their AI agent collects
  and redacts it.
- **Agent reports** carry `<!-- agent-report:v1 -->` in the body or a comment. Check one with
  `node scripts/agent-report/cli.mjs check <file>`; label a complete one `agent-report`, and for
  an incomplete one ask for the missing fields by name.
- **New platform requests:** platform templates come from upstream (`docs/platforms.md`). Check
  `docs/platforms.md` first: the platform may already be supported. Otherwise say what the card
  can do with the generic setup and what the request still needs.
- **Data requests:** issues the maintainer opened to collect data from users (#48, #50–#53) wait for
  outside comments. Acknowledge data that arrives and forward a summary to `Chief of staff` so it
  can pick up the unblocked work.
