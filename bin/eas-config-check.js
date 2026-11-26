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
  --resolve        Evaluate app.config.js/ts with \`npx expo config\` (runs your config)
  --strict         Exit with 1 on warnings too
  --json           Print machine-readable JSON
  -v, --version    Print the version
  -h, --help       Show this help

Exit codes
  0  no errors (warnings allowed unless --strict)
  1  errors found
  2  usage error`;

const useColor = () => process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (c) => (s) => (useColor() ? `\x1b[${c}m${s}\x1b[0m` : String(s));
const red = paint(31); const green = paint(32); const yellow = paint(33); const dim = paint(2); const bold = paint(1);

const o = { dir: undefined, resolve: false, strict: false, json: false };
try {
  for (const a of process.argv.slice(2)) {
    if (a === '-h' || a === '--help') { console.log(HELP); process.exit(0); }
    else if (a === '-v' || a === '--version') { console.log(version); process.exit(0); }
    else if (a === '--resolve') o.resolve = true;
    else if (a === '--strict') o.strict = true;
    else if (a === '--json') o.json = true;
    else if (a.startsWith('-')) throw new Error(`Unknown option: ${a}`);
    else if (!o.dir) o.dir = a;
    else throw new Error(`Unexpected argument: ${a}`);
  }
} catch (err) {
  console.error(`${err.message}\n\nRun eas-config-check --help for usage.`);
  process.exit(2);
}

const dir = path.resolve(o.dir ?? process.cwd());
if (!fs.existsSync(dir)) { console.error(`eas-config-check: directory not found: ${dir}`); process.exit(2); }

let result;
try {
  result = runChecks(dir, { resolve: o.resolve });
} catch (err) {
  console.error(`eas-config-check: ${err.message}`);
  process.exit(2);
}

const errors = result.issues.filter((i) => i.level === 'error');
const warnings = result.issues.filter((i) => i.level === 'warning');

if (o.json) {
  console.log(JSON.stringify({ project: dir, ...result, summary: { errors: errors.length, warnings: warnings.length } }, null, 2));
} else {
  const { info } = result;
  const out = [`${bold('eas-config-check')} ${dim(`· ${dir}`)}`];
  if (info.configSource) out.push(dim(`config: ${info.configSource} · slug: ${info.slug ?? '-'} · owner: ${info.owner ?? '-'} · projectId: ${info.projectId ?? '-'}`));
  out.push('');
  for (const i of [...errors, ...warnings]) {
    out.push(`${i.level === 'error' ? red('✖ ERROR') : yellow('! WARN ')}  ${i.message}`);
    if (i.file) out.push(dim(`         ${i.file}`));
    if (i.fix) out.push(`         fix: ${i.fix}`);
    out.push('');
  }
  if (!errors.length && !warnings.length) out.push(green('✔ No problems found.'));
  else out.push(`${errors.length ? red(`✖ ${errors.length} error${errors.length === 1 ? '' : 's'}`) : green('✔ 0 errors')}${dim(` · ${warnings.length} warning${warnings.length === 1 ? '' : 's'}`)}`);
  console.log(out.join('\n'));
}

process.exit(errors.length || (o.strict && warnings.length) ? 1 : 0);
