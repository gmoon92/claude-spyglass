# 🔭 Spyglass

**English** | [한국어](README_ko.md) | [日本語](README_ja.md) | [简体中文](README_zh.md) | [繁體中文](README_zh-TW.md)

`claude-spyglass` helps you inspect what actually happens inside Claude Code sessions:

* hidden system prompt growth
* rule, skill, and agent injection propagation
* context inflation
* runtime anomalies (spike · loop · slow)
* session structure and tool activity
* context flow graph (turn → tool → meta-document relationships)
* API token usage, cost, and latency

Unlike most Claude tooling focused on productivity, `claude-spyglass` focuses on visibility.

---

## Install

Spyglass supports two deployment modes — both fully supported and share `~/.spyglass/` state.

### 1. Headless mode — Homebrew Formula (recommended)

Bun standalone server + CLI + browser dashboard.

```bash
brew tap gmoon92/spyglass
# Homebrew asks you to trust a third-party tap once (skip if your brew has no "trust" command)
brew trust gmoon92/spyglass
brew install spyglass

# Persistent (auto-start at login):
brew services start spyglass
spyglass open

# Or manual mode (current session only):
spyglass start
spyglass open

# Update (also restarts the service if you use brew services):
brew upgrade spyglass
```

When a new version is out, the dashboard shows an update badge with this command to copy.

The bundled binary embeds the Bun runtime — **no system Bun required**.

### 2. Local agent mode — Electron app

Same backend wrapped in a dock-aware shell. Use when dock visibility and OS
integration matter (daily on-machine use). Download the DMG from GitHub Releases.

When a new version is out, the app tells you with a notification and in the app menu. Nothing installs on its own: click it to install and restart. If Claude sessions are using the proxy at that moment, the app asks first, because restarting cuts them off.

### Uninstall

```bash
brew uninstall spyglass
rm -rf ~/.spyglass    # optional — wipe local data
```

### From source (contributors)

```bash
git clone https://github.com/gmoon92/claude-spyglass.git
cd claude-spyglass
bun install
bun run dev
```

### Connect collection (hooks · proxy)

Once the server is running, open **Settings** (gear icon on the left rail) in the dashboard. Everything is on one page: the **Event collection** (hooks) and **API usage collection** (proxy) rows show whether they are connected, and a row that needs attention has a **Fix** button.

- **Fix** first shows exactly what will change in `~/.claude/settings.json` or your shell profile. Nothing is written until you click **Apply**.
- The previous file is backed up, so **Undo hook install** / **Undo proxy install** takes you back.
- After connecting, restart Claude Code (for the proxy, in a new terminal).

### Configuration

Settings are changed in one file, `~/.spyglass/config/application.yml`. On first run it is created with only the values worth changing (port, retention days, archive days, encryption) as commented defaults; see every other setting with `spyglass config` and add it to the file in the same format. Uncomment a line, change it, and restart the server. Environment variables (`SPYGLASS_SERVER_PORT`, …) take precedence.

```yaml
spyglass:
  server:
    port: 45277      # server / proxy port
  storage:
    retention-days: 30
```

Run `spyglass config` to see every setting with its current value and where it came from. Hooks, the `claude()` shell function and the desktop app find the running server's port in `~/.spyglass/run/server.json`, so changing the port needs no other edits.

---

## Why this exists

One day, a non-engineer on our team suddenly started hitting 80% context usage with a single prompt.

The prompt itself was small.
No large attachments were used.
The session was nearly empty.

Something inside the runtime had changed.

Using `claude-spyglass`, we traced the issue to:

* ~30 rule documents
* accidentally committed without proper scoping metadata
* globally injected into Claude Code system prompts

The system prompt had silently exploded.

Without runtime visibility, finding the root cause would have been extremely difficult.

---

## What spyglass helps you see

![Home — today's usage against your usual, and what needs a look](docs/images/dashboard.png)

### Hidden system prompt growth

See how rules, CLAUDE.md files, hooks, and runtime injections affect the actual prompt size.

### Context inflation sources

Identify which files or runtime components consume context budget.

### Runtime tracing

Hook path — inspect:

* tool call flow and timing (PreToolUse / PostToolUse)
* session structure and event sequence
* turn-level token accumulation

Proxy path (opt-in) — inspect:

* full API request and response metadata
* input / output / cache tokens and estimated cost
* tokens per second (TPS) and time to first token (TTFT)
* system prompt content and hash

![Session view — each turn as a chain of agents, skills, and tool calls](docs/images/session-turn-view.png)

### Context flow graph

See how a session actually unfolds as a graph of relationships, not just a flat log.
Turn → tool call → meta-document edges are streamed from SQLite into a local
embedded Ladybug graph by a background sync worker, so the dashboard can show
ancestor/descendant flows, hot paths, and which rules or agents a given tool
call pulled in.

### Behavior definition catalog

Understand which agents, skills, and commands are active in a session.
Spyglass scans `.claude/agents`, `.claude/skills`, and `.claude/commands` across the project
chain and global `~/.claude`, resolves priority, and shows the effective catalog per workspace.

![Document health — which agents, skills, and commands are actually called](docs/images/meta-docs-catalog.png)

### Rule propagation

Understand how CLAUDE.md files and rules are injected and propagated across sessions.
See which rules are active in each project and where they originate.

### Runtime anomaly detection

Detect three categories of runtime anomaly:

* **spike** — prompt token input exceeds 200% of the session average
* **loop** — the same tool is called 3 or more times consecutively within a turn
* **slow** — tool call duration exceeds the P95 threshold across all calls

---

## Local-first by design

`claude-spyglass` runs entirely on your machine.

No hosted backend.
No remote telemetry.
No prompt uploads.

Your:

* prompts
* source code
* internal rules
* session artifacts
* runtime metadata

never leave your local environment.

---

## How it works

`claude-spyglass` collects runtime data from Claude Code through two independent paths.

**Hook path** (always active): Claude Code fires events at each turn via registered hooks.
The hook script pushes raw payloads to the local server, which normalizes and stores them.

**Proxy path** (opt-in): When `ANTHROPIC_BASE_URL` is pointed at the local server,
all API traffic is intercepted. This unlocks full request/response capture, TPS, and TTFT.

Both paths write to the same local SQLite database. Updates stream to clients via SSE
(`GET /events`), and a background sync worker projects the data into the Ladybug graph.

```mermaid
flowchart TD
    CC["Claude Code CLI"]
    API["Anthropic API"]
    FILES[".claude/ agents · skills · commands · rules<br/>CLAUDE.md"]

    subgraph S["spyglass server · 127.0.0.1:45277"]
        INGEST["POST /collect · POST /events"]
        PROXY["Proxy /v1/*"]
        DB[("SQLite<br/>~/.spyglass/spyglass.db")]
        WORKERS["background workers<br/>usage totals · cleanup · graph sync"]
        GRAPH[("Ladybug graph")]
        OUT["REST /api/* · SSE GET /events"]
    end

    CC -->|"hook events"| HOOK["spyglass-collect.sh"]
    HOOK --> INGEST --> DB
    CC -.->|"opt-in: ANTHROPIC_BASE_URL"| PROXY
    PROXY <--> API
    PROXY --> DB
    FILES -->|"definitions & rules"| DB
    DB <--> WORKERS
    WORKERS --> GRAPH
    DB --> OUT
    GRAPH --> OUT
    OUT --> WEB["Web dashboard (React)"]
    OUT --> APP["Desktop app (Electron)"]
    OUT --> TUI["Terminal UI (Ink)"]
```

This enables:

* runtime tracing
* prompt inspection
* context analysis
* token and latency telemetry
* meta-document catalog (rules, skills, CLAUDE.md)
* runtime diffing

---

## Use cases

* Investigating sudden context inflation
* Understanding hidden prompt and rule injections
* Debugging Claude Code runtime behavior
* Auditing active agents, skills, and commands per workspace
* Analyzing session structure and tool call patterns
* Measuring real API cost and token burn rate
* Detecting prompt spikes, tool loops, and slow calls
* Team-level Claude Code governance

---

## Philosophy

AI coding assistants are becoming increasingly complex runtime systems.

But most of their behavior remains invisible.

`claude-spyglass` exists to make Claude Code observable.
