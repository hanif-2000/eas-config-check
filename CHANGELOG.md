# Changelog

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
