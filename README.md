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
| **AI tools** | Bring your own; any tool is allowed. Do not paste personal or company data into them |
| **Docker** | Optional |

**How the day runs**

1. Before 09:30: arrive, connect to the Wi-Fi and sign in to GitHub.
2. 09:30: GitHub sends you an invitation to your own private repo. Accept it at [github.com/notifications](https://github.com/notifications) or from the email, then clone the repo. The challenge is in its README.
3. Commit and push as you work.
4. 12:00: your repo becomes read-only. **Only work you have pushed by then counts.**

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
- On a company laptop: you may install software, and the VPN or proxy does not block GitHub, npm or Maven.
- Bring your charger and your two-factor device.

On the day you may use the projects in `samples/` as a blank starting point.
