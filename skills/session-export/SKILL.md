---
name: session-export
description: Export the AI sessions of a hackathon submission into sessions/ in the hackathon-session/1 format, unaltered, whatever AI tool or provider was used. Use when the candidate asks to export, save or submit the AI conversation records, and again as the last step before the final commit.
---

# session-export

Reviewers read `sessions/` to see how the candidate worked with AI: what they asked for, what they checked, what they changed. The record is only useful if it is exactly what happened. A short or messy conversation is not penalised for being messy; an edited one is an integrity problem.

You, the AI doing the export, are one of the parties in the conversation. So you do not write the record. A script copies it from the tool's own log, and you run the script.

## Rules

1. **Never write, retype, summarise, translate, reorder or tidy any part of a transcript**, and never reconstruct one from memory. This includes fixing typos, removing failed attempts and dropping "unimportant" turns.
2. **Never edit a file in `sessions/` by hand.** To change the output, change the inputs and run the export again.
3. **Export every session that touched this project**, from every tool and every agent, including abandoned ones and sub-agents. Do not choose which ones look good.
4. **Remove secrets only through `--redact-file`.** Nothing else may be removed.
5. If something cannot be exported, say so in `--note`. A declared gap is fine. A silent one is not.

## Steps

Run from the project root. `<skill>` is the folder this file is in. Needs Node 18 or later.

1. **Collect the sources.**
   - Claude Code, Codex (CLI and desktop app, archived threads included), Cursor and Antigravity (IDE and CLI): nothing to do. `--project .` finds their logs for this folder and its subfolders, as `native-log`.
     - Antigravity logs do not record the working folder, so a session is found only when it mentions this folder's path. If the export lists fewer Antigravity sessions than you had, add `--from ~/.gemini/antigravity/brain/<id>/.system_generated/logs/transcript_full.jsonl` (or `antigravity-cli`) for each missing one.
     - Cursor logs (`~/.cursor/projects/<project>/agent-transcripts/`) hold no timestamps, model names or tool output, so those events have `ts: null`. That is expected; do not fill them in.
   - OpenCode: list the sessions with `opencode session list`, write each one of this project to a file outside the repo with `opencode export <sessionID> > <file>.json`, and pass each file with `--from`. Do not add `--sanitize`; it rewrites the transcript. Example:
     ```
     opencode session list
     opencode export ses_abc123 > ../oc-1.json
     node <skill>/session-export.mjs export --project . --from ../oc-1.json
     ```
   - Any other tool (Gemini CLI, Copilot, Windsurf, a web chat, and so on): find the tool's own session log or use its export, and pass that file with `--from`. Prefer JSON or JSONL over Markdown when the tool offers both, because it keeps each turn separate. Then look at what the export printed. If it shows the turns you expect, you are done. If it shows `document`, `events=0`, or far fewer user messages than the conversation had, the script does not understand that file: follow "A tool the script does not know" below.
   - A tool that runs several agents or providers (Orca, T3 Code, Herder and similar): export each underlying agent's sessions. `--project .` already covers the Claude Code, Codex, Cursor and Antigravity ones; add the rest with `--from`.
   - No export and no log file (for example a web chat without an export button): ask the candidate to select the whole conversation, copy it and save it as a `.txt` file themself, then pass that file with `--from`. Do not type it out for them.
   - If you do not know where a tool keeps its sessions, ask the candidate. Do not guess, and do not substitute a summary.
2. **Check for secrets.** Ask the candidate whether any API key, token, password or personal or company data was typed or printed during the sessions. If so, they put each exact string on its own line in a file outside the repo, and you pass it with `--redact-file`. Each occurrence becomes `[REDACTED]` and is counted in the manifest.
3. **Export.**
   ```
   node <skill>/session-export.mjs export --project . --out sessions \
     [--from <file or folder>]... [--tool <tool name for the --from files>] \
     [--redact-file <file>] [--note "<what is missing and why>"]
   ```
4. **Validate.** `node <skill>/session-export.mjs validate sessions` must print `VALID`.
5. **Tell the candidate** what was exported, using the lines the script printed: how many sessions, from which tools, at which fidelity, and anything declared in `--note`. Then they commit `sessions/`.
6. **Run steps 3 to 5 again as the very last thing before the final commit.** Anything said after an export is not in it.

### A tool the script does not know

You may write a **converter**: a small script that reads the tool's file and prints the turns. You write code that copies; you still never write the conversation yourself.

1. Find the tool's own log or export file for this project. Read enough of it to understand its structure.
2. Write the converter outside the repo, for example `../convert-<tool>.mjs`. It gets the file path as its first argument and prints one JSON object per line, in order:
   `{"ts": "<timestamp as recorded, or null>", "role": "user|assistant|tool|system|unknown", "kind": "message|thinking|tool_call|tool_result", "text": "...", "tool": "<tool name, on tool_call>", "model": "<if recorded>"}`
   Every `text` must be copied from the file by the code, whole and unchanged. No literal conversation text in the converter, no trimming, no merging of turns, no skipping of turns.
3. Run `node <skill>/session-export.mjs export --project . --from <file> --via ../convert-<tool>.mjs --tool <tool name>`. `--via` applies to the `--from` files only.
4. Read the `VERBATIM n/m` line. It counts how many texts were found character for character in the original file. It must be `m/m`. If it is not, the converter is changing text: fix the converter and run again. Never edit the output to make the numbers match.
5. Compare the number of user messages with what the candidate remembers. Tell the candidate the tool, the file you used, and the VERBATIM result.

The export copies the converter into `sessions/` so reviewers can read it. Such a session is marked `converted`.

The candidate should keep the original log files until the interview. An examiner may ask to run `verify` against them.

## The format: `hackathon-session/1`

```
sessions/
  manifest.json
  01-<adapter>-<id>.jsonl      one file per session, ordered by first timestamp
  02-...
```

### Session file

UTF-8, one JSON object per line, in the order the tool recorded them.

| Field | Type | Meaning |
|---|---|---|
| `v` | `1` | Format version |
| `seq` | integer | 0, 1, 2, … within the file |
| `ts` | string or `null` | Timestamp exactly as the tool recorded it; `null` if it recorded none |
| `role` | `user` `assistant` `tool` `system` `unknown` | Who produced the text |
| `kind` | `message` `thinking` `tool_call` `tool_result` `document` | See below |
| `text` | string | The content, character for character |
| `src` | integer | Line (or item) number in the original file this came from |
| `tool` | string, optional | Tool name, on `tool_call` |
| `model` | string, optional | Model id, when the tool recorded it |
| `meta` | `true`, optional | The tool inserted this as a user turn; the candidate did not type it |
| `sidechain` | `true`, optional | Produced by a sub-agent |
| `truncated` | `{chars, sha256}`, optional | `text` was cut; original length and hash |
| `auto` | `[[start, end], …]`, optional | On a user `message`: the parts of `text` the tool inserted, as ordered `[start, end)` positions (JavaScript string indexes). The rest is what the candidate typed |

Kinds:
- `message`: something the candidate or the model said. Never cut, never altered.
- `thinking`: the model's reasoning, when the tool stores it as text.
- `tool_call`: a tool invocation. `text` is the input, as JSON or as the tool's own string.
- `tool_result`: what the tool returned.
- `document`: a whole export file that could not be split into turns (Markdown, plain text). One event holds the entire file.

Only `tool_call` and `tool_result` may be truncated, to the first `max_tool_chars` characters (default 4000), and always with the `truncated` field. Non-text content such as an image becomes `[non-text block: <type>]`.

Some tools put their own text into user turns (environment notes, reminders, a wrapper around the typed text). It is exported as recorded and never filtered out. Two marks tell the reviewer which words are the candidate's: `meta` for whole turns the tool itself flags, and `auto` for parts of a turn that match a fixed list of known tool wrappers (`<system-reminder>`, `<environment_context>`, `<ADDITIONAL_METADATA>`, everything outside `<user_query>` or `<USER_REQUEST>`, and similar). The list is in the script. Text from a tool or harness that is not on the list stays unmarked, so an unmarked part is not proof that the candidate typed it.

### `manifest.json`

```json
{
  "format": "hackathon-session/1",
  "exported_at": "2027-01-15T03:58:10.000Z",
  "discovery": "project | manual | project+manual",
  "options": { "max_tool_chars": 4000 },
  "note": "",
  "sessions": [
    {
      "file": "01-claude-code-3d37bd33.jsonl",
      "tool": "claude-code",
      "adapter": "claude-code | codex | generic-json | document",
      "fidelity": "native-log | structured-export | converted | document",
      "session_id": "…",
      "raw_name": "…", "raw_bytes": 0, "raw_sha256": "…",
      "events": 0,
      "counts": { "user:message": 0, "assistant:tool_call": 0 },
      "skipped": { "attachment": 0 },
      "models": [],
      "first_ts": null, "last_ts": null,
      "truncated": 0, "redactions": 0,
      "auto_marked": 1, "typed_user_messages": 1,
      "sha256": "…"
    }
  ]
}
```

- `fidelity`: `native-log` came from the tool's own log through a fixed mapping and can be re-checked with `verify`. `structured-export` came from a JSON export read by field-name matching. `converted` came through a converter script written for this submission; the manifest then also holds `converter` (the script, copied into `sessions/`) and `verbatim` (`found` of `checked` texts present character for character in the original file). `document` is an unsplit file.
- `skipped`: records in the original that are not conversation (tool settings, system prompts, usage counters), counted by type so nothing disappears unseen.
- `raw_sha256` and `raw_bytes` identify the original file as it was at export time. The original itself is not committed, because native logs hold account details and system prompts.
- `auto_marked`: user messages that carry an `auto` mark. `typed_user_messages`: user messages that are not `meta` and still have text outside the `auto` parts.
- `sha256` is the hash of the session file.

## How it is checked

- `validate sessions`: structure, and that no session file changed after export.
- `verify sessions --raw <original log>... [--redact-file <file>]`: rebuilds the transcript from the original log and compares. Prints `MATCH` or `MISMATCH` per session. It still works after the log has grown.
- `report sessions [--repo <git dir>] [--margin-min 10]`: the reviewer's one-page view. Runs `validate`, lists each session with its fidelity and typed-message count, and with `--repo` says for every commit whether it falls inside a session's time window. Sessions without timestamps cannot be matched.

`validate` cannot prove honesty on its own, since a manifest can be rewritten. `verify` against the candidate's original log can, and only for `native-log` sessions. For the other two fidelities the reviewer relies on the file as submitted and asks about it in the interview.
