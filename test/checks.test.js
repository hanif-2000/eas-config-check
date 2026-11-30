import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runChecks } from '../src/index.js';

const BIN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'eas-config-check.js');
const PID = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-8888-4777-8666-555555555555';

function project({ app = {}, eas, pkg = {}, files = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eascc-'));
  const expo = {
    name: 'Demo', slug: 'demo-app', owner: 'acme', version: '1.2.0',
    ios: { bundleIdentifier: 'com.acme.demo' },
    android: { package: 'com.acme.demo' },
    extra: { eas: { projectId: PID } },
    ...app,
  };
  fs.writeFileSync(path.join(root, 'app.json'), JSON.stringify({ expo }));
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'demo', dependencies: pkg }));
  if (eas !== null) fs.writeFileSync(path.join(root, 'eas.json'), typeof eas === 'string' ? eas : JSON.stringify(eas ?? { cli: { appVersionSource: 'remote' }, build: { production: {} } }));
  for (const [f, c] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), c);
  }
  return root;
}
const ids = (r) => r.issues.map((i) => i.id).sort();

test('a consistent project has no issues', () => {
  assert.deepEqual(runChecks(project()).issues, []);
});

test('missing / invalid projectId, slug and identifiers', () => {
  const r = runChecks(project({
    app: { slug: 'Demo App!', extra: {}, ios: { bundleIdentifier: 'com acme' }, android: { package: 'com.acme.my-app' } },
  }));
  assert.deepEqual(ids(r), ['invalid-android-package', 'invalid-ios-bundle-id', 'invalid-slug', 'missing-project-id']);
  assert.ok(r.issues.every((i) => i.level === 'error'));
});

test('updates.url pointing at another project, and expo-updates without runtimeVersion', () => {
  const r = runChecks(project({ app: { updates: { url: `https://u.expo.dev/${OTHER}` } }, pkg: { 'expo-updates': '~0.28.0' } }));
  assert.deepEqual(ids(r), ['updates-missing-runtime-version', 'updates-url-mismatch']);
});

test('eas.json: env project ID mismatch, unknown extends, invalid JSON', () => {
  const r = runChecks(project({
    eas: {
      cli: { appVersionSource: 'remote' },
      build: {
        base: { env: { EXPO_PUBLIC_PROJECT_ID: OTHER } },
        production: { extends: 'prod-base' },
      },
    },
  }));
  assert.deepEqual(ids(r), ['env-project-id-mismatch', 'unknown-extends']);
  assert.deepEqual(ids(runChecks(project({ eas: '{ "build": ' }))), ['invalid-eas-json']);
  assert.deepEqual(ids(runChecks(project({ eas: { build: {} } }))), ['missing-app-version-source']);
});

test('hard-coded project ID in app code (getExpoPushTokenAsync)', () => {
  const r = runChecks(project({
    files: {
      'src/notifications.ts': `const token = await Notifications.getExpoPushTokenAsync({ projectId: '${OTHER}' });`,
      'src/ok.ts': `const token = await Notifications.getExpoPushTokenAsync({ projectId: '${PID}' });`,
      'node_modules/lib/index.js': `const projectId = '${OTHER}';`,
    },
  }));
  assert.deepEqual(ids(r), ['code-project-id-mismatch']);
  assert.equal(r.issues[0].file, path.join('src', 'notifications.ts') + ':1');
});

test('native ios/android projects that disagree with app.json', () => {
  const pbx = `
    PRODUCT_BUNDLE_IDENTIFIER = com.acme.old;
    MARKETING_VERSION = 1.0;
    PRODUCT_BUNDLE_IDENTIFIER = com.acme.oldTests;
  `;
  const gradle = 'android {\n  defaultConfig {\n    applicationId "com.acme.legacy"\n    versionName "1.1.0"\n  }\n}';
  const r = runChecks(project({
    eas: { cli: { appVersionSource: 'local' }, build: {} },
    files: { 'ios/Demo.xcodeproj/project.pbxproj': pbx, 'android/app/build.gradle': gradle },
  }));
  assert.deepEqual(ids(r), ['android-native-package-mismatch', 'android-version-mismatch', 'ios-native-bundle-id-mismatch', 'ios-version-mismatch']);
});

test('"1.2" and "1.2.0" count as the same version', () => {
  const r = runChecks(project({
    eas: { cli: { appVersionSource: 'local' }, build: {} },
    files: { 'ios/Demo.xcodeproj/project.pbxproj': 'PRODUCT_BUNDLE_IDENTIFIER = com.acme.demo;\nMARKETING_VERSION = 1.2;' },
  }));
  assert.deepEqual(r.issues, []);
});

test('dynamic app.config.js without app.json asks for --resolve', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eascc-'));
  fs.writeFileSync(path.join(root, 'app.config.js'), 'export default {}');
  assert.deepEqual(ids(runChecks(root)), ['dynamic-config']);
});

test('CLI: exit codes, --strict and --json', () => {
  const run = (...a) => spawnSync(process.execPath, [BIN, ...a], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
  assert.equal(run(project()).status, 0);
  const bad = project({ app: { extra: {} } });
  const r = run(bad);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /ERROR\s+extra\.eas\.projectId is missing/);
  const warnOnly = project({ eas: { build: { production: {} } } }); // missing cli.appVersionSource
  assert.equal(run(warnOnly).status, 0);
  assert.equal(run(warnOnly, '--strict').status, 1);
  assert.equal(JSON.parse(run(bad, '--json').stdout).summary.errors, 1);
  assert.equal(run(bad, '--nope').status, 2);
});

// --- 0.2.0 regression tests -------------------------------------------------

/** Minimal but structurally real project.pbxproj. targets: [{ name, type, configs: { Debug: { id, ver } } }] */
function pbxproj(targets) {
  let n = 0;
  const oid = () => (++n).toString(16).toUpperCase().padStart(24, 'A');
  let t = '', l = '', c = '';
  for (const tg of targets) {
    const tid = oid(); const lid = oid(); const cids = [];
    for (const [name, cfg] of Object.entries(tg.configs)) {
      const cid = oid(); cids.push(`\t\t\t\t${cid} /* ${name} */,`);
      c += `\t\t${cid} /* ${name} */ = {\n\t\t\tisa = XCBuildConfiguration;\n\t\t\tbuildSettings = {\n${cfg.ver ? `\t\t\t\tMARKETING_VERSION = ${cfg.ver};\n` : ''}\t\t\t\tPRODUCT_BUNDLE_IDENTIFIER = "${cfg.id}";\n\t\t\t\tPRODUCT_NAME = "$(TARGET_NAME)";\n\t\t\t};\n\t\t\tname = ${name};\n\t\t};\n`;
    }
    t += `\t\t${tid} /* ${tg.name} */ = {\n\t\t\tisa = PBXNativeTarget;\n\t\t\tbuildConfigurationList = ${lid} /* Build configuration list */;\n\t\t\tname = ${tg.name};\n\t\t\tproductType = "${tg.type ?? 'com.apple.product-type.application'}";\n\t\t};\n`;
    l += `\t\t${lid} /* Build configuration list */ = {\n\t\t\tisa = XCConfigurationList;\n\t\t\tbuildConfigurations = (\n${cids.join('\n')}\n\t\t\t);\n\t\t};\n`;
  }
  return `// !$*UTF8*$!\n{\n\tobjects = {\n${t}${c}${l}\t};\n}\n`;
}
const levels = (r) => r.issues.map((i) => `${i.level}:${i.id}`).sort();
const runCli = (...a) => spawnSync(process.execPath, [BIN, ...a], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });

test('native Expo.plist / AndroidManifest updates config that points elsewhere is an error', () => {
  const r = runChecks(project({
    app: { runtimeVersion: '2.0.0', updates: { url: `https://u.expo.dev/${PID}` } },
    pkg: { 'expo-updates': '~0.28.0' },
    files: {
      'ios/Demo.xcodeproj/project.pbxproj': pbxproj([{ name: 'Demo', configs: { Release: { id: 'com.acme.demo' } } }]),
      'ios/Demo/Supporting/Expo.plist': `<plist><dict><key>EXUpdatesURL</key><string>https://u.expo.dev/${OTHER}</string><key>EXUpdatesRuntimeVersion</key><string>1.0.0</string></dict></plist>`,
      'android/app/build.gradle': 'android { defaultConfig { applicationId "com.acme.demo" } }',
      'android/app/src/main/AndroidManifest.xml': `<manifest><application><meta-data android:name="expo.modules.updates.EXPO_UPDATE_URL" android:value="https://u.expo.dev/${OTHER}"/><meta-data android:name="expo.modules.updates.EXPO_RUNTIME_VERSION" android:value="@string/expo_runtime_version"/></application></manifest>`,
      'android/app/src/main/res/values/strings.xml': '<resources><string name="expo_runtime_version">2.0.0</string></resources>',
    },
  }));
  assert.deepEqual(levels(r), ['error:android-native-updates-url-mismatch', 'error:ios-native-runtime-version-mismatch', 'error:ios-native-updates-url-mismatch']);
  // matching native values pass
  const ok = runChecks(project({
    app: { runtimeVersion: '1.0.0', updates: { url: `https://u.expo.dev/${PID}` } },
    pkg: { 'expo-updates': '~0.28.0' },
    files: { 'ios/Demo.xcodeproj/project.pbxproj': pbxproj([{ name: 'Demo', configs: { Release: { id: 'com.acme.demo' } } }]),
      'ios/Demo/Supporting/Expo.plist': `<plist><dict><key>EXUpdatesURL</key><string>https://u.expo.dev/${PID}</string><key>EXUpdatesRuntimeVersion</key><string>1.0.0</string></dict></plist>` },
  }));
  assert.deepEqual(ok.issues, []);
});

test('JSON5: comments and trailing commas in app.json / eas.json are accepted; broken files name the file', () => {
  const root = project({ eas: '{\n  // EAS accepts comments\n  "cli": { "appVersionSource": "remote", },\n  "build": { "production": {}, },\n}\n' });
  const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'));
  app.expo.updates = { url: 'https://u.expo.dev/x//not-a-comment' };
  fs.writeFileSync(path.join(root, 'app.json'), `{\n  /* block */\n  "expo": ${JSON.stringify(app.expo)}, // trailing\n}\n`);
  assert.deepEqual(levels(runChecks(root)), ['error:invalid-updates-url', 'warning:updates-url-without-package']);

  const broken = project();
  fs.writeFileSync(path.join(broken, 'app.json'), '{ "expo": { "slug": }');
  const r = runChecks(broken);
  assert.deepEqual(levels(r), ['error:invalid-app-config']);
  assert.match(r.issues[0].message, /^app\.json is not valid JSON/);
  assert.equal(runCli(broken).status, 1);
  assert.match(runChecks(project({ eas: '{ "build": ' })).issues[0].message, /^eas\.json is not valid JSON/);
});

test('hard-coded ID scan: only projectId values, skips tests/mocks/e2e/app.config, honours ignore, reads .env', () => {
  const r = runChecks(project({
    files: {
      '__tests__/push.ts': `mock({ projectId: '${OTHER}' });`,
      '__mocks__/expo-constants.js': `export default { projectId: '${OTHER}' };`,
      'e2e/push.js': `const projectId = '${OTHER}';`,
      'src/push.test.ts': `const projectId = '${OTHER}';`,
      'src/push.spec.tsx': `const projectId = '${OTHER}';`,
      'app.config.js': `module.exports = ({ config }) => ({ ...config, extra: { eas: { projectId: process.env.STAGING ? '${OTHER}' : '${PID}' } } });`,
      'src/analytics.ts': `track({ projectId, sessionId: '${OTHER}' });`,
      'src/ignored.ts': `const projectId = '${OTHER}'; // eas-config-check-ignore`,
      'src/ignored-next.ts': `// eas-config-check-ignore\nconst projectId = '${OTHER}';`,
      'src/push.ts': `await getExpoPushTokenAsync({\n  "projectId": "${OTHER}",\n});`,
      '.env': `EXPO_PUBLIC_PROJECT_ID=${OTHER}\nSENTRY_PROJECT_ID=${OTHER}\n`,
      '.env.staging': `EAS_PROJECT_ID="${OTHER}"\n`,
      '.env.example': `EAS_PROJECT_ID=${OTHER}\n`,
    },
  }));
  assert.deepEqual(levels(r).filter((x) => !x.includes('dynamic-config')), ['error:code-project-id-mismatch', 'error:env-file-project-id-mismatch', 'warning:env-file-project-id-mismatch']);
  assert.equal(r.issues.find((i) => i.id === 'code-project-id-mismatch').file, path.join('src', 'push.ts') + ':2');
});

test('bare / non-EAS project: missing projectId is info, native IDs are reported, exit 0', () => {
  const root = project({
    eas: null,
    app: { extra: undefined, owner: undefined, ios: undefined, android: undefined },
    files: {
      'ios/Demo.xcodeproj/project.pbxproj': pbxproj([{ name: 'Demo', configs: { Debug: { id: 'com.acme.native' }, Release: { id: 'com.acme.native' } } }]),
      'android/app/build.gradle': 'android {\n  namespace "com.acme.nativeapp"\n  defaultConfig {\n    applicationId "com.acme.nativeapp"\n  }\n}',
    },
  });
  const r = runChecks(root);
  assert.ok(r.issues.every((i) => i.level === 'info'), JSON.stringify(levels(r)));
  assert.ok(!r.issues.some((i) => /before building/.test(i.fix)));
  const out = runCli(root);
  assert.equal(out.status, 0);
  assert.match(out.stdout, /native: ios com\.acme\.native · android com\.acme\.nativeapp/);
  assert.equal(runCli(root, '--strict').status, 0);
  // with expo-updates installed it is an EAS project again
  assert.ok(levels(runChecks(project({ eas: null, app: { extra: {} }, pkg: { 'expo-updates': '1' } }))).includes('error:missing-project-id'));
});

test('iOS: main app target only, every build configuration, variables skipped', () => {
  const ext = 'com.apple.product-type.app-extension';
  const test_ = 'com.apple.product-type.bundle.unit-test';
  const ios = (targets, app = {}) => runChecks(project({ app, eas: { cli: { appVersionSource: 'local' }, build: {} }, files: { 'ios/Demo.xcodeproj/project.pbxproj': pbxproj(targets) } }));
  // bundle ID ending in "test" with an extension and a test target: fine
  assert.deepEqual(ios([
    { name: 'Speed', configs: { Debug: { id: 'com.acme.speedtest' }, Release: { id: 'com.acme.speedtest' } } },
    { name: 'Widget', type: ext, configs: { Release: { id: 'com.acme.speedtest.widget' } } },
    { name: 'SpeedTests', type: test_, configs: { Release: { id: 'com.acme.other' } } },
  ], { ios: { bundleIdentifier: 'com.acme.speedtest' } }).issues, []);
  // Release differs: error even though Debug matches
  assert.deepEqual(levels(ios([{ name: 'Demo', configs: { Debug: { id: 'com.acme.demo' }, Release: { id: 'com.acme.other' } } }])), ['error:ios-native-bundle-id-mismatch']);
  // only Debug differs: warning
  assert.deepEqual(levels(ios([{ name: 'Demo', configs: { Debug: { id: 'com.acme.demo.dev' }, Release: { id: 'com.acme.demo' } } }])), ['warning:ios-native-bundle-id-mismatch']);
  // matching ID only on an extension does not count
  assert.deepEqual(levels(ios([{ name: 'Demo', configs: { Release: { id: 'com.acme.old' } } }, { name: 'W', type: ext, configs: { Release: { id: 'com.acme.demo' } } }])), ['error:ios-native-bundle-id-mismatch']);
  // $(...) and ${...} variables, also for MARKETING_VERSION
  assert.deepEqual(ios([{ name: 'Demo', configs: { Release: { id: 'com.acme.${PRODUCT_NAME:rfc1034identifier}', ver: '"$(APP_VERSION)"' } } }]).issues, []);
});

test('Android: comments stripped, flavors and variable applicationId are info', () => {
  const gradle = (g) => runChecks(project({ files: { 'android/app/build.gradle': g } }));
  assert.deepEqual(gradle('android {\n  defaultConfig {\n    // applicationId "com.acme.old"\n    /* applicationId "com.acme.older" */\n    applicationId "com.acme.demo" // https://example.com\n  }\n}').issues, []);
  assert.deepEqual(levels(gradle('android {\n  defaultConfig {\n    applicationId appId\n  }\n  flavorDimensions "env"\n  productFlavors {\n    staging { applicationId "com.acme.demo.staging" }\n    prod { applicationIdSuffix ".prod" }\n  }\n}')), ['info:android-application-id-variable', 'info:android-flavors']);
  const kts = runChecks(project({ files: { 'android/app/build.gradle.kts': 'android {\n  defaultConfig {\n    applicationId = "com.acme.kts"\n  }\n  productFlavors {\n    create("free") { applicationIdSuffix = ".free" }\n  }\n}' } }));
  assert.deepEqual(levels(kts), ['error:android-native-package-mismatch', 'info:android-flavors']);
  assert.match(kts.issues.find((i) => i.id === 'android-flavors').message, /free \(suffix \.free\)/);
});

test('eas.json env: only EAS-style keys; non-shipping profiles warn, production (and what it extends) errors', () => {
  const r = runChecks(project({
    eas: {
      cli: { appVersionSource: 'remote' },
      build: {
        base: { env: { EXPO_PUBLIC_PROJECT_ID: OTHER } },
        production: { extends: 'base', env: { EXPO_PUBLIC_ANALYTICS_PROJECT_ID: OTHER } },
        staging: { env: { APP_VARIANT: 'staging', EAS_PROJECT_ID: OTHER } },
      },
    },
  }));
  assert.deepEqual(levels(r), ['error:env-project-id-mismatch', 'warning:env-project-id-mismatch']);
  assert.match(r.issues.find((i) => i.level === 'error').message, /"base"/);
});

test('dynamic-only config is a warning, not an error; --resolve never downloads Expo', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eascc-'));
  fs.writeFileSync(path.join(root, 'app.config.ts'), 'export default {}');
  assert.deepEqual(levels(runChecks(root)), ['warning:dynamic-config']);
  assert.equal(runCli(root).status, 0);
  const res = runCli(root, '--resolve');
  assert.equal(res.status, 2);
  assert.match(res.stderr, /not installed here/);
});

test('updates: per-platform runtimeVersion, enabled:false, malformed URL, app.config.json precedence', () => {
  const upd = { 'expo-updates': '~0.28.0' };
  assert.deepEqual(runChecks(project({ pkg: upd, app: { updates: { url: `https://u.expo.dev/${PID}` }, ios: { bundleIdentifier: 'com.acme.demo', runtimeVersion: '1' }, android: { package: 'com.acme.demo', runtimeVersion: { policy: 'appVersion' } } } })).issues, []);
  assert.deepEqual(levels(runChecks(project({ pkg: upd, app: { updates: { url: `https://u.expo.dev/${PID}` }, ios: { bundleIdentifier: 'com.acme.demo', runtimeVersion: '1' } } }))), ['warning:updates-missing-runtime-version']);
  assert.deepEqual(runChecks(project({ pkg: upd, app: { updates: { enabled: false } } })).issues, []);
  assert.deepEqual(levels(runChecks(project({ pkg: upd, app: { runtimeVersion: '1', updates: { url: 'https://u.expo.dev/1111-typo' } } }))), ['error:invalid-updates-url']);
  assert.deepEqual(runChecks(project({ pkg: upd, app: { runtimeVersion: '1', updates: { url: 'https://updates.example.com/api/manifest' } } })).issues, []);
  const root = project();
  fs.writeFileSync(path.join(root, 'app.config.json'), JSON.stringify({ expo: { name: 'Demo', slug: 'demo-app', owner: 'acme', ios: { bundleIdentifier: 'com.acme.demo' }, android: { package: 'com.acme.demo' }, extra: { eas: { projectId: OTHER } } } }));
  const r = runChecks(root);
  assert.equal(r.info.configSource, 'app.config.json');
  assert.equal(r.info.projectId, OTHER);
});
