"""Tiny GGUF v3 fixtures for generic GGUF unit tests (no weights, no network)."""

from __future__ import annotations

import hashlib
import struct
from pathlib import Path


def _string(value: str) -> bytes:
    raw = value.encode("utf-8")
    return struct.pack("<Q", len(raw)) + raw


def gguf_bytes(*, architecture: str | None = "qwen2", file_type: int | None = 15,
               context_length: int | None = 32768, block_count: int | None = 28,
               embedding_length: int | None = 3584, head_count: int | None = 28,
               head_count_kv: int | None = 4, key_length: int | None = 128,
               value_length: int | None = 128, projector_type: str | None = None,
               extra: dict[str, tuple[int, object]] | None = None) -> bytes:
    """A metadata-only GGUF v3 file accepted by the bounded preflight reader.

    ``extra`` maps a metadata key to (GGUF type id, raw value bytes).
    """
    pairs: list[tuple[str, int, bytes]] = []
    if architecture is not None:
        pairs.append(("general.architecture", 8, _string(architecture)))
    if file_type is not None:
        pairs.append(("general.file_type", 4, struct.pack("<I", file_type)))
    if architecture:
        for suffix, value in (
            (".context_length", context_length),
            (".block_count", block_count),
            (".embedding_length", embedding_length),
            (".attention.head_count", head_count),
            (".attention.head_count_kv", head_count_kv),
            (".attention.key_length", key_length),
            (".attention.value_length", value_length),
        ):
            if value is not None:
                pairs.append((architecture + suffix, 4, struct.pack("<I", value)))
    if projector_type is not None:
        pairs.append(("clip.projector_type", 8, _string(projector_type)))
    for key, (kind, value) in (extra or {}).items():
        pairs.append((key, kind, value))
    header = b"GGUF" + struct.pack("<IQQ", 3, 0, len(pairs)) + b"".join(
        _string(key) + struct.pack("<I", kind) + value for key, kind, value in pairs
    )
    return header


def write_gguf(path: Path, **kwargs) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(gguf_bytes(**kwargs))
    return path


def sha256_file(path: Path) -> str:
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def catalog_files(tmp: Path, names: list[str], **kwargs) -> list[dict]:
    """Byte-level pins for fake Hugging Face catalog entries."""
    rows = []
    for name in names:
        data = gguf_bytes(**kwargs)
        rows.append({"path": name, "size": len(data), "sha256": hashlib.sha256(data).hexdigest(), "_bytes": data})
    return rows
