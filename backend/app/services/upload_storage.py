import re
from pathlib import Path

UPLOAD_DIR = Path(__file__).resolve().parents[2] / "uploads"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

STORED_FILENAME_PATTERN = re.compile(r"^[a-f0-9]{32}(?:\.[a-z0-9]{1,10})?$")
