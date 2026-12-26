# eas-config-check
---

> ### 💼 Built by Hanif Mohammad — React Native & full-stack developer
> **Top Rated Plus on Upwork · 100% Job Success.** Need a React Native / Expo app built, fixed, or shipped reliably?
>
> **[→ Hire me on Upwork](https://www.upwork.com/freelancers/~01b46f78c173c3ba9b)**  ·  **[→ Portfolio](https://hanif-2000.github.io?utm_source=npm&utm_medium=readme&utm_campaign=eas-config-check)**  ·  **[→ LightCode](https://lightcode.in?utm_source=npm&utm_medium=readme&utm_campaign=eas-config-check)**
>
> **🛠 Fix it for me:** EAS build or update config broken? I'll fix it at a fixed price (from $99), usually within 48 hours. **[Message me on Upwork](https://www.upwork.com/freelancers/~01b46f78c173c3ba9b)**.
>
> Found this tool useful? Please **⭐ the repo** or **[sponsor on GitHub ❤](https://github.com/sponsors/hanif-2000)** — it keeps these tools maintained.

---

Catch Expo / EAS config mismatches **before** they break a build, an OTA update or push notifications.

```bash
npx eas-config-check
```

**No terminal handy?** Drop your project folder into the **[browser version at lightcode.in/tools/eas-config-check](https://lightcode.in/tools/eas-config-check?utm_source=npm&utm_medium=readme&utm_campaign=eas-config-check)** — the same checks, run on your computer with nothing uploaded. (Evaluating a dynamic `app.config.js` with `--resolve` needs this CLI.)

**Want the full walkthrough?** Read the guide: [EAS Update published but the app never gets it? Check these 6 config mismatches](https://lightcode.in/blog/eas-update-not-showing-config-mismatches?utm_source=npm&utm_medium=readme&utm_campaign=eas-config-check).

One project ID copied into the wrong place — `updates.url`, an `EXPO_PUBLIC_PROJECT_ID` in `eas.json`, a `getExpoPushTokenAsync({ projectId })` call — and updates or push tokens quietly go to a different project. A bundle identifier that differs between `app.json` and the committed `ios/` folder means your change is silently ignored. This tool checks all of that in one go.

> Not the same as [`expo-doctor`](https://www.npmjs.com/package/expo-doctor), which checks dependency versions. `eas-config-check` checks that your project's **identity and build config agree with each other** — run both.

## Example

Real output on a sample project (the first line shows the absolute path of the project folder; it is shortened here):

```text
eas-config-check · /path/to/my-app
config: app.json · slug: my-app · owner: acme · projectId: 7f9e2a41-3c6d-4b8e-a1f0-9d8c7b6a5e4f

✖ ERROR  updates.url points at project 0b3c1f4e-5d2a-4c8b-9e7f-1a2b3c4d5e6f, but extra.eas.projectId is 7f9e2a41-3c6d-4b8e-a1f0-9d8c7b6a5e4f.
         app.json
         fix: Set updates.url to https://u.expo.dev/7f9e2a41-3c6d-4b8e-a1f0-9d8c7b6a5e4f.

✖ ERROR  build profile "production" sets EXPO_PUBLIC_PROJECT_ID=0b3c1f4e-5d2a-4c8b-9e7f-1a2b3c4d5e6f, but extra.eas.projectId is 7f9e2a41-3c6d-4b8e-a1f0-9d8c7b6a5e4f.
         eas.json
         fix: Use the same project ID everywhere — push tokens and updates are tied to it.

✖ ERROR  hard-coded project ID 0b3c1f4e-5d2a-4c8b-9e7f-1a2b3c4d5e6f differs from extra.eas.projectId (7f9e2a41-3c6d-4b8e-a1f0-9d8c7b6a5e4f).
         src/push.ts:1
         fix: Read it from Constants.expoConfig?.extra?.eas?.projectId instead of hard-coding it — Expo push tokens are tied to the project ID they were created for. (Add `// eas-config-check-ignore` if this is intentional.)

✖ 3 errors · 0 warnings
```

## What it checks

**Project identity**
- `extra.eas.projectId` is present and a valid UUID
- `slug` is present and URL-friendly
- `ios.bundleIdentifier` and `android.package` are set and valid (e.g. no `-` in Android package names). If `platforms` leaves a platform out, that platform's identifier and `runtimeVersion` are not asked for
- a missing `owner` is reported as info only: it is optional, and Expo falls back to the logged-in account
- values of the wrong type (`"slug": 123`, `"owner": 123`, `"version": 1.2`) are errors; `null` counts as not set

**The same project ID everywhere**
- `updates.url` (`https://u.expo.dev/<id>`, and it must contain a valid ID)
- EAS project-ID env variables (`EAS_PROJECT_ID`, `EXPO_PUBLIC_EAS_PROJECT_ID`, `EXPO_PROJECT_ID`, `EXPO_PUBLIC_PROJECT_ID`) in every `eas.json` build profile, resolved the way EAS CLI does it: the `extends` chain is merged (a child's value replaces its parent's), then the profile's `ios` / `android` block is applied. A wrong value that reaches a `production` build is an error; one that only reaches other profiles is a warning (they may deliberately target a separate EAS project); one in a parent profile that every child replaces is info. The message names the profile (and platform block) where the value is written and the builds it applies to
- the same keys in `.env`, `.env.local`, `.env.production`, `.env.production.local` (errors) and other `.env.*` files (warnings); `.env.example` / `.sample` / `.template` are skipped
- hard-coded project IDs in your JS/TS source:
  - `projectId: '<uuid>'` / `projectId = '<uuid>'` (e.g. `getExpoPushTokenAsync`), also when the value is on the next line. Commented-out code is not searched. The name must be exactly `projectId` — `sentryProjectId` or `firebaseProjectId` are not flagged
  - a constant in the same file that a `projectId:` refers to (`const ID = '<uuid>'` … `{ projectId: ID }`)
  - a constant named like one of the env keys above (`const EAS_PROJECT_ID = '<uuid>'`)
  - Skipped: `node_modules`, test code (`__tests__`, `__mocks__`, `e2e`, `*.test.*`, `*.spec.*`), `app.config.*`, dot-folders, and — at the project root only — `ios/`, `android/`, `dist/`, `build/`, `web-build/`, `coverage/`. A folder such as `src/push/ios/` is scanned. A constant imported from another file is not followed.
  - Silence a deliberate one with `// eas-config-check-ignore` on the same line or the line above.

**EAS Update**
- `expo-updates` installed but no `updates.url` or `runtimeVersion` (top-level or per platform) — and the reverse (`updates.url` or `runtimeVersion` set, `expo-updates` not installed); nothing is reported when `updates.enabled` is `false`
- a `package.json` that cannot be parsed is a warning, and the checks that need to know whether `expo-updates` is installed are skipped instead of assuming it is not

**eas.json**
- valid JSON or JSON5 holding an object (EAS CLI reads JSON5 too: comments, trailing commas, unquoted keys, single quotes; a UTF-8 BOM is fine), `cli.appVersionSource` set, `extends` pointing at profiles that exist and not looping back on themselves (build and submit)

**Native projects (when `ios/` or `android/` are committed)**
- the Xcode **app target**'s `PRODUCT_BUNDLE_IDENTIFIER` in every build configuration matches `ios.bundleIdentifier` (an error for Release, a warning for other configurations; extensions and test targets are ignored; `$(…)` / `${…}` values are skipped)
- Gradle `applicationId` in `defaultConfig` matches `android.package`. Only `defaultConfig` is read, in any of the forms `applicationId "…"`, `applicationId = "…"` and `applicationId("…")`: comments are ignored, product flavors are listed as info and never compared, and an `applicationId` set from a variable or an interpolated string (`"com.acme.${x}"`) is reported as info
- the native expo-updates config — `Expo.plist` `EXUpdatesURL` / `EXUpdatesRuntimeVersion` and the `AndroidManifest.xml` `expo.modules.updates.EXPO_UPDATE_URL` / `EXPO_RUNTIME_VERSION` (including `@string/` references) — matches your project ID and `runtimeVersion`. XML comments are ignored, and a `${placeholder}` value is skipped
- `updates.url` is set and `expo-updates` is installed, but the committed native project has no update URL at all (no `EXUpdatesURL` in an `Expo.plist`, no `EXPO_UPDATE_URL` meta-data in `AndroidManifest.xml`) — a warning
- with `appVersionSource: "local"`, the native version matches `version` — or `ios.version` / `android.version` when set, as in Expo (`1.2` equals `1.2.0`; `1.0.0-beta` does not equal `1.0.0-rc`). On iOS the version is read from the app target's `Info.plist` (`CFBundleShortVersionString`), which is where `expo prebuild` writes it; `MARKETING_VERSION` is used when the plist refers to it (`$(MARKETING_VERSION)`) or cannot be found. On Android it is `versionName` in `defaultConfig`

Why these matter: `expo prebuild` writes these values into the native projects, and a committed `ios/` or `android/` folder keeps its own copy. Editing `app.json` does not change that copy, so the two can drift apart until you run prebuild again or edit the native file. (Some build setups rewrite native values at build time; this tool only compares the files in your repo.)

**Bare React Native and non-EAS projects**
- with no `eas.json` and no `expo-updates`, a missing `projectId` / `eas.json` is reported as info, not an error
- if `ios.bundleIdentifier` / `android.package` aren't in the app config but the native projects define them, the native IDs are printed instead of a "set it" warning
- React Native's own `app.json` (`{ "name": …, "displayName": … }` with no `"expo"` object) in a project that has no `expo` dependency, no `eas.json` and no `expo-updates` is not treated as an Expo config: you get one info line, and `slug`, `projectId`, `owner` and the identifiers are not asked for

Results come in three levels: **error** (exit 1), **warning** (exit 1 only with `--strict`) and **info** (never fails).

## Usage

```bash
npx eas-config-check                # current directory
npx eas-config-check apps/mobile    # monorepo package
npx eas-config-check --resolve      # evaluate app.config.js / app.config.ts with your project's Expo CLI
npx eas-config-check --strict       # fail on warnings too
npx eas-config-check --profile preview   # only the "preview" build profile of eas.json
npx eas-config-check --json
npx eas-config-check --markdown     # GitHub-flavoured Markdown, e.g. for a pull request comment
```

| Exit code | Meaning |
| --- | --- |
| `0` | No errors (warnings allowed unless `--strict`; info never fails) |
| `1` | Errors found (including an `app.json` / `eas.json` that is broken or is not an object) |
| `2` | Usage error (unknown option, `--json` together with `--markdown`, a `--profile` name that `eas.json` does not have, the path is not a directory), or `--resolve` could not run. The message goes to stderr as plain text, also with `--json` and `--markdown` |

### One build profile: `--profile <name>`

By default every build profile in `eas.json` is checked. `--profile preview` (or `--profile=preview`) limits the per-profile checks to `preview` and the profiles it extends:

- the project-ID env variables are resolved for a `preview` build only. A wrong value that `preview` inherits from a parent is still reported, at the parent where it is written
- `extends` problems (a parent that does not exist, a loop) are reported for `preview` and its parents only

Everything that is not per build profile is checked as usual: `app.json`, `cli.appVersionSource`, submit profiles, `.env` files, source code and the native projects.

The levels follow the profile you asked for. A wrong project ID is an **error** with `--profile production` and a **warning** with any other profile, the same as in a full run, because a non-production profile may point at a separate EAS project on purpose (app variants). Add `--strict` if a warning should fail the run. One level does change: a wrong value in a parent profile that every child replaces is info in a full run ("only applies if you build that profile itself"); with `--profile` naming that parent it is a warning, since that is the build you asked about.

A name that `eas.json` does not have is a usage error (exit `2`), and the message lists the profiles that exist. So is `--profile` in a project with no `eas.json`.

### Markdown report: `--markdown`

Prints the same findings as a heading, one summary line and a table (level, message, file, fix), with no colour codes. `|` and line breaks inside a value are escaped so the table stays intact. Exit codes are the same as for the text report. `--markdown` and `--json` cannot be combined.

```bash
npx eas-config-check --markdown >> "$GITHUB_STEP_SUMMARY"
```

Without `--resolve`, only static `app.config.json` / `app.json` are read (in that order, like `@expo/config`). They are parsed as JSON5, as Expo does: comments, trailing commas, unquoted keys and single-quoted strings are fine.

A dynamic config (`app.config.js` / `app.config.ts` — the two names Expo looks for) changes what a static run can know:

- **only a dynamic config**: nothing can be checked. You get a warning and the last line says `Nothing could be checked … Re-run with --resolve.` The exit code is still `0` (`1` with `--strict`).
- **a dynamic config next to `app.json`**: the dynamic file can add or replace anything, so values that are *missing* from `app.json` (slug, projectId, identifiers, `updates.url`, `runtimeVersion`) are reported as info, not as errors. Values that *are* in `app.json` are still checked against each other. The last line says `Partial check … Re-run with --resolve`.

**`--resolve` executes your project code.** It runs `expo config --type public` with the `expo` package installed in your project (found the way Node resolves it, so hoisted monorepo installs work), which evaluates `app.config.js` / `app.config.ts` and anything they import. It never downloads anything: if `expo` isn't installed, it stops with exit code `2` and asks you to install your dependencies first. If the config itself fails to evaluate, it stops with exit code `2` and prints Expo's error message. Only use it on projects you trust.

### In CI

```yaml
- run: npx eas-config-check --strict
- run: npx eas build --platform all --non-interactive
```

Or use the GitHub Action below, which also writes the report to the job summary.

### From code

```js
import { runChecks } from 'eas-config-check';

const { issues, info } = runChecks('.');            // a relative path is fine
const resolved = runChecks('.', { resolve: true }); // runs your app.config.js; throws if it cannot
const preview = runChecks('.', { profile: 'preview' }); // one eas.json build profile; throws UnknownProfileError for a name that is not there
```

Each issue is `{ level, id, message, fix, file }` (`file` is relative to the project, or `"expo config"` for a value that came from `--resolve`). `info.coverage` is `"full"`, `"partial"` (a dynamic config was not evaluated) or `"none"`. With `profile`, `info.profile` is that name and `info.profileChain` lists it with the profiles it extends, root parent first. `loadAppConfig`, `ConfigFileError` and `UnknownProfileError` (it carries `profile` and `profiles`, the names that exist) are exported too, and TypeScript types are included.

## GitHub Action

The repository is also a GitHub Action. It runs the same CLI from the checked-out action, with no install step, and by default adds the Markdown report to the job summary.

```yaml
name: EAS config
on: [pull_request]

permissions:
  contents: read

jobs:
  eas-config-check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: hanif-2000/eas-config-check@main
        with:
          path: .            # the folder that contains app.json
          strict: true       # fail on warnings too
          profile: production
```

| Input | Default | Meaning |
| --- | --- | --- |
| `path` | `.` | Project folder (the one that contains `app.json`), relative to the workspace |
| `strict` | `false` | `true` = fail on warnings too (`--strict`) |
| `resolve` | `false` | `true` = evaluate `app.config.js` / `.ts` (`--resolve`). This runs project code and needs the project's dependencies installed first |
| `profile` | | Check only this `eas.json` build profile and the profiles it extends (`--profile`) |
| `summary` | `true` | `true` = print the report as Markdown and also append it to the job summary. `false` = print the plain text report and leave the summary alone |
| `args` | | Extra command-line arguments, separated by spaces |

The step ends with the CLI's exit code (see the table above), so it fails the job on errors, and on warnings too with `strict: true`.

Notes:

- **Which ref to use.** The repository has no version tags yet, so the example uses `@main`, which follows the latest commit. For a fixed version, use a full commit SHA instead (`hanif-2000/eas-config-check@<sha>`).
- The checks run once per step. With `summary: true` that one run prints Markdown, and the same text goes to the log and to the job summary. If `args` contains `--json` or `--markdown`, the output is printed as asked and nothing is written to the summary.
- It needs Node.js 18 or newer on the runner. GitHub-hosted runners have it; on a self-hosted runner add `actions/setup-node` before this step.
- Inputs are passed to the script as environment variables and are never pasted into the shell script.

## Limits

It checks that your **local** files agree with each other. It can't see expo.dev, so it won't know if your `slug` or `projectId` points at a different project than the one on your account — `eas project:info` shows that.

`--resolve` evaluates the config with your shell's environment, not with an `eas.json` profile's `env`, so per-profile app variants are only checked for the default environment. Gradle `productFlavors` are listed, not compared.

On iOS, bundle identifiers that come from an `.xcconfig` file or from project-level build settings are not read; only the app target's own build configurations are. If one app target matches `ios.bundleIdentifier` in every configuration, other app targets are not reported.

## More packages by Hanif Mohammad

- [rn-firebase-notifications-kit](https://www.npmjs.com/package/rn-firebase-notifications-kit) — Firebase push notifications for React Native in two calls, plus a doctor command that checks your native setup.
- [rn-16kb-check](https://www.npmjs.com/package/rn-16kb-check) — Check APK/AAB builds for Google Play's 16 KB page size requirement and name the package behind each failing library. Also [runs in the browser](https://lightcode.in/tools/16kb-check?utm_source=npm&utm_medium=readme&utm_campaign=eas-config-check).
- [rn-privacy-manifest-check](https://www.npmjs.com/package/rn-privacy-manifest-check) — Find which packages use Apple's required-reason APIs and check your PrivacyInfo.xcprivacy declares them.
- [use-timezone-overlap](https://www.npmjs.com/package/use-timezone-overlap) — A React / React Native hook that shows your working hours in the visitor's time zone.
- [react-native-step-loader](https://www.npmjs.com/package/react-native-step-loader) — A blocking modal for multi-step async work, with progress, slow-step warnings and retry from the failed step.

All packages, with download counts: [hanif-2000.github.io/open-source](https://hanif-2000.github.io/open-source/?utm_source=npm&utm_medium=readme&utm_campaign=eas-config-check). Built by [LightCode](https://lightcode.in?utm_source=npm&utm_medium=readme&utm_campaign=eas-config-check).

## Sponsors

This tool is free and MIT-licensed. Sponsorship pays for keeping it up to date with new store rules and new React Native / Expo versions.

**[Become the first sponsor →](https://github.com/sponsors/hanif-2000)**

<!-- sponsors -->
<!-- Sponsor names and logos are listed here. -->
<!-- /sponsors -->

## License

MIT © [Hanif Mohammad](https://hanif-2000.github.io?utm_source=npm&utm_medium=readme&utm_campaign=eas-config-check)
