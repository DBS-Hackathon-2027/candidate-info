#!/usr/bin/env node
// Environment health check. Usage: node check.mjs <frontend|backend|fullstack> [--ui react|angular] [--quick]
import { spawn, spawnSync } from 'node:child_process';
import { statfsSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const win = process.platform === 'win32';
const args = process.argv.slice(2);
const role = args[0];
const quick = args.includes('--quick');
const ui = args.includes('--ui') ? args[args.indexOf('--ui') + 1] : 'react';
if (!['frontend', 'backend', 'fullstack'].includes(role) || !['react', 'angular'].includes(ui)) {
  console.log('Usage: node check.mjs <frontend|backend|fullstack> [--ui react|angular] [--quick]');
  process.exit(2);
}
const needsUi = role !== 'backend';
const needsApi = role !== 'frontend';

const lines = [];
const count = { PASS: 0, WARN: 0, FAIL: 0 };
const clean = (s) => String(s).split(os.homedir()).join('~');
function report(level, name, detail = '', fix = '') {
  count[level]++;
  const line = clean(`[${level}] ${name}${detail ? ` - ${detail}` : ''}${fix && level !== 'PASS' ? `\n       Fix: ${fix}` : ''}`);
  lines.push(line);
  console.log(line);
}
function run(cmd, cwd = root, timeout = 30_000) {
  const r = spawnSync(cmd, { cwd, shell: true, encoding: 'utf8', timeout, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', NG_CLI_ANALYTICS: 'false', CI: '1' } });
  return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() };
}
const tail = (s) => s.split('\n').filter((l) => l.trim()).slice(-6).join('\n         ');
const freePort = () => new Promise((resolve, reject) => {
  const s = createServer().once('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
const portFree = (port) => new Promise((resolve) => {
  const s = createServer().once('error', () => resolve(false));
  s.listen(port, () => s.close(() => resolve(true)));
});
/** Starts a process, polls /health, then stops it. Resolves to { body } or { error }. */
async function probe(cmd, cmdArgs, cwd, seconds) {
  const port = await freePort();
  const child = spawn(cmd, cmdArgs, { cwd, env: { ...process.env, PORT: String(port) } });
  let log = '';
  let exited = false;
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });
  child.on('error', (e) => { log += e.message; exited = true; });
  child.on('exit', () => { exited = true; });
  try {
    const end = Date.now() + seconds * 1000;
    while (Date.now() < end && !exited) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(15_000) });
        return { body: await res.json() };
      } catch { await new Promise((r) => setTimeout(r, 500)); }
    }
    return { error: tail(log) || 'no response' };
  } finally { child.kill(); }
}

console.log(`\nEnvironment check: ${role}${needsUi ? ` (${ui})` : ''}${quick ? ', quick' : ''}\n`);

// Everyone
const [nMajor, nMinor, nPatch] = process.versions.node.split('.').map(Number);
const atLeast = (minor, patch = 0) => nMinor > minor || (nMinor === minor && nPatch >= patch);
// Same range as Angular 22: ^22.22.3 || ^24.15.0 || >=26
const nodeOk = (nMajor === 22 && atLeast(22, 3)) || (nMajor === 24 && atLeast(15)) || nMajor >= 26;
const nodeFix = 'install Node.js 24 LTS (24.15 or later), then open a new terminal';
if (nodeOk) report('PASS', 'Node.js', process.version);
else report(nMajor < 22 || (needsUi && ui === 'angular') ? 'FAIL' : 'WARN', 'Node.js', `${process.version} is outside the supported range`, nodeFix);

const git = run('git --version');
report(git.ok ? 'PASS' : 'FAIL', 'Git', git.ok ? git.out : 'not found', 'install Git');
if (git.ok) {
  const id = run('git config user.name').ok && run('git config user.email').ok;
  report(id ? 'PASS' : 'FAIL', 'Git identity', id ? 'set' : 'user.name or user.email is not set', 'git config --global user.name "..." and git config --global user.email "..."');
  const gh = run('git ls-remote https://github.com/github/gitignore HEAD');
  report(gh.ok ? 'PASS' : 'FAIL', 'GitHub reachable', gh.ok ? '' : 'cannot connect', 'check your VPN, proxy or firewall');
}
const ram = os.totalmem() / 2 ** 30;
report(ram >= 7.5 ? 'PASS' : 'WARN', 'Memory', `${ram.toFixed(0)} GB`, 'close other apps on the day; 16 GB is recommended');
const fsInfo = statfsSync(root);
const disk = (fsInfo.bavail * fsInfo.bsize) / 2 ** 30;
report(disk >= 15 ? 'PASS' : disk >= 5 ? 'WARN' : 'FAIL', 'Free disk space', `${disk.toFixed(0)} GB`, 'free up space until you have 15 GB');
for (const p of [8080, ...(needsUi ? [ui === 'angular' ? 4200 : 5173] : [])]) {
  const free = await portFree(p);
  report(free ? 'PASS' : 'WARN', `Port ${p}`, free ? 'free' : 'in use', 'stop the program using it before the event');
}

// Frontend and full-stack
if (needsUi) {
  const npm = run('npm --version');
  report(npm.ok ? 'PASS' : 'FAIL', 'npm', npm.ok ? npm.out : 'not found', nodeFix);
  if (npm.ok && !quick) {
    const dir = path.join(root, 'samples', `web-${ui}`);
    console.log(`       Installing and building the ${ui} sample, please wait...`);
    const install = run('npm ci --no-audit --no-fund', dir, 600_000);
    if (!install.ok) report('FAIL', `${ui} sample install`, tail(install.out), 'check access to registry.npmjs.org (VPN, proxy)');
    else {
      const build = run('npm run build', dir, 300_000);
      report(build.ok ? 'PASS' : 'FAIL', `${ui} sample build`, build.ok ? '' : tail(build.out), nodeFix);
    }
  }
}
if (role === 'frontend') {
  const r = await probe(process.execPath, ['server.mjs'], path.join(root, 'samples', 'mock-api'), 10);
  report(r.body?.status === 'ok' ? 'PASS' : 'FAIL', 'Mock API starts', r.error ?? '', 'allow Node.js in your firewall or security software');
}

// Backend and full-stack
if (needsApi) {
  const javac = run('javac -version');
  const java = run('java -version');
  const major = Number(/javac (\d+)/.exec(javac.out)?.[1]);
  const runtime = Number(/version "(\d+)/.exec(java.out)?.[1]);
  const jdkFix = 'install JDK 21, set JAVA_HOME to it, then open a new terminal';
  const jdkOk = javac.ok && java.ok && major >= 17 && runtime >= 17;
  if (!jdkOk) report('FAIL', 'JDK', javac.ok ? `javac ${major}, java ${runtime || 'not found'} (17 or later needed)` : 'javac not found (a JRE is not enough)', jdkFix);
  else report(major > 25 ? 'WARN' : 'PASS', 'JDK', `Java ${major}`, 'JDK 21 is recommended; newer versions are not tested');
  if (jdkOk && !quick) {
    const dir = path.join(root, 'samples', 'backend-java');
    console.log('       Building the Spring Boot sample, please wait (the first run downloads Maven and libraries)...');
    const build = run(`${win ? '.\\mvnw.cmd' : 'sh mvnw'} -q -B -DskipTests package`, dir, 900_000);
    report(build.ok ? 'PASS' : 'FAIL', 'Spring Boot sample build', build.ok ? '' : tail(build.out), `check access to repo.maven.apache.org (VPN, proxy); or ${jdkFix}`);
    if (build.ok) {
      const r = await probe('java', ['-jar', path.join('target', 'env-check.jar')], dir, 90);
      report(r.body ? 'PASS' : 'FAIL', 'Spring Boot sample starts', r.error ?? '', jdkFix);
      if (r.body) {
        const dbOk = r.body.db === 'ok';
        const maria = /mariadb/i.test(r.body.dbVersion ?? '');
        if (!dbOk) report('FAIL', 'MariaDB', r.body.error, `start MariaDB and create the database and user (see step 2 in docs/${role}.md)`);
        else report(maria ? 'PASS' : 'FAIL', 'MariaDB', `${r.body.dbVersion}${maria ? ', create/write/read/drop OK' : ' is not MariaDB'}`, 'another database is using this port; stop it or set DB_PORT');
      }
    }
  }
}

const result = count.FAIL ? 'NOT READY' : quick ? 'QUICK CHECK PASSED (run again without --quick before the event)' : 'READY';
const summary = `Result: ${result}  (${count.PASS} pass, ${count.WARN} warn, ${count.FAIL} fail)`;
console.log(`\n${summary}`);
writeFileSync(path.join(root, 'health-report.txt'),
  [`Role: ${role}${needsUi ? ` (${ui})` : ''}`, `System: ${process.platform} ${os.release()} ${process.arch}`, `Date: ${new Date().toISOString()}`, '', ...lines, '', summary, ''].join('\n'));
console.log('Saved to health-report.txt\n');
process.exitCode = count.FAIL ? 1 : 0;
