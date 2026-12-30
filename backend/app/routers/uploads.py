import mimetypes
import re
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from fastapi.responses import FileResponse
from pydantic import BaseModel

from app.dependencies import get_current_user
from app.models.user import User

router = APIRouter(prefix="/api/uploads", tags=["Uploads"])

UPLOAD_DIR = Path(__file__).resolve().parents[2] / "uploads"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

MAX_UPLOAD_BYTES = 10 * 1024 * 1024  # 10 MB

SAFE_IMAGE_MIME_TYPES = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/gif": ".gif",
}

ALLOWED_FILE_MIME_TYPES = {
    "application/pdf": ".pdf",
    "text/plain": ".txt",
    "text/csv": ".csv",
    "application/json": ".json",
    "application/zip": ".zip",
    "application/x-zip-compressed": ".zip",
    "application/msword": ".doc",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
    "application/vnd.ms-excel": ".xls",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
    "application/vnd.ms-powerpoint": ".ppt",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
    "audio/mpeg": ".mp3",
    "audio/wav": ".wav",
    "audio/ogg": ".ogg",
    "video/mp4": ".mp4",
    "video/webm": ".webm",
}

STORED_FILENAME_PATTERN = re.compile(r"^[a-f0-9]{32}(?:\.[a-z0-9]{1,10})?$")


class UploadResponse(BaseModel):
    """Metadata returned after a successful file upload."""

    attachment_url: str
    attachment_name: str
    attachment_mime_type: str
    attachment_size: int
    message_type: str


def _sanitize_display_name(raw_name: str | None) -> str:
    base = Path(raw_name or "attachment").name.strip()
    cleaned = re.sub(r"[\x00-\x1f\x7f]+", "", base)
    return (cleaned or "attachment")[:255]


@router.post("", response_model=UploadResponse, status_code=status.HTTP_201_CREATED)
async def upload_attachment(
    file: UploadFile = File(...),
    _: User = Depends(get_current_user),
) -> UploadResponse:
    """Validate, store, and return metadata for an uploaded chat image or file."""
    content_type = (file.content_type or "application/octet-stream").split(";")[0].strip().lower()
    display_name = _sanitize_display_name(file.filename)

    if content_type in SAFE_IMAGE_MIME_TYPES:
        message_type = "image"
        ext = SAFE_IMAGE_MIME_TYPES[content_type]
    elif content_type in ALLOWED_FILE_MIME_TYPES:
        message_type = "file"
        ext = ALLOWED_FILE_MIME_TYPES[content_type]
    else:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=(
                "Unsupported file type. Allowed: JPG, PNG, WebP, GIF, PDF, TXT, CSV, JSON, "
                "ZIP, Office documents, MP3/WAV/OGG, and MP4/WebM."
            ),
        )

    total_bytes = 0
    chunks: list[bytes] = []
    while True:
        chunk = await file.read(1024 * 1024)
        if not chunk:
            break
        total_bytes += len(chunk)
        if total_bytes > MAX_UPLOAD_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail="File exceeds the 10 MB maximum upload size.",
            )
        chunks.append(chunk)

    if total_bytes == 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file is empty.",
        )

    stored_name = f"{uuid.uuid4().hex}{ext}"
    dest_path = UPLOAD_DIR / stored_name
    dest_path.write_bytes(b"".join(chunks))

    return UploadResponse(
        attachment_url=f"/api/uploads/{stored_name}",
        attachment_name=display_name,
        attachment_mime_type=content_type,
        attachment_size=total_bytes,
        message_type=message_type,
    )


@router.get("/{stored_name}")
def download_attachment(stored_name: str) -> FileResponse:
    """Serve a stored attachment with safe Content-Disposition and nosniff headers."""
    if not STORED_FILENAME_PATTERN.match(stored_name):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Attachment not found.")

    target = (UPLOAD_DIR / stored_name).resolve()
    if target.parent != UPLOAD_DIR.resolve() or not target.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Attachment not found.")

    guessed_mime, _ = mimetypes.guess_type(target.name)
    mime_type = guessed_mime or "application/octet-stream"
    is_safe_inline = mime_type in SAFE_IMAGE_MIME_TYPES
    disposition = "inline" if is_safe_inline else f'attachment; filename="{target.name}"'

    return FileResponse(
        path=target,
        media_type=mime_type,
        headers={
            "X-Content-Type-Options": "nosniff",
            "Content-Disposition": disposition,
            "Cache-Control": "public, max-age=31536000, immutable",
        },
    )
