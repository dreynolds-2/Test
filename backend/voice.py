"""Whisper-based voice transcription."""

import os
import tempfile
from pathlib import Path

import whisper

_model = None


def get_model() -> whisper.Whisper:
    global _model
    if _model is None:
        model_name = os.getenv("WHISPER_MODEL", "base")
        _model = whisper.load_model(model_name)
    return _model


async def transcribe_audio(audio_bytes: bytes, filename: str = "audio.m4a") -> str:
    """
    Transcribe audio bytes using Whisper.
    Supports any format FFmpeg handles (m4a, wav, mp3, ogg, webm, etc.).
    Returns the transcribed text.
    """
    suffix = Path(filename).suffix or ".m4a"
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
        tmp.write(audio_bytes)
        tmp_path = tmp.name

    try:
        model = get_model()
        result = model.transcribe(tmp_path, fp16=False)
        return result["text"].strip()
    finally:
        os.unlink(tmp_path)
