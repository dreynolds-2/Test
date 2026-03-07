"""Personal Activity Monitor — FastAPI backend."""

import asyncio
import json
import os
from contextlib import asynccontextmanager
from typing import Optional

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from dotenv import load_dotenv
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

import database as db
import ting as ting_sensor
import voice
from claude_agent import process_message

load_dotenv()

# ── Reminders scheduler ────────────────────────────────────────────────────────

# In-memory store of due-reminder callbacks (for SSE push to clients)
_due_reminders: asyncio.Queue = asyncio.Queue()
scheduler = AsyncIOScheduler()


async def _check_reminders():
    due = await db.get_due_reminders()
    for r in due:
        await db.mark_reminder_fired(r["id"])
        await _due_reminders.put(r)


@asynccontextmanager
async def lifespan(app: FastAPI):
    await db.init_db()
    scheduler.add_job(_check_reminders, "interval", seconds=30)
    scheduler.start()
    yield
    scheduler.shutdown()


app = FastAPI(title="Personal Activity Monitor", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

_static_dir = os.path.join(os.path.dirname(__file__), "static")
app.mount("/static", StaticFiles(directory=_static_dir), name="static")


@app.get("/", include_in_schema=False)
async def serve_index():
    return FileResponse(os.path.join(_static_dir, "index.html"))

# Per-session conversation history (keyed by session_id)
_sessions: dict[str, list] = {}


# ── Models ─────────────────────────────────────────────────────────────────────

class ChatRequest(BaseModel):
    message: str
    session_id: str = "default"


class TaskCreate(BaseModel):
    title: str
    description: str = ""
    priority: str = "medium"
    due_date: Optional[str] = None


class ReminderCreate(BaseModel):
    title: str
    body: str = ""
    remind_at: str  # ISO 8601 UTC
    recurrence: Optional[str] = None
    task_id: Optional[int] = None


class NoteCreate(BaseModel):
    content: str
    tags: str = ""


# ── Chat / Agent ───────────────────────────────────────────────────────────────

@app.post("/api/chat")
async def chat(req: ChatRequest):
    """
    Send a text message to the Claude assistant and get a streaming response.
    The assistant may create tasks, reminders, or notes via tools.
    """
    history = _sessions.setdefault(req.session_id, [])

    async def event_stream():
        async for chunk in process_message(req.message, history):
            yield f"data: {json.dumps({'text': chunk})}\n\n"
        yield "data: [DONE]\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream")


@app.post("/api/voice")
async def voice_input(
    audio: UploadFile = File(...),
    session_id: str = "default"
):
    """
    Upload an audio file; transcribe with Whisper, then send to Claude.
    Returns a streaming response identical to /api/chat.
    """
    audio_bytes = await audio.read()
    try:
        transcript = await voice.transcribe_audio(audio_bytes, audio.filename or "audio.m4a")
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Transcription error: {e}")

    history = _sessions.setdefault(session_id, [])

    async def event_stream():
        yield f"data: {json.dumps({'transcript': transcript})}\n\n"
        async for chunk in process_message(transcript, history):
            yield f"data: {json.dumps({'text': chunk})}\n\n"
        yield "data: [DONE]\n\n"

    return StreamingResponse(event_stream(), media_type="text/event-stream")


@app.delete("/api/session/{session_id}")
async def clear_session(session_id: str):
    """Clear conversation history for a session."""
    _sessions.pop(session_id, None)
    return {"cleared": True}


# ── Tasks ──────────────────────────────────────────────────────────────────────

@app.get("/api/tasks")
async def list_tasks(include_completed: bool = False):
    return await db.get_tasks(include_completed)


@app.post("/api/tasks", status_code=201)
async def create_task(body: TaskCreate):
    return await db.create_task(**body.model_dump())


@app.patch("/api/tasks/{task_id}/complete")
async def complete_task(task_id: int):
    task = await db.complete_task(task_id)
    if not task:
        raise HTTPException(404, "Task not found")
    return task


@app.delete("/api/tasks/{task_id}", status_code=204)
async def delete_task(task_id: int):
    if not await db.delete_task(task_id):
        raise HTTPException(404, "Task not found")


# ── Reminders ──────────────────────────────────────────────────────────────────

@app.get("/api/reminders")
async def list_reminders(upcoming_only: bool = True):
    return await db.get_reminders(upcoming_only)


@app.post("/api/reminders", status_code=201)
async def create_reminder(body: ReminderCreate):
    return await db.create_reminder(**body.model_dump())


@app.delete("/api/reminders/{reminder_id}", status_code=204)
async def delete_reminder(reminder_id: int):
    if not await db.delete_reminder(reminder_id):
        raise HTTPException(404, "Reminder not found")


@app.get("/api/reminders/due/stream")
async def stream_due_reminders():
    """
    Server-Sent Events stream that fires whenever a reminder becomes due.
    The iOS app connects here and shows local notifications.
    """
    async def event_gen():
        while True:
            reminder = await _due_reminders.get()
            yield f"data: {json.dumps(reminder)}\n\n"

    return StreamingResponse(event_gen(), media_type="text/event-stream")


# ── Notes ──────────────────────────────────────────────────────────────────────

@app.get("/api/notes")
async def list_notes(limit: int = 50):
    return await db.get_notes(limit)


@app.post("/api/notes", status_code=201)
async def create_note(body: NoteCreate):
    return await db.create_note(**body.model_dump())


@app.delete("/api/notes/{note_id}", status_code=204)
async def delete_note(note_id: int):
    if not await db.delete_note(note_id):
        raise HTTPException(404, "Note not found")


# ── Ting sensor ────────────────────────────────────────────────────────────────

@app.get("/api/ting")
async def get_ting():
    """Return latest Ting electrical-safety sensor data."""
    return await ting_sensor.get_sensor_data()


@app.post("/api/ting/refresh", status_code=200)
async def refresh_ting():
    """Invalidate the sensor cache and return fresh data."""
    ting_sensor.invalidate_cache()
    return await ting_sensor.get_sensor_data()


# ── Health ─────────────────────────────────────────────────────────────────────

@app.get("/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(
        "main:app",
        host=os.getenv("HOST", "0.0.0.0"),
        port=int(os.getenv("PORT", 8000)),
        reload=True
    )
