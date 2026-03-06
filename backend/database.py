"""SQLite database layer for tasks, reminders, and notes."""

import aiosqlite
import os
from datetime import datetime
from typing import Optional

DB_PATH = os.getenv("DATABASE_PATH", "./monitor.db")


async def init_db():
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("""
            CREATE TABLE IF NOT EXISTS tasks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                description TEXT,
                priority TEXT DEFAULT 'medium',
                completed INTEGER DEFAULT 0,
                due_date TEXT,
                created_at TEXT DEFAULT (datetime('now')),
                completed_at TEXT
            )
        """)
        await db.execute("""
            CREATE TABLE IF NOT EXISTS reminders (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                body TEXT,
                remind_at TEXT NOT NULL,
                recurrence TEXT,
                fired INTEGER DEFAULT 0,
                task_id INTEGER REFERENCES tasks(id),
                created_at TEXT DEFAULT (datetime('now'))
            )
        """)
        await db.execute("""
            CREATE TABLE IF NOT EXISTS notes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                content TEXT NOT NULL,
                tags TEXT,
                source TEXT DEFAULT 'voice',
                created_at TEXT DEFAULT (datetime('now'))
            )
        """)
        await db.commit()


# ── Tasks ──────────────────────────────────────────────────────────────────────

async def create_task(title: str, description: str = "", priority: str = "medium",
                      due_date: Optional[str] = None) -> dict:
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        cur = await db.execute(
            "INSERT INTO tasks (title, description, priority, due_date) VALUES (?,?,?,?)",
            (title, description, priority, due_date)
        )
        await db.commit()
        row = await (await db.execute("SELECT * FROM tasks WHERE id=?", (cur.lastrowid,))).fetchone()
        return dict(row)


async def get_tasks(include_completed: bool = False) -> list[dict]:
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        if include_completed:
            rows = await (await db.execute("SELECT * FROM tasks ORDER BY created_at DESC")).fetchall()
        else:
            rows = await (await db.execute(
                "SELECT * FROM tasks WHERE completed=0 ORDER BY created_at DESC"
            )).fetchall()
        return [dict(r) for r in rows]


async def complete_task(task_id: int) -> Optional[dict]:
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        await db.execute(
            "UPDATE tasks SET completed=1, completed_at=datetime('now') WHERE id=?",
            (task_id,)
        )
        await db.commit()
        row = await (await db.execute("SELECT * FROM tasks WHERE id=?", (task_id,))).fetchone()
        return dict(row) if row else None


async def delete_task(task_id: int) -> bool:
    async with aiosqlite.connect(DB_PATH) as db:
        cur = await db.execute("DELETE FROM tasks WHERE id=?", (task_id,))
        await db.commit()
        return cur.rowcount > 0


# ── Reminders ──────────────────────────────────────────────────────────────────

async def create_reminder(title: str, remind_at: str, body: str = "",
                           recurrence: Optional[str] = None,
                           task_id: Optional[int] = None) -> dict:
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        cur = await db.execute(
            "INSERT INTO reminders (title, body, remind_at, recurrence, task_id) VALUES (?,?,?,?,?)",
            (title, body, remind_at, recurrence, task_id)
        )
        await db.commit()
        row = await (await db.execute("SELECT * FROM reminders WHERE id=?", (cur.lastrowid,))).fetchone()
        return dict(row)


async def get_reminders(upcoming_only: bool = True) -> list[dict]:
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        if upcoming_only:
            rows = await (await db.execute(
                "SELECT * FROM reminders WHERE fired=0 ORDER BY remind_at ASC"
            )).fetchall()
        else:
            rows = await (await db.execute(
                "SELECT * FROM reminders ORDER BY remind_at DESC"
            )).fetchall()
        return [dict(r) for r in rows]


async def get_due_reminders() -> list[dict]:
    """Return unfired reminders whose remind_at <= now."""
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        now = datetime.utcnow().isoformat()
        rows = await (await db.execute(
            "SELECT * FROM reminders WHERE fired=0 AND remind_at <= ?", (now,)
        )).fetchall()
        return [dict(r) for r in rows]


async def mark_reminder_fired(reminder_id: int):
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("UPDATE reminders SET fired=1 WHERE id=?", (reminder_id,))
        await db.commit()


async def delete_reminder(reminder_id: int) -> bool:
    async with aiosqlite.connect(DB_PATH) as db:
        cur = await db.execute("DELETE FROM reminders WHERE id=?", (reminder_id,))
        await db.commit()
        return cur.rowcount > 0


# ── Notes ──────────────────────────────────────────────────────────────────────

async def create_note(content: str, tags: str = "", source: str = "voice") -> dict:
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        cur = await db.execute(
            "INSERT INTO notes (content, tags, source) VALUES (?,?,?)",
            (content, tags, source)
        )
        await db.commit()
        row = await (await db.execute("SELECT * FROM notes WHERE id=?", (cur.lastrowid,))).fetchone()
        return dict(row)


async def get_notes(limit: int = 50) -> list[dict]:
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        rows = await (await db.execute(
            "SELECT * FROM notes ORDER BY created_at DESC LIMIT ?", (limit,)
        )).fetchall()
        return [dict(r) for r in rows]


async def delete_note(note_id: int) -> bool:
    async with aiosqlite.connect(DB_PATH) as db:
        cur = await db.execute("DELETE FROM notes WHERE id=?", (note_id,))
        await db.commit()
        return cur.rowcount > 0
