"""Claude agent with tools for task, reminder, and note management."""

import json
from datetime import datetime
from typing import AsyncIterator

import anthropic

import database as db

client = anthropic.AsyncAnthropic()
MODEL = "claude-opus-4-6"

SYSTEM_PROMPT = """You are a personal activity monitor assistant. You help the user:
- Capture voice notes and turn them into structured tasks or reminders
- Manage their to-do list (add, complete, list tasks)
- Set and track reminders with specific times
- Remember notes they dictate
- Answer questions about their schedule and tasks

Today's date/time (UTC): {now}

When the user speaks or types, analyze their intent and use the appropriate tools.
Be concise but friendly. Always confirm what action you took.
If the user mentions a time like "in 30 minutes" or "tomorrow at 9am", convert it to an
ISO 8601 datetime string (UTC) before creating a reminder."""

TOOLS = [
    {
        "name": "add_task",
        "description": "Add a new task/to-do item to the user's list.",
        "input_schema": {
            "type": "object",
            "properties": {
                "title": {"type": "string", "description": "Short task title"},
                "description": {"type": "string", "description": "Optional details"},
                "priority": {
                    "type": "string",
                    "enum": ["low", "medium", "high"],
                    "description": "Task priority"
                },
                "due_date": {
                    "type": "string",
                    "description": "Optional ISO 8601 due date (UTC)"
                }
            },
            "required": ["title"]
        }
    },
    {
        "name": "complete_task",
        "description": "Mark a task as completed.",
        "input_schema": {
            "type": "object",
            "properties": {
                "task_id": {"type": "integer", "description": "Task ID to complete"}
            },
            "required": ["task_id"]
        }
    },
    {
        "name": "list_tasks",
        "description": "List the user's current tasks.",
        "input_schema": {
            "type": "object",
            "properties": {
                "include_completed": {
                    "type": "boolean",
                    "description": "Include completed tasks (default false)"
                }
            }
        }
    },
    {
        "name": "add_reminder",
        "description": "Set a reminder for a specific time.",
        "input_schema": {
            "type": "object",
            "properties": {
                "title": {"type": "string", "description": "Reminder title"},
                "body": {"type": "string", "description": "Optional reminder body/details"},
                "remind_at": {
                    "type": "string",
                    "description": "ISO 8601 UTC datetime when to fire the reminder"
                },
                "recurrence": {
                    "type": "string",
                    "enum": ["daily", "weekly", "monthly"],
                    "description": "Optional recurrence pattern"
                }
            },
            "required": ["title", "remind_at"]
        }
    },
    {
        "name": "list_reminders",
        "description": "List upcoming reminders.",
        "input_schema": {
            "type": "object",
            "properties": {
                "upcoming_only": {
                    "type": "boolean",
                    "description": "Only show unfired reminders (default true)"
                }
            }
        }
    },
    {
        "name": "save_note",
        "description": "Save a voice/text note for later reference.",
        "input_schema": {
            "type": "object",
            "properties": {
                "content": {"type": "string", "description": "Note content"},
                "tags": {
                    "type": "string",
                    "description": "Comma-separated tags (e.g. 'idea,work,health')"
                }
            },
            "required": ["content"]
        }
    },
    {
        "name": "list_notes",
        "description": "Retrieve recent notes.",
        "input_schema": {
            "type": "object",
            "properties": {
                "limit": {
                    "type": "integer",
                    "description": "Max number of notes to return (default 10)"
                }
            }
        }
    }
]


async def _execute_tool(name: str, inp: dict) -> str:
    """Execute a tool call and return a JSON string result."""
    if name == "add_task":
        task = await db.create_task(
            title=inp["title"],
            description=inp.get("description", ""),
            priority=inp.get("priority", "medium"),
            due_date=inp.get("due_date")
        )
        return json.dumps({"success": True, "task": task})

    elif name == "complete_task":
        task = await db.complete_task(inp["task_id"])
        if task:
            return json.dumps({"success": True, "task": task})
        return json.dumps({"success": False, "error": f"Task {inp['task_id']} not found"})

    elif name == "list_tasks":
        tasks = await db.get_tasks(include_completed=inp.get("include_completed", False))
        return json.dumps({"tasks": tasks, "count": len(tasks)})

    elif name == "add_reminder":
        reminder = await db.create_reminder(
            title=inp["title"],
            remind_at=inp["remind_at"],
            body=inp.get("body", ""),
            recurrence=inp.get("recurrence")
        )
        return json.dumps({"success": True, "reminder": reminder})

    elif name == "list_reminders":
        reminders = await db.get_reminders(upcoming_only=inp.get("upcoming_only", True))
        return json.dumps({"reminders": reminders, "count": len(reminders)})

    elif name == "save_note":
        note = await db.create_note(
            content=inp["content"],
            tags=inp.get("tags", ""),
            source="voice"
        )
        return json.dumps({"success": True, "note": note})

    elif name == "list_notes":
        notes = await db.get_notes(limit=inp.get("limit", 10))
        return json.dumps({"notes": notes, "count": len(notes)})

    return json.dumps({"error": f"Unknown tool: {name}"})


async def process_message(user_text: str, conversation_history: list) -> AsyncIterator[str]:
    """
    Run the agentic loop and yield text chunks as they stream.
    conversation_history is mutated in place so callers can maintain session state.
    """
    now = datetime.utcnow().strftime("%Y-%m-%d %H:%M UTC")
    system = SYSTEM_PROMPT.format(now=now)

    conversation_history.append({"role": "user", "content": user_text})

    while True:
        # Stream the response
        full_content = []
        stop_reason = None

        async with client.messages.stream(
            model=MODEL,
            max_tokens=2048,
            thinking={"type": "adaptive"},
            system=system,
            tools=TOOLS,
            messages=conversation_history,
        ) as stream:
            async for event in stream:
                if event.type == "content_block_start":
                    if event.content_block.type == "text":
                        full_content.append({"type": "text", "text": ""})
                    elif event.content_block.type == "tool_use":
                        full_content.append({
                            "type": "tool_use",
                            "id": event.content_block.id,
                            "name": event.content_block.name,
                            "input": {}
                        })
                    elif event.content_block.type == "thinking":
                        full_content.append({"type": "thinking", "thinking": ""})

                elif event.type == "content_block_delta":
                    block = full_content[-1]
                    if event.delta.type == "text_delta":
                        block["text"] += event.delta.text
                        yield event.delta.text
                    elif event.delta.type == "input_json_delta":
                        # Accumulate tool input JSON
                        block.setdefault("_raw_input", "")
                        block["_raw_input"] += event.delta.partial_json
                    elif event.delta.type == "thinking_delta":
                        block["thinking"] += event.delta.thinking

                elif event.type == "message_delta":
                    stop_reason = event.delta.stop_reason

        # Parse accumulated tool inputs
        for block in full_content:
            if block.get("type") == "tool_use" and "_raw_input" in block:
                block["input"] = json.loads(block.pop("_raw_input") or "{}")

        conversation_history.append({"role": "assistant", "content": full_content})

        if stop_reason != "tool_use":
            break

        # Execute tool calls and feed results back
        tool_results = []
        for block in full_content:
            if block.get("type") == "tool_use":
                result = await _execute_tool(block["name"], block["input"])
                tool_results.append({
                    "type": "tool_result",
                    "tool_use_id": block["id"],
                    "content": result
                })

        conversation_history.append({"role": "user", "content": tool_results})
