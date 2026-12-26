// Consistency checks for an Expo / EAS project's identity and build config:
// projectId, slug, bundle identifiers, updates URL, eas.json profiles and the
// native ios/ and android/ projects.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { parseJson5 } from './json5.js';

const HEX = '[0-9a-fA-F]';
const UUID_SRC = `${HEX}{8}-${HEX}{4}-${HEX}{4}-${HEX}{4}-${HEX}{12}`;
const UUID = new RegExp(`\\b${UUID_SRC}\\b`, 'g');
const IS_UUID = new RegExp(`^${UUID_SRC}$`);
const SLUG = /^[a-zA-Z0-9_-]+$/;
const IOS_BUNDLE = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const ANDROID_PACKAGE = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/;
const SOURCE_EXT = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs']);
// Skipped wherever they appear: dependencies and test code.
const SKIP_DIRS = new Set(['node_modules', '__tests__', '__mocks__', 'e2e']);
// Skipped only at the project root: native projects and build output. A folder
// such as src/push/ios/ or src/build/ is app code and is scanned.
const SKIP_ROOT_DIRS = new Set(['ios', 'android', 'dist', 'build', 'web-build', 'coverage']);
const SKIP_FILE = /\.(test|spec)\.[cm]?[jt]sx?$|^app\.config\.[cm]?[jt]s$/;
// Same order as @expo/config: app.config.json wins over app.json.
const STATIC_CONFIGS = ['app.config.json', 'app.json'];
// The only dynamic config files @expo/config looks for (app.config.mjs / .cjs are ignored by Expo).
const DYNAMIC_CONFIGS = ['app.config.ts', 'app.config.js'];
// Env keys that by convention carry the EAS project ID (not other services' "project IDs").
const EAS_ENV_KEYS = new Set(['EAS_PROJECT_ID', 'EXPO_PUBLIC_EAS_PROJECT_ID', 'EXPO_PROJECT_ID', 'EXPO_PUBLIC_PROJECT_ID']);
const IDENT = '[A-Za-z_$][\\w$]*';
// `projectId: '<uuid>'`, `"projectId": "<uuid>"`, `projectId = '<uuid>'` (the value may be on
// the next line). Case-sensitive and anchored, so `sentryProjectId` / `my_projectId` do not match.
const CODE_PROJECT_ID = new RegExp(`(?<![\\w$])(["']?)projectId\\1\\s*(?::\\s*string\\s*)?[:=]\\s*(["'\`])(${UUID_SRC})\\2`, 'g');
// `projectId: SOME_CONSTANT` — the constant is then looked up in the same file.
const CODE_PROJECT_ID_REF = new RegExp(`(?<![\\w$])(["']?)projectId\\1\\s*[:=]\\s*(${IDENT})(?![\\w$.(\\[])`, 'g');
const CODE_CONST = new RegExp(`\\b(?:const|let|var)\\s+(${IDENT})\\s*(?::\\s*string\\s*)?=\\s*(["'\`])(${UUID_SRC})\\2`, 'g');
const IGNORE = 'eas-config-check-ignore';
const DEFAULT_BUILD_PROFILE = 'production';

const isVariable = (v) => /\$\(|\$\{/.test(v);
const sameId = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const describeType = (v) => (v === null ? 'null' : Array.isArray(v) ? 'an array' : `a ${typeof v}`);

/**
 * Remove // and /* *\/ comments, string-aware (both quote styles). Used for
 * eas.json and Gradle scripts.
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

/**
 * Replace // and /* *\/ comments in JS / TS source with spaces. Every character keeps
 * its index and its line, so matches found afterwards still point at the right place.
 * Strings and template literals are left alone ("https://…" is not a comment).
 */
export function blankJsComments(text) {
  let out = '';
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const n = text[i + 1];
    if (quote) {
      out += c;
      if (c === '\\') { out += n ?? ''; i++; }
      else if (c === quote || (c === '\n' && quote !== '`')) quote = null; // ' and " never span lines
    } else if (c === '"' || c === "'" || c === '`') {
      quote = c; out += c;
    } else if (c === '\\') {
      out += c + (n ?? ''); i++; // an escaped "/" inside a regex literal: /https?:\/\//
    } else if (c === '/' && n === '/') {
      while (i < text.length && text[i] !== '\n') { out += text[i] === '\r' ? '\r' : ' '; i++; }
      i--;
    } else if (c === '/' && n === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end === -1 ? text.length : end + 2;
      out += text.slice(i, stop).replace(/[^\n\r]/g, ' ');
      i = stop - 1;
    } else {
      out += c;
    }
  }
  return out;
}

const stripXmlComments = (text) => text.replace(/<!--[\s\S]*?-->/g, '');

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

/** JSON with comments and trailing commas (used for eas.json). */
export function parseJson5ish(text) {
  text = String(text).replace(/^\uFEFF/, '');
  try {
    return JSON.parse(text);
  } catch {
    return JSON.parse(stripTrailingCommas(stripComments(text)));
  }
}

/**
 * Full JSON5, which is what Expo reads app.json / app.config.json with, and what
 * EAS CLI falls back to for eas.json. A leading UTF-8 BOM is accepted.
 */
function parseAppJson(text) {
  text = String(text).replace(/^\uFEFF/, '');
  try {
    return JSON.parse(text);
  } catch {
    return parseJson5(text);
  }
}

/** A config file that could not be used: broken syntax, or not an object. */
export class ConfigFileError extends Error {
  constructor(file, message) {
    super(message);
    this.name = 'ConfigFileError';
    this.file = file;
  }
}

function readJson(dir, rel, parse = parseJson5ish) {
  const text = fs.readFileSync(path.join(dir, rel), 'utf8');
  let json;
  try {
    json = parse(text);
  } catch (err) {
    throw new ConfigFileError(rel, `${rel} is not valid JSON: ${err.message}`);
  }
  if (!isObject(json)) throw new ConfigFileError(rel, `${rel} must contain a JSON object, but it contains ${describeType(json)}.`);
  return json;
}

/** `profile` names a build profile that eas.json does not have. `profiles` lists the ones it has. */
export class UnknownProfileError extends Error {
  constructor(profile, profiles, message) {
    super(message);
    this.name = 'UnknownProfileError';
    this.profile = profile;
    this.profiles = profiles;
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

/** The message part of a CLI's error output: no stack frames, no repeats. */
function errorLines(text) {
  const out = [];
  for (const raw of String(text ?? '').split('\n')) {
    const line = raw.trimEnd();
    if (/^\s+at /.test(line)) break;
    if (line.trim() && !out.includes(line)) out.push(line);
    if (out.length === 8) break;
  }
  return out.join('\n');
}

function resolveWithExpoCli(dir, cli) {
  const args = [cli, 'config', '--type', 'public'];
  const run = (extra) => execFileSync(process.execPath, [...args, ...extra], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  let out;
  try {
    out = run(['--json']);
  } catch (err) {
    let detail = errorLines(err.stderr);
    if (!detail) {
      // With --json the Expo CLI can fail without printing anything; ask again for the message.
      try { run([]); } catch (again) { detail = errorLines(again.stderr) || errorLines(again.stdout); }
    }
    throw new Error(`--resolve failed: \`expo config --type public\` exited with code ${err.status ?? '?'}.${detail ? `\n${detail}` : ' Run `npx expo config --type public` in the project to see why.'}`);
  }
  let config;
  try {
    config = JSON.parse(out);
  } catch {
    throw new Error('--resolve failed: `expo config --type public --json` did not print JSON. Run it in the project to see what it prints.');
  }
  if (!isObject(config)) throw new Error('--resolve failed: `expo config --type public --json` did not print a config object.');
  return config;
}

/**
 * Load the Expo app config. Static JSON by default; `resolve` evaluates the config
 * with the project's own Expo CLI (this executes app.config.js / app.config.ts).
 * It never downloads Expo: if `expo` is not installed, it throws.
 */
export function loadAppConfig(dir, { resolve = false } = {}) {
  dir = path.resolve(dir);
  const dynamic = DYNAMIC_CONFIGS.find((f) => fs.existsSync(path.join(dir, f)));
  if (resolve) {
    const cli = localExpoCli(dir);
    if (!cli) {
      throw new Error('--resolve needs the project\'s own "expo" package, but it is not installed here. Run your package manager\'s install first — eas-config-check will not download Expo for you.');
    }
    return { config: resolveWithExpoCli(dir, cli), source: 'expo config', dynamic, hasExpoKey: true };
  }
  for (const f of STATIC_CONFIGS) {
    if (fs.existsSync(path.join(dir, f))) {
      const json = readJson(dir, f, parseAppJson);
      if (json.expo != null && !isObject(json.expo)) throw new ConfigFileError(f, `${f}: "expo" must be an object, but it is ${describeType(json.expo)}.`);
      // Same rule as @expo/config: the "expo" object if there is one, else the root.
      return { config: json.expo ?? json, source: f, dynamic, hasExpoKey: isObject(json.expo) };
    }
  }
  return { config: null, source: null, dynamic, hasExpoKey: false };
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
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name) || (d === dir && SKIP_ROOT_DIRS.has(e.name))) continue;
        stack.push(full);
      } else if (SOURCE_EXT.has(path.extname(e.name)) && !SKIP_FILE.test(e.name)) onFile(full);
    }
  }
}

/**
 * Hard-coded EAS project IDs in one source file: `projectId: '<uuid>'` values, constants
 * that a `projectId:` refers to, and constants named like an EAS env key.
 * Comments are not searched. Returns [{ line, id }] for every one, whatever its value.
 */
export function findHardCodedProjectIds(text) {
  if (!/projectId|PROJECT_ID/.test(text)) return [];
  const lines = text.split('\n'); // the original text: the ignore marker is itself a comment
  text = blankJsComments(text);
  const lineOf = (index) => text.slice(0, index).split('\n').length;
  const ignored = (line) => lines[line - 1]?.includes(IGNORE) || (line > 1 && lines[line - 2].includes(IGNORE));
  const found = new Map();
  const hit = (startIndex, idIndex, id) => {
    const line = lineOf(idIndex);
    if (ignored(line) || ignored(lineOf(startIndex)) || found.has(line)) return;
    found.set(line, id);
  };
  for (const m of text.matchAll(CODE_PROJECT_ID)) hit(m.index, m.index + m[0].length - m[3].length - 1, m[3]);
  const referenced = new Set([...text.matchAll(CODE_PROJECT_ID_REF)].map((m) => m[2]));
  for (const m of text.matchAll(CODE_CONST)) {
    if (EAS_ENV_KEYS.has(m[1]) || referenced.has(m[1])) hit(m.index, m.index + m[0].length - m[3].length - 1, m[3]);
  }
  return [...found].map(([line, id]) => ({ line, id })).sort((a, b) => a.line - b.line);
}

/**
 * dependencies + devDependencies of the project's package.json. `error` is set when the
 * file exists but cannot be used: the installed packages are then unknown, not "none".
 */
function deps(dir) {
  if (!fs.existsSync(path.join(dir, 'package.json'))) return { all: {}, error: null };
  try {
    const pkg = readJson(dir, 'package.json');
    const part = (v) => (isObject(v) ? v : {});
    return { all: { ...part(pkg.dependencies), ...part(pkg.devDependencies) }, error: null };
  } catch (err) {
    return { all: {}, error: err.message };
  }
}

// --- Xcode project parsing ----------------------------------------------------

/**
 * Return the text of the `{ ... }` block starting at `open` (index of "{"), quote-aware.
 * `quotes` lists the string delimiters of the language: `"` for a pbxproj (where an
 * apostrophe is an ordinary character), `"'` for Gradle.
 */
function block(text, open, quotes = '"') {
  let depth = 0;
  let quote = null;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = null; continue; }
    if (quotes.includes(c)) quote = c;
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

const MARKETING_VERSION_REF = /^\$[({]MARKETING_VERSION[)}]$/;

/**
 * CFBundleShortVersionString of an Info.plist under ios/. `candidates` are paths relative
 * to ios/ (an INFOPLIST_FILE build setting, or <Target>/Info.plist); the first that exists is read.
 * Returns { file, value } (value null when the key is absent), or null when no plist was found.
 */
function iosPlistVersion(dir, iosDir, candidates) {
  for (const c of candidates) {
    if (!c) continue;
    const rel = c.replace(/^\$[({](?:SRCROOT|PROJECT_DIR)[)}]\//, '');
    if (isVariable(rel)) continue;
    const file = path.resolve(iosDir, rel);
    let text;
    try { text = stripXmlComments(fs.readFileSync(file, 'utf8')); } catch { continue; }
    const value = text.match(/<key>CFBundleShortVersionString<\/key>\s*<string>([^<]*)<\/string>/)?.[1].trim() ?? null;
    return { file: path.relative(dir, file), value };
  }
  return null;
}

/**
 * The version an app target ships with. `expo prebuild` writes it into Info.plist
 * (CFBundleShortVersionString) and leaves MARKETING_VERSION alone, so the plist is read first;
 * MARKETING_VERSION counts when the plist refers to it, has no version, or cannot be found.
 * Returns { version, file, key }, or null when the value is not a literal.
 */
function iosVersionSource(plist, marketingVersion, pbxFile) {
  if (plist?.value && !isVariable(plist.value)) return { version: plist.value, file: plist.file, key: 'CFBundleShortVersionString' };
  if (plist?.value && !MARKETING_VERSION_REF.test(plist.value)) return null; // some other build variable
  return marketingVersion ? { version: marketingVersion, file: pbxFile, key: 'MARKETING_VERSION' } : null;
}

/** Bundle identifiers and versions of the app target(s) in an iOS project. */
function iosNative(dir) {
  const iosDir = path.join(dir, 'ios');
  if (!fs.existsSync(iosDir)) return null;
  let entries;
  try { entries = fs.readdirSync(iosDir); } catch { return null; }
  const proj = entries.sort().find((f) => f.endsWith('.xcodeproj'));
  if (!proj) return null;
  const pbx = path.join(iosDir, proj, 'project.pbxproj');
  if (!fs.existsSync(pbx)) return null;
  const text = fs.readFileSync(pbx, 'utf8');
  const objects = pbxObjects(text);
  const rel = path.relative(dir, pbx);
  const projectName = proj.slice(0, -'.xcodeproj'.length);
  const versionSources = [];
  const addVersion = (src) => {
    if (src && !versionSources.some((v) => v.version === src.version && v.file === src.file && v.key === src.key)) versionSources.push(src);
  };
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
      const marketing = version && !isVariable(version) ? version : null;
      addVersion(iosVersionSource(iosPlistVersion(dir, iosDir, [setting(c.body, 'INFOPLIST_FILE'), `${name}/Info.plist`, `${projectName}/Info.plist`]), marketing, rel));
      configs.push({
        name: c.body.match(/\n\s*name\s*=\s*"?([^";]+)"?;\s*$/)?.[1] ?? setting(c.body, 'name') ?? '?',
        bundleId: bundleId && !isVariable(bundleId) ? bundleId : null,
        version: marketing,
      });
    }
    targets.push({ name, configs });
  }
  if (targets.length) {
    const ids = [...new Set(targets.flatMap((t) => t.configs.map((c) => c.bundleId).filter(Boolean)))];
    return { file: rel, structured: true, targets, ids, versions: [...new Set(versionSources.map((v) => v.version))], versionSources };
  }
  // Not a full Xcode project (no PBXNativeTarget found): fall back to a flat scan.
  const ids = new Set();
  const marketing = new Set();
  for (const m of text.matchAll(/PRODUCT_BUNDLE_IDENTIFIER = "?([^";]+)"?;/g)) if (!isVariable(m[1])) ids.add(m[1]);
  for (const m of text.matchAll(/MARKETING_VERSION = "?([^";]+)"?;/g)) if (!isVariable(m[1])) marketing.add(m[1]);
  const plist = iosPlistVersion(dir, iosDir, [...[...text.matchAll(/INFOPLIST_FILE = "?([^";]+)"?;/g)].map((m) => m[1]), `${projectName}/Info.plist`]);
  if (marketing.size) for (const v of marketing) addVersion(iosVersionSource(plist, v, rel));
  else addVersion(iosVersionSource(plist, null, rel));
  return { file: rel, structured: false, targets: [], ids: [...ids], versions: [...new Set(versionSources.map((v) => v.version))], versionSources };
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
      const text = stripXmlComments(fs.readFileSync(file, 'utf8'));
      const str = (key) => text.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`))?.[1] ?? null;
      const enabled = text.match(/<key>EXUpdatesEnabled<\/key>\s*<(true|false)\s*\/>/)?.[1];
      const url = str('EXUpdatesURL');
      return {
        file: path.relative(dir, file),
        url: url && !isVariable(url) ? url : null,
        urlIsVariable: Boolean(url && isVariable(url)),
        runtimeVersion: str('EXUpdatesRuntimeVersion'),
        enabled: enabled === undefined ? null : enabled === 'true',
      };
    }
  }
  return null;
}

// --- Android project parsing --------------------------------------------------

function gradleBlock(text, name) {
  const m = new RegExp(`\\b${name}\\s*\\{`).exec(text);
  return m ? block(text, m.index + m[0].length - 1, '"\'') : null;
}

// A setting is the first word of a statement: `applicationId "x"`, `applicationId = "x"`,
// `applicationId("x")`. The quoted word in `buildConfigField "String", "applicationId", …` is not one.
const GRADLE_STATEMENT = '(?:^|[\\n;{])[ \\t]*';
const gradleLiteral = (text, key) => text?.match(new RegExp(`${GRADLE_STATEMENT}${key}\\s*(?:=\\s*|\\(\\s*)?["']([^"'\\n]+)["']`))?.[1] ?? null;
const gradleSets = (text, key) => text != null && new RegExp(`${GRADLE_STATEMENT}${key}\\b`).test(text);

function androidNative(dir) {
  for (const f of ['build.gradle', 'build.gradle.kts']) {
    const file = path.join(dir, 'android', 'app', f);
    if (!fs.existsSync(file)) continue;
    const text = stripComments(fs.readFileSync(file, 'utf8'));
    // Only defaultConfig: an applicationId inside productFlavors belongs to that flavor.
    const defaultConfig = gradleBlock(text, 'defaultConfig');
    let appId = gradleLiteral(defaultConfig, 'applicationId');
    let appIdIsVariable = !appId && gradleSets(defaultConfig, 'applicationId');
    // "com.acme.${suffix}" / "com.acme.$suffix": a string, but not a literal value.
    if (appId?.includes('$')) { appId = null; appIdIsVariable = true; }
    let versionName = gradleLiteral(defaultConfig, 'versionName');
    if (versionName?.includes('$')) versionName = null;
    const flavorsBlock = gradleBlock(text, 'productFlavors');
    const flavors = [];
    if (flavorsBlock) {
      const re = /(?:create\s*\(\s*["']([\w-]+)["']\s*\)|\b([\w-]+))\s*\{/g;
      let m;
      while ((m = re.exec(flavorsBlock))) {
        const body = block(flavorsBlock, m.index + m[0].length - 1, '"\'');
        flavors.push({ name: m[1] ?? m[2], applicationId: gradleLiteral(body, 'applicationId'), applicationIdSuffix: gradleLiteral(body, 'applicationIdSuffix') });
        re.lastIndex = m.index + m[0].length + body.length;
      }
    }
    return { file: path.relative(dir, file), appId, appIdIsVariable, versionName, flavors };
  }
  return null;
}

/**
 * expo-updates values from android/app/src/main/AndroidManifest.xml (resolving @string/ refs).
 * Returns null when there is no manifest; otherwise every value may be null.
 */
function androidUpdatesManifest(dir) {
  const main = path.join(dir, 'android', 'app', 'src', 'main');
  const file = path.join(main, 'AndroidManifest.xml');
  if (!fs.existsSync(file)) return null;
  const text = stripXmlComments(fs.readFileSync(file, 'utf8'));
  let strings = null;
  const resolveRef = (v) => {
    const ref = v?.match(/^@string\/(\w+)$/)?.[1];
    if (!ref) return v;
    if (strings === null) {
      try { strings = stripXmlComments(fs.readFileSync(path.join(main, 'res', 'values', 'strings.xml'), 'utf8')); } catch { strings = ''; }
    }
    return strings.match(new RegExp(`<string\\s+name\\s*=\\s*["']${ref}["'][^>]*>([^<]*)</string>`))?.[1] ?? null;
  };
  const attr = (tag, name) => tag.match(new RegExp(`\\bandroid:${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`))?.slice(1).find((x) => x !== undefined) ?? null;
  const tags = text.match(/<meta-data\b[^>]*>/g) ?? [];
  const meta = (name) => {
    const tag = tags.find((t) => attr(t, 'name') === name);
    return tag ? resolveRef(attr(tag, 'value')) : null;
  };
  // A manifest placeholder such as ${updatesUrl} is filled in by Gradle: present, but unknown here.
  const literal = (v) => (v && !isVariable(v) ? v : null);
  const url = meta('expo.modules.updates.EXPO_UPDATE_URL');
  const runtimeVersion = meta('expo.modules.updates.EXPO_RUNTIME_VERSION');
  const enabled = meta('expo.modules.updates.ENABLED');
  return {
    file: path.relative(dir, file),
    url: literal(url),
    urlIsVariable: Boolean(url && isVariable(url)),
    runtimeVersion: literal(runtimeVersion),
    enabled: enabled === 'true' ? true : enabled === 'false' ? false : null,
  };
}

/** "1.0" and "1.0.0" are the same version; "1.0.0-beta" and "1.0.0-rc" are not. */
function sameVersion(a, b) {
  const norm = (v) => {
    const parts = String(v).trim().split('.').map((p) => (/^\d+$/.test(p) ? String(Number(p)) : p));
    while (parts.length > 1 && parts[parts.length - 1] === '0') parts.pop();
    return parts.join('.');
  };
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
 * @param {{resolve?: boolean, profile?: string}} [opts]  `profile` limits the eas.json build-profile
 *   checks to that profile and the profiles it extends; an unknown name throws UnknownProfileError.
 */
export function runChecks(dir, opts = {}) {
  dir = path.resolve(dir);
  const onlyProfile = opts.profile ?? null;
  if (onlyProfile !== null && (typeof onlyProfile !== 'string' || onlyProfile === '')) {
    throw new TypeError('profile must be a non-empty string: the name of an eas.json build profile.');
  }
  const issues = [];
  const add = (level, id, message, fix, file) => issues.push({ level, id, message, fix, file });
  const info = {};

  let loaded;
  try {
    loaded = loadAppConfig(dir, opts);
  } catch (err) {
    if (!(err instanceof ConfigFileError)) throw err;
    info.configSource = err.file;
    info.coverage = 'none';
    add('error', 'invalid-app-config', err.message, 'Fix the file (JSON5 is accepted, as in Expo: comments, trailing commas, unquoted keys, single quotes).', err.file);
    return { info, issues };
  }
  const { config, source, dynamic } = loaded;
  info.configSource = source;
  if (!config) {
    info.coverage = 'none';
    if (dynamic) {
      add('warning', 'dynamic-config', `${dynamic} is a dynamic config, so nothing was checked.`, 'Re-run with --resolve to evaluate it with the project\'s Expo CLI (this runs your config file).', dynamic);
    } else {
      add('error', 'no-app-config', 'No app.json or app.config.json found — is this an Expo project root?', 'Run the command from the folder that contains app.json.');
    }
    return { info, issues };
  }
  // A dynamic config can add or replace anything in the static file, so without --resolve
  // a value missing from app.json is not known to be missing.
  const partial = Boolean(dynamic) && !opts.resolve;
  info.coverage = partial ? 'partial' : 'full';
  if (partial) {
    add('warning', 'dynamic-config', `${dynamic} exists, so the values in ${source} may be overridden at build time.`, 'Re-run with --resolve to check the resolved config.', dynamic);
  }

  const { all: d, error: packageJsonError } = deps(dir);
  // package.json is there but unreadable: what is installed is unknown, not "nothing".
  const depsKnown = !packageJsonError;
  const easFile = path.join(dir, 'eas.json');
  const hasEasJson = fs.existsSync(easFile);
  const usesEas = hasEasJson || Boolean(d['expo-updates']);
  // app.json without an "expo" object, in a project that does not depend on expo or EAS:
  // React Native's own app.json ({ name, displayName }), not an Expo config.
  const bare = !opts.resolve && !loaded.hasExpoKey && depsKnown && !d.expo && !usesEas && !dynamic;
  const ios = iosNative(dir);
  const android = androidNative(dir);
  if (ios) info.iosNative = ios;
  if (android) info.androidNative = android;

  /** A "value is not set" finding: skipped for bare React Native, info when a dynamic config may set it. */
  const missing = (level, id, message, fix, file) => {
    if (bare) return;
    if (partial) {
      const short = message.replace(/ \(fine without EAS[^)]*\)/, '').replace(/;.*$/, '').replace(/\.$/, '');
      add('info', id, `${short} in ${source} (${dynamic} may set it — not checked without --resolve).`, 'Re-run with --resolve to check the resolved config.', file);
    }
    else add(level, id, message, fix, file);
  };
  if (packageJsonError) {
    add('warning', 'invalid-package-json', `${packageJsonError} The installed packages are unknown, so the checks that depend on expo-updates being installed were skipped.`, 'Fix package.json, then run the check again.', 'package.json');
  }
  if (bare) {
    add('info', 'bare-react-native', `${source} has no "expo" object and "expo" is not a dependency — treating this as a bare React Native project, so slug, projectId, owner and identifier requirements were skipped.`, 'Nothing to do unless this is meant to be an Expo project.', source);
  }

  const platforms = Array.isArray(config.platforms) ? config.platforms : ['ios', 'android'];
  const wants = { ios: platforms.includes('ios'), android: platforms.includes('android') };

  const projectId = config.extra?.eas?.projectId;
  info.projectId = projectId ?? null;
  info.slug = config.slug ?? null;
  info.owner = config.owner ?? null;

  // --- identity -------------------------------------------------------------
  if (projectId == null || projectId === '') {
    if (usesEas) missing('error', 'missing-project-id', 'extra.eas.projectId is missing.', 'Run `eas init` to link the project, or copy the ID from expo.dev → your project.', source);
    else missing('info', 'missing-project-id', 'extra.eas.projectId is not set (fine without EAS: no eas.json and no expo-updates).', 'Run `eas init` if you start using EAS Build, Update or Expo push.', source);
  } else if (typeof projectId !== 'string' || !IS_UUID.test(projectId)) {
    add('error', 'invalid-project-id', `extra.eas.projectId ${JSON.stringify(projectId)} is not a valid UUID.`, 'Copy the project ID from expo.dev → your project.', source);
  }
  const validProjectId = typeof projectId === 'string' && IS_UUID.test(projectId) ? projectId : null;
  if (config.slug == null || config.slug === '') missing('error', 'missing-slug', 'slug is missing.', 'Add a slug that matches the project on expo.dev.', source);
  else if (typeof config.slug !== 'string') add('error', 'invalid-slug', `slug must be a string, but it is ${describeType(config.slug)}.`, 'Use a URL-friendly slug that matches expo.dev.', source);
  else if (!SLUG.test(config.slug)) add('error', 'invalid-slug', `slug "${config.slug}" may only contain letters, numbers, "-" and "_".`, 'Use a URL-friendly slug that matches expo.dev.', source);
  if (config.owner != null && typeof config.owner !== 'string') {
    add('error', 'invalid-owner', `owner must be a string, but it is ${describeType(config.owner)}.`, 'Set "owner" to the Expo account or organisation name, or remove it.', source);
  } else if (!config.owner) {
    missing('info', 'missing-owner', 'owner is not set; Expo uses the account that is logged in.', 'Set "owner" to the Expo account or organisation that owns the project if more than one account builds it.', source);
  }

  const iosId = config.ios?.bundleIdentifier ?? undefined;
  const androidId = config.android?.package ?? undefined;
  if (iosId === undefined) {
    if (ios?.ids.length) add('info', 'ios-bundle-id-from-native', `ios.bundleIdentifier is not set in ${source}; the Xcode project uses ${ios.ids.map((x) => `"${x}"`).join(', ')}.`, 'Nothing to do: the committed Xcode project defines it.', ios.file);
    else if (wants.ios) missing('warning', 'missing-ios-bundle-id', 'ios.bundleIdentifier is not set.', 'Set it before building for iOS.', source);
  } else if (typeof iosId !== 'string') add('error', 'invalid-ios-bundle-id', `ios.bundleIdentifier must be a string, but it is ${describeType(iosId)}.`, 'Use letters, numbers, "-" and dots, e.g. com.company.app.', source);
  else if (!IOS_BUNDLE.test(iosId)) add('error', 'invalid-ios-bundle-id', `ios.bundleIdentifier "${iosId}" is not a valid reverse-DNS identifier.`, 'Use letters, numbers, "-" and dots, e.g. com.company.app.', source);
  if (androidId === undefined) {
    if (android?.appId) add('info', 'android-package-from-native', `android.package is not set in ${source}; android/app uses applicationId "${android.appId}".`, 'Nothing to do: the committed Gradle project defines it.', android.file);
    else if (wants.android) missing('warning', 'missing-android-package', 'android.package is not set.', 'Set it before building for Android.', source);
  } else if (typeof androidId !== 'string') add('error', 'invalid-android-package', `android.package must be a string, but it is ${describeType(androidId)}.`, 'Each segment must start with a letter; only letters, numbers and "_" (no "-").', source);
  else if (!ANDROID_PACKAGE.test(androidId)) add('error', 'invalid-android-package', `android.package "${androidId}" is not a valid Java package name.`, 'Each segment must start with a letter; only letters, numbers and "_" (no "-").', source);
  const validIosId = typeof iosId === 'string' ? iosId : null;
  const validAndroidId = typeof androidId === 'string' ? androidId : null;

  // --- updates --------------------------------------------------------------
  const updatesEnabled = config.updates?.enabled !== false;
  const rawUpdatesUrl = config.updates?.url ?? undefined;
  const updatesUrl = typeof rawUpdatesUrl === 'string' && rawUpdatesUrl ? rawUpdatesUrl : undefined;
  const urlFix = validProjectId ? `Set it to https://u.expo.dev/${validProjectId}.` : 'Run `eas update:configure`.';
  if (rawUpdatesUrl !== undefined && updatesUrl === undefined && updatesEnabled) {
    add('error', 'invalid-updates-url', `updates.url must be a URL string, but it is ${rawUpdatesUrl === '' ? 'empty' : describeType(rawUpdatesUrl)}.`, urlFix, source);
  }
  if (updatesUrl && updatesEnabled) {
    let parsed = null;
    try { parsed = new URL(updatesUrl); } catch { /* reported below */ }
    const firstSegment = parsed?.pathname.split('/').filter(Boolean)[0] ?? '';
    if (!parsed) {
      add('error', 'invalid-updates-url', `updates.url "${updatesUrl}" is not a valid URL.`, urlFix, source);
    } else if (parsed.hostname === 'u.expo.dev' && !IS_UUID.test(firstSegment)) {
      add('error', 'invalid-updates-url', `updates.url "${updatesUrl}" does not contain a valid project ID.`, urlFix, source);
    } else {
      const urlId = updatesUrl.match(UUID)?.[0];
      if (validProjectId && urlId && !sameId(urlId, validProjectId)) {
        add('error', 'updates-url-mismatch', `updates.url points at project ${urlId}, but extra.eas.projectId is ${validProjectId}.`, `Set updates.url to https://u.expo.dev/${validProjectId}.`, source);
      }
    }
    if (depsKnown && !d['expo-updates']) add('warning', 'updates-url-without-package', 'updates.url is set but expo-updates is not installed.', 'Run `npx expo install expo-updates`, or remove the updates config.', 'package.json');
  }
  const hasRuntimeVersion = [config.runtimeVersion, config.ios?.runtimeVersion, config.android?.runtimeVersion].some((v) => v != null);
  if (depsKnown && !d['expo-updates'] && updatesEnabled && hasRuntimeVersion && !updatesUrl) {
    add('warning', 'runtime-version-without-package', 'runtimeVersion is set but expo-updates is not installed.', 'Run `npx expo install expo-updates`, or remove runtimeVersion.', 'package.json');
  }
  if (d['expo-updates'] && updatesEnabled) {
    if (rawUpdatesUrl === undefined) missing('warning', 'updates-missing-url', 'expo-updates is installed but updates.url is not set.', 'Run `eas update:configure`.', source);
    const noRuntime = ['ios', 'android'].filter((p) => wants[p] && (config[p]?.runtimeVersion ?? config.runtimeVersion) == null);
    if (noRuntime.length === 2) missing('warning', 'updates-missing-runtime-version', 'expo-updates is installed but runtimeVersion is not set.', 'Set runtimeVersion (e.g. { "policy": "appVersion" }) so updates only reach compatible builds.', source);
    else for (const p of noRuntime) missing('warning', 'updates-missing-runtime-version', `expo-updates is installed but no runtimeVersion applies to ${p}.`, `Set ${p}.runtimeVersion or a top-level runtimeVersion.`, source);
  }

  // Committed native projects carry their own copy of the updates config (prebuild writes it
  // into Expo.plist / AndroidManifest.xml), so it can drift from app.json.
  const nativeUpdates = [];
  if (ios) {
    nativeUpdates.push({ platform: 'ios', key: 'EXUpdatesURL', where: 'Expo.plist EXUpdatesURL', rtWhere: 'EXUpdatesRuntimeVersion', missingFile: ios.file, missingWhat: 'no Expo.plist with EXUpdatesURL was found under ios/', ...iosExpoPlist(dir) });
  }
  const manifest = android ? androidUpdatesManifest(dir) : null;
  if (manifest) {
    nativeUpdates.push({ platform: 'android', key: 'expo.modules.updates.EXPO_UPDATE_URL', where: 'AndroidManifest expo.modules.updates.EXPO_UPDATE_URL', rtWhere: 'EXPO_RUNTIME_VERSION', missingFile: manifest.file, missingWhat: 'AndroidManifest.xml has no expo.modules.updates.EXPO_UPDATE_URL meta-data', ...manifest });
  }
  for (const n of nativeUpdates) {
    if (n.enabled === false) continue;
    const regenerate = `run \`npx expo prebuild --platform ${n.platform}\``;
    if (n.url) {
      const nativeId = n.url.match(UUID)?.[0];
      if (validProjectId && nativeId && !sameId(nativeId, validProjectId)) {
        add('error', `${n.platform}-native-updates-url-mismatch`, `${n.where} points at project ${nativeId}, but extra.eas.projectId is ${validProjectId}.`, `The committed ${n.platform}/ project has its own copy of this value: ${regenerate} or set it to https://u.expo.dev/${validProjectId}.`, n.file);
      } else if (updatesUrl && updatesEnabled && !(validProjectId && nativeId) && n.url.replace(/\/+$/, '') !== updatesUrl.replace(/\/+$/, '')) {
        add('error', `${n.platform}-native-updates-url-mismatch`, `${n.where} is "${n.url}" but updates.url is "${updatesUrl}".`, `The committed ${n.platform}/ project has its own copy of this value: ${regenerate} or update it.`, n.file);
      }
    } else if (!n.urlIsVariable && updatesUrl && updatesEnabled && d['expo-updates']) {
      add('warning', `${n.platform}-native-updates-missing`, `updates.url is set, but ${n.missingWhat}.`, `\`expo prebuild\` writes the update URL into the native project; a committed ${n.platform}/ folder that was not regenerated since has none. ${regenerate[0].toUpperCase()}${regenerate.slice(1)}, or add ${n.key} by hand.`, n.file ?? n.missingFile);
    }
    const rtConfig = config[n.platform]?.runtimeVersion ?? config.runtimeVersion;
    if (n.runtimeVersion && typeof rtConfig === 'string' && n.runtimeVersion !== rtConfig) {
      add('error', `${n.platform}-native-runtime-version-mismatch`, `${n.rtWhere} is "${n.runtimeVersion}" but runtimeVersion is "${rtConfig}".`, `The committed ${n.platform}/ project has its own copy of this value: ${regenerate} or update it.`, n.file);
    }
  }

  // --- eas.json -------------------------------------------------------------
  let eas = null;
  if (!hasEasJson) {
    if (onlyProfile !== null) throw new UnknownProfileError(onlyProfile, [], `Build profile "${onlyProfile}" not found: there is no eas.json in ${dir}.`);
    if (usesEas) add('warning', 'missing-eas-json', 'eas.json not found.', 'Run `eas build:configure` if you build with EAS.');
    else if (!bare) add('info', 'missing-eas-json', 'eas.json not found — treating this as a project that does not build with EAS.', 'Run `eas build:configure` if you build with EAS.');
  } else {
    try {
      eas = readJson(dir, 'eas.json', parseAppJson);
    } catch (err) {
      add('error', 'invalid-eas-json', err.message, 'Fix the file (JSON5 is accepted, as in EAS CLI: comments, trailing commas, unquoted keys, single quotes).', 'eas.json');
    }
  }
  if (eas) {
    if (!eas.cli?.appVersionSource) {
      add('warning', 'missing-app-version-source', 'eas.json cli.appVersionSource is not set.', 'Set it to "remote" (EAS manages build numbers) or "local".', 'eas.json');
    }
    const profiles = isObject(eas.build) ? eas.build : {};
    const submit = isObject(eas.submit) ? eas.submit : {};
    const parentOf = (set, name) => (typeof set[name]?.extends === 'string' ? set[name].extends : null);
    const chainOf = (name) => {
      const chain = [];
      for (let cur = name; cur !== null && Object.hasOwn(profiles, cur) && !chain.includes(cur); cur = parentOf(profiles, cur)) chain.unshift(cur);
      return chain; // root parent first
    };
    if (onlyProfile !== null && !Object.hasOwn(profiles, onlyProfile)) {
      const names = Object.keys(profiles);
      throw new UnknownProfileError(onlyProfile, names, `Build profile "${onlyProfile}" not found in eas.json. ${names.length ? `Profiles that exist: ${names.join(', ')}.` : 'eas.json has no build profiles.'}`);
    }
    // With `profile`: the profile and everything it extends. The per-profile checks below
    // look at these only; the rest of eas.json is left alone.
    const scope = onlyProfile === null ? Object.keys(profiles) : chainOf(onlyProfile);
    if (onlyProfile !== null) {
      info.profile = onlyProfile;
      info.profileChain = scope;
    }
    const checkExtends = (kind, set, names = Object.keys(set)) => {
      const inCycle = new Set();
      for (const name of names) {
        const parent = parentOf(set, name);
        if (parent !== null && !Object.hasOwn(set, parent)) {
          add('error', 'unknown-extends', `${kind} profile "${name}" extends "${parent}", which does not exist.`, `Add a "${parent}" ${kind === 'build' ? '' : 'submit '}profile or fix the name.`, 'eas.json');
        }
        if (inCycle.has(name)) continue;
        const chain = [name];
        for (let cur = parent; cur !== null && Object.hasOwn(set, cur); cur = parentOf(set, cur)) {
          if (cur === name) {
            chain.forEach((n) => inCycle.add(n));
            add('error', 'extends-cycle', `${kind} profiles extend each other in a loop: ${[...chain, name].map((n) => `"${n}"`).join(' → ')}.`, 'Break the loop: one of these profiles must not extend another.', 'eas.json');
            break;
          }
          if (chain.includes(cur)) break; // leads into a loop that this profile is not part of
          chain.push(cur);
        }
      }
    };
    checkExtends('build', profiles, scope);
    checkExtends('submit', submit);
    // The env a build really gets, as EAS CLI resolves it: the `extends` chain merged child
    // over parent, then the profile's `ios` / `android` block on top. A value is reported where
    // it is written, with the profiles and platforms it reaches.
    const PLATFORMS = ['ios', 'android'];
    const effectiveEnv = (name, platform) => {
      const env = new Map();
      const layer = (profile, block) => {
        const p = profiles[profile];
        const vars = block ? p?.[block]?.env : p?.env;
        for (const [key, value] of Object.entries(isObject(vars) ? vars : {})) env.set(key, { value, profile, block });
      };
      const chain = chainOf(name);
      for (const profile of chain) layer(profile, null);
      for (const profile of chain) layer(profile, platform);
      return env;
    };
    const hasChildren = new Set(Object.keys(profiles).map((name) => parentOf(profiles, name)).filter((p) => p !== null));
    const wrong = new Map(); // where the value is written → the builds it reaches
    // With `profile`, only the env of that one build is resolved (it already holds what the
    // profile inherits), so "reaches" is that profile alone.
    const built = onlyProfile === null ? Object.keys(profiles) : [onlyProfile];
    for (const name of validProjectId ? built : []) {
      for (const platform of PLATFORMS) {
        for (const [key, { value, profile, block }] of effectiveEnv(name, platform)) {
          if (!EAS_ENV_KEYS.has(key) || typeof value !== 'string') continue;
          const id = value.match(UUID)?.[0];
          if (!id || sameId(id, validProjectId)) continue;
          const where = JSON.stringify([profile, block, key]);
          if (!wrong.has(where)) wrong.set(where, { profile, block, key, id, reaches: new Map() });
          const reaches = wrong.get(where).reaches;
          reaches.set(name, [...(reaches.get(name) ?? []), platform]);
        }
      }
    }
    for (const { profile, block, key, id, reaches } of wrong.values()) {
      const builds = [...reaches].map(([name, platforms]) => `"${name}"${platforms.length < PLATFORMS.length ? ` (${platforms.join(', ')})` : ''}`);
      const others = [...reaches.keys()].filter((name) => name !== profile);
      const what = `build profile "${profile}" sets ${key}=${id}${block ? ` in its ${block} env` : ''}, but extra.eas.projectId is ${validProjectId}.`;
      // Worth spelling out when the value travels to other profiles, or covers one platform only.
      const reach = others.length || (!block && reaches.get(profile).length < PLATFORMS.length) ? ` It applies to ${builds.join(', ')} builds.` : '';
      // Only the profile itself gets the value, and every profile that extends it sets its own.
      // Not with `profile`: the caller then asked about a build of exactly this profile.
      const overridden = onlyProfile === null && others.length === 0 && hasChildren.has(profile);
      if (reaches.has(DEFAULT_BUILD_PROFILE)) {
        add('error', 'env-project-id-mismatch', `${what}${reach}`, 'Use the same project ID everywhere — push tokens and updates are tied to it.', 'eas.json');
      } else if (overridden) {
        add('info', 'env-project-id-mismatch', `${what} Every profile that extends "${profile}" sets its own value, so this one only applies if you build "${profile}" itself.`, `Remove it from "${profile}" if that profile is never built on its own.`, 'eas.json');
      } else {
        add('warning', 'env-project-id-mismatch', `${what}${reach}`, 'Fine if this profile deliberately targets a separate EAS project (app variants); otherwise use the same project ID everywhere.', 'eas.json');
      }
    }
  }

  // --- hard-coded project IDs in app code and .env files --------------------
  if (validProjectId) {
    walkSources(dir, (file) => {
      let text;
      try { text = fs.readFileSync(file, 'utf8'); } catch { return; }
      for (const { line, id } of findHardCodedProjectIds(text)) {
        if (sameId(id, validProjectId)) continue;
        add('error', 'code-project-id-mismatch', `hard-coded project ID ${id} differs from extra.eas.projectId (${validProjectId}).`, `Read it from Constants.expoConfig?.extra?.eas?.projectId instead of hard-coding it — Expo push tokens are tied to the project ID they were created for. (Add \`// ${IGNORE}\` if this is intentional.)`, `${path.relative(dir, file)}:${line}`);
      }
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
        if (id && !sameId(id, validProjectId)) {
          add(strict ? 'error' : 'warning', 'env-file-project-id-mismatch', `${f} sets ${key}=${id}, but extra.eas.projectId is ${validProjectId}.`, 'Use the same project ID everywhere — push tokens and updates are tied to it.', `${f}:${line}`);
        }
      }
    }
  }

  // --- native projects ------------------------------------------------------
  const iosFix = 'The committed ios/ project has its own value, which app.json does not change: run `npx expo prebuild --platform ios` or update the Xcode project.';
  if (ios && validIosId) {
    if (ios.structured) {
      const results = ios.targets.map((t) => ({ t, bad: t.configs.filter((c) => c.bundleId && c.bundleId !== validIosId) }));
      const literal = results.filter((r) => r.t.configs.some((c) => c.bundleId));
      if (literal.length && !literal.some((r) => r.bad.length === 0)) {
        for (const { t, bad } of literal) {
          const release = bad.filter((c) => /release/i.test(c.name));
          const other = bad.filter((c) => !/release/i.test(c.name));
          const describe = (cs) => cs.map((c) => `${c.name}: "${c.bundleId}"`).join(', ');
          if (release.length || !other.length) {
            add('error', 'ios-native-bundle-id-mismatch', `ios.bundleIdentifier is "${validIosId}" but Xcode target "${t.name}" uses ${describe(bad)}.`, iosFix, ios.file);
          } else {
            add('warning', 'ios-native-bundle-id-mismatch', `ios.bundleIdentifier is "${validIosId}" but Xcode target "${t.name}" uses ${describe(other)} (non-release configuration).`, 'Fine if that configuration deliberately uses a different ID; otherwise run `npx expo prebuild --platform ios`.', ios.file);
          }
        }
      }
    } else if (ios.ids.length && !ios.ids.includes(validIosId)) {
      add('error', 'ios-native-bundle-id-mismatch', `ios.bundleIdentifier is "${validIosId}" but the Xcode project uses ${ios.ids.map((x) => `"${x}"`).join(', ')}.`, iosFix, ios.file);
    }
  }
  // Same lookup as Expo's prebuild: a platform's own version wins over the top-level one.
  const versionFor = (platform) => {
    for (const [name, v] of [[`${platform}.version`, config[platform]?.version], ['version', config.version]]) {
      if (v == null || v === '') continue;
      if (typeof v !== 'string') {
        if (!issues.some((i) => i.id === 'invalid-version' && i.message.startsWith(`${name} `))) {
          add('error', 'invalid-version', `${name} must be a string, but it is ${describeType(v)}.`, 'Write the version in quotes, e.g. "1.2.0".', source);
        }
        return null;
      }
      return { name, value: v };
    }
    return null;
  };
  const iosVersion = versionFor('ios');
  const androidVersion = versionFor('android');
  if (ios && eas?.cli?.appVersionSource === 'local' && iosVersion && ios.versionSources.length && !ios.versionSources.some((v) => sameVersion(v.version, iosVersion.value))) {
    const fromPlist = ios.versionSources.filter((v) => v.key === 'CFBundleShortVersionString');
    const shown = fromPlist.length ? fromPlist : ios.versionSources;
    const values = [...new Set(shown.map((v) => v.version))].join(', ');
    const files = [...new Set(shown.map((v) => v.file))];
    const where = fromPlist.length ? `CFBundleShortVersionString in ${files.join(', ')}` : 'the Xcode project\'s MARKETING_VERSION';
    add('warning', 'ios-version-mismatch', `${iosVersion.name} is ${iosVersion.value} but ${where} is ${values}.`, 'With appVersionSource "local", keep them in sync (or run prebuild).', files[0]);
  }
  if (android) {
    if (android.flavors.length) {
      add('info', 'android-flavors', `android/app defines product flavors: ${android.flavors.map((f) => `${f.name}${f.applicationId ? ` (${f.applicationId})` : f.applicationIdSuffix ? ` (suffix ${f.applicationIdSuffix})` : ''}`).join(', ')}.`, 'Flavor application IDs are not compared with android.package — check the flavor you ship.', android.file);
    }
    if (validAndroidId && android.appId && android.appId !== validAndroidId) {
      add('error', 'android-native-package-mismatch', `android.package is "${validAndroidId}" but android/app uses applicationId "${android.appId}".`, 'The committed android/ project has its own value, which app.json does not change: run `npx expo prebuild --platform android` or update build.gradle.', android.file);
    } else if (validAndroidId && android.appIdIsVariable) {
      add('info', 'android-application-id-variable', 'android/app sets applicationId from a variable, so it was not compared with android.package.', 'Make sure the value it resolves to matches.', android.file);
    }
    if (eas?.cli?.appVersionSource === 'local' && androidVersion && android.versionName && !sameVersion(android.versionName, androidVersion.value)) {
      add('warning', 'android-version-mismatch', `${androidVersion.name} is ${androidVersion.value} but android/app versionName is ${android.versionName}.`, 'With appVersionSource "local", keep them in sync (or run prebuild).', android.file);
    }
  }

  return { info, issues };
}
