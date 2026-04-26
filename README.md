# NEXUS

A locally-run personal AI agent that gives you full control over your Linux machine through natural conversation — from the terminal or WhatsApp.

NEXUS is not a chatbot. It is a persistent, context-aware assistant that knows your schedule, your preferences, your running processes, and your files. It can execute shell commands, manage your calendar, control Spotify, capture screenshots, upload to Google Drive, and send WhatsApp messages — all from a single conversation interface. Every session builds on the last. It remembers what matters.

---

## Features

### Interfaces
- **Terminal CLI** — readline-based shell with Markdown-formatted output
- **WhatsApp** — phone-less bridge via Baileys; send messages, voice notes (transcribed via Whisper), and receive replies

### System Control
- Execute shell commands with a built-in blacklist for destructive operations
- Persistent bash session for multi-step tasks (installs, builds, navigation)
- Hyprland window manager control via `hyprctl`
- `systemctl` service management (with confirmation gate)
- GPU monitoring via `nvidia-smi`
- Screenshot capture (Wayland/grim), webcam capture, clipboard read/write, volume control

### Files & Cloud
- Read, write, list, and patch files (sandboxed to home directory)
- Upload files to Google Drive and generate shareable links
- Google Calendar: list, create, update, and delete events

### Media & Apps
- Spotify playback: search, play, pause, skip
- YouTube: search and play via `yt-dlp` + `mpv`
- Launch desktop applications, focus windows, open URLs

### Memory & Reminders
- Long-term key-value memory persisted in SQLite
- Scheduled reminders with optional Spotify trigger
- Conversation history (last 8 messages) kept in context across sessions

### Intelligence
- AI-guided command generation (`think_exec`): describe a task, get a shell command
- Web search integration
- WhatsApp voice note transcription via OpenAI Whisper
- Daily check-ins via WhatsApp (9am, 1pm, 6pm, 10pm)
- First-run onboarding that learns your schedule, goals, and preferences

### Security
- Three-tier trust model: trusted → suspicious → locked
- Behavioral anomaly detection with identity verification
- Tier-2 confirmation gate for sensitive operations
- Hard blacklist for irreversible system commands

---

## Architecture

```
┌──────────────────────────────────────────────────────┐
│  USER INPUT                                          │
│   CLI (readline)          WhatsApp (Baileys)         │
└─────────────────┬─────────────────┬─────────────────┘
                  │                 │
                  └────────┬────────┘
                           │
                  ┌────────▼────────┐
                  │  orchestrator   │  ← serialized request queue
                  │  .handle()      │
                  └────────┬────────┘
                           │
          ┌────────────────┼────────────────┐
          ▼                ▼                ▼
      Context         System Prompt    Conversation
      (time,          (soul + dynamic  History
       battery,        context)        (last 8 msgs)
       GPU, trust,
       git branch)
          │
          └───────────────┬────────────────┘
                          │
                 ┌────────▼────────┐
                 │  Anthropic API  │
                 │  claude-haiku   │
                 │  (4K max tokens)│
                 └────────┬────────┘
                          │
                 ┌────────▼────────┐
                 │ Tool Use Loop   │  ← up to 10 rounds
                 └────────┬────────┘
                          │
          ┌───────────────┼───────────────┐
          ▼               ▼               ▼
     Trust Gate     Tier-1 Tools    Tier-2 Tools
     (trusted /     (immediate)     (confirm first)
      suspicious /
      locked)
          │
          └───────────────┬───────────────┐
                          ▼               ▼
                   Tool Handlers    Response
                   (40+ tools)      → Adapter → User
                          │
          ┌───────────────┼───────────────┐
          ▼               ▼               ▼
       SQLite         Local System   External APIs
       (memory,       (files, GPU,   (Google, Spotify,
        history,       shell, apps)   Anthropic, OpenAI)
        reminders)
```

**Request serialization** — All API calls pass through a single queue. CLI input, WhatsApp messages, and cron triggers never race each other. Rate limit responses (HTTP 429) trigger exponential backoff up to 300 seconds, respecting the `retry-after` header.

**Prompt caching** — The system prompt and tool definitions are cached with `cache_control: ephemeral`, reducing latency and cost on repeated requests.

---

## Requirements

- **Node.js 22.5 or later** (uses the built-in `node:sqlite` module — no native addon required)
- Linux with Wayland (Hyprland recommended for full desktop integration)
- An [Anthropic API key](https://console.anthropic.com/)

**Optional system dependencies** (install as needed for the features you use):

| Tool | Feature |
|------|---------|
| `grim` | Screenshots |
| `wl-copy` / `wl-paste` | Clipboard |
| `notify-send` | Desktop notifications |
| `yt-dlp` + `mpv` | YouTube playback |
| `nvidia-smi` | GPU monitoring |
| `ffmpeg` | Audio processing for voice notes |

---

## Installation

```bash
git clone https://github.com/TGMadhusoodhan/nexus.git
cd nexus
npm install
```

Copy the environment template and fill in your keys:

```bash
cp .env.example .env
```

---

## Configuration

Edit `.env` with your credentials:

| Variable | Required | Description |
|----------|----------|-------------|
| `ANTHROPIC_API_KEY` | Yes | Your Anthropic API key |
| `OPENAI_API_KEY` | No | Enables WhatsApp voice note transcription via Whisper |
| `WHATSAPP_ENABLED` | No | Set to `true` to enable the WhatsApp interface (default: `false`) |
| `WHATSAPP_NUMBER` | If WA enabled | Your WhatsApp number in JID format: `1XXXXXXXXXX@c.us` |
| `GDRIVE_CREDENTIALS` | No | Path to your Google OAuth2 client secret JSON file |
| `SPOTIFY_CLIENT_ID` | No | Spotify app client ID |
| `SPOTIFY_CLIENT_SECRET` | No | Spotify app client secret |
| `LOG_STDOUT` | No | Set to `1` to print pretty logs to stdout |
| `LOG_LEVEL` | No | `info` (default) or `debug` |

Logs are written to `~/.nexus/nexus.log` in JSON format (pino). The SQLite database is created automatically at `~/.nexus/nexus.db` on first run.

---

## Running NEXUS

**Full mode** (CLI + WhatsApp, if enabled):
```bash
npm start
```

**CLI only** (no WhatsApp regardless of `.env`):
```bash
npm run cli
```

On first run, NEXUS will introduce itself and ask a few questions to learn your schedule, goals, and preferences. Answers are stored in long-term memory and used to personalize every future session.

If WhatsApp is enabled, a QR code will be printed to the terminal. Scan it once with your phone. The session is persisted in `.wwebjs_cache/` — you will not need to scan again unless the session expires.

---

## Google Drive & Calendar

Run the OAuth flow once inside the CLI:

```
/gdrive-auth
```

Follow the browser prompt. Credentials are saved locally. After authorization, `cal_list`, `cal_create`, `gdrive_upload`, and related tools become available.

---

## CLI Commands

| Command | Description |
|---------|-------------|
| `/clear` | Clear the current conversation history |
| `/memory` | List all facts stored in long-term memory |
| `/gdrive-auth` | Start the Google Drive / Calendar OAuth flow |
| `/trust-reset` | Unlock NEXUS after a `lock_nexus` security event |
| `/exit` or `/quit` | Exit the program |

Everything else is a natural language message sent to NEXUS.

---

## Tool Catalog

### Shell & Execution

| Tool | Description |
|------|-------------|
| `exec` | Run a shell command. Hard-blacklisted: `rm -rf`, `mkfs`, `dd if=`, `chmod 777 /` |
| `terminal_run` | Execute in a persistent bash session (maintains working directory and environment) |
| `think_exec` | Describe a task in plain language; NEXUS generates and runs the appropriate command |

### File System

| Tool | Description |
|------|-------------|
| `readFile` | Read a file (sandboxed to home directory) |
| `writeFile` | Write or overwrite a file (sandboxed to home directory) |
| `listDir` | List directory contents |
| `patchFile` | Replace an exact string in a file (must appear exactly once) |

### System & Desktop

| Tool | Description |
|------|-------------|
| `hyprctl` | Control Hyprland: workspaces, window focus, layouts |
| `systemctl` | Start, stop, restart, or query systemd services (tier-2) |
| `nvidia_smi` | GPU temperature, utilization, and VRAM usage |
| `screenshot` | Capture the screen to `~/Screenshots` via grim |
| `camera_capture` | Capture a webcam photo (optionally upload to Google Drive) |
| `clipboard_read` | Read the current Wayland clipboard |
| `clipboard_write` | Write to the Wayland clipboard |
| `set_volume` | Set system audio volume |
| `app_launch` | Launch a desktop application |
| `open_url` | Open a URL in Brave |

### Media

| Tool | Description |
|------|-------------|
| `spotify_play` | Play a song or playlist on Spotify |
| `spotify_search` | Search the Spotify catalog |
| `spotify_control` | Pause, resume, next track, previous track |
| `youtube_play` | Search YouTube and play via yt-dlp + mpv |

### Communication

| Tool | Description |
|------|-------------|
| `wa_messages` | List recent WhatsApp messages (last 20 by default) |
| `wa_send` | Send a WhatsApp message to a contact or group (tier-2) |

### Productivity

| Tool | Description |
|------|-------------|
| `set_reminder` | Schedule a reminder with an optional Spotify action |
| `list_reminders` | List all pending reminders |
| `cancel_reminder` | Cancel a reminder by ID |
| `cancel_reminders_matching` | Cancel all reminders matching a substring |
| `cal_list` | List upcoming Google Calendar events |
| `cal_create` | Create a calendar event (tier-2) |
| `cal_update` | Modify an existing event (tier-2) |
| `cal_delete` | Delete an event (tier-2) |

### Memory & Knowledge

| Tool | Description |
|------|-------------|
| `remember` | Store a fact in long-term memory |
| `recall` | Retrieve a stored fact by key |
| `recall_all` | List all stored facts |
| `forget` | Delete a fact from memory |
| `web_search` | Search the web |

### Cloud Storage

| Tool | Description |
|------|-------------|
| `gdrive_upload` | Upload a local file to Google Drive and return a shareable link |

### Trust & Security

| Tool | Description |
|------|-------------|
| `flag_suspicious` | Mark the session as suspicious; triggers a desktop notification |
| `verify_identity` | Clear suspicious state after the user answers a personal question |
| `lock_nexus` | Block all tool execution until `/trust-reset` is typed in the CLI |

---

## Trust Model

NEXUS maintains a session-level trust state with three levels:

**trusted** (default)
All tools are available. Tier-2 operations still require explicit confirmation before execution.

**suspicious**
Triggered when NEXUS detects behavioral anomalies: unusual language patterns, requests to override safety rules, or phrasing inconsistent with the known user. In this state, camera access is blocked, tier-2 confirmations display a security warning, and NEXUS asks a natural verification question drawn from long-term memory.

**locked**
All tool execution is suspended. No actions can be taken until you type `/trust-reset` in the terminal CLI. This state is triggered by `lock_nexus`, which NEXUS may invoke autonomously if it cannot verify your identity after a suspicious event.

**Tier-2 confirmation gate**

The following tool categories pause and ask for explicit confirmation before executing:

- Sending WhatsApp messages (`wa_send`)
- Creating, modifying, or deleting calendar events
- Starting or stopping systemd services
- Any tool NEXUS determines warrants caution in context

**WhatsApp vigilance**

NEXUS applies stricter rules to requests arriving over WhatsApp, since the phone could be lost or compromised. Sensitive operations from WhatsApp require a higher confidence threshold before proceeding.

**Hard blacklist**

The following shell patterns are refused unconditionally, regardless of trust level or instruction:

- `rm -rf`
- `mkfs`
- `dd if=`
- `chmod 777 /`

---

## Tech Stack

| Component | Library / Tool |
|-----------|---------------|
| Runtime | Node.js 22.5+ |
| AI backbone | Claude Haiku via `@anthropic-ai/sdk` |
| WhatsApp bridge | `@whiskeysockets/baileys` |
| Voice transcription | OpenAI Whisper via `openai` |
| Google APIs | `googleapis` (Drive, Calendar) |
| Database | Node.js built-in `node:sqlite` |
| Scheduling | `node-cron` |
| Logging | `pino` + `pino-pretty` |
| Config | `dotenv` |

---

## Project Structure

```
nexus/
├── index.js              # Entry point: startup, adapters, cron, onboarding
├── orchestrator.js       # Request queue, API calls, tool dispatch, trust gate
├── system_prompt.js      # Dynamic system prompt builder
├── package.json
│
├── adapters/
│   ├── cli.js            # Terminal readline interface
│   └── whatsapp.js       # Baileys WhatsApp connection, QR, voice transcription
│
├── lib/
│   ├── logger.js         # Pino logger setup
│   ├── platform.js       # OS abstraction (clipboard, battery, notifications)
│   ├── context.js        # Runtime context (time, GPU, trust, battery, git branch)
│   ├── trust.js          # Trust state management
│   ├── reminders.js      # Cron-based reminder delivery
│   ├── confirm.js        # Tier-2 confirmation gate
│   ├── format.js         # Output formatting (Markdown for CLI, plain text for WhatsApp)
│   ├── google_auth.js    # OAuth2 flow for Google APIs
│   ├── onboarding.js     # First-run onboarding flow
│   ├── wa_bridge.js      # WhatsApp group/contact metadata
│   └── wa_store.js       # In-memory WhatsApp message buffer
│
├── tools/
│   ├── index.js          # Tool registry, tier classification, handler dispatch
│   ├── exec.js           # Shell command execution
│   ├── file.js           # File I/O (read, write, list, patch)
│   ├── terminal.js       # Persistent bash session
│   ├── system.js         # hyprctl, systemctl, nvidia-smi, clipboard, volume, screenshot
│   ├── desktop.js        # open_url, youtube_play, app_launch
│   ├── camera.js         # Webcam capture + Drive upload
│   ├── gdrive.js         # Google Drive upload
│   ├── gcal.js           # Google Calendar CRUD
│   ├── spotify.js        # Spotify playback control
│   ├── reminder.js       # Reminder scheduling
│   ├── whatsapp.js       # wa_messages, wa_send
│   ├── web_search.js     # Web search
│   └── solver.js         # think_exec (AI-guided command generation)
│
├── session/
│   └── db.js             # SQLite: conversations, memory, reminders
│
└── persona/
    └── soul.md           # Personality and behavioral guidelines
```

---

## Troubleshooting

**WhatsApp does not connect**

Delete the `.wwebjs_cache/` directory and restart. A fresh QR code will be printed. Scan it again with your phone.

**`node:sqlite` not found**

You are running Node.js below 22.5. NEXUS uses the built-in SQLite module introduced in that version. Upgrade Node.js — no additional native packages are needed.

**Rate limit errors (HTTP 429)**

The orchestrator handles this automatically with exponential backoff. If you see persistent 429 errors in the logs, you have likely hit your Anthropic account's token-per-minute limit. Wait for the backoff to clear or reduce request frequency.

**Google auth fails**

Ensure the `GDRIVE_CREDENTIALS` path in `.env` points to a valid OAuth2 client secret JSON file downloaded from Google Cloud Console. Run `/gdrive-auth` again after correcting it.

**Tools refuse to execute after a security event**

If NEXUS called `lock_nexus`, all tool execution is suspended. Type `/trust-reset` in the terminal CLI to restore normal operation.
