// Regression tests for 0.3.0. Every test here fails on the 0.2.1 sources.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as api from '../src/index.js';

const { runChecks } = api;
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(ROOT, 'bin', 'eas-config-check.js');
const PID = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-8888-4777-8666-555555555555';
const UPDATES = { 'expo-updates': '~0.28.0' };
const URL_OK = `https://u.expo.dev/${PID}`;

function write(root, files) {
  for (const [f, c] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), c);
  }
  return root;
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'eascc3-'));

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

/** Minimal but structurally real project.pbxproj with one app target. */
function pbxproj(configs) {
  let c = ''; const ids = [];
  Object.entries(configs).forEach(([name, cfg], i) => {
    const cid = `C${String(i).padStart(23, '0')}`; ids.push(cid);
    c += `\t\t${cid} /* ${name} */ = {\n\t\t\tisa = XCBuildConfiguration;\n\t\t\tbuildSettings = {\n${cfg.ver ? `\t\t\t\tMARKETING_VERSION = ${cfg.ver};\n` : ''}\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = "${cfg.id}";\n\t\t\t};\n\t\t\tname = ${name};\n\t\t};\n`;
  });
  const t = `\t\tAAAAAAAAAAAAAAAAAAAAAAAA /* Demo */ = {\n\t\t\tisa = PBXNativeTarget;\n\t\t\tbuildConfigurationList = BBBBBBBBBBBBBBBBBBBBBBBB;\n\t\t\tname = Demo;\n\t\t\tproductType = "com.apple.product-type.application";\n\t\t};\n`;
  const l = `\t\tBBBBBBBBBBBBBBBBBBBBBBBB = {\n\t\t\tisa = XCConfigurationList;\n\t\t\tbuildConfigurations = (\n${ids.map((x) => `\t\t\t\t${x},`).join('\n')}\n\t\t\t);\n\t\t};\n`;
  return `// !$*UTF8*$!\n{\n\tobjects = {\n${t}${c}${l}\t};\n}\n`;
}
const GRADLE_OK = 'android {\n  defaultConfig {\n    applicationId "com.acme.demo"\n  }\n}\n';
const manifest = (inner) => `<manifest><application>\n${inner}\n</application></manifest>\n`;
const levels = (r) => r.issues.map((i) => `${i.level}:${i.id}`).sort();
const errors = (r) => r.issues.filter((i) => i.level === 'error').map((i) => i.id).sort();
const runCli = (...a) => spawnSync(process.execPath, [BIN, ...a], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });

/** A fake `expo` package whose CLI prints `config`, or fails the way Expo CLI 54 does. */
function fakeExpo(root, { config, failWith } = {}) {
  const cli = `
const json = process.argv.includes('--json');
const fail = ${JSON.stringify(failWith ?? null)};
if (fail) {
  // Expo CLI prints nothing at all with --json when the config throws
  if (!json) process.stderr.write('Error: Error reading Expo config at app.config.js:\\n\\n' + fail + '\\nError: Error reading Expo config at app.config.js:\\n\\n' + fail + '\\n    at Object.<anonymous> (app.config.js:1:7)\\n');
  process.exit(1);
}
console.log(json ? JSON.stringify(${JSON.stringify(config ?? {})}) : 'not json');
`;
  return write(root, { 'node_modules/expo/package.json': '{"name":"expo","version":"0.0.0"}', 'node_modules/expo/bin/cli': cli });
}

test('W1: app.json is read as JSON5, like Expo does', async () => {
  const root = project();
  fs.writeFileSync(path.join(root, 'app.json'), `{
  // unquoted keys and single quotes
  expo: { name: 'Demo', slug: 'demo-app', owner: 'acme', version: '1.2.0',
    ios: { bundleIdentifier: 'com.acme.demo' }, android: { package: "com.acme.demo", versionCode: 0x10 },
    extra: { eas: { projectId: '${PID}' }, note: 'it\\'s \\
fine' }, /* block */
  },
}
`);
  assert.deepEqual(runChecks(root).issues, []);

  const { parseJson5 } = await import('../src/json5.js');
  assert.deepEqual(parseJson5("{a: 'x', 'b': [1, .5, 5., +2, -0x1F, 1e3,], c: \"q\\u0041\\x41\\n\", $d_1: null, e: true, // c\n}"),
    { a: 'x', b: [1, 0.5, 5, 2, -31, 1000], c: 'qAA\n', $d_1: null, e: true });
  assert.equal(parseJson5('-Infinity'), -Infinity);
  assert.ok(Number.isNaN(parseJson5('NaN')));
  assert.deepEqual(Object.keys(parseJson5('{"__proto__": 1}')), ['__proto__']);
  for (const bad of ['{a: }', '{a 1}', "'open", '[1 2]', '{} x', '/* open', 'tru', '{"a": 1,,}', '']) {
    assert.throws(() => parseJson5(bad), SyntaxError, bad);
  }
  assert.throws(() => parseJson5('{\n  a: }'), /line 2 column 6/);

  // still an error when it is really broken, and the hint mentions JSON5
  const broken = project();
  fs.writeFileSync(path.join(broken, 'app.json'), '{ expo: { slug: } }');
  const r = runChecks(broken);
  assert.deepEqual(levels(r), ['error:invalid-app-config']);
  assert.match(r.issues[0].message, /^app\.json is not valid JSON: /);
  assert.match(r.issues[0].fix, /JSON5/);
});

test('W2: a stub app.json next to app.config.js — "missing" findings are info, mismatches stay errors', () => {
  const root = write(tmp(), {
    'app.json': JSON.stringify({ expo: { name: 'x' } }),
    'app.config.js': 'module.exports = ({ config }) => ({ ...config, slug: "demo-app" });',
    'package.json': JSON.stringify({ dependencies: { expo: '~54.0.0', ...UPDATES } }),
    'eas.json': JSON.stringify({ cli: { appVersionSource: 'remote' }, build: { production: {} } }),
  });
  const r = runChecks(root);
  assert.deepEqual(levels(r), [
    'info:missing-android-package', 'info:missing-ios-bundle-id', 'info:missing-owner', 'info:missing-project-id',
    'info:missing-slug', 'info:updates-missing-runtime-version', 'info:updates-missing-url', 'warning:dynamic-config',
  ]);
  assert.equal(r.info.coverage, 'partial');
  assert.match(r.issues.find((i) => i.id === 'missing-slug').message, /^slug is missing in app\.json \(app\.config\.js may set it/);
  const cli = runCli(root);
  assert.equal(cli.status, 0);
  assert.match(cli.stdout, /Partial check: app\.config\.js can override app\.json\. Re-run with --resolve/);

  // a value that IS in app.json and disagrees is still an error
  const bad = project({ app: { updates: { url: `https://u.expo.dev/${OTHER}` } }, pkg: UPDATES, files: { 'app.config.ts': 'export default {}' } });
  assert.deepEqual(errors(runChecks(bad)), ['updates-url-mismatch']);
  // without a dynamic config the same stub is still an error
  fs.rmSync(path.join(root, 'app.config.js'));
  assert.deepEqual(errors(runChecks(root)), ['missing-project-id', 'missing-slug']);
  assert.equal(runChecks(root).info.coverage, 'full');
});

test('IMPROVE 2: dynamic-only config prints a clear "nothing could be checked" line', () => {
  const root = write(tmp(), { 'app.config.ts': 'export default {}' });
  const r = runChecks(root);
  assert.deepEqual(levels(r), ['warning:dynamic-config']);
  assert.equal(r.info.coverage, 'none');
  const cli = runCli(root);
  assert.equal(cli.status, 0);
  assert.match(cli.stdout, /Nothing could be checked: app\.config\.ts is a dynamic config\. Re-run with --resolve\./);
  assert.equal(JSON.parse(runCli(root, '--json').stdout).info.coverage, 'none');
  assert.equal(runChecks(project()).info.coverage, 'full');
  assert.doesNotMatch(runCli(project()).stdout, /Partial check|Nothing could be checked/);
});

test('W3: other identifiers that end in "ProjectId" are not the EAS project ID', () => {
  const r = runChecks(project({ files: {
    'src/a.ts': `export const analytics = { sentryProjectId: "${OTHER}" };\nconst firebaseProjectId = '${OTHER}';\nconst my_projectId = '${OTHER}';\nconst PROJECTID = '${OTHER}';\n`,
  } }));
  assert.deepEqual(r.issues, []);
  // the real thing still matches, in every spelling
  const real = runChecks(project({ files: {
    'src/b.ts': `const projectId: string = '${OTHER}';\ncfg.projectId = \`${OTHER}\`;\nconst o = { 'projectId': "${OTHER.toUpperCase()}" };\n`,
  } }));
  assert.deepEqual(real.issues.map((i) => i.file), [1, 2, 3].map((n) => `${path.join('src', 'b.ts')}:${n}`));
});

test('W4: constants, multi-line values and src folders named ios/ or build/ are scanned', () => {
  const call = `getExpoPushTokenAsync({ projectId: '${OTHER}' });`;
  const r = runChecks(project({ files: {
    'src/const.ts': `const MY_ID = '${OTHER}';\nexport const t = () => getExpoPushTokenAsync({ projectId: MY_ID });\n`,
    'src/named.ts': `export const EAS_PROJECT_ID = "${OTHER}";\n`,
    'src/multi.ts': `getExpoPushTokenAsync({\n  projectId:\n    '${OTHER}',\n});\n`,
    'src/push/ios/token.ts': call,
    'src/build/token.ts': call,
    // not flagged: root-level native / build output, a matching constant, an ignored one, an unrelated constant
    'ios/token.js': call,
    'android/token.js': call,
    'build/token.js': call,
    'dist/token.js': call,
    'src/ok.ts': `const SAME = '${PID}';\nf({ projectId: SAME });\nconst UNRELATED = '${OTHER}';\n`,
    'src/ignored.ts': `// eas-config-check-ignore\nconst EXPO_PROJECT_ID = '${OTHER}';\nf({\n  projectId: // eas-config-check-ignore\n    '${OTHER}' });\n`,
  } }));
  assert.ok(r.issues.every((i) => i.id === 'code-project-id-mismatch' && i.level === 'error'));
  assert.deepEqual(r.issues.map((i) => i.file).sort(), [
    `${path.join('src', 'build', 'token.ts')}:1`, `${path.join('src', 'const.ts')}:1`, `${path.join('src', 'multi.ts')}:3`,
    `${path.join('src', 'named.ts')}:1`, `${path.join('src', 'push', 'ios', 'token.ts')}:1`,
  ]);
});

test('W5: React Native\'s own app.json (no "expo" object, no expo dependency) is not an Expo config', () => {
  const root = write(tmp(), {
    'app.json': '{"name":"MyApp","displayName":"My App"}',
    'package.json': '{"dependencies":{"react-native":"0.81.5"}}',
  });
  const r = runChecks(root);
  assert.deepEqual(levels(r), ['info:bare-react-native']);
  assert.equal(runCli(root, '--strict').status, 0);
  // the same file in a project that depends on expo is a root-level Expo config: checked as before
  fs.writeFileSync(path.join(root, 'package.json'), '{"dependencies":{"expo":"~54.0.0"}}');
  assert.deepEqual(errors(runChecks(root)), ['missing-slug']);
});

test('W6: applicationId is read from defaultConfig only; interpolated values are variables', () => {
  const gradle = (g) => runChecks(project({ files: { 'android/app/build.gradle': g } }));
  const flavorsOnly = gradle('android {\n  flavorDimensions "env"\n  productFlavors {\n    staging { applicationId "com.acme.demo.staging" }\n    prod { applicationId "com.acme.demo" }\n  }\n}\n');
  assert.deepEqual(levels(flavorsOnly), ['info:android-flavors']);
  assert.equal(flavorsOnly.info.androidNative.appId, null);
  for (const value of ['"com.acme.${suffix}"', '"com.acme.$suffix"']) {
    const r = gradle(`def suffix = "demo"\nandroid {\n  defaultConfig {\n    applicationId ${value}\n    versionName "\${ver}"\n  }\n}\n`);
    assert.deepEqual(levels(r), ['info:android-application-id-variable'], value);
  }
  // a "}" inside a single-quoted string does not end defaultConfig early
  assert.deepEqual(errors(gradle('android {\n  defaultConfig {\n    resValue \'string\', \'tpl\', \'hello }\'\n    applicationId "com.other.app"\n  }\n}\n')), ['android-native-package-mismatch']);
});

test('W7: AndroidManifest — XML comments, either quote style, manifest placeholders', () => {
  const app = { runtimeVersion: '1.0.0', updates: { url: URL_OK } };
  const withManifest = (inner) => runChecks(project({ app, pkg: UPDATES, files: { 'android/app/build.gradle': GRADLE_OK, 'android/app/src/main/AndroidManifest.xml': manifest(inner) } }));
  const meta = (url, q = '"') => `<meta-data android:name=${q}expo.modules.updates.EXPO_UPDATE_URL${q} android:value=${q}${url}${q}/>`;
  // the commented-out tag is not the live one
  assert.deepEqual(withManifest(`<!-- old project: ${meta(`https://u.expo.dev/${OTHER}`)} -->\n${meta(URL_OK)}`).issues, []);
  // a placeholder is filled in by Gradle: neither a mismatch nor "missing"
  assert.deepEqual(withManifest(meta('${updatesUrl}')).issues, []);
  // single-quoted attributes are read
  assert.deepEqual(levels(withManifest(meta(`https://u.expo.dev/${OTHER}`, "'"))), ['error:android-native-updates-url-mismatch']);
  assert.deepEqual(withManifest(meta(URL_OK, "'")).issues, []);
});

test('W8: app.json / eas.json that are not objects are reported, not crashed on', () => {
  for (const body of ['null', '[]', '"x"', '42', '{"expo": "nope"}']) {
    const root = project();
    fs.writeFileSync(path.join(root, 'app.json'), body);
    const r = runChecks(root);
    assert.deepEqual(levels(r), ['error:invalid-app-config'], body);
    assert.equal(r.issues[0].file, 'app.json');
    const cli = runCli(root);
    assert.equal(cli.status, 1, body);
    assert.doesNotMatch(cli.stdout + cli.stderr, /Cannot read properties/);
  }
  assert.match(runChecks(project({ files: { 'app.json': 'null' } })).issues[0].message, /app\.json must contain a JSON object, but it contains null/);
  assert.deepEqual(levels(runChecks(project({ eas: 'null' }))), ['error:invalid-eas-json']);
  // "expo": null falls back to the root object, as in @expo/config
  assert.deepEqual(errors(runChecks(project({ files: { 'app.json': '{"expo": null, "slug": "demo-app"}' } }))), ['missing-project-id']);
});

test('W9: --resolve works through the API with a relative directory', () => {
  const root = fakeExpo(project({ files: { 'app.config.js': 'module.exports = {}' } }), {
    config: { name: 'Demo', slug: 'demo-app', owner: 'acme', ios: { bundleIdentifier: 'com.acme.demo' }, android: { package: 'com.acme.demo' }, extra: { eas: { projectId: PID } }, updates: { url: `https://u.expo.dev/${OTHER}` } },
  });
  for (const dir of [root, path.relative(process.cwd(), root)]) {
    const r = runChecks(dir, { resolve: true });
    assert.equal(r.info.configSource, 'expo config');
    assert.equal(r.info.coverage, 'full');
    assert.deepEqual(levels(r), ['error:updates-url-mismatch', 'warning:updates-url-without-package']);
  }
  assert.equal(api.loadAppConfig(path.relative(process.cwd(), root), { resolve: true }).config.slug, 'demo-app');
});

test('W10: a failing --resolve says why', () => {
  const root = fakeExpo(project({ files: { 'app.config.js': 'throw 1' } }), { failWith: 'MY_SECRET_ENV is required' });
  const cli = runCli(root, '--resolve');
  assert.equal(cli.status, 2);
  assert.match(cli.stderr, /--resolve failed: `expo config --type public` exited with code 1\./);
  assert.match(cli.stderr, /MY_SECRET_ENV is required/);
  assert.equal(cli.stderr.match(/MY_SECRET_ENV is required/g).length, 1);
  assert.doesNotMatch(cli.stderr, /at Object\.<anonymous>/);
  // output that is not JSON is named as such
  const noJson = fakeExpo(project());
  fs.writeFileSync(path.join(noJson, 'node_modules/expo/bin/cli'), 'console.log("hello")');
  assert.throws(() => runChecks(noJson, { resolve: true }), /did not print JSON/);
});

test('W11: app.config.mjs / .cjs are not dynamic configs (Expo ignores them)', () => {
  assert.deepEqual(runChecks(project({ files: { 'app.config.mjs': 'export default {}', 'app.config.cjs': 'module.exports = {}' } })).issues, []);
  assert.deepEqual(levels(runChecks(project({ files: { 'app.config.js': 'module.exports = {}' } }))), ['warning:dynamic-config']);
});

test('W12: versions, value types, a file as the directory, extends loops', () => {
  const local = { cli: { appVersionSource: 'local' }, build: {} };
  const ver = (version, native) => levels(runChecks(project({ app: { version }, eas: local, files: { 'ios/Demo.xcodeproj/project.pbxproj': pbxproj({ Release: { id: 'com.acme.demo', ver: native } }), 'android/app/build.gradle': `android {\n  defaultConfig {\n    applicationId "com.acme.demo"\n    versionName "${native}"\n  }\n}` } })));
  assert.deepEqual(ver('1.0.0-beta', '1.0.0-rc'), ['warning:android-version-mismatch', 'warning:ios-version-mismatch']);
  assert.deepEqual(ver('1.0.0.1', '1.0.0.2'), ['warning:android-version-mismatch', 'warning:ios-version-mismatch']);
  assert.deepEqual(ver('1.2', '1.2.0'), []);
  assert.deepEqual(ver('1.02.0', '1.2'), []);
  assert.deepEqual(ver('1.0.0-beta', '1.0.0-beta'), []);

  const types = runChecks(project({ app: { slug: 123, ios: { bundleIdentifier: 5 }, android: { package: ['x'] }, updates: { url: 7 }, extra: { eas: { projectId: 9 } } } }));
  assert.deepEqual(levels(types), ['error:invalid-android-package', 'error:invalid-ios-bundle-id', 'error:invalid-project-id', 'error:invalid-slug', 'error:invalid-updates-url']);
  assert.match(types.issues.find((i) => i.id === 'invalid-slug').message, /slug must be a string, but it is a number/);
  // null means "not set", not the string "null"
  const nulls = runChecks(project({ app: { ios: { bundleIdentifier: null }, android: { package: null } } }));
  assert.deepEqual(levels(nulls), ['warning:missing-android-package', 'warning:missing-ios-bundle-id']);

  const root = project();
  const file = runCli(path.join(root, 'app.json'));
  assert.equal(file.status, 2);
  assert.match(file.stderr, /not a directory/);

  const loops = runChecks(project({ eas: {
    cli: { appVersionSource: 'remote' },
    build: { production: {}, a: { extends: 'b' }, b: { extends: 'c' }, c: { extends: 'a' }, d: { extends: 'a' }, self: { extends: 'self' } },
    submit: { x: { extends: 'y' }, y: { extends: 'x' } },
  } }));
  assert.deepEqual(levels(loops), ['error:extends-cycle', 'error:extends-cycle', 'error:extends-cycle']);
  assert.deepEqual(loops.issues.map((i) => i.message), [
    'build profiles extend each other in a loop: "a" → "b" → "c" → "a".',
    'build profiles extend each other in a loop: "self" → "self".',
    'submit profiles extend each other in a loop: "x" → "y" → "x".',
  ]);
});

test('IMPROVE 4: updates.url is set but the committed native project has no update URL', () => {
  const app = { runtimeVersion: '1.0.0', updates: { url: URL_OK } };
  const native = (extra = {}, a = app) => runChecks(project({ app: a, pkg: UPDATES, files: {
    'ios/Demo.xcodeproj/project.pbxproj': pbxproj({ Release: { id: 'com.acme.demo' } }),
    'android/app/build.gradle': GRADLE_OK,
    'android/app/src/main/AndroidManifest.xml': manifest(''),
    ...extra,
  } }));
  const r = native();
  assert.deepEqual(levels(r), ['warning:android-native-updates-missing', 'warning:ios-native-updates-missing']);
  assert.equal(r.issues.find((i) => i.id === 'android-native-updates-missing').file, path.join('android', 'app', 'src', 'main', 'AndroidManifest.xml'));
  // a plist without the key counts as missing; a commented-out key does too
  assert.ok(levels(native({ 'ios/Demo/Supporting/Expo.plist': `<plist><dict><!-- <key>EXUpdatesURL</key><string>${URL_OK}</string> --></dict></plist>` })).includes('warning:ios-native-updates-missing'));
  // present on both sides: nothing
  assert.deepEqual(native({
    'ios/Demo/Supporting/Expo.plist': `<plist><dict><key>EXUpdatesURL</key><string>${URL_OK}</string></dict></plist>`,
    'android/app/src/main/AndroidManifest.xml': manifest(`<meta-data android:name="expo.modules.updates.EXPO_UPDATE_URL" android:value="${URL_OK}"/>`),
  }).issues, []);
  // natively switched off, or no updates.url in the config: nothing to compare
  assert.deepEqual(native({
    'ios/Demo/Supporting/Expo.plist': '<plist><dict><key>EXUpdatesEnabled</key><false/></dict></plist>',
    'android/app/src/main/AndroidManifest.xml': manifest('<meta-data android:name="expo.modules.updates.ENABLED" android:value="false"/>'),
  }).issues, []);
  assert.deepEqual(native({}, { updates: { enabled: false } }).issues, []);
});

test('IMPROVE 6: `platforms` is respected and a missing owner is info, so --strict is usable', () => {
  const androidOnly = project({ pkg: UPDATES, app: { platforms: ['android'], ios: undefined, runtimeVersion: undefined, android: { package: 'com.acme.demo', runtimeVersion: '1' }, updates: { url: URL_OK } } });
  assert.deepEqual(runChecks(androidOnly).issues, []);
  const iosOnly = runChecks(project({ pkg: UPDATES, app: { platforms: ['ios', 'web'], android: undefined, updates: { url: URL_OK } } }));
  assert.deepEqual(levels(iosOnly), ['warning:updates-missing-runtime-version']);
  assert.match(iosOnly.issues[0].message, /no runtimeVersion applies to ios/);

  const noOwner = project({ app: { owner: undefined } });
  assert.deepEqual(levels(runChecks(noOwner)), ['info:missing-owner']);
  assert.equal(runCli(noOwner, '--strict').status, 0);
});

test('IMPROVE 9: ConfigFileError is exported; package exports, types and files', () => {
  assert.equal(typeof api.ConfigFileError, 'function');
  const root = project({ files: { 'app.json': '{ "expo": ' } });
  assert.throws(() => api.loadAppConfig(root), (err) => err instanceof api.ConfigFileError && err.file === 'app.json');
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.exports['./package.json'], './package.json');
  assert.equal(pkg.exports['.'].default, './src/index.js');
  assert.ok(fs.existsSync(path.join(ROOT, pkg.exports['.'].types)));
  assert.ok(pkg.files.includes('CHANGELOG.md'));
});
