"""A streaming multipart/form-data body.

Text fields come first, then the file part, read in chunks as the network
takes them, so a 100 MB upload is never held whole (the API reads parts as
they arrive). httpx sends an iterator body with chunked transfer encoding.
"""

from __future__ import annotations

import os
import uuid
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from typing import Any, BinaryIO

CHUNK_SIZE = 1024 * 1024


@dataclass(frozen=True)
class UploadSource:
    """A file to send. open() gives a fresh iterator of bytes; replayable
    says whether it can be called again for a retry."""

    name: str
    open: Callable[[], Iterator[bytes]]
    replayable: bool
    content_type: str = "application/pdf"


def _read_chunks(stream: BinaryIO) -> Iterator[bytes]:
    while True:
        chunk = stream.read(CHUNK_SIZE)
        if not chunk:
            return
        yield chunk


def to_upload_source(file: Any) -> UploadSource:
    """bytes, an os.PathLike path, an open binary file, or an iterator of
    bytes. A str is refused: it is an ID or a URL, not a path."""
    if isinstance(file, UploadSource):
        return file
    if isinstance(file, str):
        raise TypeError("A str file is a file_ ID or a URL. Pass a local file as pathlib.Path or an open binary file.")
    if isinstance(file, (bytes, bytearray, memoryview)):
        data = bytes(file)
        return UploadSource("file.pdf", lambda: iter([data]), True)
    if isinstance(file, os.PathLike):
        path = os.fspath(file)

        def open_path() -> Iterator[bytes]:
            with open(path, "rb") as handle:
                yield from _read_chunks(handle)

        return UploadSource(os.path.basename(path), open_path, True)
    if hasattr(file, "read"):
        seekable = bool(getattr(file, "seekable", lambda: False)())
        start = file.tell() if seekable else 0

        def open_file() -> Iterator[bytes]:
            if seekable:
                file.seek(start)
            yield from _read_chunks(file)

        return UploadSource(os.path.basename(getattr(file, "name", "file.pdf")), open_file, seekable)
    iterator = iter(file)
    return UploadSource("file.pdf", lambda: iterator, False)


def flatten_fields(value: Any, prefix: str = "") -> list[tuple[str, str]]:
    """Bracket-path fields (signer[name]); arrays are indexed; bools and
    numbers become text; None is left out."""
    if value is None:
        return []
    if isinstance(value, dict):
        out: list[tuple[str, str]] = []
        for key, entry in value.items():
            out.extend(flatten_fields(entry, f"{prefix}[{key}]" if prefix else str(key)))
        return out
    if isinstance(value, (list, tuple)):
        out = []
        for index, entry in enumerate(value):
            out.extend(flatten_fields(entry, f"{prefix}[{index}]"))
        return out
    if isinstance(value, bool):
        return [(prefix, "true" if value else "false")]
    return [(prefix, str(value))]


def _quote(text: str) -> str:
    return text.replace("\r", "_").replace("\n", "_").replace('"', "_")


def create_multipart_body(fields: list[tuple[str, str]], source: UploadSource) -> tuple[Iterator[bytes], str]:
    boundary = f"paperful-{uuid.uuid4().hex}"

    def parts() -> Iterator[bytes]:
        for name, text in fields:
            yield (f'--{boundary}\r\nContent-Disposition: form-data; name="{_quote(name)}"\r\n\r\n{text}\r\n').encode()
        yield (
            f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{_quote(source.name)}"\r\n'
            f"Content-Type: {source.content_type}\r\n\r\n"
        ).encode()
        yield from source.open()
        yield f"\r\n--{boundary}--\r\n".encode()

    return parts(), f"multipart/form-data; boundary={boundary}"
