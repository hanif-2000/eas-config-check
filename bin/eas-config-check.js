#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runChecks } from '../src/checks.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const { version } = JSON.parse(fs.readFileSync(path.join(here, '..', 'package.json'), 'utf8'));

const HELP = `eas-config-check ${version}
Catch Expo / EAS config mismatches before they break a build, an update or
push notifications: projectId, slug, bundle identifiers, updates URL,
eas.json profiles and the native ios/ and android/ projects.

Usage
  npx eas-config-check [project-dir] [options]

Options
  --resolve        Evaluate app.config.js/ts with the project's own Expo CLI
                   (runs your config; never downloads Expo)
  --strict         Exit with 1 on warnings too
  --json           Print machine-readable JSON
  -v, --version    Print the version
  -h, --help       Show this help

Exit codes
  0  no errors (warnings allowed unless --strict; info never fails)
  1  errors found (including an unusable app.json / eas.json)
  2  usage error (unknown option, not a directory), or --resolve could not run`;

const useColor = () => process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (c) => (s) => (useColor() ? `\x1b[${c}m${s}\x1b[0m` : String(s));
const red = paint(31); const green = paint(32); const yellow = paint(33); const cyan = paint(36); const dim = paint(2); const bold = paint(1);

/**
 * Returns the exit code. Nothing here calls process.exit(): the code is set as
 * process.exitCode and Node ends on its own, so output that is still on its way to a
 * pipe (`--json | jq`) is never cut off.
 */
function main(argv) {
  const o = { dir: undefined, resolve: false, strict: false, json: false };
  try {
    for (const a of argv) {
      if (a === '-h' || a === '--help') { console.log(HELP); return 0; }
      else if (a === '-v' || a === '--version') { console.log(version); return 0; }
      else if (a === '--resolve') o.resolve = true;
      else if (a === '--strict') o.strict = true;
      else if (a === '--json') o.json = true;
      else if (a.startsWith('-')) throw new Error(`Unknown option: ${a}`);
      else if (!o.dir) o.dir = a;
      else throw new Error(`Unexpected argument: ${a}`);
    }
  } catch (err) {
    console.error(`${err.message}\n\nRun eas-config-check --help for usage.`);
    return 2;
  }

  const dir = path.resolve(o.dir ?? process.cwd());
  if (!fs.existsSync(dir)) { console.error(`eas-config-check: directory not found: ${dir}`); return 2; }
  if (!fs.statSync(dir).isDirectory()) { console.error(`eas-config-check: not a directory: ${dir}\nPass the project folder (the one that contains app.json), not a file.`); return 2; }

  let result;
  try {
    result = runChecks(dir, { resolve: o.resolve });
  } catch (err) {
    console.error(`eas-config-check: ${err.message}`);
    return 2;
  }

  const errors = result.issues.filter((i) => i.level === 'error');
  const warnings = result.issues.filter((i) => i.level === 'warning');
  const infos = result.issues.filter((i) => i.level === 'info');

  if (o.json) {
    console.log(JSON.stringify({ project: dir, ...result, summary: { errors: errors.length, warnings: warnings.length, info: infos.length } }, null, 2));
  } else {
    const { info } = result;
    const out = [`${bold('eas-config-check')} ${dim(`· ${dir}`)}`];
    if (info.configSource) out.push(dim(`config: ${info.configSource} · slug: ${info.slug ?? '-'} · owner: ${info.owner ?? '-'} · projectId: ${info.projectId ?? '-'}`));
    const native = [];
    if (info.iosNative?.ids?.length) native.push(`ios ${info.iosNative.ids.join(', ')}`);
    if (info.androidNative?.appId) native.push(`android ${info.androidNative.appId}`);
    if (native.length) out.push(dim(`native: ${native.join(' · ')}`));
    out.push('');
    const label = { error: red('✖ ERROR'), warning: yellow('! WARN '), info: cyan('i INFO ') };
    for (const i of [...errors, ...warnings, ...infos]) {
      out.push(`${label[i.level]}  ${i.message}`);
      if (i.file) out.push(dim(`         ${i.file}`));
      if (i.fix) out.push(`         fix: ${i.fix}`);
      out.push('');
    }
    // Say so plainly when a dynamic config kept the tool from checking the real values.
    const dynamicIssue = result.issues.find((i) => i.id === 'dynamic-config');
    const nothingChecked = info.coverage === 'none' && dynamicIssue;
    if (nothingChecked) out.push(yellow(bold(`! Nothing could be checked: ${dynamicIssue.file} is a dynamic config. Re-run with --resolve.`)));
    else if (!errors.length && !warnings.length && !infos.length) out.push(green('✔ No problems found.'));
    else out.push(`${errors.length ? red(`✖ ${errors.length} error${errors.length === 1 ? '' : 's'}`) : green('✔ 0 errors')}${dim(` · ${warnings.length} warning${warnings.length === 1 ? '' : 's'}${infos.length ? ` · ${infos.length} info` : ''}`)}`);
    if (info.coverage === 'partial') {
      out.push(yellow(`! Partial check: ${dynamicIssue?.file ?? 'the dynamic config'} can override ${info.configSource}. Re-run with --resolve to check the real values.`));
    }
    console.log(out.join('\n'));
  }

  return errors.length || (o.strict && warnings.length) ? 1 : 0;
}

process.exitCode = main(process.argv.slice(2));
