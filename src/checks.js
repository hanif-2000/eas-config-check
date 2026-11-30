// Consistency checks for an Expo / EAS project's identity and build config:
// projectId, slug, bundle identifiers, updates URL, eas.json profiles and the
// native ios/ and android/ projects.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const IS_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-zA-Z0-9_-]+$/;
const IOS_BUNDLE = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const ANDROID_PACKAGE = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/;
const SOURCE_EXT = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs']);
const SKIP_DIRS = new Set(['node_modules', 'ios', 'android', '.git', '.expo', 'dist', 'build', 'web-build', 'coverage', '.next', '__tests__', '__mocks__', 'e2e']);
const SKIP_FILE = /\.(test|spec)\.[cm]?[jt]sx?$|^app\.config\.[cm]?[jt]s$/;
// Same order as @expo/config: app.config.json wins over app.json.
const STATIC_CONFIGS = ['app.config.json', 'app.json'];
const DYNAMIC_CONFIGS = ['app.config.ts', 'app.config.js', 'app.config.mjs', 'app.config.cjs'];
// Env keys that by convention carry the EAS project ID (not other services' "project IDs").
const EAS_ENV_KEYS = new Set(['EAS_PROJECT_ID', 'EXPO_PUBLIC_EAS_PROJECT_ID', 'EXPO_PROJECT_ID', 'EXPO_PUBLIC_PROJECT_ID']);
const CODE_PROJECT_ID = /["']?projectId["']?\s*[:=]\s*(["'`])([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\1/gi;
const IGNORE = 'eas-config-check-ignore';
const DEFAULT_BUILD_PROFILE = 'production';

const isVariable = (v) => /\$\(|\$\{/.test(v);
const sameId = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

/**
 * Remove // and /* *\/ comments, string-aware (both quote styles). Used for
 * JSON5-style config files and Gradle scripts.
 */
export function stripComments(text) {
  let out = '';
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const n = text[i + 1];
    if (quote) {
      out += c;
      if (c === '\\') { out += n ?? ''; i++; } else if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c; out += c;
    } else if (c === '/' && n === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && n === '*') {
      const end = text.indexOf('*/', i + 2);
      const skipped = text.slice(i, end === -1 ? text.length : end + 2);
      out += skipped.replace(/[^\n]/g, ''); // keep line numbers
      i = end === -1 ? text.length : end + 1;
    } else {
      out += c;
    }
  }
  return out;
}

/** Drop trailing commas before } or ], string-aware. */
function stripTrailingCommas(text) {
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      out += c;
      if (c === '\\') { out += text[i + 1] ?? ''; i++; } else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') { inString = true; out += c; continue; }
    if (c === ',') {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j++;
      if (text[j] === '}' || text[j] === ']') continue;
    }
    out += c;
  }
  return out;
}

/** JSON with comments and trailing commas (what Expo and EAS accept for app.json / eas.json). */
export function parseJson5ish(text) {
  try {
    return JSON.parse(text);
  } catch {
    return JSON.parse(stripTrailingCommas(stripComments(text)));
  }
}

export class ConfigFileError extends Error {
  constructor(file, cause) {
    super(`${file} is not valid JSON: ${cause.message}`);
    this.file = file;
  }
}

function readJson(dir, rel) {
  const text = fs.readFileSync(path.join(dir, rel), 'utf8');
  try {
    return parseJson5ish(text);
  } catch (err) {
    throw new ConfigFileError(rel, err);
  }
}

/** Find the project's own Expo CLI (walks up, so hoisted monorepo installs work). */
function localExpoCli(dir) {
  try {
    const req = createRequire(path.join(dir, 'package.json'));
    const pkgFile = req.resolve('expo/package.json');
    const cli = path.join(path.dirname(pkgFile), 'bin', 'cli');
    return fs.existsSync(cli) ? cli : null;
  } catch {
    return null;
  }
}

/**
 * Load the Expo app config. Static JSON by default; `resolve` evaluates the config
 * with the project's own Expo CLI (this executes app.config.js / app.config.ts).
 * It never downloads Expo: if `expo` is not installed, it throws.
 */
export function loadAppConfig(dir, { resolve = false } = {}) {
  const dynamic = DYNAMIC_CONFIGS.find((f) => fs.existsSync(path.join(dir, f)));
  if (resolve) {
    const cli = localExpoCli(dir);
    if (!cli) {
      throw new Error('--resolve needs the project\'s own "expo" package, but it is not installed here. Run your package manager\'s install first — eas-config-check will not download Expo for you.');
    }
    const out = execFileSync(process.execPath, [cli, 'config', '--json', '--type', 'public'], {
      cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { config: JSON.parse(out), source: 'expo config', dynamic };
  }
  for (const f of STATIC_CONFIGS) {
    if (fs.existsSync(path.join(dir, f))) {
      const json = readJson(dir, f);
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
      else if (SOURCE_EXT.has(path.extname(e.name)) && !SKIP_FILE.test(e.name)) onFile(full);
    }
  }
}

function deps(dir) {
  try {
    const pkg = readJson(dir, 'package.json');
    return { ...pkg.dependencies, ...pkg.devDependencies };
  } catch {
    return {};
  }
}

// --- Xcode project parsing ----------------------------------------------------

/** Return the text of the `{ ... }` block starting at `open` (index of "{"), quote-aware. */
function block(text, open) {
  let depth = 0;
  let inString = false;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (inString) { if (c === '\\') i++; else if (c === '"') inString = false; continue; }
    if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return text.slice(open + 1, i);
  }
  return text.slice(open + 1);
}

/** Map of object id → { isa, body } for a project.pbxproj. */
function pbxObjects(text) {
  const objects = new Map();
  const re = /\b([0-9A-Fa-f]{24})(?:\s*\/\*.*?\*\/)?\s*=\s*\{/g;
  let m;
  while ((m = re.exec(text))) {
    const body = block(text, m.index + m[0].length - 1);
    const isa = body.match(/^\s*isa\s*=\s*(\w+);/)?.[1];
    if (isa) { objects.set(m[1], { isa, body }); re.lastIndex = m.index + m[0].length + body.length; }
  }
  return objects;
}

const setting = (body, key) => {
  const v = body.match(new RegExp(`\\b${key}\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))\\s*;`))?.slice(1).find((x) => x !== undefined);
  return v ?? null;
};

/** Bundle identifiers and marketing versions of the app target(s) in an iOS project. */
function iosNative(dir) {
  const iosDir = path.join(dir, 'ios');
  if (!fs.existsSync(iosDir)) return null;
  const proj = fs.readdirSync(iosDir).find((f) => f.endsWith('.xcodeproj'));
  if (!proj) return null;
  const pbx = path.join(iosDir, proj, 'project.pbxproj');
  if (!fs.existsSync(pbx)) return null;
  const text = fs.readFileSync(pbx, 'utf8');
  const objects = pbxObjects(text);
  const targets = [];
  for (const [, o] of objects) {
    if (o.isa !== 'PBXNativeTarget') continue;
    if (setting(o.body, 'productType') !== 'com.apple.product-type.application') continue;
    const name = setting(o.body, 'name') ?? '?';
    const listId = o.body.match(/buildConfigurationList\s*=\s*([0-9A-Fa-f]{24})/)?.[1];
    const list = listId && objects.get(listId);
    const configIds = list?.body.match(/buildConfigurations\s*=\s*\(([^)]*)\)/)?.[1].match(/[0-9A-Fa-f]{24}/g) ?? [];
    const configs = [];
    for (const id of configIds) {
      const c = objects.get(id);
      if (!c) continue;
      const bundleId = setting(c.body, 'PRODUCT_BUNDLE_IDENTIFIER');
      const version = setting(c.body, 'MARKETING_VERSION');
      configs.push({
        name: c.body.match(/\n\s*name\s*=\s*"?([^";]+)"?;\s*$/)?.[1] ?? setting(c.body, 'name') ?? '?',
        bundleId: bundleId && !isVariable(bundleId) ? bundleId : null,
        version: version && !isVariable(version) ? version : null,
      });
    }
    targets.push({ name, configs });
  }
  const rel = path.relative(dir, pbx);
  if (targets.length) {
    const ids = [...new Set(targets.flatMap((t) => t.configs.map((c) => c.bundleId).filter(Boolean)))];
    const versions = [...new Set(targets.flatMap((t) => t.configs.map((c) => c.version).filter(Boolean)))];
    return { file: rel, structured: true, targets, ids, versions };
  }
  // Not a full Xcode project (no PBXNativeTarget found): fall back to a flat scan.
  const ids = new Set();
  const versions = new Set();
  for (const m of text.matchAll(/PRODUCT_BUNDLE_IDENTIFIER = "?([^";]+)"?;/g)) if (!isVariable(m[1])) ids.add(m[1]);
  for (const m of text.matchAll(/MARKETING_VERSION = "?([^";]+)"?;/g)) if (!isVariable(m[1])) versions.add(m[1]);
  return { file: rel, structured: false, targets: [], ids: [...ids], versions: [...versions] };
}

/** Values from ios/<App>/Supporting/Expo.plist (expo-updates native config). */
function iosExpoPlist(dir) {
  const iosDir = path.join(dir, 'ios');
  let ents;
  try { ents = fs.readdirSync(iosDir, { withFileTypes: true }); } catch { return null; }
  for (const e of ents) {
    if (!e.isDirectory() || ['Pods', 'build'].includes(e.name) || e.name.endsWith('.xcodeproj') || e.name.endsWith('.xcworkspace')) continue;
    for (const rel of [path.join(e.name, 'Supporting', 'Expo.plist'), path.join(e.name, 'Expo.plist')]) {
      const file = path.join(iosDir, rel);
      if (!fs.existsSync(file)) continue;
      const text = fs.readFileSync(file, 'utf8');
      const str = (key) => text.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`))?.[1] ?? null;
      const enabled = text.match(/<key>EXUpdatesEnabled<\/key>\s*<(true|false)\s*\/>/)?.[1];
      return { file: path.relative(dir, file), url: str('EXUpdatesURL'), runtimeVersion: str('EXUpdatesRuntimeVersion'), enabled: enabled === undefined ? null : enabled === 'true' };
    }
  }
  return null;
}

// --- Android project parsing --------------------------------------------------

function gradleBlock(text, name) {
  const m = new RegExp(`\\b${name}\\s*\\{`).exec(text);
  return m ? block(text, m.index + m[0].length - 1) : null;
}

const gradleLiteral = (text, key) => text?.match(new RegExp(`\\b${key}\\s*=?\\s*["']([^"']+)["']`))?.[1] ?? null;

function androidNative(dir) {
  for (const f of ['build.gradle', 'build.gradle.kts']) {
    const file = path.join(dir, 'android', 'app', f);
    if (!fs.existsSync(file)) continue;
    const text = stripComments(fs.readFileSync(file, 'utf8'));
    const defaultConfig = gradleBlock(text, 'defaultConfig');
    const scope = defaultConfig ?? text;
    const appId = gradleLiteral(scope, 'applicationId');
    const appIdIsVariable = !appId && /\bapplicationId\b(?!Suffix)/.test(scope);
    const versionName = gradleLiteral(scope, 'versionName');
    const flavorsBlock = gradleBlock(text, 'productFlavors');
    const flavors = [];
    if (flavorsBlock) {
      const re = /(?:create\s*\(\s*["']([\w-]+)["']\s*\)|\b([\w-]+))\s*\{/g;
      let m;
      while ((m = re.exec(flavorsBlock))) {
        const body = block(flavorsBlock, m.index + m[0].length - 1);
        flavors.push({ name: m[1] ?? m[2], applicationId: gradleLiteral(body, 'applicationId'), applicationIdSuffix: gradleLiteral(body, 'applicationIdSuffix') });
        re.lastIndex = m.index + m[0].length + body.length;
      }
    }
    return { file: path.relative(dir, file), appId, appIdIsVariable, versionName, flavors };
  }
  return null;
}

/** expo-updates values from android/app/src/main/AndroidManifest.xml (resolving @string/ refs). */
function androidUpdatesManifest(dir) {
  const main = path.join(dir, 'android', 'app', 'src', 'main');
  const file = path.join(main, 'AndroidManifest.xml');
  if (!fs.existsSync(file)) return null;
  const text = fs.readFileSync(file, 'utf8');
  let strings = null;
  const resolveRef = (v) => {
    const ref = v?.match(/^@string\/(\w+)$/)?.[1];
    if (!ref) return v;
    if (strings === null) {
      try { strings = fs.readFileSync(path.join(main, 'res', 'values', 'strings.xml'), 'utf8'); } catch { strings = ''; }
    }
    return strings.match(new RegExp(`<string name="${ref}"[^>]*>([^<]*)</string>`))?.[1] ?? null;
  };
  const meta = (name) => {
    for (const tag of text.match(/<meta-data\b[^>]*>/g) ?? []) {
      if (tag.includes(`android:name="${name}"`)) return resolveRef(tag.match(/android:value="([^"]*)"/)?.[1] ?? null);
    }
    return null;
  };
  const url = meta('expo.modules.updates.EXPO_UPDATE_URL');
  const runtimeVersion = meta('expo.modules.updates.EXPO_RUNTIME_VERSION');
  const enabled = meta('expo.modules.updates.ENABLED');
  if (url === null && runtimeVersion === null && enabled === null) return null;
  return { file: path.relative(dir, file), url, runtimeVersion, enabled: enabled === null ? null : enabled === 'true' };
}

/** Normalise "1.0" and "1.0.0" for comparison. */
function sameVersion(a, b) {
  const norm = (v) => String(v).split('.').map(Number).concat([0, 0, 0]).slice(0, 3).join('.');
  return norm(a) === norm(b);
}

/** `KEY=value` pairs from a .env file. */
function parseEnvFile(text) {
  const out = [];
  text.split('\n').forEach((line, i) => {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m) out.push({ key: m[1], value: m[2].replace(/^(['"])(.*)\1$/, '$2'), line: i + 1, raw: line });
  });
  return out;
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

  let loaded;
  try {
    loaded = loadAppConfig(dir, opts);
  } catch (err) {
    if (!(err instanceof ConfigFileError)) throw err;
    info.configSource = err.file;
    add('error', 'invalid-app-config', err.message, 'Fix the syntax (comments and trailing commas are fine).', err.file);
    return { info, issues };
  }
  const { config, source, dynamic } = loaded;
  info.configSource = source;
  if (!config) {
    if (dynamic) {
      add('warning', 'dynamic-config', `${dynamic} is a dynamic config, so nothing was checked.`, 'Re-run with --resolve to evaluate it with the project\'s Expo CLI (this runs your config file).', dynamic);
    } else {
      add('error', 'no-app-config', 'No app.json or app.config.json found — is this an Expo project root?', 'Run the command from the folder that contains app.json.');
    }
    return { info, issues };
  }
  if (dynamic && !opts.resolve) {
    add('warning', 'dynamic-config', `${dynamic} exists, so the values in ${source} may be overridden at build time.`, 'Re-run with --resolve to check the resolved config.', dynamic);
  }

  const d = deps(dir);
  const easFile = path.join(dir, 'eas.json');
  const hasEasJson = fs.existsSync(easFile);
  const usesEas = hasEasJson || Boolean(d['expo-updates']);
  const ios = iosNative(dir);
  const android = androidNative(dir);
  if (ios) info.iosNative = ios;
  if (android) info.androidNative = android;

  const projectId = config.extra?.eas?.projectId;
  info.projectId = projectId ?? null;
  info.slug = config.slug ?? null;
  info.owner = config.owner ?? null;

  // --- identity -------------------------------------------------------------
  if (!projectId) {
    if (usesEas) add('error', 'missing-project-id', 'extra.eas.projectId is missing.', 'Run `eas init` to link the project, or copy the ID from expo.dev → your project.', source);
    else add('info', 'missing-project-id', 'extra.eas.projectId is not set (fine without EAS: no eas.json and no expo-updates).', 'Run `eas init` if you start using EAS Build, Update or Expo push.', source);
  } else if (!IS_UUID.test(projectId)) {
    add('error', 'invalid-project-id', `extra.eas.projectId "${projectId}" is not a valid UUID.`, 'Copy the project ID from expo.dev → your project.', source);
  }
  if (!config.slug) add('error', 'missing-slug', 'slug is missing.', 'Add a slug that matches the project on expo.dev.', source);
  else if (!SLUG.test(config.slug)) add('error', 'invalid-slug', `slug "${config.slug}" may only contain letters, numbers, "-" and "_".`, 'Use a URL-friendly slug that matches expo.dev.', source);
  if (!config.owner) {
    if (usesEas) add('warning', 'missing-owner', 'owner is not set; builds and push tokens will use the logged-in account.', 'Set "owner" to the Expo account or organisation that owns the project.', source);
    else add('info', 'missing-owner', 'owner is not set.', 'Set "owner" if you start using EAS.', source);
  }

  const iosId = config.ios?.bundleIdentifier;
  const androidId = config.android?.package;
  if (iosId === undefined) {
    if (ios?.ids.length) add('info', 'ios-bundle-id-from-native', `ios.bundleIdentifier is not set in ${source}; the Xcode project uses ${ios.ids.map((x) => `"${x}"`).join(', ')}.`, 'Nothing to do while ios/ is committed — the native project is the source of truth.', ios.file);
    else add('warning', 'missing-ios-bundle-id', 'ios.bundleIdentifier is not set.', 'Set it before building for iOS.', source);
  } else if (!IOS_BUNDLE.test(iosId)) add('error', 'invalid-ios-bundle-id', `ios.bundleIdentifier "${iosId}" is not a valid reverse-DNS identifier.`, 'Use letters, numbers, "-" and dots, e.g. com.company.app.', source);
  if (androidId === undefined) {
    if (android?.appId) add('info', 'android-package-from-native', `android.package is not set in ${source}; android/app uses applicationId "${android.appId}".`, 'Nothing to do while android/ is committed — the native project is the source of truth.', android.file);
    else add('warning', 'missing-android-package', 'android.package is not set.', 'Set it before building for Android.', source);
  } else if (!ANDROID_PACKAGE.test(androidId)) add('error', 'invalid-android-package', `android.package "${androidId}" is not a valid Java package name.`, 'Each segment must start with a letter; only letters, numbers and "_" (no "-").', source);

  // --- updates --------------------------------------------------------------
  const updatesEnabled = config.updates?.enabled !== false;
  const updatesUrl = config.updates?.url;
  if (updatesUrl && updatesEnabled) {
    let parsed = null;
    try { parsed = new URL(updatesUrl); } catch { /* reported below */ }
    const firstSegment = parsed?.pathname.split('/').filter(Boolean)[0] ?? '';
    if (!parsed) {
      add('error', 'invalid-updates-url', `updates.url "${updatesUrl}" is not a valid URL.`, projectId ? `Set it to https://u.expo.dev/${projectId}.` : 'Run `eas update:configure`.', source);
    } else if (parsed.hostname === 'u.expo.dev' && !IS_UUID.test(firstSegment)) {
      add('error', 'invalid-updates-url', `updates.url "${updatesUrl}" does not contain a valid project ID.`, projectId ? `Set it to https://u.expo.dev/${projectId}.` : 'Run `eas update:configure`.', source);
    } else {
      const urlId = updatesUrl.match(UUID)?.[0];
      if (projectId && urlId && !sameId(urlId, projectId)) {
        add('error', 'updates-url-mismatch', `updates.url points at project ${urlId}, but extra.eas.projectId is ${projectId}.`, `Set updates.url to https://u.expo.dev/${projectId}.`, source);
      }
    }
    if (!d['expo-updates']) add('warning', 'updates-url-without-package', 'updates.url is set but expo-updates is not installed.', 'Run `npx expo install expo-updates`, or remove the updates config.', 'package.json');
  }
  if (d['expo-updates'] && updatesEnabled) {
    if (!updatesUrl) add('warning', 'updates-missing-url', 'expo-updates is installed but updates.url is not set.', 'Run `eas update:configure`.', source);
    const rtIos = config.ios?.runtimeVersion ?? config.runtimeVersion;
    const rtAndroid = config.android?.runtimeVersion ?? config.runtimeVersion;
    const missing = [rtIos === undefined && 'ios', rtAndroid === undefined && 'android'].filter(Boolean);
    if (missing.length === 2) add('warning', 'updates-missing-runtime-version', 'expo-updates is installed but runtimeVersion is not set.', 'Set runtimeVersion (e.g. { "policy": "appVersion" }) so updates only reach compatible builds.', source);
    else if (missing.length === 1) add('warning', 'updates-missing-runtime-version', `expo-updates is installed but no runtimeVersion applies to ${missing[0]}.`, `Set ${missing[0]}.runtimeVersion or a top-level runtimeVersion.`, source);
  }

  // Committed native projects carry their own copy of the updates config, and it wins.
  const nativeUpdates = [];
  const plist = ios ? iosExpoPlist(dir) : null;
  if (plist) nativeUpdates.push({ platform: 'ios', where: 'Expo.plist EXUpdatesURL', rtWhere: 'EXUpdatesRuntimeVersion', ...plist });
  const manifest = android ? androidUpdatesManifest(dir) : null;
  if (manifest) nativeUpdates.push({ platform: 'android', where: 'AndroidManifest expo.modules.updates.EXPO_UPDATE_URL', rtWhere: 'EXPO_RUNTIME_VERSION', ...manifest });
  for (const n of nativeUpdates) {
    if (n.enabled === false) continue;
    if (n.url) {
      const nativeId = n.url.match(UUID)?.[0];
      if (projectId && nativeId && !sameId(nativeId, projectId)) {
        add('error', `${n.platform}-native-updates-url-mismatch`, `${n.where} points at project ${nativeId}, but extra.eas.projectId is ${projectId}.`, `The native value wins while ${n.platform}/ is committed: run \`npx expo prebuild --platform ${n.platform}\` or set it to https://u.expo.dev/${projectId}.`, n.file);
      } else if (updatesUrl && updatesEnabled && !(projectId && nativeId) && n.url.replace(/\/+$/, '') !== String(updatesUrl).replace(/\/+$/, '')) {
        add('error', `${n.platform}-native-updates-url-mismatch`, `${n.where} is "${n.url}" but updates.url is "${updatesUrl}".`, `The native value wins while ${n.platform}/ is committed: run \`npx expo prebuild --platform ${n.platform}\` or update it.`, n.file);
      }
    }
    const rtConfig = config[n.platform]?.runtimeVersion ?? config.runtimeVersion;
    if (n.runtimeVersion && typeof rtConfig === 'string' && n.runtimeVersion !== rtConfig) {
      add('error', `${n.platform}-native-runtime-version-mismatch`, `${n.rtWhere} is "${n.runtimeVersion}" but runtimeVersion is "${rtConfig}".`, `The native value wins while ${n.platform}/ is committed: run \`npx expo prebuild --platform ${n.platform}\` or update it.`, n.file);
    }
  }

  // --- eas.json -------------------------------------------------------------
  let eas = null;
  if (!hasEasJson) {
    if (usesEas) add('warning', 'missing-eas-json', 'eas.json not found.', 'Run `eas build:configure` if you build with EAS.');
    else add('info', 'missing-eas-json', 'eas.json not found — treating this as a project that does not build with EAS.', 'Run `eas build:configure` if you build with EAS.');
  } else {
    try {
      eas = readJson(dir, 'eas.json');
    } catch (err) {
      add('error', 'invalid-eas-json', err.message, 'Fix the syntax (comments and trailing commas are fine).', 'eas.json');
    }
  }
  if (eas) {
    if (!eas.cli?.appVersionSource) {
      add('warning', 'missing-app-version-source', 'eas.json cli.appVersionSource is not set.', 'Set it to "remote" (EAS manages build numbers) or "local".', 'eas.json');
    }
    const profiles = eas.build ?? {};
    // The default profile and everything it extends: a mismatch there ships to the store.
    const shipping = new Set();
    for (let cur = DEFAULT_BUILD_PROFILE; cur && profiles[cur] && !shipping.has(cur); cur = profiles[cur]?.extends) shipping.add(cur);
    for (const [name, p] of Object.entries(profiles)) {
      if (p?.extends && !profiles[p.extends]) {
        add('error', 'unknown-extends', `build profile "${name}" extends "${p.extends}", which does not exist.`, `Add a "${p.extends}" profile or fix the name.`, 'eas.json');
      }
      for (const [key, value] of Object.entries(p?.env ?? {})) {
        if (!EAS_ENV_KEYS.has(key) || typeof value !== 'string') continue;
        const id = value.match(UUID)?.[0];
        if (projectId && id && !sameId(id, projectId)) {
          const level = shipping.has(name) ? 'error' : 'warning';
          add(level, 'env-project-id-mismatch', `build profile "${name}" sets ${key}=${id}, but extra.eas.projectId is ${projectId}.`, level === 'error' ? 'Use the same project ID everywhere — push tokens and updates are tied to it.' : 'Fine if this profile deliberately targets a separate EAS project (app variants); otherwise use the same project ID everywhere.', 'eas.json');
        }
      }
    }
    for (const [name, p] of Object.entries(eas.submit ?? {})) {
      if (p?.extends && !(eas.submit ?? {})[p.extends]) {
        add('error', 'unknown-extends', `submit profile "${name}" extends "${p.extends}", which does not exist.`, `Add a "${p.extends}" submit profile or fix the name.`, 'eas.json');
      }
    }
  }

  // --- hard-coded project IDs in app code and .env files --------------------
  if (projectId && IS_UUID.test(projectId)) {
    walkSources(dir, (file) => {
      const lines = fs.readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (!/projectId/i.test(line) || line.includes(IGNORE) || (i > 0 && lines[i - 1].includes(IGNORE))) return;
        for (const m of line.matchAll(CODE_PROJECT_ID)) {
          if (!sameId(m[2], projectId)) {
            add('error', 'code-project-id-mismatch', `hard-coded project ID ${m[2]} differs from extra.eas.projectId (${projectId}).`, `Read it from Constants.expoConfig?.extra?.eas?.projectId instead of hard-coding it — Expo push tokens are tied to the project ID they were created for. (Add \`// ${IGNORE}\` if this is intentional.)`, `${path.relative(dir, file)}:${i + 1}`);
          }
        }
      });
    });
    let envFiles = [];
    try { envFiles = fs.readdirSync(dir).filter((f) => /^\.env(\..+)?$/.test(f) && !/\.(example|sample|template)$/.test(f)); } catch { /* ignore */ }
    for (const f of envFiles.sort()) {
      let text;
      try { text = fs.readFileSync(path.join(dir, f), 'utf8'); } catch { continue; }
      const strict = ['.env', '.env.local', '.env.production', '.env.production.local'].includes(f);
      for (const { key, value, line, raw } of parseEnvFile(text)) {
        if (!EAS_ENV_KEYS.has(key) || raw.includes(IGNORE)) continue;
        const id = value.match(UUID)?.[0];
        if (id && !sameId(id, projectId)) {
          add(strict ? 'error' : 'warning', 'env-file-project-id-mismatch', `${f} sets ${key}=${id}, but extra.eas.projectId is ${projectId}.`, 'Use the same project ID everywhere — push tokens and updates are tied to it.', `${f}:${line}`);
        }
      }
    }
  }

  // --- native projects ------------------------------------------------------
  if (ios && iosId) {
    if (ios.structured) {
      const results = ios.targets.map((t) => ({ t, bad: t.configs.filter((c) => c.bundleId && c.bundleId !== iosId) }));
      const literal = results.filter((r) => r.t.configs.some((c) => c.bundleId));
      if (literal.length && !literal.some((r) => r.bad.length === 0)) {
        for (const { t, bad } of literal) {
          const release = bad.filter((c) => /release/i.test(c.name));
          const other = bad.filter((c) => !/release/i.test(c.name));
          const describe = (cs) => cs.map((c) => `${c.name}: "${c.bundleId}"`).join(', ');
          if (release.length || !other.length) {
            add('error', 'ios-native-bundle-id-mismatch', `ios.bundleIdentifier is "${iosId}" but Xcode target "${t.name}" uses ${describe(bad)}.`, 'With an ios/ folder, the native project wins: run `npx expo prebuild --platform ios` or update the Xcode project.', ios.file);
          } else {
            add('warning', 'ios-native-bundle-id-mismatch', `ios.bundleIdentifier is "${iosId}" but Xcode target "${t.name}" uses ${describe(other)} (non-release configuration).`, 'Fine if that configuration deliberately uses a different ID; otherwise run `npx expo prebuild --platform ios`.', ios.file);
          }
        }
      }
    } else if (ios.ids.length && !ios.ids.includes(iosId)) {
      add('error', 'ios-native-bundle-id-mismatch', `ios.bundleIdentifier is "${iosId}" but the Xcode project uses ${ios.ids.map((x) => `"${x}"`).join(', ')}.`, 'With an ios/ folder, the native project wins: run `npx expo prebuild --platform ios` or update the Xcode project.', ios.file);
    }
  }
  if (ios && eas?.cli?.appVersionSource === 'local' && config.version && ios.versions.length && !ios.versions.some((v) => sameVersion(v, config.version))) {
    add('warning', 'ios-version-mismatch', `version is ${config.version} but the Xcode project's MARKETING_VERSION is ${ios.versions.join(', ')}.`, 'With appVersionSource "local", keep them in sync (or run prebuild).', ios.file);
  }
  if (android) {
    if (android.flavors.length) {
      add('info', 'android-flavors', `android/app defines product flavors: ${android.flavors.map((f) => `${f.name}${f.applicationId ? ` (${f.applicationId})` : f.applicationIdSuffix ? ` (suffix ${f.applicationIdSuffix})` : ''}`).join(', ')}.`, 'Flavor application IDs are not compared with android.package — check the flavor you ship.', android.file);
    }
    if (androidId && android.appId && android.appId !== androidId) {
      add('error', 'android-native-package-mismatch', `android.package is "${androidId}" but android/app uses applicationId "${android.appId}".`, 'With an android/ folder, the native project wins: run `npx expo prebuild --platform android` or update build.gradle.', android.file);
    } else if (androidId && android.appIdIsVariable) {
      add('info', 'android-application-id-variable', 'android/app sets applicationId from a variable, so it was not compared with android.package.', 'Make sure the value it resolves to matches.', android.file);
    }
    if (eas?.cli?.appVersionSource === 'local' && config.version && android.versionName && !sameVersion(android.versionName, config.version)) {
      add('warning', 'android-version-mismatch', `version is ${config.version} but android/app versionName is ${android.versionName}.`, 'With appVersionSource "local", keep them in sync (or run prebuild).', android.file);
    }
  }

  return { info, issues };
}
