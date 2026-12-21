# Frontend setup

You do **not** need Java, a database or Docker. On the day you get a ready-made mock API that starts with one command.

## 1. Install the tools

**Windows** (PowerShell)

```powershell
winget install Git.Git
winget install OpenJS.NodeJS.24
```

**macOS** ([Homebrew](https://brew.sh))

```bash
brew install git node@24
echo 'export PATH="$(brew --prefix node@24)/bin:$PATH"' >> ~/.zshrc
```

**Linux**: use your package manager or the official downloads.

You can also use the official installers: [Git](https://git-scm.com), [Node.js 24](https://nodejs.org).

Open a **new** terminal and check:

```bash
git --version
node -v        # v24.15 or later
npm -v
```

**Windows:** if PowerShell says that running scripts is disabled, use `npm.cmd` instead of `npm`, or use Command Prompt.

Set your Git name and email if you have not done so:

```bash
git config --global user.name "Your Name"
git config --global user.email "you@example.com"
```

If you have not downloaded this repo yet:

```bash
git clone https://github.com/DBS-Hackathon-2027/candidate-info.git
cd candidate-info
```

## 2. Run the health check

In this folder:

```bash
node check.mjs frontend --ui react      # or: --ui angular
```

Then go back to the [README](../README.md) for what to do with the result.
