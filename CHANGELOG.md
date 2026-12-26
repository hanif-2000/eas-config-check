# Changelog

## 0.4.0

### Added

- **`--markdown`** prints the report as GitHub-flavoured Markdown: a heading, one summary line and a table with level, message, file and fix. `|` and line breaks in a value are escaped, there are no colour codes, and the exit codes are the same as for the text report. It cannot be combined with `--json` (usage error, exit 2).
- **`--profile <name>`** limits the per-build-profile checks in `eas.json` (project-ID env variables, `extends`) to that profile and the profiles it extends. Everything else is checked as before. A name that `eas.json` does not have is a usage error (exit 2) and the message lists the profiles that exist. Levels are the ones a full run gives: an error for `production`, a warning for other profiles. The one difference: a wrong value in a parent profile that every child replaces is info in a full run, and a warning when `--profile` names that parent.
- **API:** `runChecks(dir, { profile })`. The result carries `info.profile` and `info.profileChain`; an unknown name throws the new `UnknownProfileError` (with `profile` and `profiles`). Types are updated.
- **GitHub Action:** `action.yml` in the repository root, a composite action that runs the CLI. Inputs: `path`, `strict`, `resolve`, `profile`, `summary` (default `true`: the Markdown report is also added to the job summary) and `args`. See "GitHub Action" in the README.

### Changed

- CI also runs on Node.js 24.
- Without the new options, output and exit codes are the same as in 0.3.5.

## 0.3.5

A code review of 0.3.4 found false warnings, missed mismatches and one case of cut-off output. All are fixed, each with a regression test.

### Fixed

- **iOS version check no longer warns on every prebuilt project.** `expo prebuild` writes `version` into `Info.plist` (`CFBundleShortVersionString`) and leaves `MARKETING_VERSION = 1.0` in the Xcode project. The check now reads `Info.plist` first and only uses `MARKETING_VERSION` when the plist points at it or cannot be found. The message says which file the value came from. A stale `Info.plist` is now caught too.
- **`ios.version` / `android.version` are used when set**, as Expo does, instead of always comparing the top-level `version`.
- **`eas.json` written as JSON5, or saved with a UTF-8 BOM, is no longer reported as broken.** EAS CLI accepts both.
- **`--json` output is no longer cut off at 64 KB when piped** (`eas-config-check --json | jq`). The CLI now sets the exit code and lets Node finish writing instead of exiting right after printing.
- **Project-ID env variables are checked on the env a build really gets.** The `extends` chain is merged the way EAS CLI merges it and the profile's `ios` / `android` block is applied, so an ID under `build.production.ios.env` is now checked, and a parent value that `production` replaces is no longer an error (it is listed as info). Messages name the profile and platform block where the value is written, and the builds it applies to.
- **`package.json` with a UTF-8 BOM is read.** One that cannot be parsed now gives a warning, instead of the tool quietly assuming `expo-updates` is not installed.
- **Commented-out code is no longer flagged as a hard-coded project ID.** `//` inside strings and URLs is left alone, and `// eas-config-check-ignore` still works.
- **Gradle:** `applicationId("com.acme.app")` is read as a value (it was reported as "set from a variable"), and the word `"applicationId"` inside a `buildConfigField` line is no longer mistaken for the setting. The same goes for `versionName`.
- **JSON5:** an unquoted key written with a `\uXXXX` escape and a `//` comment ended by a Unicode line separator are accepted in `app.json`.
- `runtimeVersion` set while `expo-updates` is not installed is now a warning, as the README said.
- `owner` and `version` of the wrong type (`"version": 1.2`) are now errors, as the README said for every value.

### Docs

- README: the env-file list includes `.env.production.local`; usage and `--resolve` failures print plain text on stderr even with `--json`. Types: `Issue.file` can be `"expo config"`, and `info.iosNative.versionSources` says where each iOS version was read.

## 0.3.4

### Docs

- README links to the step-by-step guide on lightcode.in. No code changes.

## 0.3.3

### Docs

- README links to lightcode.in and hanif-2000.github.io now carry `utm_source=npm` tags, so visits that come from the README can be counted. No code changes.

## 0.3.2

### Docs

- npm homepage now points to the package's card on [hanif-2000.github.io/open-source](https://hanif-2000.github.io/open-source/).
- More search keywords.
- README links to the other packages by the same author. No code changes.

## 0.3.1

### Docs
- README links the browser version of the checks, [lightcode.in/tools/eas-config-check](https://lightcode.in/tools/eas-config-check): the same code, run locally in the browser with no upload.

## 0.3.0

An independent audit of 0.2.1 found false failures, false passes and one crash. All are fixed, each with a regression test.

### Fixed false failures
- **`app.json` / `app.config.json` are parsed as JSON5**, as Expo does: unquoted keys, single-quoted strings, hex numbers and so on no longer report `invalid-app-config`. (`eas.json` still accepts JSON with comments and trailing commas, as before.)
- **A dynamic config next to `app.json`**: values missing from `app.json` (slug, projectId, owner, identifiers, `updates.url`, `runtimeVersion`) are info, not errors, because `app.config.js` / `.ts` may set them. Values that are present are still compared.
- **Hard-coded ID scan** only matches the exact name `projectId`. `sentryProjectId`, `firebaseProjectId`, `my_projectId` are no longer flagged.
- **React Native's own `app.json`** (no `"expo"` object, no `expo` dependency, no EAS) is reported with one info line instead of `missing-slug` and "set it" warnings.
- **Android `applicationId`** is read from `defaultConfig` only. A project whose IDs live in `productFlavors` no longer gets a mismatch error for its first flavor, and an interpolated value (`"com.acme.${x}"`) is info, not a mismatch.
- **`AndroidManifest.xml`**: commented-out `<meta-data>` tags are ignored, and a `${placeholder}` value is skipped instead of being compared as text. XML comments are ignored in `Expo.plist` and `strings.xml` too.
- **`app.config.mjs` / `app.config.cjs`** are no longer treated as dynamic configs; Expo only looks for `app.config.ts` and `app.config.js`.
- **`platforms`** is respected: an Android-only project is not asked for `ios.bundleIdentifier` or an iOS `runtimeVersion`, and the reverse.
- **A missing `owner` is info** (was a warning in EAS projects). It is optional, and `--strict` no longer fails on it.

### Fixed false passes
- Hard-coded ID scan now finds: a value on the line after `projectId:`, a same-file constant that `projectId:` refers to, constants named `EAS_PROJECT_ID` / `EXPO_PROJECT_ID` / `EXPO_PUBLIC_EAS_PROJECT_ID` / `EXPO_PUBLIC_PROJECT_ID`, and files in source folders named `ios`, `android`, `build`, `dist` (these names are now skipped at the project root only).
- `AndroidManifest.xml` attributes in single quotes are read.
- A `}` inside a single-quoted Gradle string no longer ends `defaultConfig` early.
- Version comparison no longer treats `1.0.0-beta` and `1.0.0-rc`, or `1.0.0.1` and `1.0.0.2`, as equal.
- `"slug": 123` and other non-string values are errors.

### Fixed crashes and messages
- An `app.json` that holds `null`, an array or a string is reported as `invalid-app-config` (exit 1) instead of crashing with exit 2. The same for `eas.json` (`invalid-eas-json`).
- `runChecks('.', { resolve: true })` works with a relative directory. It used to claim that `expo` was not installed.
- When `--resolve` fails, the message now contains Expo's own error instead of only "Command failed".
- Passing a file instead of a folder is a usage error (exit 2).
- `"bundleIdentifier": null` counts as not set instead of `"null" is not a valid … identifier`.

### New checks
- **Native project without an update URL**: `updates.url` is set and `expo-updates` is installed, but the committed `ios/` has no `EXUpdatesURL` in an `Expo.plist`, or `AndroidManifest.xml` has no `expo.modules.updates.EXPO_UPDATE_URL` — a warning (`ios-native-updates-missing` / `android-native-updates-missing`).
- **`extends` loops** in `eas.json` build and submit profiles are an error (`extends-cycle`).

### Changed
- Results carry `info.coverage`: `"full"`, `"partial"` (a dynamic config was not evaluated) or `"none"`. The human output ends with a `Partial check …` or `Nothing could be checked …` line in those cases. Exit codes are unchanged.
- Fix hints no longer say "the native project wins". They now say what the tool can see: the committed native project has its own copy of the value, and editing `app.json` does not change it.
- `ConfigFileError` is exported, TypeScript types are included, `package.json` is reachable through `exports`, and `CHANGELOG.md` ships in the package.

## 0.2.1

- npm homepage and README now link to [LightCode](https://lightcode.in). No code changes.

## 0.2.0

Fewer false alarms on real projects, and a few mismatches that 0.1.0 missed.

### New checks
- **Native expo-updates config**: `Expo.plist` (`EXUpdatesURL`, `EXUpdatesRuntimeVersion`) and `AndroidManifest.xml` (`expo.modules.updates.EXPO_UPDATE_URL`, `EXPO_RUNTIME_VERSION`, including `@string/` references) are compared with the project ID and `runtimeVersion`. With `ios/` / `android/` committed these are the values that ship, and a mismatch is an error.
- **`.env` files**: EAS project-ID keys in `.env`, `.env.local`, `.env.production` (errors) and other `.env.*` files (warnings).
- **Malformed `updates.url`**: a `u.expo.dev` URL without a valid project ID is an error.
- **Every iOS build configuration**: a Release configuration of the app target with a different bundle ID is now an error, even if Debug matches.

### Fixed false failures
- `app.json`, `app.config.json` and `eas.json` may contain comments and trailing commas, as Expo and EAS allow. A file that really is broken is reported as an error that names the file (exit 1), instead of a crash with exit 2.
- Hard-coded project ID scan only flags `projectId: '<uuid>'` values, skips `__tests__`, `__mocks__`, `e2e`, `*.test.*`, `*.spec.*` and `app.config.*`, and honours `// eas-config-check-ignore`.
- `eas.json` env checks only look at EAS-style keys (`EAS_PROJECT_ID`, `EXPO_PUBLIC_EAS_PROJECT_ID`, `EXPO_PROJECT_ID`, `EXPO_PUBLIC_PROJECT_ID`), not other services' `*_PROJECT_ID`. A mismatch is an error only for `production` and the profiles it extends; other profiles get a warning.
- iOS: the Xcode app target is found through `PBXNativeTarget` (`com.apple.product-type.application`); extensions and test targets are ignored. Bundle IDs ending in "test" are no longer dropped. `${…}` variables are skipped as well as `$(…)`, also for `MARKETING_VERSION`.
- Android: comments in `build.gradle(.kts)` are ignored; product flavors and an `applicationId` set from a variable are info, not mismatch errors.
- Bare React Native / non-EAS projects (no `eas.json`, no `expo-updates`): missing `projectId`, `owner` and `eas.json` are info. Native bundle IDs are shown instead of "set it before building".
- A dynamic-only config (`app.config.js` / `.ts` without `--resolve`) is a warning, not an error.
- `runtimeVersion` set per platform (`ios.runtimeVersion` / `android.runtimeVersion`) counts; `updates.enabled: false` turns off the updates warnings.
- `app.config.json` is read before `app.json`, matching `@expo/config`.

### Changed
- New **info** level (never affects the exit code, even with `--strict`). `--json` summary now includes `info`.
- Human output prints the native iOS / Android IDs when `ios/` / `android/` exist.
- `--resolve` runs the project's own Expo CLI directly and **never downloads Expo**: if `expo` isn't installed it exits with code 2 and a message. Previously it went through `npx`, which could fetch the latest `expo` from the registry.

## 0.1.0

First release.
