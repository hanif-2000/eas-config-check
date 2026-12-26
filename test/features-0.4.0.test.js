// Tests for what 0.4.0 added: --markdown, --profile, the GitHub Action and the package.json export.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { runChecks, UnknownProfileError } from '../src/index.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(ROOT, 'bin', 'eas-config-check.js');
const PID = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-8888-4777-8666-555555555555';
const THIRD = '33333333-4444-4555-8666-777777777777';

function write(root, files) {
  for (const [f, c] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), c);
  }
  return root;
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'eascc40-'));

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
const build = (profiles) => ({ cli: { appVersionSource: 'remote' }, build: profiles });
const levels = (r) => r.issues.map((i) => `${i.level}:${i.id}`).sort();
const only = (r, id) => r.issues.filter((i) => i.id === id);
const runCli = (...a) => spawnSync(process.execPath, [BIN, ...a], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, NO_COLOR: '1' } });
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[/;

/** The cells of one Markdown table row, split on "|" that is not escaped. */
const cells = (row) => row.split(/(?<!\\)\|/).slice(1, -1).map((c) => c.trim());

// A parent with a wrong ID that "preview" inherits, a "production" that sets the right one,
// an unrelated profile with its own wrong ID, and one that extends a profile that is not there.
const MIXED = build({
  base: { env: { EAS_PROJECT_ID: OTHER } },
  preview: { extends: 'base' },
  production: { env: { EAS_PROJECT_ID: PID } },
  staging: { env: { EXPO_PUBLIC_PROJECT_ID: THIRD } },
  broken: { extends: 'nope' },
});

// --- --markdown ------------------------------------------------------------------

test('--markdown: heading, one summary line, then a table with level, message, file and fix', () => {
  const dir = project({ eas: MIXED });
  const r = runCli(dir, '--markdown');
  assert.equal(r.status, 1);
  assert.equal(r.stderr, '');
  assert.doesNotMatch(r.stdout, ANSI);
  const lines = r.stdout.trimEnd().split('\n');
  assert.equal(lines[0], '## eas-config-check');
  assert.equal(lines[1], '');
  assert.equal(lines[2], '**1 error** · 2 warnings');
  assert.equal(lines[3], '');
  assert.equal(lines[4], '| Level | Message | File | Fix |');
  assert.equal(lines[5], '| --- | --- | --- | --- |');
  const rows = lines.slice(6, 9).map(cells);
  assert.deepEqual(rows.map((c) => c.length), [4, 4, 4]);
  assert.deepEqual(rows.map((c) => c[0]), ['error', 'warning', 'warning']); // errors first, as in the text report
  assert.equal(rows[0][1], 'build profile "broken" extends "nope", which does not exist.');
  assert.equal(rows[0][2], '`eas.json`');
  assert.equal(rows[0][3], 'Add a "nope" profile or fix the name.');
  assert.equal(lines[9], '');
  assert.equal(lines[10], 'config: `app.json`');
  assert.equal(lines.length, 11);

  // same findings and same exit code as the JSON and text reports
  const json = JSON.parse(runCli(dir, '--json').stdout);
  assert.deepEqual(json.summary, { errors: 1, warnings: 2, info: 0 });
  assert.equal(runCli(dir).status, 1);
});

test('--markdown: "|" and line breaks in a message stay inside their cell', () => {
  const dir = project({ app: { slug: 'demo|app\nsecond line' } });
  const r = runCli(dir, '--markdown');
  assert.equal(r.status, 1);
  const lines = r.stdout.trimEnd().split('\n');
  const rows = lines.filter((l) => l.startsWith('| error'));
  assert.equal(rows.length, 1, 'the finding is one table row');
  assert.ok(rows[0].includes('slug "demo\\|app<br>second line" may only contain'), rows[0]);
  assert.deepEqual(cells(rows[0]).length, 4);
  assert.ok(!lines.includes('second line" may only contain letters, numbers, "-" and "_". | `app.json` | Use a URL-friendly slug that matches expo.dev. |'));
  // every table line has the same number of unescaped "|"
  for (const l of lines.filter((x) => x.startsWith('|'))) assert.equal(l.split(/(?<!\\)\|/).length, 6, l);
});

test('--markdown: a file under a folder is shown as code, with the platform\'s separator', () => {
  const dir = project({ files: { 'src/push.ts': `getExpoPushTokenAsync({ projectId: '${OTHER}' });\n` } });
  const r = runCli(dir, '--markdown');
  assert.equal(r.status, 1);
  const row = cells(r.stdout.split('\n').find((l) => l.startsWith('| error')));
  assert.equal(row[2], `\`${path.join('src', 'push.ts')}:1\``);
});

test('--markdown: exit codes and closing lines match the text report', () => {
  const clean = runCli(project(), '--markdown');
  assert.equal(clean.status, 0);
  assert.equal(clean.stdout, '## eas-config-check\n\n**No problems found.**\n\nconfig: `app.json`\n');

  const warn = project({ eas: build({ preview: { env: { EAS_PROJECT_ID: OTHER } }, production: {} }) });
  assert.equal(runCli(warn, '--markdown').status, 0);
  const strict = runCli(warn, '--markdown', '--strict');
  assert.equal(strict.status, 1);
  assert.match(strict.stdout, /^\*\*0 errors\*\* · 1 warning$/m);

  const partial = runCli(project({ files: { 'app.config.js': 'module.exports = ({ config }) => config;\n' } }), '--markdown');
  assert.equal(partial.status, 0);
  assert.match(partial.stdout, /^\*\*Partial check:\*\* `app\.config\.js` can override `app\.json`\. Re-run with `--resolve` to check the real values\.$/m);

  const nothing = runCli(write(tmp(), { 'app.config.ts': 'export default {};\n', 'package.json': '{}' }), '--markdown');
  assert.equal(nothing.status, 0);
  assert.match(nothing.stdout, /^\*\*Nothing could be checked:\*\* `app\.config\.ts` is a dynamic config\. Re-run with `--resolve`\.$/m);
});

test('--json and --markdown together are a usage error (exit 2), in either order', () => {
  const dir = project();
  for (const args of [['--json', '--markdown'], ['--markdown', dir, '--json']]) {
    const r = runCli(...args);
    assert.equal(r.status, 2);
    assert.equal(r.stdout, '');
    assert.match(r.stderr, /--json and --markdown cannot be used together/);
  }
});

// --- --profile -------------------------------------------------------------------

test('--profile limits the build-profile findings to that profile and what it extends', () => {
  const dir = project({ eas: MIXED });
  const all = runChecks(dir);
  assert.deepEqual(levels(all), ['error:unknown-extends', 'warning:env-project-id-mismatch', 'warning:env-project-id-mismatch']);

  // "preview" inherits the wrong ID from "base": reported where it is written, for the build that was asked about
  const preview = runChecks(dir, { profile: 'preview' });
  assert.deepEqual(levels(preview), ['warning:env-project-id-mismatch']);
  assert.equal(preview.issues[0].message, `build profile "base" sets EAS_PROJECT_ID=${OTHER}, but extra.eas.projectId is ${PID}. It applies to "preview" builds.`);
  assert.equal(preview.info.profile, 'preview');
  assert.deepEqual(preview.info.profileChain, ['base', 'preview']);

  // "production" sets the right ID: the other profiles' findings are not its business
  const production = runChecks(dir, { profile: 'production' });
  assert.deepEqual(production.issues, []);
  assert.deepEqual(production.info.profileChain, ['production']);

  assert.deepEqual(only(runChecks(dir, { profile: 'staging' }), 'env-project-id-mismatch').map((i) => i.message), [`build profile "staging" sets EXPO_PUBLIC_PROJECT_ID=${THIRD}, but extra.eas.projectId is ${PID}.`]);
  assert.deepEqual(levels(runChecks(dir, { profile: 'broken' })), ['error:unknown-extends']);

  // without the option nothing changes, and no profile is recorded
  assert.deepEqual(runChecks(dir, {}), all);
  assert.deepEqual(runChecks(dir, { profile: undefined }), all);
  assert.equal('profile' in all.info, false);
});

test('--profile: the whole extends chain counts, a child\'s value wins, and levels follow the profile that was asked for', () => {
  const dir = project({
    eas: build({
      root: { env: { EAS_PROJECT_ID: OTHER }, ios: { env: { EXPO_PUBLIC_PROJECT_ID: THIRD } } },
      middle: { extends: 'root' },
      production: { extends: 'middle' },
      fixed: { extends: 'middle', env: { EAS_PROJECT_ID: PID }, ios: { env: { EXPO_PUBLIC_PROJECT_ID: PID } } },
    }),
  });
  // two levels up, and a platform block: both reach "production", so both are errors
  const production = runChecks(dir, { profile: 'production' });
  assert.deepEqual(production.info.profileChain, ['root', 'middle', 'production']);
  assert.deepEqual(levels(production), ['error:env-project-id-mismatch', 'error:env-project-id-mismatch']);
  assert.deepEqual(production.issues.map((i) => i.message).sort(), [
    `build profile "root" sets EAS_PROJECT_ID=${OTHER}, but extra.eas.projectId is ${PID}. It applies to "production" builds.`,
    `build profile "root" sets EXPO_PUBLIC_PROJECT_ID=${THIRD} in its ios env, but extra.eas.projectId is ${PID}. It applies to "production" (ios) builds.`,
  ]);
  // the same values seen from a profile that is not "production": warnings
  assert.deepEqual(levels(runChecks(dir, { profile: 'middle' })), ['warning:env-project-id-mismatch', 'warning:env-project-id-mismatch']);
  // a child that replaces both values is clean
  assert.deepEqual(runChecks(dir, { profile: 'fixed' }).issues, []);

  // A parent whose children all replace its value is info in a full run ("only if you build it
  // itself"). Asked about that very profile, it is a warning.
  const parent = project({ eas: build({ base: { env: { EAS_PROJECT_ID: OTHER } }, production: { extends: 'base', env: { EAS_PROJECT_ID: PID } } }) });
  assert.deepEqual(levels(runChecks(parent)), ['info:env-project-id-mismatch']);
  const asked = runChecks(parent, { profile: 'base' });
  assert.deepEqual(levels(asked), ['warning:env-project-id-mismatch']);
  assert.equal(asked.issues[0].message, `build profile "base" sets EAS_PROJECT_ID=${OTHER}, but extra.eas.projectId is ${PID}.`);
  assert.deepEqual(runChecks(parent, { profile: 'production' }).issues, []);
});

test('--profile: extends problems are reported for the chain only; other checks are not filtered', () => {
  const dir = project({
    app: { updates: { url: `https://u.expo.dev/${OTHER}` } },
    pkg: { 'expo-updates': '~0.28.0' },
    eas: { build: { a: { extends: 'b' }, b: { extends: 'a' }, viaLoop: { extends: 'a' }, lost: { extends: 'gone' }, production: {} }, submit: { production: { extends: 'missing' } } },
  });
  const outside = ['error:unknown-extends', 'error:updates-url-mismatch', 'warning:missing-app-version-source', 'warning:updates-missing-runtime-version'];
  // app.json, cli.appVersionSource and submit profiles are not per build profile: always checked
  assert.deepEqual(levels(runChecks(dir, { profile: 'production' })), outside);
  assert.match(only(runChecks(dir, { profile: 'production' }), 'unknown-extends')[0].message, /^submit profile "production"/);
  assert.deepEqual(levels(runChecks(dir, { profile: 'viaLoop' })), ['error:extends-cycle', ...outside].sort());
  assert.deepEqual(levels(runChecks(dir, { profile: 'lost' })), [...outside, 'error:unknown-extends'].sort());
  assert.equal(only(runChecks(dir), 'unknown-extends').length, 2);
  assert.equal(only(runChecks(dir), 'extends-cycle').length, 1);
});

test('--profile: an unknown name is a usage error (exit 2) that lists the profiles that exist', () => {
  const dir = project({ eas: MIXED });
  const r = runCli(dir, '--profile', 'prod');
  assert.equal(r.status, 2);
  assert.equal(r.stdout, '');
  assert.equal(r.stderr.trim(), 'eas-config-check: Build profile "prod" not found in eas.json. Profiles that exist: base, preview, production, staging, broken.');
  // also with --json / --markdown: plain text on stderr, nothing on stdout
  for (const format of ['--json', '--markdown']) {
    const f = runCli(dir, '--profile=prod', format);
    assert.equal(f.status, 2);
    assert.equal(f.stdout, '');
    assert.match(f.stderr, /Profiles that exist: base, preview, production, staging, broken\./);
  }
  // inherited object keys are not profiles
  assert.equal(runCli(dir, '--profile', 'constructor').status, 2);

  assert.throws(() => runChecks(dir, { profile: 'prod' }), (err) => {
    assert.ok(err instanceof UnknownProfileError);
    assert.equal(err.profile, 'prod');
    assert.deepEqual(err.profiles, ['base', 'preview', 'production', 'staging', 'broken']);
    return true;
  });
  assert.throws(() => runChecks(project({ eas: { cli: { appVersionSource: 'remote' } } }), { profile: 'production' }), /eas\.json has no build profiles\./);
  const noEas = runCli(project({ eas: null }), '--profile', 'production');
  assert.equal(noEas.status, 2);
  assert.match(noEas.stderr, /Build profile "production" not found: there is no eas\.json in /);
  assert.throws(() => runChecks(dir, { profile: '' }), TypeError);
  assert.throws(() => runChecks(dir, { profile: 123 }), TypeError);
});

test('--profile on the command line: both spellings, shown in every report, and a missing name is a usage error', () => {
  const dir = project({ eas: MIXED });
  const text = runCli(dir, '--profile', 'preview');
  assert.equal(text.status, 0); // one warning
  assert.match(text.stdout, /^build profile: base → preview$/m);
  assert.match(text.stdout, /✔ 0 errors · 1 warning/);
  assert.equal(runCli(dir, '--profile=preview').stdout, text.stdout);
  assert.equal(runCli('--profile', 'preview', dir).stdout, text.stdout);
  assert.equal(runCli(dir, '--profile', 'preview', '--strict').status, 1);
  assert.doesNotMatch(runCli(dir).stdout, /build profile:/);

  const md = runCli(dir, '--profile', 'preview', '--markdown');
  assert.equal(md.status, 0);
  assert.match(md.stdout, /^config: `app\.json` · build profile: `base` → `preview`$/m);
  assert.equal(md.stdout.split('\n').filter((l) => l.startsWith('| warning') || l.startsWith('| error')).length, 1);

  const json = JSON.parse(runCli(dir, '--profile', 'preview', '--json').stdout);
  assert.equal(json.info.profile, 'preview');
  assert.deepEqual(json.info.profileChain, ['base', 'preview']);
  assert.deepEqual(json.summary, { errors: 0, warnings: 1, info: 0 });

  for (const args of [[dir, '--profile'], [dir, '--profile='], ['--profile', '--strict', dir], [dir, '--profile', 'a', '--profile', 'b']]) {
    const r = runCli(...args);
    assert.equal(r.status, 2, args.join(' '));
    assert.equal(r.stdout, '');
    assert.match(r.stderr, /--profile (needs the name|was given twice)/);
  }
});

// --- GitHub Action ---------------------------------------------------------------

const INPUTS = ['path', 'strict', 'resolve', 'profile', 'summary', 'args'];

/** action.yml split by hand (there is no YAML parser here): input names, the env block, the run script. */
function readAction() {
  const text = read('action.yml');
  const inputsBlock = text.slice(text.indexOf('\ninputs:\n'), text.indexOf('\nruns:\n'));
  const inputs = [...inputsBlock.matchAll(/^ {2}([a-z-]+):$/gm)].map((m) => m[1]);
  const defaults = Object.fromEntries([...inputsBlock.matchAll(/^ {2}([a-z-]+):\n(?: {4}.*\n)*? {4}default: '([^']*)'/gm)].map((m) => [m[1], m[2]]));
  const runs = text.slice(text.indexOf('\nruns:\n'));
  const marker = '\n      run: |\n';
  const script = runs.slice(runs.indexOf(marker) + marker.length).split('\n').map((l) => l.replace(/^ {8}/, '')).join('\n');
  const env = Object.fromEntries([...runs.slice(0, runs.indexOf(marker)).matchAll(/^ {8}([A-Z_]+): \$\{\{ inputs\.([a-z-]+) \}\}$/gm)].map((m) => [m[2], m[1]]));
  return { text, inputs, defaults, runs, script, env };
}

test('action.yml: a composite action whose inputs reach the script as env variables only', () => {
  const a = readAction();
  assert.match(a.text, /^name: \S/m);
  assert.match(a.text, /^description: \S/m);
  assert.match(a.runs, /^ {2}using: composite$/m);
  assert.deepEqual(a.inputs, INPUTS);
  assert.deepEqual(a.defaults, { path: '.', strict: 'false', resolve: 'false', profile: '', summary: 'true', args: '' });

  // every input is handed over through env, and the script reads every one of those variables
  assert.deepEqual(Object.keys(a.env).sort(), [...INPUTS].sort());
  for (const name of INPUTS) assert.ok(a.script.includes(`$${a.env[name]}`) || a.script.includes(`\${${a.env[name]}`), `the script never reads ${a.env[name]} (input "${name}")`);
  // every `inputs.x` in the file is one of those env lines: none is left for the script text
  assert.equal([...a.text.matchAll(/inputs\./g)].length, INPUTS.length);

  // nothing is interpolated into the script, and nothing is evaluated
  assert.ok(a.script.length > 200);
  assert.ok(!a.script.includes('${{'), 'no ${{ … }} expression inside the run script');
  assert.doesNotMatch(a.script, /\beval\b/);
  assert.ok(a.script.includes('node "$cli"') && a.script.includes('cli="$GITHUB_ACTION_PATH/bin/eas-config-check.js"'));
  assert.equal([...a.runs.matchAll(/^ {6}shell: bash$/gm)].length, 1);
  assert.equal([...a.runs.matchAll(/^ {6}run: /gm)].length, 1);
  // the action is used from the repository, so what it runs must be committed, not built
  assert.ok(fs.existsSync(path.join(ROOT, 'bin', 'eas-config-check.js')));
});

// GitHub runs composite `shell: bash` steps as `bash --noprofile --norc -e -o pipefail`.
const bashWorks = process.platform !== 'win32' && spawnSync('bash', ['-c', 'exit 0']).status === 0;

test('action.yml: the script runs the CLI once, passes its exit code on and fills the job summary', { skip: bashWorks ? false : 'needs bash (not run on Windows)' }, () => {
  const { script } = readAction();
  const work = tmp();
  const scriptFile = path.join(work, 'run.sh');
  fs.writeFileSync(scriptFile, script);
  const dir = project({ eas: MIXED });
  const act = (inputs, { summary = true } = {}) => {
    const summaryFile = path.join(work, `summary-${Math.random().toString(36).slice(2)}.md`);
    fs.writeFileSync(summaryFile, '');
    const env = { PATH: process.env.PATH, NO_COLOR: '1', GITHUB_ACTION_PATH: ROOT, ECC_PATH: dir, ECC_STRICT: 'false', ECC_RESOLVE: 'false', ECC_PROFILE: '', ECC_SUMMARY: 'true', ECC_ARGS: '', ...inputs };
    if (summary) env.GITHUB_STEP_SUMMARY = summaryFile;
    const r = spawnSync('bash', ['--noprofile', '--norc', '-e', '-o', 'pipefail', scriptFile], { encoding: 'utf8', env, cwd: work });
    return { ...r, summary: fs.readFileSync(summaryFile, 'utf8') };
  };

  // defaults: Markdown in the log, the same text in the summary, the CLI's exit code
  const all = act({});
  assert.equal(all.status, 1, all.stderr);
  assert.match(all.stdout, /^## eas-config-check\n\n\*\*1 error\*\* · 2 warnings\n/);
  assert.equal(all.summary, all.stdout);
  assert.equal(all.stdout, runCli(dir, '--markdown').stdout);

  // profile, then strict: 0 with a warning, 1 with --strict
  const preview = act({ ECC_PROFILE: 'preview' });
  assert.equal(preview.status, 0, preview.stderr);
  assert.match(preview.summary, /build profile: `base` → `preview`/);
  assert.equal(act({ ECC_PROFILE: 'preview', ECC_STRICT: 'true' }).status, 1);

  // summary: false → the text report, nothing in the summary
  const plain = act({ ECC_SUMMARY: 'false', ECC_PROFILE: 'production' });
  assert.equal(plain.status, 0, plain.stderr);
  assert.match(plain.stdout, /✔ No problems found\./);
  assert.equal(plain.summary, '');
  // no GITHUB_STEP_SUMMARY (not on GitHub): still runs
  assert.equal(act({}, { summary: false }).status, 1);

  // args are passed on; an output format chosen there is respected and the summary is left alone
  const json = act({ ECC_ARGS: '--json   --strict\n--profile=preview' });
  assert.equal(json.status, 1, json.stderr);
  assert.equal(JSON.parse(json.stdout).info.profile, 'preview');
  assert.equal(json.summary, '');

  // usage errors keep exit 2 and write no summary
  const unknown = act({ ECC_PROFILE: 'prod' });
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /Build profile "prod" not found in eas\.json/);
  assert.equal(unknown.summary, '');

  // input text is data: no command substitution, no word splitting into a second command, no globbing
  const marker = path.join(work, 'injected');
  const evil = `x"; touch "${marker}"; echo "$(touch "${marker}")\``;
  for (const inputs of [{ ECC_PROFILE: evil }, { ECC_PATH: evil }, { ECC_ARGS: `$(touch ${marker}) ; touch ${marker} *` }]) {
    const r = act(inputs);
    assert.equal(r.status, 2, JSON.stringify(inputs));
    assert.equal(fs.existsSync(marker), false, JSON.stringify(inputs));
  }
  // a folder whose name starts with "-" is a folder, not an option
  const dashed = act({ ECC_PATH: '--strict' });
  assert.equal(dashed.status, 2);
  assert.match(dashed.stderr, /directory not found/);
});

// --- package metadata ------------------------------------------------------------

test('package.json: "./package.json" is exported, the version is 0.4.0 and the docs know the new options', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.exports['./package.json'], './package.json');
  assert.equal(pkg.version, '0.4.0');
  // resolved through the exports map, by the package's own name
  const require = createRequire(path.join(ROOT, 'test', 'x.js'));
  assert.equal(require('eas-config-check/package.json').version, pkg.version);
  assert.equal(fs.realpathSync(require.resolve('eas-config-check/package.json')), fs.realpathSync(path.join(ROOT, 'package.json')));

  assert.ok(read('CHANGELOG.md').startsWith('# Changelog\n\n## 0.4.0\n'), 'CHANGELOG.md starts with the 0.4.0 entry');
  const help = runCli('--help');
  assert.equal(help.status, 0);
  for (const flag of ['--markdown', '--profile <name>', '--json', '--strict', '--resolve']) assert.ok(help.stdout.includes(flag), flag);
  assert.equal(runCli('--version').stdout.trim(), '0.4.0');
  const readme = read('README.md');
  for (const text of ['--markdown', '--profile', '## GitHub Action', 'uses: hanif-2000/eas-config-check@']) assert.ok(readme.includes(text), text);
  const types = read(path.join('src', 'index.d.ts'));
  assert.match(types, /profile\?: string;/);
  assert.match(types, /export class UnknownProfileError extends Error/);
  assert.match(read(path.join('.github', 'workflows', 'ci.yml')), /node: \[18, 20, 22, 24\]/);
});
