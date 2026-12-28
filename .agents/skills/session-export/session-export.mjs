#!/usr/bin/env node
// session-export.mjs: writes AI session records in the hackathon-session/1 format.
// Zero dependencies, Node 18+. The format is specified in SKILL.md next to this file.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { execFileSync, execSync } from 'node:child_process';

const FORMAT = 'hackathon-session/1';
const ROLES = ['user', 'assistant', 'tool', 'system', 'unknown'];
const KINDS = ['message', 'thinking', 'tool_call', 'tool_result', 'document'];
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
// git may check a session file out with CRLF line ends; events hold no raw line breaks, so undoing that is lossless
const readLf = (f) => Buffer.from(fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n'));
const die = (m) => { console.error('ERROR: ' + m); process.exit(1); };
// Codex compresses archived threads (.jsonl.zst)
const readRaw = (f) => { const b = fs.readFileSync(f); if (!/\.zst$/i.test(f)) return b; if (!zlib.zstdDecompressSync) die(`${f} is zstd-compressed; this needs Node 22.15 or later`); return zlib.zstdDecompressSync(b); };

// ---------- adapters: raw records -> events (text is copied, never rewritten) ----------

const flat = (c) => typeof c === 'string' ? c
  : Array.isArray(c) ? c.map((x) => typeof x === 'string' ? x : typeof x?.text === 'string' ? x.text : `[non-text block: ${x?.type ?? 'unknown'}]`).join('\n')
  : c == null ? '' : JSON.stringify(c);

function claudeCode(recs, emit, skip) {
  for (const { o, n } of recs) {
    if ((o.type !== 'user' && o.type !== 'assistant') || !o.message) { skip(o.type ?? 'unknown'); continue; }
    const base = { ts: o.timestamp ?? null, src: n };
    if (o.isMeta || o.isCompactSummary) base.meta = true;
    if (o.isSidechain) base.sidechain = true;
    if (o.message.model) base.model = o.message.model;
    const c = o.message.content;
    for (const b of typeof c === 'string' ? [{ type: 'text', text: c }] : Array.isArray(c) ? c : []) {
      if (b.type === 'text') emit({ ...base, role: o.type, kind: 'message', text: b.text });
      else if (b.type === 'thinking') emit({ ...base, role: 'assistant', kind: 'thinking', text: b.thinking });
      else if (b.type === 'tool_use') emit({ ...base, role: 'assistant', kind: 'tool_call', tool: b.name, text: JSON.stringify(b.input) });
      else if (b.type === 'tool_result') emit({ ...base, role: 'tool', kind: 'tool_result', text: flat(b.content) });
      else skip('block:' + b.type);
    }
  }
}

function codex(recs, emit, skip) {
  let model;
  for (const { o, n } of recs) {
    const p = o.payload;
    if (o.type === 'turn_context' && p?.model) model = p.model;
    if (o.type !== 'response_item' || !p) { skip(o.type ?? 'unknown'); continue; }
    const base = { ts: o.timestamp ?? null, src: n };
    if (p.type === 'message') {
      // developer/system messages are written by the tool, not by the candidate or the model
      if (p.role !== 'user' && p.role !== 'assistant') { skip('message:' + p.role); continue; }
      if (p.role === 'assistant' && model) base.model = model;
      for (const it of p.content ?? []) {
        if (typeof it.text === 'string') emit({ ...base, role: p.role, kind: 'message', text: it.text });
        else skip('content:' + it.type);
      }
    } else if (p.type === 'reasoning') {
      for (const s of p.summary ?? []) if (typeof s.text === 'string') emit({ ...base, role: 'assistant', kind: 'thinking', text: s.text });
    } else if (/_output$/.test(p.type)) {
      emit({ ...base, role: 'tool', kind: 'tool_result', text: flat(p.output) });
    } else if (/_call$/.test(p.type)) {
      const a = p.arguments ?? p.input ?? p.action ?? p;
      emit({ ...base, role: 'assistant', kind: 'tool_call', tool: p.name ?? p.type, text: typeof a === 'string' ? a : JSON.stringify(a) });
    } else skip('response_item:' + p.type);
  }
}

// Antigravity (IDE and CLI): brain/<id>/.system_generated/logs/transcript_full.jsonl
function antigravity(recs, emit, skip) {
  for (const { o, n } of recs) {
    const base = { ts: o.created_at ?? null, src: n };
    if (o.source === 'SYSTEM') { skip(o.type ?? 'SYSTEM'); continue; }
    if (o.type === 'USER_INPUT') { emit({ ...base, role: 'user', kind: 'message', text: o.content }); continue; }
    if (o.type === 'PLANNER_RESPONSE') {
      if (o.model) base.model = o.model;
      if (o.content) emit({ ...base, role: 'assistant', kind: 'message', text: o.content });
      for (const tc of o.tool_calls ?? []) emit({ ...base, role: 'assistant', kind: 'tool_call', tool: String(tc.name), text: JSON.stringify(tc.args ?? {}) });
      if (!o.content && !o.tool_calls?.length) skip('PLANNER_RESPONSE:empty');
    } else if (typeof o.content === 'string') emit({ ...base, role: 'tool', kind: 'tool_result', text: o.content }); // step outputs
    else skip(o.type ?? 'unknown');
  }
}

// Cursor: ~/.cursor/projects/<project>/agent-transcripts/<id>/<id>.jsonl, same blocks as Claude Code under `role`.
// It stores no timestamps, model or tool output; the user text keeps Cursor's own <timestamp>/<user_query> wrapper.
const isCursorRec = (o) => (o?.role === 'user' || o?.role === 'assistant') && !o.sessionId && Array.isArray(o.message?.content);
function cursor(recs, emit, skip) {
  claudeCode(recs.map(({ o, n }) => ({ o: isCursorRec(o) ? { ...o, type: o.role } : o, n })), emit, skip);
}

// OpenCode: the JSON printed by `opencode export <sessionID>`: { info, messages: [{ info: { role }, parts: [...] }] }
const iso = (t) => typeof t === 'number' ? new Date(t).toISOString() : null;
function opencode(recs, emit, skip) {
  for (const { o, n } of recs) {
    const role = o.info?.role === 'user' ? 'user' : 'assistant';
    const mt = o.info?.time?.created, model = role === 'assistant' ? o.info?.modelID : undefined;
    for (const p of o.parts ?? []) {
      const base = { ts: iso(p.time?.start ?? p.state?.time?.start ?? mt), src: n, ...(model ? { model } : {}) };
      if (p.type === 'text') emit({ ...base, role, kind: 'message', text: p.text });
      else if (p.type === 'reasoning') emit({ ...base, role: 'assistant', kind: 'thinking', text: p.text });
      else if (p.type === 'tool') {
        emit({ ...base, role: 'assistant', kind: 'tool_call', tool: String(p.tool), text: JSON.stringify(p.state?.input ?? {}) });
        const out = p.state?.output ?? p.state?.error;
        if (out != null) emit({ ...base, ts: iso(p.state?.time?.end) ?? base.ts, role: 'tool', kind: 'tool_result', text: flat(out) });
      } else skip('part:' + p.type);
    }
  }
}

function genericJson(recs, emit, skip) {
  for (const { o, n } of recs) {
    if (!o || typeof o !== 'object') { skip('non-object'); continue; }
    const r = String(o.role ?? o.author?.role ?? o.sender ?? o.source ?? o.type ?? '').toLowerCase();
    const role = /user|human/.test(r) ? 'user' : /tool|function/.test(r) ? 'tool' : /system|developer/.test(r) ? 'system'
      : /assistant|model|planner|agent|gemini|\bai\b|bot/.test(r) ? 'assistant' : 'unknown';
    const t = o.timestamp ?? o.created_at ?? o.create_time ?? o.ts ?? null;
    const base = { ts: typeof t === 'number' ? new Date(t > 1e12 ? t : t * 1000).toISOString() : t, src: n };
    if (typeof o.model === 'string') base.model = o.model;
    let any = false;
    const body = o.content ?? o.text ?? (typeof o.message === 'string' ? o.message : o.message?.content);
    if (body != null && flat(body) !== '') { emit({ ...base, role, kind: role === 'tool' ? 'tool_result' : 'message', text: flat(body) }); any = true; }
    for (const tc of Array.isArray(o.tool_calls) ? o.tool_calls : []) {
      const a = tc.args ?? tc.arguments ?? tc.function?.arguments ?? tc.input ?? tc;
      emit({ ...base, role: 'assistant', kind: 'tool_call', tool: String(tc.name ?? tc.function?.name ?? 'unknown'), text: typeof a === 'string' ? a : JSON.stringify(a) });
      any = true;
    }
    if (!any) skip('no-text:' + (o.type ?? r ?? 'unknown'));
  }
}

// ---------- marking what the tool put into a user message (marks only, text is never changed) ----------

// Tools that wrap what the person typed: everything outside the tag is the tool's.
const TYPED_TAGS = /<(user_query|USER_REQUEST)>\n?([\s\S]*?)\n?<\/\1>/g;
// Tools that add blocks next to what the person typed: each block is the tool's.
const AUTO_TAGS = /(?:# AGENTS\.md instructions[^\n]*\n+)?<(system-reminder|system_reminder|command-name|command-message|command-args|local-command-stdout|local-command-stderr|local-command-caveat|task-notification|environment_context|user_instructions|ADDITIONAL_METADATA|timestamp|message_address|attached_files|INSTRUCTIONS)>[\s\S]*?<\/\1>/g;
// Returns [start, end) ranges of `text` (JavaScript string indexes) that the tool inserted.
function autoRanges(text) {
  const typed = [...text.matchAll(TYPED_TAGS)].map((m) => { const s = m.index + m[0].indexOf(m[2], m[1].length + 2); return [s, s + m[2].length]; });
  if (typed.length) {
    const out = []; let at = 0;
    for (const [s, e] of typed) { if (s > at) out.push([at, s]); at = e; }
    if (at < text.length) out.push([at, text.length]);
    return out;
  }
  return [...text.matchAll(AUTO_TAGS)].map((m) => [m.index, m.index + m[0].length]);
}
const typedText = (e) => { let t = '', at = 0; for (const [s, x] of e.auto ?? []) { t += e.text.slice(at, s); at = x; } return t + e.text.slice(at); };

// Secrets with a well-known form are masked without being asked: this output goes into a git repo.
const KNOWN_SECRETS = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----|\b(?:sk-(?=[\w-]*\d)[\w-]{20,}|gh[pousr]_[A-Za-z0-9]{36,}|github_pat_\w{50,}|glpat-[\w-]{20,}|xox[abprs]-[\w-]{10,}|npm_[A-Za-z0-9]{36}|AKIA[0-9A-Z]{16}|AIza[\w-]{35})/g;

// ---------- one raw file -> one session ----------

function parseRaw(buf, name) {
  const text = buf.toString('utf8');
  const lines = text.split('\n');
  const recs = [];
  let ok = lines.some((l) => l.trim());
  for (let i = 0; ok && i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    try { recs.push({ o: JSON.parse(lines[i]), n: i + 1 }); } catch { ok = false; }
  }
  if (ok && recs.length > 1 || (ok && /\.(jsonl|ndjson)$/i.test(name))) {
    const has = (f) => recs.some(({ o }) => f(o));
    if (has((o) => o?.sessionId && (o.type === 'user' || o.type === 'assistant') && o.message)) return { adapter: 'claude-code', recs };
    if (has((o) => o?.type === 'response_item' && o.payload) || has((o) => o?.type === 'session_meta')) return { adapter: 'codex', recs };
    if (has((o) => typeof o?.step_index === 'number' && o.source && o.type)) return { adapter: 'antigravity', recs };
    if (has(isCursorRec) && (/[\\/]agent-transcripts[\\/]/.test(name) || has((o) => o?.type === 'turn_ended'))) return { adapter: 'cursor', recs };
    return { adapter: 'generic-json', recs };
  }
  try {
    const j = JSON.parse(text);
    if (j?.info?.id && Array.isArray(j.messages) && j.messages.length && j.messages.every((m) => m?.info?.role && Array.isArray(m.parts)))
      return { adapter: 'opencode', recs: j.messages.map((o, i) => ({ o, n: i + 1 })), sid: j.info.id };
    const arr = Array.isArray(j) ? j : j.messages ?? j.conversation ?? j.history ?? j.steps ?? j.items ?? j.turns;
    if (Array.isArray(arr)) return { adapter: 'generic-json', recs: arr.map((o, i) => ({ o, n: i + 1 })) };
  } catch { /* not JSON: keep the whole file as one document */ }
  return { adapter: 'document', text };
}

const FIDELITY = { 'claude-code': 'native-log', codex: 'native-log', antigravity: 'native-log', cursor: 'native-log', opencode: 'structured-export', custom: 'converted', 'generic-json': 'structured-export', document: 'document' };

// A tool the script does not know: a converter script (written for that tool's log format) prints one event per
// line as JSON {ts, role, kind, text, tool?, model?}. It runs on the candidate's machine only; reviewers never run it.
function viaConverter(via, name) {
  const out = execFileSync(process.execPath, [via, name], { encoding: 'utf8', maxBuffer: 1 << 30 });
  return out.split('\n').filter((l) => l.trim()).map((l, i) => { try { return { o: JSON.parse(l), n: i + 1 }; } catch { die(`converter output line ${i + 1} is not JSON`); } });
}

function buildSession(buf, name, opt) {
  const { adapter, recs, text, sid: sid0 } = opt.via ? { adapter: 'custom', recs: viaConverter(opt.via, name) } : parseRaw(buf, name);
  // how many of the converter's texts are found character for character in the original file
  const rawText = opt.via ? buf.toString('utf8') : '', verbatim = { checked: 0, found: 0 };
  const custom = (rs, emit, skip) => {
    for (const { o, n } of rs) {
      if (!ROLES.includes(o?.role) || !KINDS.includes(o?.kind) || typeof o.text !== 'string') { skip('invalid'); continue; }
      if (o.text !== '') { verbatim.checked++; if (rawText.includes(o.text) || rawText.includes(JSON.stringify(o.text).slice(1, -1))) verbatim.found++; }
      emit({ ts: typeof o.ts === 'string' ? o.ts : null, role: o.role, kind: o.kind, text: o.text, src: n,
        ...(typeof o.tool === 'string' ? { tool: o.tool } : {}), ...(typeof o.model === 'string' ? { model: o.model } : {}) });
    }
  };
  const events = [], skipped = {}, counts = {};
  let redactions = 0, truncated = 0, autoMarked = 0, typedUser = 0;
  const emit = (e) => {
    if (typeof e.text !== 'string' || e.text === '') { skipped.empty = (skipped.empty ?? 0) + 1; return; }
    for (const s of opt.secrets) {
      const parts = e.text.split(s);
      if (parts.length > 1) { redactions += parts.length - 1; e.text = parts.join('[REDACTED]'); }
    }
    e.text = e.text.replace(KNOWN_SECRETS, () => { redactions++; return '[REDACTED]'; });
    // only tool input/output may be cut; what the candidate and the model said is always kept whole
    if ((e.kind === 'tool_call' || e.kind === 'tool_result') && e.text.length > opt.maxToolChars) {
      e.truncated = { chars: e.text.length, sha256: sha(e.text) };
      e.text = e.text.slice(0, opt.maxToolChars);
      truncated++;
    }
    if (e.role === 'user' && e.kind === 'message') {
      const auto = autoRanges(e.text);
      if (auto.length) { e.auto = auto; autoMarked++; }
      if (!e.meta && typedText(e).trim()) typedUser++;
    }
    const { ts, role, kind, text: t, src, ...rest } = e;
    events.push({ v: 1, seq: events.length, ts: ts ?? null, role, kind, ...rest, text: t, src });
    counts[`${role}:${kind}`] = (counts[`${role}:${kind}`] ?? 0) + 1;
  };
  const skip = (k) => { skipped[k] = (skipped[k] ?? 0) + 1; };
  if (adapter === 'document') emit({ ts: null, role: 'unknown', kind: 'document', text, src: 1 });
  else ({ 'claude-code': claudeCode, codex, antigravity, cursor, opencode, custom, 'generic-json': genericJson })[adapter](recs, emit, skip);

  const first = recs?.map((r) => r.o).find((o) => o?.sessionId || o?.payload?.id || o?.session_id);
  const sid = String(sid0 ?? first?.sessionId ?? first?.payload?.id ?? first?.session_id
    ?? name.replace(/\\/g, '/').match(/\/(?:brain|agent-transcripts)\/([0-9a-f-]{36})\//)?.[1] ?? sha(buf).slice(0, 12));
  const tss = events.map((e) => e.ts).filter((t) => typeof t === 'string').sort();
  const body = events.map((e) => JSON.stringify(e)).join('\n') + (events.length ? '\n' : '');
  return {
    body,
    meta: {
      tool: adapter === 'generic-json' || adapter === 'document' || adapter === 'custom' ? (opt.tool ?? 'unknown') : adapter,
      adapter, fidelity: FIDELITY[adapter], session_id: sid,
      // the same log gives the same source_id on every run, so a new export replaces the right earlier one
      source_id: sha(adapter === 'opencode' ? 'opencode:' + sid : norm(name)).slice(0, 16),
      raw_name: path.basename(name), raw_bytes: buf.length, raw_sha256: sha(buf),
      events: events.length, counts, skipped,
      models: [...new Set(events.map((e) => e.model).filter(Boolean))],
      first_ts: tss[0] ?? null, last_ts: tss.at(-1) ?? null,
      ...(opt.via ? { verbatim, converter: { name: path.basename(opt.via), sha256: sha(fs.readFileSync(opt.via)) } } : {}),
      truncated, redactions, auto_marked: autoMarked, typed_user_messages: typedUser, sha256: sha(body),
    },
  };
}

// ---------- finding the sessions that belong to a project ----------

const AUTO_TOOLS = 'Claude Code, Codex, Cursor, Antigravity, OpenCode';

const norm = (p) => { const r = path.resolve(p).replace(/\\/g, '/'); return process.platform === 'win32' ? r.toLowerCase() : r; };
const walkAll = (d) => !fs.existsSync(d) ? [] : fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? walkAll(path.join(d, e.name)) : /\.jsonl(\.zst)?$/i.test(e.name) ? [path.join(d, e.name)] : []);
// Antigravity keeps a shortened copy and chunk files next to the full transcript; take only the full one
const walk = (d) => walkAll(d).filter((f) => !/[\\/]chunks[\\/]/.test(f)
  && !(path.basename(f) === 'transcript.jsonl' && fs.existsSync(path.join(path.dirname(f), 'transcript_full.jsonl'))));

function cwdOf(file) {
  let b, len;
  if (/\.zst$/i.test(file)) { b = readRaw(file); len = Math.min(b.length, 1 << 20); }
  else {
    const fd = fs.openSync(file, 'r');
    b = Buffer.alloc(1 << 20);
    len = fs.readSync(fd, b, 0, b.length, 0);
    fs.closeSync(fd);
  }
  const m = b.toString('utf8', 0, len).match(/"cwd":"((?:[^"\\]|\\.)*)"/);
  try { return m ? JSON.parse(`"${m[1]}"`) : null; } catch { return null; }
}

function discover(project) {
  const root = norm(project);
  const inProject = (f) => { const c = cwdOf(f); return c != null && (norm(c) === root || norm(c).startsWith(root + '/')); };
  const cc = path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude'), 'projects');
  const enc = path.resolve(project).replace(/[^a-zA-Z0-9]/g, '-');
  const ccDirs = !fs.existsSync(cc) ? [] : fs.readdirSync(cc).filter((d) => d === enc || d.startsWith(enc + '-')).map((d) => path.join(cc, d));
  const cx = path.join(process.env.CODEX_HOME ?? path.join(os.homedir(), '.codex'), 'sessions');
  // Antigravity logs carry no working directory, so a session counts when it mentions the project path
  const ag = ['antigravity', 'antigravity-cli'].flatMap((d) => walk(path.join(os.homedir(), '.gemini', d, 'brain')))
    .filter((f) => path.basename(f) === 'transcript_full.jsonl')
    .filter((f) => { const t = fs.readFileSync(f, 'utf8').replace(/\\\\/g, '/').replace(/\\/g, '/'); return (process.platform === 'win32' ? t.toLowerCase() : t).includes(root); });
  // Cursor names the folder after the workspace path (drive letter lower-cased, separators turned into '-')
  const slug = (p) => p.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const cu = path.join(os.homedir(), '.cursor', 'projects');
  const cuFiles = !fs.existsSync(cu) ? [] : fs.readdirSync(cu).filter((d) => slug(d) === slug(path.resolve(project)) || slug(d).startsWith(slug(path.resolve(project)) + '-'))
    .flatMap((d) => walk(path.join(cu, d, 'agent-transcripts')));
  return [...[...ccDirs.flatMap(walk), ...walk(cx), ...walk(path.join(path.dirname(cx), 'archived_sessions'))].filter(inProject), ...ag, ...cuFiles];
}

// OpenCode keeps its sessions in a database, so its own CLI is asked for them. Returns the exported files.
function discoverOpencode(project, tmp) {
  const data = path.join(process.env.XDG_DATA_HOME ?? path.join(os.homedir(), '.local', 'share'), 'opencode');
  if (!fs.existsSync(data)) return [];
  // written to a file, not a pipe: OpenCode can exit before a pipe is drained. It runs through the shell because npm installs it as opencode.cmd on Windows; every argument is a constant or a checked id.
  const oc = (file, ...argv) => {
    const fd = fs.openSync(file, 'w');
    try { execSync(['opencode', ...argv].join(' '), { cwd: project, stdio: ['ignore', fd, 'ignore'], timeout: 120000 }); } finally { fs.closeSync(fd); }
    return fs.readFileSync(file, 'utf8');
  };
  const root = norm(project), files = [], seen = new Set();
  try {
    const todo = JSON.parse(oc(path.join(tmp, 'list.json'), 'session', 'list', '--format', 'json') || '[]')
      .filter((s) => !s.directory || norm(s.directory) === root || norm(s.directory).startsWith(root + '/')).map((s) => s.id);
    while (todo.length) {
      const id = todo.pop();
      if (!/^ses_\w+$/.test(id) || seen.has(id)) continue;
      seen.add(id);
      const f = path.join(tmp, id + '.json');
      const j = JSON.parse(oc(f, 'export', id));
      files.push(f);
      // sub-agent sessions are not in the list; the tool call that started one names it
      for (const m of j.messages ?? []) for (const p of m.parts ?? []) if (p.state?.metadata?.sessionId) todo.push(String(p.state.metadata.sessionId));
    }
  } catch (e) { console.log(`WARNING OpenCode is on this computer but its sessions could not be read (${String(e.message).split('\n')[0]}). If it was used here, see "OpenCode" in SKILL.md.`); }
  return files;
}

// ---------- commands ----------

function args(argv) {
  const o = { _: [], from: [], raw: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { o._.push(a); continue; }
    const k = a.slice(2), v = argv[++i];
    if (v === undefined) die(`--${k} needs a value`);
    if (k === 'from' || k === 'raw') o[k].push(v); else o[k] = v;
  }
  return o;
}

const readSecrets = (f) => !f ? [] : fs.readFileSync(f, 'utf8').split(/\r?\n/).filter((l) => l.length >= 4);
const readOpt = (a, maxToolChars) => ({ secrets: readSecrets(a['redact-file']), maxToolChars, tool: a.tool, via: a.via ? path.resolve(a.via) : undefined });

const gitRoot = (d) => { try { return path.resolve(execFileSync('git', ['-C', d, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()); } catch { return path.resolve(d); } };
// Read on every run when it exists, so a run without arguments masks the same strings again.
const DEFAULT_SECRETS = path.join(os.homedir(), '.session-export-redact.txt');

function cmdExport(a) {
  const project = a.project === 'none' ? null : a.project ? path.resolve(a.project) : gitRoot('.');
  // a home folder or a drive root would pull in every private conversation on the computer
  if (project && (norm(os.homedir()) + '/').startsWith(norm(project).replace(/\/?$/, '/'))) die(`${project} is not a project folder. Run this inside the answer repo.`);
  const out = path.resolve(a.out ?? path.join(project ?? '.', 'sessions'));
  if (!a['redact-file'] && fs.existsSync(DEFAULT_SECRETS)) a['redact-file'] = DEFAULT_SECRETS;
  const old = fs.existsSync(path.join(out, 'manifest.json')) ? loadManifest(out) : { sessions: [] };
  if (old.options?.redact_file && !a['redact-file']) die(`the last export masked secrets from a list. Pass that list again with --redact-file, or save it as ${DEFAULT_SECRETS}.`);

  const manual = new Set(a.from.flatMap((f) => fs.statSync(f).isDirectory() ? walk(f) : [f]).map((f) => path.resolve(f)));
  const opt = readOpt(a, Number(a['max-tool-chars'] ?? 4000));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'session-export-'));
  let built;
  try {
    const files = [...(project ? [...discover(project), ...discoverOpencode(project, tmp)] : []).map((f) => path.resolve(f)), ...manual];
    const uniq = [...new Set(files)].filter((f) => !norm(f).startsWith(norm(out) + '/'));
    // --via applies to the --from files only; logs the script knows are always read by its own mapping
    built = uniq.map((f) => buildSession(readRaw(f), f, manual.has(f) ? opt : { ...opt, via: undefined }));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  built = built.filter((s, i) => built.findIndex((x) => x.meta.source_id === s.meta.source_id) === i);

  // A session this run did not find again (another tool's, added earlier with --from) stays, so no run loses one.
  const read = (n) => { const f = path.join(out, path.basename(String(n))); return fs.existsSync(f) ? readLf(f).toString('utf8') : null; };
  const kept = (old.sessions ?? []).filter((s) => !built.some((n) => n.meta.source_id === s.source_id)).map((s) => ({ meta: s, body: read(s.file), conv: s.converter && read(s.converter.file), kept: true }));
  for (const k of kept) if (opt.secrets.some((x) => k.body?.includes(JSON.stringify(x).slice(1, -1)))) die(`${k.meta.file} was kept from an earlier export and contains a listed secret. Pass its original file again with --from.`);
  const all = [...built, ...kept];
  if (!all.length) die(`no session files found for ${project ?? 'the given files'}. If you, the AI running this, are not one of ${AUTO_TOOLS}, follow "A tool the script does not know" in SKILL.md.`);
  all.sort((x, y) => String(x.meta.first_ts ?? '~').localeCompare(String(y.meta.first_ts ?? '~')) || x.meta.raw_sha256.localeCompare(y.meta.raw_sha256));

  fs.mkdirSync(out, { recursive: true });
  for (const s of old.sessions ?? []) for (const f of [s.file, s.converter?.file]) if (f) fs.rmSync(path.join(out, path.basename(f)), { force: true });
  const sessions = all.map(({ body, meta, conv, kept: k }, i) => {
    const file = `${String(i + 1).padStart(2, '0')}-${meta.adapter}-${meta.session_id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8)}.jsonl`;
    if (body !== null) fs.writeFileSync(path.join(out, file), body);
    if (meta.converter) {
      if (!k) { meta.converter.file = `converter-${meta.converter.sha256.slice(0, 8)}${path.extname(meta.converter.name)}`; conv = fs.readFileSync(opt.via); }
      if (conv != null) fs.writeFileSync(path.join(out, path.basename(meta.converter.file)), conv);
    }
    return { ...meta, file };
  });
  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify({
    format: FORMAT, exported_at: new Date().toISOString(),
    discovery: project ? (manual.size || kept.length ? 'project+manual' : 'project') : 'manual',
    options: { max_tool_chars: opt.maxToolChars, ...(a['redact-file'] ? { redact_file: true } : {}) }, note: a.note ?? old.note ?? '', sessions,
  }, null, 2) + '\n');

  sessions.forEach((s, i) => {
    console.log(`${s.file}  ${s.fidelity}  events=${s.events}  user-messages=${s.counts['user:message'] ?? 0} (typed=${s.typed_user_messages})  truncated=${s.truncated}  redactions=${s.redactions}${all[i].kept ? '  (kept from an earlier export)' : ''}`);
    if (s.verbatim) console.log(`  VERBATIM ${s.verbatim.found}/${s.verbatim.checked} texts found character for character in ${s.raw_name}${s.verbatim.found < s.verbatim.checked ? '  <-- the converter changed or invented text; fix the converter, do not edit the output' : ''}`);
  });
  if (project) console.log(`Searched for ${AUTO_TOOLS} in ${project}. Any other tool has to be added with --from.`);
  console.log(`Wrote ${sessions.length} session(s) to ${out}. Do not edit these files by hand; re-run export instead.`);
  cmdValidate({ _: [out] });
}

function loadManifest(dir) {
  const mf = path.join(dir, 'manifest.json');
  if (!fs.existsSync(mf)) die(`no manifest.json in ${dir}`);
  return JSON.parse(fs.readFileSync(mf, 'utf8'));
}

function cmdValidate(a) {
  const dir = path.resolve(a._[0] ?? 'sessions');
  const m = loadManifest(dir), problems = [];
  const bad = (s) => problems.push(s);
  if (m.format !== FORMAT) bad(`manifest.format is ${m.format}, expected ${FORMAT}`);
  if (!Array.isArray(m.sessions) || !m.sessions.length) bad('manifest has no sessions');
  for (const s of m.sessions ?? []) {
    const f = path.join(dir, path.basename(String(s.file)));
    if (!fs.existsSync(f)) { bad(`${s.file}: missing`); continue; }
    const body = readLf(f);
    if (sha(body) !== s.sha256) bad(`${s.file}: content does not match the manifest hash (edited after export?)`);
    const lines = body.toString('utf8').split('\n').filter((l) => l !== '');
    if (lines.length !== s.events) bad(`${s.file}: ${lines.length} events, manifest says ${s.events}`);
    lines.forEach((l, i) => {
      let e;
      try { e = JSON.parse(l); } catch { return bad(`${s.file}:${i + 1}: not JSON`); }
      if (e.v !== 1 || e.seq !== i) bad(`${s.file}:${i + 1}: v/seq wrong`);
      if (!ROLES.includes(e.role) || !KINDS.includes(e.kind)) bad(`${s.file}:${i + 1}: role/kind not allowed`);
      if (typeof e.text !== 'string' || e.text === '') bad(`${s.file}:${i + 1}: text missing`);
      if (e.ts !== null && typeof e.ts !== 'string') bad(`${s.file}:${i + 1}: ts must be a string or null`);
      if (e.auto && !(e.role === 'user' && e.kind === 'message' && Array.isArray(e.auto) && e.auto.every((r, k) => Array.isArray(r) && r[0] >= (k ? e.auto[k - 1][1] : 0) && r[1] > r[0] && r[1] <= e.text.length)))
        bad(`${s.file}:${i + 1}: auto must be ordered ranges inside a user message`);
      if (e.truncated && !(e.kind === 'tool_call' || e.kind === 'tool_result')) bad(`${s.file}:${i + 1}: only tool events may be truncated`);
    });
  }
  problems.forEach((p) => console.log('PROBLEM ' + p));
  console.log(problems.length ? `INVALID ${dir}` : `VALID ${dir} (${m.sessions.length} session(s))`);
  process.exitCode = problems.length ? 1 : 0;
}

// Re-derives each transcript from the original log and compares. This is the check that the
// transcript was not altered; `validate` alone cannot prove it, since the manifest is editable too.
function cmdVerify(a) {
  const dir = path.resolve(a._[0] ?? 'sessions');
  const m = loadManifest(dir);
  if (!a.raw.length) die('pass the original log files with --raw <file> (repeatable)');
  const opt = readOpt(a, m.options?.max_tool_chars ?? 4000);
  let fail = 0;
  for (const r of a.raw.flatMap((f) => fs.statSync(f).isDirectory() ? walk(f) : [f])) {
    const buf = readRaw(r);
    // the log may have grown since export, so compare the part that existed then
    const hits = m.sessions.filter((s) => s.raw_bytes <= buf.length && sha(buf.subarray(0, s.raw_bytes)) === s.raw_sha256);
    if (!hits.length) { console.log(`NO-SESSION ${r}: no exported session was made from this file`); fail++; continue; }
    for (const s of hits) {
      if (s.adapter === 'custom') { console.log(`SKIP ${s.file}: made by a converter script, which is not run here`); continue; }
      const again = buildSession(buf.subarray(0, s.raw_bytes), r, { ...opt, tool: s.tool });
      const file = path.join(dir, path.basename(s.file));
      const same = fs.existsSync(file) && sha(readLf(file)) === again.meta.sha256;
      console.log(`${same ? 'MATCH' : 'MISMATCH'} ${s.file} <- ${r}`);
      if (!same) fail++;
    }
  }
  process.exitCode = fail ? 1 : 0;
}

// For reviewers: one page on how far the records can be trusted and how they line up with the commits.
function cmdReport(a) {
  const dir = path.resolve(a._[0] ?? 'sessions');
  if (!fs.existsSync(path.join(dir, 'manifest.json'))) { console.log(`NO-MANIFEST ${dir}: not in the ${FORMAT} format; read the files there as plain documents`); process.exitCode = 1; return; }
  cmdValidate(a);
  const m = loadManifest(dir), margin = Number(a['margin-min'] ?? 10) * 60000;
  if (m.note) console.log(`NOTE from the candidate: ${m.note}`);
  for (const s of m.sessions ?? []) console.log(`SESSION ${s.file}  tool=${s.tool}  fidelity=${s.fidelity}  events=${s.events}  user-messages=${s.counts?.['user:message'] ?? 0}  typed=${s.typed_user_messages ?? '?'}  truncated=${s.truncated}  redactions=${s.redactions}${s.verbatim ? `  verbatim=${s.verbatim.found}/${s.verbatim.checked} (self-reported)` : ''}  ${s.first_ts ?? 'no-timestamps'} .. ${s.last_ts ?? ''}`);
  if (!a.repo) return;
  const timed = (m.sessions ?? []).filter((s) => s.first_ts && s.last_ts);
  const untimed = (m.sessions ?? []).length - timed.length;
  const log = execFileSync('git', ['-C', a.repo, 'log', '--reverse', '--format=%h|%cI|%s', '--', '.'], { encoding: 'utf8' }).trim();
  let inside = 0, outside = 0;
  for (const line of log ? log.split('\n') : []) {
    const [h, when, ...subj] = line.split('|');
    const t = Date.parse(when);
    const hit = timed.find((s) => t >= Date.parse(s.first_ts) - margin && t <= Date.parse(s.last_ts) + margin);
    hit ? inside++ : outside++;
    console.log(`COMMIT ${h} ${when} ${hit ? 'in ' + hit.file : 'OUTSIDE every timed session'}  ${subj.join('|')}`);
  }
  // shortcut: a commit counts as covered when it falls in a session's first..last window plus the margin; it does not check that the session touched those files
  console.log(`SUMMARY commits=${inside + outside} inside=${inside} outside=${outside} sessions-without-timestamps=${untimed} margin-min=${margin / 60000}`);
  if (untimed) console.log('  Sessions without timestamps (for example Cursor) cannot be matched to commits; an OUTSIDE commit may belong to one of them.');
}

function cmdSelftest() {
  const assert = (c, m) => { if (!c) die('selftest failed: ' + m); };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'session-export-'));
  const w = (n, s) => { const f = path.join(tmp, n); fs.writeFileSync(f, s); return f; };
  const J = (...o) => o.map((x) => JSON.stringify(x)).join('\n') + '\n';
  const typo = 'pls fix teh bug  , token=sk-SECRET1234';
  const cc = w('cc.jsonl', J(
    { type: 'custom-title', sessionId: 's1' },
    { type: 'user', sessionId: 's1', timestamp: '2027-01-15T01:30:00Z', message: { role: 'user', content: typo } },
    { type: 'assistant', sessionId: 's1', timestamp: '2027-01-15T01:30:05Z', message: { role: 'assistant', model: 'm1', content: [{ type: 'thinking', thinking: 'hm' }, { type: 'text', text: 'ok' }, { type: 'tool_use', name: 'Bash', input: { command: 'x'.repeat(50) } }] } },
    { type: 'user', sessionId: 's1', timestamp: '2027-01-15T01:30:06Z', message: { role: 'user', content: [{ type: 'tool_result', content: [{ type: 'text', text: 'done' }] }] } }));
  const cx = w('cx.jsonl', J(
    { type: 'session_meta', payload: { id: 'c1', cwd: tmp } },
    { timestamp: '2027-01-15T01:31:00Z', type: 'response_item', payload: { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'rules' }] } },
    { timestamp: '2027-01-15T01:31:01Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'go' }] } },
    { timestamp: '2027-01-15T01:31:02Z', type: 'response_item', payload: { type: 'function_call', name: 'shell', arguments: '{"cmd":"ls"}' } },
    { timestamp: '2027-01-15T01:31:03Z', type: 'response_item', payload: { type: 'function_call_output', output: 'a\nb' } }));
  const gj = w('steps.jsonl', J(
    { role: 'user', created_at: '2027-01-15T01:32:00Z', content: 'start' },
    { role: 'assistant', created_at: '2027-01-15T01:32:01Z', model: 'g1', tool_calls: [{ name: 'run_command', args: { c: 'ls' } }] }));
  fs.mkdirSync(path.join(tmp, 'brain', '11111111-2222-3333-4444-555555555555'), { recursive: true });
  const ag = w('brain/11111111-2222-3333-4444-555555555555/transcript_full.jsonl', J(
    { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: '2027-01-15T01:33:00Z', content: 'read it' },
    { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: '2027-01-15T01:33:01Z', model: 'g2', tool_calls: [{ name: 'read_file', args: { Path: 'a' } }] },
    { step_index: 2, source: 'MODEL', type: 'GENERIC', created_at: '2027-01-15T01:33:02Z', content: 'file body' },
    { step_index: 3, source: 'SYSTEM', type: 'SYSTEM_MESSAGE', created_at: '2027-01-15T01:33:03Z', content: 'sys' },
    { step_index: 4, source: 'MODEL', type: 'PLANNER_RESPONSE', created_at: '2027-01-15T01:33:04Z', model: 'g2', content: 'done' }));
  fs.mkdirSync(path.join(tmp, 'agent-transcripts', '99999999-2222-3333-4444-555555555555'), { recursive: true });
  const cu = w('agent-transcripts/99999999-2222-3333-4444-555555555555/99999999-2222-3333-4444-555555555555.jsonl', J(
    { role: 'user', message: { content: [{ type: 'text', text: '<user_query>\nread teh note\n</user_query>' }] } },
    { role: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { path: 'a' } }] } },
    { role: 'assistant', message: { content: [{ type: 'text', text: 'it says hi' }] } },
    { type: 'turn_ended', status: 'success' }));
  const oc = w('oc.json', JSON.stringify({ info: { id: 'ses_abc12345' }, messages: [
    { info: { role: 'user', time: { created: 1800000000000 } }, parts: [{ type: 'text', text: 'read teh note' }] },
    { info: { role: 'assistant', modelID: 'm9' }, parts: [{ type: 'step-start' }, { type: 'reasoning', text: 'hm' },
      { type: 'tool', tool: 'read', state: { input: { filePath: 'a' }, output: 'body' } }, { type: 'text', text: 'done' }] }] }));
  const rawX = w('tool-x.log', 'U>> fix teh thing\nA>> done "ok"\n');
  const conv = w('conv.mjs', "import fs from 'node:fs';\nfor (const l of fs.readFileSync(process.argv[2], 'utf8').split('\\n')) { const m = l.match(/^(U|A)>> (.*)$/); if (m) console.log(JSON.stringify({ ts: null, role: m[1] === 'U' ? 'user' : 'assistant', kind: 'message', text: m[1] === 'A' ? m[2] + '!' : m[2] })); }\n");
  const md = w('chat.md', '# You\nhello\n# AI\nhi\n');
  const sec = w('secrets.txt', 'sk-SECRET1234\n');
  const out = path.join(tmp, 'sessions');
  const quiet = (f) => { const l = console.log; console.log = () => {}; try { f(); } finally { console.log = l; } };
  quiet(() => cmdExport({ _: [], project: 'none', from: [cc, cx, gj, md, ag, cu, oc], raw: [], out, 'redact-file': sec, 'max-tool-chars': '20' }));
  const m = loadManifest(out);
  const ev = (i) => fs.readFileSync(path.join(out, m.sessions[i].file), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const by = (ad) => m.sessions.findIndex((s) => s.adapter === ad);
  const c = ev(by('claude-code'));
  assert(c[0].text === 'pls fix teh bug  , token=[REDACTED]', 'user text must be verbatim apart from redaction');
  assert(c.map((e) => e.kind).join() === 'message,thinking,message,tool_call,tool_result', 'claude-code kinds');
  assert(c[3].truncated?.chars > 20 && c[3].text.length === 20, 'tool input truncation is marked');
  assert(m.sessions[by('claude-code')].redactions === 1, 'redaction counted');
  const x = ev(by('codex'));
  assert(x.map((e) => `${e.role}:${e.kind}`).join() === 'user:message,assistant:tool_call,tool:tool_result', 'codex mapping');
  assert(m.sessions[by('codex')].skipped['message:developer'] === 1, 'skipped records are counted');
  const o9 = ev(by('opencode'));
  assert(o9.map((e) => `${e.role}:${e.kind}`).join() === 'user:message,assistant:thinking,assistant:tool_call,tool:tool_result,assistant:message' && o9[0].text === 'read teh note' && o9[0].ts === '2027-01-15T08:00:00.000Z', 'opencode mapping');
  assert(m.sessions[by('opencode')].tool === 'opencode' && m.sessions[by('opencode')].session_id === 'ses_abc12345' && m.sessions[by('opencode')].skipped['part:step-start'] === 1, 'opencode id and skips');
  if (zlib.zstdCompressSync) {
    const zf = w('rollout-x.jsonl.zst', zlib.zstdCompressSync(fs.readFileSync(cx)));
    assert(buildSession(readRaw(zf), zf, { secrets: [], maxToolChars: 20 }).meta.raw_sha256 === m.sessions[by('codex')].raw_sha256 && cwdOf(zf) === tmp, 'compressed codex archive reads the same');
  }
  const o2 = path.join(tmp, 's2');
  quiet(() => cmdExport({ _: [], project: 'none', from: [rawX], raw: [], out: o2, via: conv, tool: 'tool-x' }));
  const m2 = loadManifest(o2).sessions[0];
  assert(m2.fidelity === 'converted' && m2.tool === 'tool-x' && m2.verbatim.checked === 2 && m2.verbatim.found === 1 && fs.existsSync(path.join(o2, m2.converter.file)), 'converter route: copied text is found, altered text is counted');
  // a later run keeps what it does not find again, keeps the note, and replaces a log that grew
  const o3 = path.join(tmp, 's3'), grow = w('grow.jsonl', J({ role: 'user', content: 'one' })), key = 'ghp_' + 'a1'.repeat(18);
  quiet(() => cmdExport({ _: [], project: 'none', from: [rawX], raw: [], out: o3, via: conv, tool: 'tool-x', note: 'gap' }));
  quiet(() => cmdExport({ _: [], project: 'none', from: [grow], raw: [], out: o3 }));
  fs.appendFileSync(grow, J({ role: 'user', content: 'two ' + key }));
  quiet(() => cmdExport({ _: [], project: 'none', from: [grow], raw: [], out: o3 }));
  const m3 = loadManifest(o3), g3 = m3.sessions.find((s) => s.adapter === 'generic-json');
  assert(m3.sessions.length === 2 && m3.note === 'gap' && g3.events === 2 && fs.existsSync(path.join(o3, m3.sessions.find((s) => s.converter).converter.file)) && process.exitCode === 0, 'earlier sessions are kept, grown ones replaced');
  assert(g3.redactions === 1 && !fs.readFileSync(path.join(o3, g3.file), 'utf8').includes(key), 'known secret forms are masked without a list');
  const g = ev(by('generic-json'));
  assert(g[0].role === 'user' && g[0].text === 'start' && g[1].kind === 'tool_call', 'generic mapping');
  const g2 = ev(by('antigravity'));
  assert(g2.map((e) => `${e.role}:${e.kind}`).join() === 'user:message,assistant:tool_call,tool:tool_result,assistant:message', 'antigravity mapping');
  assert(m.sessions[by('antigravity')].session_id.startsWith('11111111') && m.sessions[by('antigravity')].skipped.SYSTEM_MESSAGE === 1, 'antigravity id and skips');
  const u = ev(by('cursor'));
  assert(u.map((e) => `${e.role}:${e.kind}`).join() === 'user:message,assistant:tool_call,assistant:message' && u[0].text === '<user_query>\nread teh note\n</user_query>', 'cursor mapping, text verbatim');
  assert(m.sessions[by('cursor')].session_id.startsWith('99999999') && m.sessions[by('cursor')].skipped.turn_ended === 1, 'cursor id and skips');
  assert(u[0].auto.length === 2 && typedText(u[0]) === 'read teh note' && m.sessions[by('cursor')].typed_user_messages === 1, 'wrapper marked, typed text recoverable, text itself unchanged');
  const ar = autoRanges('<system-reminder>x</system-reminder>hi');
  assert(ar.length === 1 && ar[0][0] === 0 && ar[0][1] === 36 && autoRanges('plain <b>text</b>').length === 0, 'auto tag ranges');
  assert(ev(by('document'))[0].text === '# You\nhello\n# AI\nhi\n', 'document kept whole');
  quiet(() => cmdValidate({ _: [out] }));
  assert(process.exitCode === 0, 'fresh export validates');
  const fx = path.join(out, m.sessions[by('codex')].file);
  fs.writeFileSync(fx, fs.readFileSync(fx, 'utf8').replace(/\n/g, '\r\n'));
  quiet(() => cmdValidate({ _: [out] }));
  assert(process.exitCode === 0, 'a CRLF checkout still validates');
  fs.appendFileSync(cc, J({ type: 'user', sessionId: 's1', message: { role: 'user', content: 'later' } }));
  quiet(() => cmdVerify({ _: [out], raw: [cc, cx], 'redact-file': sec }));
  assert(process.exitCode === 0, 'verify matches, also after the log grew');
  const f0 = path.join(out, m.sessions[by('claude-code')].file);
  fs.writeFileSync(f0, fs.readFileSync(f0, 'utf8').replace('teh', 'the'));
  quiet(() => cmdValidate({ _: [out] }));
  assert(process.exitCode === 1, 'hand edit is detected by validate');
  quiet(() => cmdVerify({ _: [out], raw: [cc], 'redact-file': sec }));
  assert(process.exitCode === 1, 'hand edit is detected by verify');
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exitCode = 0;
  console.log('SELFTEST OK');
}

// No command means export: `node session-export.mjs` alone does the whole job.
const argv = process.argv.slice(2);
const [cmd, ...rest] = !argv.length || (argv[0].startsWith('--') && argv[0] !== '--help') ? ['export', ...argv] : argv;
const run = { export: cmdExport, validate: cmdValidate, verify: cmdVerify, report: cmdReport, selftest: cmdSelftest }[cmd];
if (!run) {
  console.log(`Usage:
  node session-export.mjs                    export every session of this repo into sessions/ and validate it
  node session-export.mjs [export] [--project <dir>|none] [--from <file|dir>]... [--out <dir>]
                                   [--via <converter script>] [--tool <name>] [--redact-file <file>] [--note <text>] [--max-tool-chars 4000]
  node session-export.mjs validate [sessions]
  node session-export.mjs verify   [sessions] --raw <original log>... [--redact-file <file>]
  node session-export.mjs report   [sessions] [--repo <git dir>] [--margin-min 10]   (for reviewers)
  node session-export.mjs selftest`);
  process.exit(cmd === '--help' ? 0 : 1);
}
run(args(rest));
