# DBS Hackathon 2027 – Information for candidates

Welcome! This is the one place for event information and laptop setup. The challenge itself is **not** here; you receive it when the event starts.

[中文說明](docs/中文.md)

## The event

| | |
|---|---|
| **Date and place** | See your invitation email |
| **Coding time** | 09:30–12:00 (2.5 hours) |
| **Tracks** | Frontend, backend and full-stack, all at the same time. You work alone on your own track |
| **Technologies** | Java, Spring Boot, Angular, React, JavaScript, TypeScript, MariaDB |
| **AI tools** | Bring your own; any tool is allowed. Do not paste personal or company data into them. Please include your AI session records with your work, see [Share how you worked with AI](#share-how-you-worked-with-ai) |
| **Docker** | Optional |

**How the day runs**

1. Before 09:30: arrive, connect to the Wi-Fi and sign in to GitHub.
2. 09:30: GitHub sends you an invitation to your own private repo. Accept it at [github.com/notifications](https://github.com/notifications) or from the email, then clone the repo. The challenge is in its README.
3. Commit and push as you work.
4. Before your final push: export your AI session records into `sessions/` and commit them with your work, see [Share how you worked with AI](#share-how-you-worked-with-ai).
5. 12:00: your repo becomes read-only. **Only work you have pushed by then counts.**

## Share how you worked with AI

AI tools are welcome here, and we are genuinely interested in how you work with them. So alongside your code, please include the record of your AI sessions for this challenge. It is part of the submission, and we ask every candidate for it.

**What we look at**

- How you describe a problem to the AI, how you judge what it gives back, and where you decide to take over yourself.
- You do not need polished prompts. Dead ends, restarts and basic questions are a normal part of real work, ours included, and they do not count against you.
- Because we want to see the real process, please leave the conversation as it happened. There is no need to tidy it or trim it.

**Three steps**, from the root of your challenge repo:

1. Ask your AI tool: *"Follow `<path to candidate-info>/skills/session-export/SKILL.md` and export the sessions of this project."* Or run it yourself:
   ```bash
   node <path to candidate-info>/skills/session-export/session-export.mjs export --project .
   node <path to candidate-info>/skills/session-export/session-export.mjs validate sessions
   ```
   Claude Code, Codex (CLI and desktop app), Cursor and Antigravity sessions are picked up automatically, so the two lines above are all you need.

   Using something else? Save the conversation with your tool's own export, then add it with `--from`. For example, with OpenCode:
   ```bash
   opencode session list                          # find the sessions of this challenge
   opencode export ses_abc123 > ../opencode-1.json
   node <path to candidate-info>/skills/session-export/session-export.mjs export --project . --from ../opencode-1.json
   ```
   Repeat `--from` for each session. A web chat works the same way: save or copy the whole conversation into a file and pass that file.

   A tool we have not listed? Let your AI handle it: ask it to follow [SKILL.md](skills/session-export/SKILL.md). It will find your tool's session file and write a small converter that copies the conversation into our format. The export then tells you how much of the text matches the original, and you are done when it says everything matches.
2. Look for `VALID` on the last line.
3. Commit and push the `sessions/` folder together with your work.

**What ends up in your repo**

| File | Content |
|---|---|
| `sessions/manifest.json` | The list of exported sessions |
| `sessions/01-<tool>-<id>.jsonl`, `02-…` | The conversations, one file per session |

Please push both: the manifest and the session files it lists.

**A few tips**

- **Export once more right before your final push.** Anything said after an export is not in it, and it would be a pity to miss your last stretch of work.
- **Include every tool and every conversation you used**, also the ones you ended up not following. They help us understand your choices.
- **Need an update? Run the export again** rather than editing the files in `sessions/`. It replaces the previous output, and the files stay consistent with each other.
- **A key, token or password slipped into a conversation?** List it with `--redact-file` (see SKILL.md) and the export masks it for you.
- **Keep the original session logs on your laptop until your interview.** We may look back at them together.
- **Something cannot be exported?** That is fine. Say what is missing with `--note`, or reply to your invitation email before the event and we will help.

We suggest a trial run before the event, in any project where you have used your AI tool, so there are no surprises on the day.

## Prepare your laptop

Please finish this **at least two days before the event**.

### 1. Get this repo

With Git installed:

```bash
git clone https://github.com/DBS-Hackathon-2027/candidate-info.git
cd candidate-info
```

No Git yet? Read the page for your track first; it starts with the tools.

### 2. Follow the page for your track

| Track | You need | Guide |
|---|---|---|
| **Frontend** | Git, Node.js 24 (includes npm) | [docs/frontend.md](docs/frontend.md) |
| **Backend** | Git, Node.js 24 (only for the health check), JDK 21, MariaDB 11.8 | [docs/backend.md](docs/backend.md) |
| **Full-stack** | Git, Node.js 24 (includes npm), JDK 21, MariaDB 11.8 | [docs/fullstack.md](docs/fullstack.md) |

Docker is optional. You do not need to install Maven, React, Angular or Spring Boot; the sample projects download them.

### 3. Run the health check

```bash
node check.mjs frontend --ui react      # or: --ui angular
node check.mjs backend
node check.mjs fullstack --ui react     # or: --ui angular
```

It builds small blank projects to prove that your tools work, and downloads common libraries so that you rely less on the venue Wi-Fi. The first run can take several minutes.

| Result | What to do |
|---|---|
| **READY** | Reply to your invitation email and attach `health-report.txt` |
| **NOT READY** | Follow the `Fix:` lines and run it again. Still stuck? Send us `health-report.txt` and we will help **before** the event |

`health-report.txt` contains only tool versions, your system type and the results.

### 4. Check these yourself

- You can `git push` to one of your own GitHub repos from this laptop.
- Your AI tool is signed in and has enough quota for 2.5 hours.
- The session export works with your AI tool: try it once in any project and look for `VALID` ([Share how you worked with AI](#share-how-you-worked-with-ai)).
- On a company laptop: you may install software, and the VPN or proxy does not block GitHub, npm or Maven.
- Bring your charger and your two-factor device.

On the day you may use the projects in `samples/` as a blank starting point.
