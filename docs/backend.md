# Backend setup

Node.js is used only to run the health check.

## 1. Install the tools

**Windows** (PowerShell)

```powershell
winget install Git.Git
winget install OpenJS.NodeJS.24
winget install EclipseAdoptium.Temurin.21.JDK
```

**macOS** ([Homebrew](https://brew.sh))

```bash
brew install git node@24
echo 'export PATH="$(brew --prefix node@24)/bin:$PATH"' >> ~/.zshrc
brew install --cask temurin@21
```

**Linux**: use your package manager or the official downloads.

You can also use the official installers: [Git](https://git-scm.com), [Node.js 24](https://nodejs.org), [JDK 21](https://adoptium.net/temurin/releases/?version=21).

Open a **new** terminal and check:

```bash
git --version
node -v        # v24.15 or later
npm -v
java -version  # 21 (17 or later works)
javac -version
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

## 2. Set up MariaDB

Choose **one** way. Both give you database `hackathon`, user `app`, password `app`, port `3306`.

### A. Install MariaDB

**Windows**: install version 11.8 from [mariadb.org](https://mariadb.org/download/) and remember the root password you choose. Open **Command Prompt (MariaDB 11.8)** from the Start menu, go to this folder, and run:

```bat
mariadb -u root -p < database\setup.sql
```

**macOS**:

```bash
brew install mariadb@11.8
brew services start mariadb@11.8
"$(brew --prefix mariadb@11.8)/bin/mariadb" < database/setup.sql
```

If access is denied, put `sudo` in front of the last command.

**Linux**: install MariaDB, start it, then run `sudo mariadb < database/setup.sql`.

### B. Use Docker

```bash
docker compose -f database/docker-compose.yml up -d
```

**Port 3306 already in use?** Stop the other database, or use another port and set `DB_PORT` before you start the database and run the check: `export DB_PORT=3307` (macOS, Linux) or `$env:DB_PORT="3307"` (PowerShell).

## 3. Run the health check

In this folder:

```bash
node check.mjs backend
```

Then go back to the [README](../README.md) for what to do with the result.
