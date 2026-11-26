// Consistency checks for an Expo / EAS project's identity and build config:
// projectId, slug, bundle identifiers, updates URL, eas.json profiles and the
// native ios/ and android/ projects.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const IS_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-zA-Z0-9_-]+$/;
const IOS_BUNDLE = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const ANDROID_PACKAGE = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/;
const SOURCE_EXT = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs']);
const SKIP_DIRS = new Set(['node_modules', 'ios', 'android', '.git', '.expo', 'dist', 'build', 'web-build', 'coverage', '.next']);

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** Load the Expo app config. Static JSON by default; `resolve` evaluates dynamic configs via the Expo CLI. */
export function loadAppConfig(dir, { resolve = false } = {}) {
  const dynamic = ['app.config.js', 'app.config.ts', 'app.config.mjs', 'app.config.cjs'].find((f) => fs.existsSync(path.join(dir, f)));
  if (resolve) {
    const out = execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['expo', 'config', '--json', '--type', 'public'], {
      cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { config: JSON.parse(out), source: 'npx expo config', dynamic };
  }
  for (const f of ['app.json', 'app.config.json']) {
    const file = path.join(dir, f);
    if (fs.existsSync(file)) {
      const json = readJson(file);
      return { config: json.expo ?? json, source: f, dynamic };
    }
  }
  return { config: null, source: null, dynamic };
}

function walkSources(dir, onFile) {
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    let ents;
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of ents) {
      if (e.isSymbolicLink() || e.name.startsWith('.')) continue;
      const full = path.join(d, e.name);
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) stack.push(full); }
      else if (SOURCE_EXT.has(path.extname(e.name))) onFile(full);
    }
  }
}

function deps(dir) {
  try {
    const pkg = readJson(path.join(dir, 'package.json'));
    return { ...pkg.dependencies, ...pkg.devDependencies };
  } catch {
    return {};
  }
}

/** Bundle identifiers and marketing versions of the app target in an iOS project. */
function iosNative(dir) {
  const iosDir = path.join(dir, 'ios');
  if (!fs.existsSync(iosDir)) return null;
  const proj = fs.readdirSync(iosDir).find((f) => f.endsWith('.xcodeproj'));
  if (!proj) return null;
  const pbx = path.join(iosDir, proj, 'project.pbxproj');
  if (!fs.existsSync(pbx)) return null;
  const text = fs.readFileSync(pbx, 'utf8');
  const ids = new Set();
  const versions = new Set();
  for (const m of text.matchAll(/PRODUCT_BUNDLE_IDENTIFIER = "?([^";]+)"?;/g)) {
    const id = m[1];
    if (/tests?$/i.test(id) || id.includes('$(')) continue; // test targets and unresolved variables
    ids.add(id);
  }
  for (const m of text.matchAll(/MARKETING_VERSION = "?([^";]+)"?;/g)) versions.add(m[1]);
  return { file: path.relative(dir, pbx), ids: [...ids], versions: [...versions] };
}

function androidNative(dir) {
  for (const f of ['build.gradle', 'build.gradle.kts']) {
    const file = path.join(dir, 'android', 'app', f);
    if (!fs.existsSync(file)) continue;
    const text = fs.readFileSync(file, 'utf8');
    const appId = text.match(/applicationId\s*=?\s*["']([^"']+)["']/)?.[1] ?? null;
    const versionName = text.match(/versionName\s*=?\s*["']([^"']+)["']/)?.[1] ?? null;
    return { file: path.relative(dir, file), appId, versionName };
  }
  return null;
}

/** Normalise "1.0" and "1.0.0" for comparison. */
function sameVersion(a, b) {
  const norm = (v) => String(v).split('.').map(Number).concat([0, 0, 0]).slice(0, 3).join('.');
  return norm(a) === norm(b);
}

/**
 * Run every check.
 * @param {string} dir  Expo project root
 * @param {{resolve?: boolean}} [opts]
 */
export function runChecks(dir, opts = {}) {
  const issues = [];
  const add = (level, id, message, fix, file) => issues.push({ level, id, message, fix, file });
  const info = {};

  const { config, source, dynamic } = loadAppConfig(dir, opts);
  info.configSource = source;
  if (!config) {
    if (dynamic) {
      add('error', 'dynamic-config', `${dynamic} is a dynamic config and can't be read statically.`, 'Re-run with --resolve to evaluate it with `npx expo config` (this runs your config file).', dynamic);
    } else {
      add('error', 'no-app-config', 'No app.json or app.config.json found — is this an Expo project root?', 'Run the command from the folder that contains app.json.');
    }
    return { info, issues };
  }
  if (dynamic && !opts.resolve) {
    add('warning', 'dynamic-config', `${dynamic} exists, so the values in ${source} may be overridden at build time.`, 'Re-run with --resolve to check the resolved config.', dynamic);
  }

  const projectId = config.extra?.eas?.projectId;
  info.projectId = projectId ?? null;
  info.slug = config.slug ?? null;
  info.owner = config.owner ?? null;

  // --- identity -------------------------------------------------------------
  if (!projectId) {
    add('error', 'missing-project-id', 'extra.eas.projectId is missing.', 'Run `eas init` to link the project, or copy the ID from expo.dev → your project.', source);
  } else if (!IS_UUID.test(projectId)) {
    add('error', 'invalid-project-id', `extra.eas.projectId "${projectId}" is not a valid UUID.`, 'Copy the project ID from expo.dev → your project.', source);
  }
  if (!config.slug) add('error', 'missing-slug', 'slug is missing.', 'Add a slug that matches the project on expo.dev.', source);
  else if (!SLUG.test(config.slug)) add('error', 'invalid-slug', `slug "${config.slug}" may only contain letters, numbers, "-" and "_".`, 'Use a URL-friendly slug that matches expo.dev.', source);
  if (!config.owner) add('warning', 'missing-owner', 'owner is not set; builds and push tokens will use the logged-in account.', 'Set "owner" to the Expo account or organisation that owns the project.', source);

  const iosId = config.ios?.bundleIdentifier;
  const androidId = config.android?.package;
  if (iosId === undefined) add('warning', 'missing-ios-bundle-id', 'ios.bundleIdentifier is not set.', 'Set it before building for iOS.', source);
  else if (!IOS_BUNDLE.test(iosId)) add('error', 'invalid-ios-bundle-id', `ios.bundleIdentifier "${iosId}" is not a valid reverse-DNS identifier.`, 'Use letters, numbers, "-" and dots, e.g. com.company.app.', source);
  if (androidId === undefined) add('warning', 'missing-android-package', 'android.package is not set.', 'Set it before building for Android.', source);
  else if (!ANDROID_PACKAGE.test(androidId)) add('error', 'invalid-android-package', `android.package "${androidId}" is not a valid Java package name.`, 'Each segment must start with a letter; only letters, numbers and "_" (no "-").', source);

  // --- updates --------------------------------------------------------------
  const d = deps(dir);
  const updatesUrl = config.updates?.url;
  if (updatesUrl) {
    const urlId = updatesUrl.match(UUID)?.[0];
    if (projectId && urlId && urlId.toLowerCase() !== projectId.toLowerCase()) {
      add('error', 'updates-url-mismatch', `updates.url points at project ${urlId}, but extra.eas.projectId is ${projectId}.`, `Set updates.url to https://u.expo.dev/${projectId}.`, source);
    }
    if (!d['expo-updates']) add('warning', 'updates-url-without-package', 'updates.url is set but expo-updates is not installed.', 'Run `npx expo install expo-updates`, or remove the updates config.', 'package.json');
  }
  if (d['expo-updates']) {
    if (!updatesUrl) add('warning', 'updates-missing-url', 'expo-updates is installed but updates.url is not set.', 'Run `eas update:configure`.', source);
    if (config.runtimeVersion === undefined) add('warning', 'updates-missing-runtime-version', 'expo-updates is installed but runtimeVersion is not set.', 'Set runtimeVersion (e.g. { "policy": "appVersion" }) so updates only reach compatible builds.', source);
  }

  // --- eas.json -------------------------------------------------------------
  const easFile = path.join(dir, 'eas.json');
  let eas = null;
  if (!fs.existsSync(easFile)) {
    add('warning', 'missing-eas-json', 'eas.json not found.', 'Run `eas build:configure` if you build with EAS.');
  } else {
    try {
      eas = readJson(easFile);
    } catch (err) {
      add('error', 'invalid-eas-json', `eas.json is not valid JSON: ${err.message}`, 'Fix the JSON syntax.', 'eas.json');
    }
  }
  if (eas) {
    if (!eas.cli?.appVersionSource) {
      add('warning', 'missing-app-version-source', 'eas.json cli.appVersionSource is not set.', 'Set it to "remote" (EAS manages build numbers) or "local".', 'eas.json');
    }
    const profiles = eas.build ?? {};
    for (const [name, p] of Object.entries(profiles)) {
      if (p?.extends && !profiles[p.extends]) {
        add('error', 'unknown-extends', `build profile "${name}" extends "${p.extends}", which does not exist.`, `Add a "${p.extends}" profile or fix the name.`, 'eas.json');
      }
      for (const [key, value] of Object.entries(p?.env ?? {})) {
        if (!/PROJECT_?ID/i.test(key) || typeof value !== 'string') continue;
        const id = value.match(UUID)?.[0];
        if (projectId && id && id.toLowerCase() !== projectId.toLowerCase()) {
          add('error', 'env-project-id-mismatch', `build profile "${name}" sets ${key}=${id}, but extra.eas.projectId is ${projectId}.`, 'Use the same project ID everywhere — push tokens and updates are tied to it.', 'eas.json');
        }
      }
    }
    for (const [name, p] of Object.entries(eas.submit ?? {})) {
      if (p?.extends && !(eas.submit ?? {})[p.extends]) {
        add('error', 'unknown-extends', `submit profile "${name}" extends "${p.extends}", which does not exist.`, `Add a "${p.extends}" submit profile or fix the name.`, 'eas.json');
      }
    }
  }

  // --- hard-coded project IDs in app code (e.g. getExpoPushTokenAsync) ------
  if (projectId && IS_UUID.test(projectId)) {
    walkSources(dir, (file) => {
      const text = fs.readFileSync(file, 'utf8');
      text.split('\n').forEach((line, i) => {
        if (!/projectId|PROJECT_ID/.test(line)) return;
        for (const id of line.match(UUID) ?? []) {
          if (id.toLowerCase() !== projectId.toLowerCase()) {
            add('error', 'code-project-id-mismatch', `hard-coded project ID ${id} differs from extra.eas.projectId (${projectId}).`, 'Read it from Constants.expoConfig?.extra?.eas?.projectId instead of hard-coding it — Expo push tokens are tied to the project ID they were created for.', `${path.relative(dir, file)}:${i + 1}`);
          }
        }
      });
    });
  }

  // --- native projects ------------------------------------------------------
  const ios = iosNative(dir);
  if (ios) {
    info.iosNative = ios;
    if (iosId && ios.ids.length && !ios.ids.includes(iosId)) {
      add('error', 'ios-native-bundle-id-mismatch', `ios.bundleIdentifier is "${iosId}" but the Xcode project uses ${ios.ids.map((x) => `"${x}"`).join(', ')}.`, 'With an ios/ folder, the native project wins: run `npx expo prebuild --platform ios` or update the Xcode project.', ios.file);
    }
    if (eas?.cli?.appVersionSource === 'local' && config.version && ios.versions.length && !ios.versions.some((v) => sameVersion(v, config.version))) {
      add('warning', 'ios-version-mismatch', `version is ${config.version} but the Xcode project's MARKETING_VERSION is ${ios.versions.join(', ')}.`, 'With appVersionSource "local", keep them in sync (or run prebuild).', ios.file);
    }
  }
  const android = androidNative(dir);
  if (android) {
    info.androidNative = android;
    if (androidId && android.appId && android.appId !== androidId) {
      add('error', 'android-native-package-mismatch', `android.package is "${androidId}" but android/app uses applicationId "${android.appId}".`, 'With an android/ folder, the native project wins: run `npx expo prebuild --platform android` or update build.gradle.', android.file);
    }
    if (eas?.cli?.appVersionSource === 'local' && config.version && android.versionName && !sameVersion(android.versionName, config.version)) {
      add('warning', 'android-version-mismatch', `version is ${config.version} but android/app versionName is ${android.versionName}.`, 'With appVersionSource "local", keep them in sync (or run prebuild).', android.file);
    }
  }

  return { info, issues };
}
