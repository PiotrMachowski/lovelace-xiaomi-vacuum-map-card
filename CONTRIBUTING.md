# Contributing

Thank you for your contribution! To submit your changes please fork this repository and open a pull request.

## Adding new translations

To add a new language follow these steps:
1. Fork this repository
1. Create a new json file named with a [correct language code](https://www.iana.org/assignments/language-subtag-registry/language-subtag-registry) in `/src/localize/languages/` directory
1. Copy content of [`src/localize/languages/en.json`](/src/localize/languages/en.json) file to a newly created file
1. Replace English texts with your translations (do not replace keys!)
1. Import your file in [`src/localize/localize.ts`](/src/localize/localize.ts)
1. Add a new entry in [translations list](/docs/configuration.md#translations)
1. Create a pull request

## Adding new platform

To add a new platform follow these steps:
1. Fork this repository
1. Create a new json file in `src/model/generators/platform_templates` directory
1. Copy content of [`src/model/generators/platform_templates/new.json`](/src/model/generators/platform_templates/new.json) file to a newly created file
1. Adjust configuration according to parameters of added platform. When an integration changed its
   service payload in a Home Assistant release, keep the old payload for older versions in the mode's
   `legacy_service_call_schemas` (`[{ "before_ha_version": "2026.3", "service_call_schema": {...} }]`);
   the card picks it from the running Home Assistant version. Check the payloads with
   `test/contract/service-contracts.ts`.
1. Import your file in [`src/model/generators/platform-generator.ts`](/src/model/generators/platform-generator.ts)
1. Add a new entry in [supported platforms list](/docs/platforms.md#supported-vacuum-platforms)
1. Create a pull request

## Building with npm

The card needs the Node version in [`.nvmrc`](.nvmrc). To build it, run:
```sh
npm install
npm run build
```

The toolchain is the [Oxc](https://oxc.rs/) stack: Rolldown bundles and minifies
(`rolldown.config.mjs`), `npm run lint` runs oxlint and `npm run format` runs oxfmt. TypeScript only
type-checks (`npx tsc --noEmit`, strict with `noImplicitAny` and `noImplicitOverride`). oxlint runs
type-aware (`oxlint-tsgolint`): besides its correctness and suspicious rules it refuses floating or
misused promises (an `async` function handed to an event listener), numbers sorted as strings,
`eval`-like calls and needless type assertions. Drop a promise on purpose with `void`. The whole code base is oxfmt-formatted and CI fails on unformatted
files, so run `npm run format` before committing. Lit `html`/`css` template contents are left as
written (`embeddedLanguageFormatting: "off"`): their whitespace is part of what renders.

## Local checks

Run this before opening a pull request. It is the same command the Build workflow runs:

```sh
scripts/verify            # format, docs links, type check, unit tests (incl. map-scale), lint, bundle
scripts/verify --changed  # while iterating: format, lint, type check, tests affected since origin/master
```

The individual steps are `npm run format:check`, `npm run check:docs`, `npx tsc --noEmit`, `npm test`
(which includes `npm run check:map-scale`) and `npm run build`.

When Docker is available, `npm run test:e2e` drives a real Home Assistant instance; see
[the end-to-end suite](test/e2e/README.md) for the setup steps.

## Building and hosting with [devcontainer](https://code.visualstudio.com/docs/remote/containers)

Note: this is available only in vscode ensure you have the [Remote Containers](https://marketplace.visualstudio.com/items?itemName=ms-vscode-remote.remote-containers) extension installed.

1. Fork and clone the repository.
2. Open a [devcontainer](https://code.visualstudio.com/docs/remote/containers) terminal and run `npm start` when it's ready.
3. The compiled `.js` file will be accessible on
   `http://127.0.0.1:5000/xiaomi-vacuum-map-card.js`.
4. On a running Home Assistant installation add this to your Lovelace
   `resources:`

```yaml
- url: 'http://127.0.0.1:5000/xiaomi-vacuum-map-card.js'
  type: module
```

_Change "127.0.0.1" to the IP of your development machine._

### Bonus

If you need a fresh test instance you can install a fresh Home Assistant instance inside the devcontainer as well.

1. Run the command `container start`.
2. Home Assistant will install and will eventually be running on port `9123`
