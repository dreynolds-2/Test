# Personal Activity Monitor

A Claude-powered personal assistant that monitors your tasks, reminders, and voice notes. Talk to it naturally ("remind me to call mom in 2 hours") and it handles everything automatically.

## Architecture

```
ios/PersonalMonitor/   ← SwiftUI iOS app
backend/               ← Python FastAPI + Claude + Whisper
```

## Backend Setup

```bash
cd backend
cp .env.example .env
# Fill in ANTHROPIC_API_KEY in .env

python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt

python main.py          # starts on http://localhost:8000
```

**Environment variables:**

| Variable        | Default          | Description                      |
|-----------------|------------------|----------------------------------|
| `ANTHROPIC_API_KEY` | —            | Your Anthropic key (required)    |
| `WHISPER_MODEL` | `base`           | Whisper model: tiny/base/small/medium |
| `DATABASE_PATH` | `./monitor.db`   | SQLite file path                 |
| `HOST`          | `0.0.0.0`        | Bind host                        |
| `PORT`          | `8000`           | Bind port                        |

## iOS Setup

1. Open `ios/PersonalMonitor` in Xcode (create a new project with the same name and copy the Swift files in)
2. Set `API_BASE_URL` environment variable in the scheme to your Mac's local IP (e.g. `http://192.168.1.x:8000`) when running on a real device
3. Add `NSMicrophoneUsageDescription` to Info.plist
4. Build & run on iOS 17+

## API Reference

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/chat` | Send text to Claude (SSE stream) |
| `POST` | `/api/voice` | Upload audio → transcribe → Claude (SSE stream) |
| `GET`  | `/api/tasks` | List tasks |
| `POST` | `/api/tasks` | Create task |
| `PATCH`| `/api/tasks/{id}/complete` | Complete task |
| `DELETE`| `/api/tasks/{id}` | Delete task |
| `GET`  | `/api/reminders` | List reminders |
| `POST` | `/api/reminders` | Create reminder |
| `GET`  | `/api/reminders/due/stream` | SSE: fires when a reminder is due |
| `GET`  | `/api/notes` | List notes |
| `POST` | `/api/notes` | Create note |
| `GET`  | `/health` | Health check |

## Example voice commands

- *"Add a high-priority task to review the quarterly report by Friday"*
- *"Remind me to take my medication every day at 8am"*
- *"Note: the coffee shop on Oak Street has great wifi"*
- *"What tasks do I have due today?"*
- *"Mark task 3 as done"*

## Future roadmap

- [ ] Location tagging on notes (CoreLocation → backend)
- [ ] Meta glasses / wearable integration via the same REST API
- [ ] Image input (Claude vision) — attach a photo, Claude describes/stores it
- [ ] Mac menu bar companion app
- [ ] iCloud sync / multi-device
