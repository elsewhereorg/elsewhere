import os
import re
import uuid

from django.utils.deconstruct import deconstructible
from rest_framework import serializers


@deconstructible
class RandomUploadPath:
    """upload_to that stores files as <folder>/<random hex><.ext>, discarding the client's filename."""

    def __init__(self, folder):
        self.folder = folder

    def __call__(self, instance, filename):
        extension = os.path.splitext(filename or "")[1].lower()
        if not re.fullmatch(r"\.[a-z0-9]{1,8}", extension):
            extension = ""
        return f"{self.folder}/{uuid.uuid4().hex}{extension}"


def _riff_webp(h):
    return len(h) >= 12 and h[:4] == b"RIFF" and h[8:12] == b"WEBP"


def _isobmff(h):
    return len(h) >= 12 and h[4:8] in {b"ftyp", b"moov", b"mdat", b"wide", b"free", b"skip"}


# content type -> (allowed extensions, magic-byte check)
SIGNATURES = {
    "image/jpeg": ({".jpg", ".jpeg"}, lambda h: h.startswith(b"\xff\xd8\xff")),
    "image/png": ({".png"}, lambda h: h.startswith(b"\x89PNG\r\n\x1a\n")),
    "image/webp": ({".webp"}, _riff_webp),
    "image/gif": ({".gif"}, lambda h: h.startswith((b"GIF87a", b"GIF89a"))),
    "application/pdf": ({".pdf"}, lambda h: h.startswith(b"%PDF")),
    "text/plain": ({".txt"}, lambda h: b"\x00" not in h),
    "video/mp4": ({".mp4"}, _isobmff),
    "video/quicktime": ({".mov"}, _isobmff),
    "video/webm": ({".webm"}, lambda h: h.startswith(b"\x1a\x45\xdf\xa3")),
}


def validate_upload(uploaded, allowed_types, message, field=None):
    """Require declared type, file extension and magic bytes to agree.

    Browsers send the Content-Type, so it alone proves nothing; a file named
    evil.html declared as image/png must not be stored under that name.
    """
    def fail():
        raise serializers.ValidationError({field: message} if field else message)

    content_type = getattr(uploaded, "content_type", "") or ""
    if content_type not in allowed_types or content_type not in SIGNATURES:
        fail()
    extensions, matches = SIGNATURES[content_type]
    if os.path.splitext(uploaded.name or "")[1].lower() not in extensions:
        fail()
    try:
        uploaded.seek(0)
        header = uploaded.read(64)
    except (OSError, ValueError):
        fail()
    finally:
        try:
            uploaded.seek(0)
        except (OSError, ValueError):
            pass
    if not matches(header):
        fail()
    return uploaded
