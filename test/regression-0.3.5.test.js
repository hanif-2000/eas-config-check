// Regression tests for 0.3.5. Every test here fails on the 0.3.4 sources.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runChecks } from '../src/index.js';
import { findHardCodedProjectIds } from '../src/checks.js';
import { parseJson5 } from '../src/json5.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(ROOT, 'bin', 'eas-config-check.js');
const PID = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-8888-4777-8666-555555555555';
const UPDATES = { 'expo-updates': '~0.28.0' };
const URL_OK = `https://u.expo.dev/${PID}`;
const BOM = '\uFEFF';
const LOCAL = { cli: { appVersionSource: 'local' }, build: { production: {} } };

function write(root, files) {
  for (const [f, c] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), c);
  }
  return root;
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'eascc35-'));

function project({ app = {}, eas, pkg = {}, files = {} } = {}) {
  const expo = {
    name: 'Demo', slug: 'demo-app', owner: 'acme', version: '1.2.0',
    ios: { bundleIdentifier: 'com.acme.demo' },
    android: { package: 'com.acme.demo' },
    extra: { eas: { projectId: PID } },
    ...app,
  };
  const all = { 'app.json': JSON.stringify({ expo }), 'package.json': JSON.stringify({ name: 'demo', dependencies: pkg }), ...files };
  if (eas !== null) all['eas.json'] = typeof eas === 'string' ? eas : JSON.stringify(eas ?? { cli: { appVersionSource: 'remote' }, build: { production: {} } });
  return write(tmp(), all);
}

/** Minimal but structurally real project.pbxproj with one app target called Demo. */
function pbxproj(configs) {
  let c = ''; const ids = [];
  Object.entries(configs).forEach(([name, cfg], i) => {
    const cid = `C${String(i).padStart(23, '0')}`; ids.push(cid);
    c += `\t\t${cid} /* ${name} */ = {\n\t\t\tisa = XCBuildConfiguration;\n\t\t\tbuildSettings = {\n${cfg.plist ? `\t\t\t\tINFOPLIST_FILE = ${cfg.plist};\n` : ''}${cfg.ver ? `\t\t\t\tMARKETING_VERSION = ${cfg.ver};\n` : ''}\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = "${cfg.id ?? 'com.acme.demo'}";\n\t\t\t};\n\t\t\tname = ${name};\n\t\t};\n`;
  });
  const t = `\t\tAAAAAAAAAAAAAAAAAAAAAAAA /* Demo */ = {\n\t\t\tisa = PBXNativeTarget;\n\t\t\tbuildConfigurationList = BBBBBBBBBBBBBBBBBBBBBBBB;\n\t\t\tname = Demo;\n\t\t\tproductType = "com.apple.product-type.application";\n\t\t};\n`;
  const l = `\t\tBBBBBBBBBBBBBBBBBBBBBBBB = {\n\t\t\tisa = XCConfigurationList;\n\t\t\tbuildConfigurations = (\n${ids.map((x) => `\t\t\t\t${x},`).join('\n')}\n\t\t\t);\n\t\t};\n`;
  return `// !$*UTF8*$!\n{\n\tobjects = {\n${t}${c}${l}\t};\n}\n`;
}
const infoPlist = (version) => `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">\n<dict>\n\t<key>CFBundleShortVersionString</key>\n\t<string>${version}</string>\n\t<key>CFBundleVersion</key>\n\t<string>1</string>\n</dict>\n</plist>\n`;
const gradle = (defaultConfig) => `android {\n    namespace "com.acme.demo"\n    defaultConfig {\n${defaultConfig}\n    }\n}\n`;
const PBX = 'ios/Demo.xcodeproj/project.pbxproj';
const levels = (r) => r.issues.map((i) => `${i.level}:${i.id}`).sort();
const only = (r, id) => r.issues.filter((i) => i.id === id);
const runCli = (...a) => spawnSync(process.execPath, [BIN, ...a], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, NO_COLOR: '1' } });

// --- iOS version: Info.plist first (what `expo prebuild` writes) -----------------

test('iOS version: a prebuilt project (version in Info.plist, MARKETING_VERSION left at 1.0) is clean', () => {
  const both = { Debug: { ver: '1.0', plist: 'Demo/Info.plist' }, Release: { ver: '1.0', plist: 'Demo/Info.plist' } };
  const r = runChecks(project({ app: { version: '2.3.1' }, eas: LOCAL, files: { [PBX]: pbxproj(both), 'ios/Demo/Info.plist': infoPlist('2.3.1') } }));
  assert.deepEqual(r.issues, []);
  assert.deepEqual(r.info.iosNative.versions, ['2.3.1']);
  assert.deepEqual(r.info.iosNative.versionSources, [{ version: '2.3.1', file: path.join('ios', 'Demo', 'Info.plist'), key: 'CFBundleShortVersionString' }]);
  // no INFOPLIST_FILE setting: ios/<Target>/Info.plist is found; "$(SRCROOT)/" and quotes are understood
  assert.deepEqual(runChecks(project({ app: { version: '2.3.1' }, eas: LOCAL, files: { [PBX]: pbxproj({ Release: { ver: '1.0' } }), 'ios/Demo/Info.plist': infoPlist('2.3.1') } })).issues, []);
  assert.deepEqual(runChecks(project({ app: { version: '2.3.1' }, eas: LOCAL, files: { [PBX]: pbxproj({ Release: { ver: '1.0', plist: '"$(SRCROOT)/App Files/Info.plist"' } }), 'ios/App Files/Info.plist': infoPlist('2.3.1') } })).issues, []);
});

test('iOS version: a stale Info.plist is reported and named; $(MARKETING_VERSION) falls back to the Xcode project', () => {
  const stale = runChecks(project({ app: { version: '1.2.0' }, eas: LOCAL, files: { [PBX]: pbxproj({ Release: { ver: '1.2.0' } }), 'ios/Demo/Info.plist': infoPlist('1.0') } }));
  assert.deepEqual(levels(stale), ['warning:ios-version-mismatch']);
  assert.match(stale.issues[0].message, /^version is 1\.2\.0 but CFBundleShortVersionString in ios[\\/]Demo[\\/]Info\.plist is 1\.0\.$/);
  assert.equal(stale.issues[0].file, path.join('ios', 'Demo', 'Info.plist'));

  const viaVariable = (ver) => runChecks(project({ app: { version: '1.2.0' }, eas: LOCAL, files: { [PBX]: pbxproj({ Release: { ver } }), 'ios/Demo/Info.plist': infoPlist('$(MARKETING_VERSION)') } }));
  assert.deepEqual(viaVariable('1.2').issues, []);
  const bad = viaVariable('1.1');
  assert.deepEqual(levels(bad), ['warning:ios-version-mismatch']);
  assert.match(bad.issues[0].message, /the Xcode project's MARKETING_VERSION is 1\.1\./);
  assert.equal(bad.issues[0].file, PBX.split('/').join(path.sep));
  assert.equal(bad.info.iosNative.versionSources[0].key, 'MARKETING_VERSION');
  // some other build variable in the plist: the version is unknown, nothing is compared
  assert.deepEqual(runChecks(project({ app: { version: '1.2.0' }, eas: LOCAL, files: { [PBX]: pbxproj({ Release: { ver: '9.9' } }), 'ios/Demo/Info.plist': infoPlist('$(APP_VERSION)') } })).issues, []);
});

test('version: ios.version / android.version win over the top-level version, as in Expo', () => {
  const files = { [PBX]: pbxproj({ Release: { ver: '1.0' } }), 'ios/Demo/Info.plist': infoPlist('3.0.0'), 'android/app/build.gradle': gradle('        applicationId "com.acme.demo"\n        versionName "2.3.1"') };
  const app = (ios, android) => ({ version: '1.0.0', ios: { bundleIdentifier: 'com.acme.demo', version: ios }, android: { package: 'com.acme.demo', version: android } });
  assert.deepEqual(runChecks(project({ app: app('3.0.0', '2.3.1'), eas: LOCAL, files })).issues, []);
  const r = runChecks(project({ app: app('3.1.0', '2.4.0'), eas: LOCAL, files }));
  assert.deepEqual(levels(r), ['warning:android-version-mismatch', 'warning:ios-version-mismatch']);
  assert.match(only(r, 'ios-version-mismatch')[0].message, /^ios\.version is 3\.1\.0 but /);
  assert.match(only(r, 'android-version-mismatch')[0].message, /^android\.version is 2\.4\.0 but android\/app versionName is 2\.3\.1\.$/);
});

// --- eas.json and package.json parsing -----------------------------------------------

test('eas.json: JSON5 (as EAS CLI accepts) and a UTF-8 BOM are not "broken"', () => {
  const json5 = "{\n  // build config\n  cli: { appVersionSource: 'remote', },\n  build: { production: { env: { EAS_PROJECT_ID: '" + OTHER + "' } } },\n}\n";
  assert.deepEqual(levels(runChecks(project({ eas: json5 }))), ['error:env-project-id-mismatch']);
  assert.deepEqual(runChecks(project({ eas: BOM + JSON.stringify({ cli: { appVersionSource: 'remote' }, build: { production: {} } }) })).issues, []);
  // still an error when it really is broken, and the hint names JSON5
  const broken = runChecks(project({ eas: '{ cli: ' }));
  assert.deepEqual(levels(broken), ['error:invalid-eas-json']);
  assert.match(broken.issues[0].fix, /JSON5/);
});

test('package.json: a BOM is accepted; an unparsable file is a warning, not "expo-updates is not installed"', () => {
  const app = { runtimeVersion: '1.0.0', updates: { url: URL_OK } };
  const withBom = project({ app, files: { 'package.json': BOM + JSON.stringify({ dependencies: UPDATES }) } });
  assert.deepEqual(runChecks(withBom).issues, []);

  const broken = runChecks(project({ app, files: { 'package.json': '{ "dependencies": { "expo-updates": "~0.28.0" ' } }));
  assert.deepEqual(levels(broken), ['warning:invalid-package-json']);
  assert.equal(broken.issues[0].file, 'package.json');
  assert.match(broken.issues[0].message, /package\.json is not valid JSON/);
  // without an "expo" object it is not taken for a bare React Native project either
  const rn = write(tmp(), { 'app.json': JSON.stringify({ name: 'Demo', displayName: 'Demo' }), 'package.json': '{ nope' });
  assert.ok(!runChecks(rn).issues.some((i) => i.id === 'bare-react-native'));
});

// --- eas.json: the env a build really gets -------------------------------------------

test('eas.json env: project IDs under a profile\'s ios / android block are checked', () => {
  const eas = { cli: { appVersionSource: 'remote' }, build: { production: { ios: { env: { EXPO_PUBLIC_PROJECT_ID: OTHER } } }, preview: { android: { env: { EAS_PROJECT_ID: OTHER } } } } };
  const r = runChecks(project({ eas }));
  assert.deepEqual(levels(r), ['error:env-project-id-mismatch', 'warning:env-project-id-mismatch']);
  assert.match(r.issues.find((i) => i.level === 'error').message, /^build profile "production" sets EXPO_PUBLIC_PROJECT_ID=\S+ in its ios env, but extra\.eas\.projectId is \S+\.$/);
  assert.match(r.issues.find((i) => i.level === 'warning').message, /^build profile "preview" sets EAS_PROJECT_ID=\S+ in its android env, /);
  // the platform block wins over the profile's own env, as in EAS CLI
  const fixedByBlock = { cli: { appVersionSource: 'remote' }, build: { production: { env: { EAS_PROJECT_ID: OTHER }, ios: { env: { EAS_PROJECT_ID: PID } } } } };
  const half = runChecks(project({ eas: fixedByBlock }));
  assert.deepEqual(levels(half), ['error:env-project-id-mismatch']);
  assert.match(half.issues[0].message, /It applies to "production" \(android\) builds\.$/);
});

test('eas.json env: a parent value that the child replaces is not an error; an inherited one still is', () => {
  const cli = { appVersionSource: 'remote' };
  const overridden = runChecks(project({ eas: { cli, build: { base: { env: { EXPO_PUBLIC_PROJECT_ID: OTHER } }, production: { extends: 'base', env: { EXPO_PUBLIC_PROJECT_ID: PID } } } } }));
  assert.deepEqual(levels(overridden), ['info:env-project-id-mismatch']);
  assert.match(overridden.issues[0].message, /^build profile "base" sets EXPO_PUBLIC_PROJECT_ID=.* Every profile that extends "base" sets its own value/);

  const inherited = runChecks(project({ eas: { cli, build: { base: { env: { EXPO_PUBLIC_PROJECT_ID: OTHER } }, production: { extends: 'base' }, preview: { extends: 'base', env: { EXPO_PUBLIC_PROJECT_ID: PID } } } } }));
  assert.deepEqual(levels(inherited), ['error:env-project-id-mismatch']);
  assert.match(inherited.issues[0].message, /^build profile "base" sets .* It applies to "base", "production" builds\.$/);

  // grandparent → parent → production, replaced half-way: nothing reaches production
  const chain = runChecks(project({ eas: { cli, build: { root: { env: { EAS_PROJECT_ID: OTHER } }, mid: { extends: 'root', env: { EAS_PROJECT_ID: PID } }, production: { extends: 'mid' } } } }));
  assert.deepEqual(levels(chain), ['info:env-project-id-mismatch']);
  // a loop in `extends` is reported once and does not hang the env check
  const loop = runChecks(project({ eas: { cli, build: { a: { extends: 'b', env: { EAS_PROJECT_ID: OTHER } }, b: { extends: 'a' }, production: {} } } }));
  assert.deepEqual(levels(loop), ['error:extends-cycle', 'warning:env-project-id-mismatch']);
});

// --- hard-coded project IDs: comments ----------------------------------------------

test('hard-coded project IDs: commented-out code is not flagged; // inside strings does not hide real code', () => {
  const commented = [
    '// old project, kept for reference:',
    `// const token = await getExpoPushTokenAsync({ projectId: '${OTHER}' });`,
    `/* projectId: '${OTHER}'`,
    `   const EAS_PROJECT_ID = '${OTHER}'; */`,
    'export const x = 1;',
  ].join('\n');
  assert.deepEqual(findHardCodedProjectIds(commented), []);
  assert.deepEqual(runChecks(project({ files: { 'src/push.ts': commented } })).issues, []);

  const real = [
    `const docs = "https://docs.expo.dev//push"; const a = { projectId: '${OTHER}' }; // why`,
    "const re = /https?:\\/\\//; const quote = 'it\\'s // fine';",
    `const b = { projectId: /* inline */ '${OTHER}' };`,
    '// eas-config-check-ignore',
    `const c = { projectId: '${OTHER}' };`,
    `const d = { projectId: '${OTHER}' }; // eas-config-check-ignore`,
  ].join('\r\n');
  assert.deepEqual(findHardCodedProjectIds(real), [{ line: 1, id: OTHER }, { line: 3, id: OTHER }]);
});

// --- Gradle ---------------------------------------------------------------------------

test('Gradle: applicationId("…") is a literal; a quoted "applicationId" in buildConfigField is not the setting', () => {
  const run = (defaultConfig, app = {}) => runChecks(project({ app, eas: LOCAL, files: { 'android/app/build.gradle': gradle(defaultConfig) } }));
  const call = run('        applicationId("com.other.app")\n        versionName("1.2.0")');
  assert.deepEqual(levels(call), ['error:android-native-package-mismatch']);
  assert.match(call.issues[0].message, /uses applicationId "com\.other\.app"/);
  assert.deepEqual(run('        applicationId("com.acme.demo")\n        versionName("1.2")').issues, []);
  assert.deepEqual(levels(run("        applicationId('com.acme.demo')\n        versionName('1.3.0')")), ['warning:android-version-mismatch']);

  const field = '        buildConfigField "String", "applicationId", "\\"x\\""\n        buildConfigField "String", "versionName", "\\"9.9\\""\n';
  const r = run(`${field}        applicationId "com.acme.demo"\n        versionName "1.2.0"`);
  assert.deepEqual(r.issues, []);
  assert.equal(r.info.androidNative.appId, 'com.acme.demo');
  // only the quoted word, no setting at all: nothing to compare, and not "set from a variable"
  assert.deepEqual(run(field).issues, []);
  // still reported as a variable when it is one
  assert.deepEqual(levels(run('        applicationId rootProject.ext.appId')), ['info:android-application-id-variable']);
});

// --- CLI ------------------------------------------------------------------------------

test('CLI: --json larger than a pipe buffer arrives whole, with the right exit code', () => {
  const files = {};
  for (let i = 0; i < 400; i++) files[`src/f${i}.ts`] = `export const c${i} = { projectId: '${OTHER}' };\n`;
  const r = runCli(project({ files }), '--json');
  assert.equal(r.status, 1);
  assert.ok(r.stdout.length > 100000, `only ${r.stdout.length} bytes arrived`);
  const out = JSON.parse(r.stdout);
  assert.equal(out.summary.errors, 400);
  assert.equal(out.issues.length, 400);
});

// --- JSON5 ----------------------------------------------------------------------------

test('JSON5: \\uXXXX escapes in unquoted keys, and // comments ended by a Unicode line separator', () => {
  assert.deepEqual(parseJson5('{\\u0061b: 1, c\\u0064: 2, $\\u005f: 3}'), { ab: 1, cd: 2, $_: 3 });
  assert.deepEqual(parseJson5('{a: // note\u2028 1, b: // note\u2029 2}'), { a: 1, b: 2 });
  assert.throws(() => parseJson5('{\\u00zz: 1}'), /Unexpected "\\" at line 1 column 2/);
  const dir = write(tmp(), { 'app.json': `{ expo: { \\u0073lug: 'demo-app', name: 'Demo', owner: 'acme', ios: { bundleIdentifier: 'com.acme.demo' }, android: { package: 'com.acme.demo' }, extra: { eas: { projectId: '${PID}' } } } }`, 'package.json': '{"dependencies":{"expo":"~52.0.0"}}', 'eas.json': '{"cli":{"appVersionSource":"remote"}}' });
  const r = runChecks(dir);
  assert.deepEqual(r.issues, []);
  assert.equal(r.info.slug, 'demo-app');
});

// --- what the README already promised -------------------------------------------------

test('runtimeVersion without expo-updates is a warning; owner / version of the wrong type are errors', () => {
  assert.deepEqual(levels(runChecks(project({ app: { runtimeVersion: '1.0.0' } }))), ['warning:runtime-version-without-package']);
  assert.deepEqual(levels(runChecks(project({ app: { ios: { bundleIdentifier: 'com.acme.demo', runtimeVersion: { policy: 'appVersion' } } } }))), ['warning:runtime-version-without-package']);
  // not twice when updates.url already says so, not when updates are off, not when the package is there
  assert.deepEqual(levels(runChecks(project({ app: { runtimeVersion: '1.0.0', updates: { url: URL_OK } } }))), ['warning:updates-url-without-package']);
  assert.deepEqual(runChecks(project({ app: { runtimeVersion: '1.0.0', updates: { enabled: false } } })).issues, []);
  assert.deepEqual(runChecks(project({ pkg: UPDATES, app: { runtimeVersion: '1.0.0', updates: { url: URL_OK } } })).issues, []);

  const owner = runChecks(project({ app: { owner: 123 } }));
  assert.deepEqual(levels(owner), ['error:invalid-owner']);
  assert.match(owner.issues[0].message, /owner must be a string, but it is a number/);
  const version = runChecks(project({ app: { version: 1.2 } }));
  assert.deepEqual(levels(version), ['error:invalid-version']);
  assert.match(version.issues[0].message, /^version must be a string, but it is a number\.$/);
  assert.deepEqual(levels(runChecks(project({ app: { version: '1.2.0', android: { package: 'com.acme.demo', version: 3 } } }))), ['error:invalid-version']);
});
