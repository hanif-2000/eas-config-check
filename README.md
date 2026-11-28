# eas-config-check
---

> ### 💼 Built by Hanif Mohammad — React Native & full-stack developer
> **Top Rated Plus on Upwork · 100% Job Success.** Need a React Native / Expo app built, fixed, or shipped reliably?
>
> **[→ Hire me on Upwork](https://www.upwork.com/freelancers/~01b46f78c173c3ba9b)**  ·  **[→ Portfolio](https://hanif-2000.github.io)**
>
> **🛠 Fix it for me:** EAS build or update config broken? I'll fix it at a fixed price (from $99), usually within 48 hours. **[Message me on Upwork](https://www.upwork.com/freelancers/~01b46f78c173c3ba9b)**.
>
> Found this tool useful? Please **⭐ the repo** or **[sponsor on GitHub ❤](https://github.com/sponsors/hanif-2000)** — it keeps these tools maintained.

---

Catch Expo / EAS config mismatches **before** they break a build, an OTA update or push notifications.

```bash
npx eas-config-check
```

One project ID copied into the wrong place — `updates.url`, an `EXPO_PUBLIC_PROJECT_ID` in `eas.json`, a `getExpoPushTokenAsync({ projectId })` call — and updates or push tokens quietly go to a different project. A bundle identifier that differs between `app.json` and the committed `ios/` folder means your change is silently ignored. This tool checks all of that in one go.

> Not the same as [`expo-doctor`](https://www.npmjs.com/package/expo-doctor), which checks dependency versions. `eas-config-check` checks that your project's **identity and build config agree with each other** — run both.

## Example

Real output on a sample project:

```text
eas-config-check · my-app
config: app.json · slug: my-app · owner: acme · projectId: 7f9e2a41-3c6d-4b8e-a1f0-9d8c7b6a5e4f

✖ ERROR  updates.url points at project 0b3c1f4e-5d2a-4c8b-9e7f-1a2b3c4d5e6f, but extra.eas.projectId is 7f9e2a41-3c6d-4b8e-a1f0-9d8c7b6a5e4f.
         app.json
         fix: Set updates.url to https://u.expo.dev/7f9e2a41-3c6d-4b8e-a1f0-9d8c7b6a5e4f.

✖ ERROR  build profile "base" sets EXPO_PUBLIC_PROJECT_ID=0b3c1f4e-5d2a-4c8b-9e7f-1a2b3c4d5e6f, but extra.eas.projectId is 7f9e2a41-3c6d-4b8e-a1f0-9d8c7b6a5e4f.
         eas.json
         fix: Use the same project ID everywhere — push tokens and updates are tied to it.

✖ ERROR  hard-coded project ID 0b3c1f4e-5d2a-4c8b-9e7f-1a2b3c4d5e6f differs from extra.eas.projectId (7f9e2a41-3c6d-4b8e-a1f0-9d8c7b6a5e4f).
         src/push.ts:1
         fix: Read it from Constants.expoConfig?.extra?.eas?.projectId instead of hard-coding it — Expo push tokens are tied to the project ID they were created for.

✖ 3 errors · 0 warnings
```

## What it checks

**Project identity**
- `extra.eas.projectId` is present and a valid UUID
- `slug` is present and URL-friendly; `owner` is set
- `ios.bundleIdentifier` and `android.package` are valid (e.g. no `-` in Android package names)

**The same project ID everywhere**
- `updates.url` (`https://u.expo.dev/<id>`)
- `*PROJECT_ID*` env variables in every `eas.json` build profile
- hard-coded `projectId` values in your JS/TS source (e.g. `getExpoPushTokenAsync`)

**EAS Update**
- `expo-updates` installed but no `updates.url` or `runtimeVersion` — and the reverse

**eas.json**
- valid JSON, `cli.appVersionSource` set, `extends` pointing at profiles that exist (build and submit)

**Native projects (when `ios/` or `android/` are committed)**
- Xcode `PRODUCT_BUNDLE_IDENTIFIER` and Gradle `applicationId` match `app.json` — with native folders present, the native values win and `app.json` is ignored until you run prebuild
- with `appVersionSource: "local"`, `MARKETING_VERSION` / `versionName` match `version`

## Usage

```bash
npx eas-config-check                # current directory
npx eas-config-check apps/mobile    # monorepo package
npx eas-config-check --resolve      # evaluate app.config.js / app.config.ts via `npx expo config`
npx eas-config-check --strict       # fail on warnings too
npx eas-config-check --json
```

| Exit code | Meaning |
| --- | --- |
| `0` | No errors (warnings allowed unless `--strict`) |
| `1` | Errors found |
| `2` | Usage error |

`--resolve` runs your dynamic config through the Expo CLI, so it executes `app.config.js`. Without it, only static `app.json` / `app.config.json` are read.

### In CI

```yaml
- run: npx eas-config-check --strict
- run: npx eas build --platform all --non-interactive
```

### From code

```js
import { runChecks } from 'eas-config-check';

const { issues } = runChecks('.');
```

## Limits

It checks that your **local** files agree with each other. It can't see expo.dev, so it won't know if your `slug` or `projectId` points at a different project than the one on your account — `eas project:info` shows that.

## Sponsors

This tool is free and MIT-licensed. Sponsorship pays for keeping it up to date with new store rules and new React Native / Expo versions.

**[Become the first sponsor →](https://github.com/sponsors/hanif-2000)**

<!-- sponsors -->
<!-- Sponsor names and logos are listed here. -->
<!-- /sponsors -->

## License

MIT © [Hanif Mohammad](https://hanif-2000.github.io)
