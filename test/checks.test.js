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
  const warnOnly = project({ app: { owner: undefined } });
  assert.equal(run(warnOnly).status, 0);
  assert.equal(run(warnOnly, '--strict').status, 1);
  assert.equal(JSON.parse(run(bad, '--json').stdout).summary.errors, 1);
  assert.equal(run(bad, '--nope').status, 2);
});
