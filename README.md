# Voice-First Assistant Hub

A real-time **voice-first AI assistant** built around streaming speech-to-text, Claude with tool use, and streaming text-to-speech. You hold a microphone button, speak naturally, and the assistant answers in voice — calling real tools (weather, web search, reminders, notes) along the way.

The whole pipeline is streamed: transcript appears as you speak, Claude's tokens arrive as it generates, audio plays as sentences complete.

---

## Why this is interesting

Most "AI chat" tools are text-first. Most "voice assistants" (Siri / Alexa / Google) don't have modern LLM tool-use. This project sits in the gap:

- **Streaming everything** — STT, LLM tokens, TTS audio
- **Tool use** — Claude decides when to call `get_weather`, `set_reminder`, `search_web`, etc.
- **Local persistence** — reminders and notes survive between sessions, scoped per user
- **Pluggable providers** — Deepgram or Whisper for STT, OpenAI or ElevenLabs for TTS, easy to swap
- **No cloud lock-in** — runs entirely on your machine; bring your own API keys

---

## Tech Stack

| Layer | Tech |
|-------|------|
| Server | Node.js 20+, TypeScript, **Fastify**, **@fastify/websocket** |
| Streaming STT | **Deepgram** (Nova-2, WebSocket) — pluggable |
| LLM | **Anthropic Claude** with tool use (streaming) |
| Streaming TTS | **OpenAI TTS** (tts-1, sentence-chunked) — pluggable |
| Storage | **SQLite** via `better-sqlite3` |
| Frontend | Vanilla HTML / CSS / JS, **MediaRecorder API**, Web Audio API |
| Logging | Pino |
| Validation | Zod |

---

## Architecture

```
   ┌─────────────────────────────────────────────────────────┐
   │                       Browser                            │
   │                                                          │
   │   🎤 Mic ──▶ MediaRecorder (webm/opus chunks)            │
   │        │                                                 │
   │        ▼                                                 │
   │   WebSocket (binary audio frames + JSON events)          │
   │        ▲                                                 │
   │        │                                                 │
   │   🔊 Speaker ◀── Web Audio API (decodes MP3 chunks)      │
   │                                                          │
   └─────────────────────────┬───────────────────────────────┘
                             │ ws://
                             ▼
   ┌─────────────────────────────────────────────────────────┐
   │                  Fastify + WebSocket                     │
   │                                                          │
   │   ┌──────────────────────────────────────────────────┐   │
   │   │             Session Pipeline                      │   │
   │   │                                                   │   │
   │   │   audio chunk                                     │   │
   │   │      │                                            │   │
   │   │      ▼                                            │   │
   │   │   Deepgram WS  ──▶  interim + final transcripts  │   │
   │   │                          │                        │   │
   │   │                          ▼ (on final)             │   │
   │   │                    Claude Agent Loop              │   │
   │   │                          │                        │   │
   │   │              ┌───────────┴────────────┐           │   │
   │   │              ▼                         ▼           │   │
   │   │       streamed tokens         tool_use call        │   │
   │   │              │                         │           │   │
   │   │              │                  Handler dispatch  │   │
   │   │              │                  ┌──────┼──────┐   │   │
   │   │              │                  ▼      ▼      ▼   │   │
   │   │              │              weather  search remind│   │
   │   │              │                  │      │      │   │   │
   │   │              │                  └──────┼──────┘   │   │
   │   │              │                         ▼          │   │
   │   │              │                  (loop back)        │   │
   │   │              ▼                                    │   │
   │   │      sentence buffer ──▶  OpenAI TTS  ──▶  audio  │   │
   │   │                                                    │   │
   │   └──────────────────────────────────────────────────┘   │
   │                                                          │
   │   SQLite ◀──▶ conversations, messages, reminders, notes  │
   └─────────────────────────────────────────────────────────┘
```

---

## Built-in tools

The assistant decides when to call these tools. All are real (no stubs).

| Tool | What it does | Provider |
|------|--------------|----------|
| `get_weather` | Current weather and short forecast for any location | **Open-Meteo** (free, no key) |
| `search_web` | DuckDuckGo Instant Answer search | DuckDuckGo (free) |
| `set_reminder` | Save a reminder with text + optional time | SQLite |
| `list_reminders` | List upcoming or all reminders | SQLite |
| `save_note` | Save a note with tags | SQLite |
| `recall_note` | Search saved notes by keyword | SQLite |

Adding a new tool takes ~30 lines: define schema, write handler, register in `src/llm/tools.ts`. The agent loop picks it up automatically.

---

## WebSocket protocol

### Client → Server

| Message | Type | When |
|---------|------|------|
| Binary frame | binary | Audio chunk (webm/opus from MediaRecorder) |
| `{ "type": "start", "userId": "..." }` | text JSON | Session start; identifies user for scoped storage |
| `{ "type": "stop" }` | text JSON | User stopped speaking; flush final transcript and run agent |
| `{ "type": "cancel" }` | text JSON | Interrupt — abort in-flight agent / TTS |

### Server → Client

| Event | Payload | When |
|-------|---------|------|
| `transcript_interim` | `{ text }` | Live partial transcript from Deepgram |
| `transcript_final` | `{ text }` | Final transcript after user stops |
| `llm_start` | — | Claude began thinking |
| `llm_token` | `{ token }` | Streaming text from Claude |
| `tool_call` | `{ name, input }` | Claude requested a tool |
| `tool_result` | `{ name, output }` | Tool finished |
| `audio_chunk` | binary | TTS audio bytes (MP3) |
| `turn_end` | — | Assistant finished this turn |
| `error` | `{ message }` | Something went wrong |

---

## Setup

### 1. Install

```bash
cd "Voice-First Assistant Hub"
npm install
npm run db:setup
```

### 2. Configure `.env`

```bash
cp .env.example .env
```

You need three API keys:

| Variable | Where to get | Why |
|----------|--------------|-----|
| `ANTHROPIC_API_KEY` | <https://console.anthropic.com> | Claude LLM |
| `DEEPGRAM_API_KEY` | <https://console.deepgram.com> | Streaming STT (free tier: 45,000 min/month) |
| `OPENAI_API_KEY` | <https://platform.openai.com> | TTS (~$15 per 1M characters) |

### 3. Run

```bash
npm run dev
```

Open <http://localhost:3000>. Allow microphone access. Press and hold the big button (or toggle mode) to speak.

### 4. Demo it

Try these:

- *"What's the weather in Baku?"*
- *"Remind me to call Tural at 3pm tomorrow."*
- *"What are my reminders?"*
- *"Save a note: the new auth flow uses HMAC-signed JWTs, expires in 15 minutes."*
- *"What did I say about authentication?"*
- *"Search for the latest news on Anthropic."*

---

## Project structure

```
voice-first-assistant-hub/
├── README.md
├── package.json
├── tsconfig.json
├── .env.example
├── .gitignore
├── src/
│   ├── index.ts              # Fastify + WebSocket server
│   ├── config.ts             # Env (Zod)
│   ├── logger.ts             # Pino
│   ├── types.ts              # Shared event types
│   ├── storage.ts            # SQLite + conversations + reminders + notes
│   ├── stt.ts                # Deepgram streaming client
│   ├── tts.ts                # OpenAI TTS, sentence-chunked
│   ├── ws-handler.ts         # Per-connection session orchestrator
│   └── llm/
│       ├── tools.ts          # Tool definitions (JSON schema for Claude)
│       ├── handlers.ts       # Real implementations (weather, search, ...)
│       └── agent.ts          # Streaming Claude loop with tool use
├── public/
│   ├── index.html            # Voice UI
│   ├── app.js                # Mic capture, WebSocket, audio playback
│   └── style.css             # Modern, dark-themed CSS
├── scripts/
│   └── setup-db.ts
└── examples/
    └── tool-call-example.json
```

---

## Roadmap

- [x] Streaming STT (Deepgram)
- [x] Claude with tool use (streaming tokens)
- [x] Streaming TTS (sentence-chunked OpenAI)
- [x] Six built-in tools (weather, search, reminders, notes)
- [x] SQLite per-user conversation history
- [x] Browser frontend with live transcript and waveform
- [ ] **Barge-in** — cancel TTS when user starts speaking again
- [ ] **OpenAI Realtime API** as an alternative single-WS pipeline
- [ ] **ElevenLabs** TTS option for higher-fidelity voices
- [ ] **LiveKit** transport for production WebRTC quality
- [ ] **PWA mobile build** — installable on iOS / Android
- [ ] **Auth + multi-user** — JWT, per-user reminders / notes
- [ ] **Custom voice tools** — plug-in marketplace
- [ ] **Calendar integration** — Google Calendar OAuth tool

---

## License

MIT.
