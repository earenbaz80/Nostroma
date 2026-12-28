"""Hugging Face catalog metadata, naming and text-chat hints for generic GGUF models.

This module is the read-only side of the generic GGUF library: repository references,
model groups, pinned files and classification hints. It never downloads model files.
"""

from __future__ import annotations

import hashlib
import ipaddress
import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Iterable

HF_DEFAULT = "https://huggingface.co"
ENV_HF_ENDPOINT = "HF_ENDPOINT"
ENV_HF_TOKEN = "HF_TOKEN"
MAX_REPO_REF = 200
MAX_REVISION_REF = 200
MAX_TREE_FILES = 20_000

_OWNER_REPO = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,95}/[A-Za-z0-9][A-Za-z0-9._-]{0,143}\Z")
_REVISION_SAFE = re.compile(r"^[A-Za-z0-9._/-]{1,200}\Z")
_COMMIT_HEX = re.compile(r"^[0-9a-f]{40,64}\Z")
_SHA256 = re.compile(r"^[0-9a-f]{64}\Z")
_SPLIT = re.compile(r"^(?P<base>.+)-(?P<index>\d{5})-of-(?P<total>\d{5})\.gguf\Z", re.IGNORECASE)
_QUANT = re.compile(
    r"(?:^|[-_.])(?P<quant>I?Q\d+(?:_[A-Za-z0-9]+)*|BF16|F16|F32|FP16|FP32|FP8|MXFP4|NVFP4)\Z",
    re.IGNORECASE,
)
_NON_CHAT_TAG_WORDS = (
    "sentence-similarity", "feature-extraction", "text-embedding", "embedding", "reranker", "text-ranking",
    "rerank", "text-to-speech", "automatic-speech-recognition", "audio-classification", "audio",
    "vocoder", "speech", "ocr", "image-to-text", "image-to-image", "text-to-image",
)
_NON_CHAT_NAME = re.compile(
    r"(?:^|[-_.])(embed|embedding|rerank|reranker|whisper|audio|speech|tts|vocoder|ocr|bge|e5|gte|"
    r"sentence|vocab|clip)(?:[-_.]|$)",
    re.IGNORECASE,
)
_DEEPSEEK_V41_NAME = re.compile(r"deepseek[-_. ]?v?4\.?1|deepseek41", re.IGNORECASE)

#: Text-chat architectures known to run through llama.cpp's chat server. This is
#: a starting list; Phase 2/3 replace the source of truth with the supported-model
#: list exported by the pinned engine package. Unknown architectures stay
#: "unverified" and are still shown plainly.
SUPPORTED_CHAT_ARCHITECTURES = frozenset({
    "llama", "mistral", "mixtral", "qwen2", "qwen3", "qwen3moe", "qwen2moe", "gemma", "gemma2", "gemma3",
    "gemma3n", "phi2", "phi3", "phimoe", "starcoder2", "deepseek", "deepseek2", "gpt2", "gptj", "gptneox",
    "bloom", "falcon", "mpt", "baichuan", "internlm2", "command-r", "cohere2", "olmo", "olmo2", "glm4",
    "chatglm", "stablelm", "granite", "minicpm", "minicpm3", "mamba", "mamba2", "jamba", "exaone", "exaone4",
    "arctic", "hunyuan", "ernie4", "lfm2",
})
NON_CHAT_ARCHITECTURES = frozenset({
    "clip", "bert", "nomic-bert", "bge", "whisper", "wav2vec2", "t5encoder", "t5", "qwen2audio", "llava",
    "mllama", "qwen2vl", "qwen25vl", "minicpmv", "internvl", "musicgen", "sam", "yolo",
})
DEEPSEEK_V41_ARCH = "deepseek41"
DEEPSEEK_V41_REASON = (
    "DeepSeek-V4.1 models use their own nostroma-dsv41 engine and cannot be added as generic GGUF models."
)


class GGUFError(RuntimeError):
    """A generic GGUF operation was refused or failed. The message is for the person."""

    def __init__(self, message: str, code: str = "invalid", *, exit_code: int = 5):
        super().__init__(message)
        self.code = code
        self.exit_code = exit_code


def _is_loopback(host: str) -> bool:
    if host.lower() == "localhost":
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def hf_endpoint(environ=None) -> str:
    """The one configured Hugging Face endpoint: https, or loopback http for tests."""
    env = os.environ if environ is None else environ
    raw = (env.get(ENV_HF_ENDPOINT) or "").strip().rstrip("/") or HF_DEFAULT
    parsed = urllib.parse.urlparse(raw)
    if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username or parsed.password \
            or parsed.query or parsed.fragment:
        raise GGUFError("HF_ENDPOINT must be a plain Hugging Face address, like https://huggingface.co.", "endpoint")
    if parsed.scheme == "http" and not _is_loopback(parsed.hostname):
        raise GGUFError("HF_ENDPOINT must use https (only a loopback test server may use http).", "endpoint")
    return f"{parsed.scheme}://{parsed.netloc}"


def _endpoint_origin(endpoint: str) -> tuple[str, str, int | None]:
    parsed = urllib.parse.urlparse(endpoint)
    port = parsed.port
    if port is None:
        port = 443 if parsed.scheme == "https" else 80
    return parsed.scheme.lower(), (parsed.hostname or "").lower(), port


def _same_origin(a: str, b: str) -> bool:
    try:
        return _endpoint_origin(a) == _endpoint_origin(b)
    except ValueError:
        return False


def parse_repo_ref(ref: str, *, endpoint: str | None = None) -> str:
    """Normalize ``owner/repo`` or a Hugging Face repository URL to ``owner/repo``."""
    if not isinstance(ref, str):
        raise GGUFError("Enter a Hugging Face repository as owner/repo or paste its page address.", "repo")
    text = ref.strip()
    if not text or len(text) > 400 or any(ord(c) < 32 for c in text):
        raise GGUFError("Enter a Hugging Face repository as owner/repo or paste its page address.", "repo")
    if "://" in text:
        parsed = urllib.parse.urlparse(text)
        host = (parsed.hostname or "").lower()
        allowed_hosts = {"huggingface.co", "www.huggingface.co"}
        if endpoint:
            ep = urllib.parse.urlparse(endpoint)
            if host == (ep.hostname or "").lower():
                allowed_hosts.add(host)
        if parsed.scheme not in ("https", "http") or host not in allowed_hosts or parsed.username or parsed.password \
                or parsed.query or parsed.fragment:
            raise GGUFError("Paste a Hugging Face repository address, like https://huggingface.co/owner/repo.", "repo")
        if parsed.scheme == "http" and host not in ("huggingface.co", "www.huggingface.co") \
                and not _is_loopback(host):
            raise GGUFError("Paste a Hugging Face repository address that uses https.", "repo")
        parts = [p for p in parsed.path.split("/") if p]
        if len(parts) != 2:
            raise GGUFError("Paste a Hugging Face repository address, like https://huggingface.co/owner/repo.", "repo")
        repo = "/".join(parts)
    else:
        repo = text.rstrip("/")
    if not _OWNER_REPO.fullmatch(repo) or any(part in (".", "..") for part in repo.split("/")):
        raise GGUFError("Enter a Hugging Face repository as owner/repo, with letters, digits, dots, dashes or underscores.", "repo")
    return repo


def validate_relative_path(path: Any) -> str:
    """A plain repository-relative POSIX path; refuses traversal and absolute paths."""
    if not isinstance(path, str) or not path or len(path) > 2048 or "\0" in path or "\\" in path:
        raise GGUFError("The repository lists an unsafe file path.", "unsafe_path")
    if path.startswith("/") or re.match(r"^[A-Za-z]:", path):
        raise GGUFError("The repository lists an absolute file path, so nothing was downloaded.", "unsafe_path")
    parts = path.split("/")
    if any(part in ("", ".", "..") for part in parts):
        raise GGUFError("The repository lists a file path that leaves its own folder, so nothing was downloaded.", "unsafe_path")
    return path


def split_model_filename(filename: str) -> tuple[str | None, int | None, int | None]:
    """``(base_stem, shard_index, shard_total)`` for a GGUF filename, split suffix removed."""
    if not isinstance(filename, str) or not filename.lower().endswith(".gguf"):
        return None, None, None
    name = filename.rsplit("/", 1)[-1]
    match = _SPLIT.match(name)
    if match:
        return match.group("base"), int(match.group("index")), int(match.group("total"))
    return name[:-5], None, None


def is_projector_name(filename: str) -> bool:
    return str(filename).rsplit("/", 1)[-1].lower().startswith("mmproj")


def quant_label(base_stem: str) -> str:
    match = _QUANT.search(base_stem or "")
    return match.group("quant").upper() if match else ""


def group_gguf_files(paths: Iterable[str]) -> tuple[list[dict], list[dict]]:
    """Group repo-relative GGUF files into model groups and separate projector files.

    The key is the directory and the base name after removing ``.gguf`` and a
    ``-NNNNN-of-NNNNN`` split suffix. An incomplete or mixed split set stays in
    the list with ``complete`` false and a plain reason, never downloadable.
    """
    projectors: list[dict] = []
    buckets: dict[tuple[str, str], list[dict]] = {}
    for raw in paths:
        path = validate_relative_path(raw)
        if not path.lower().endswith(".gguf"):
            continue
        directory, _, name = path.rpartition("/")
        if is_projector_name(name):
            projectors.append({"path": path, "name": name, "usable": False,
                               "reason": "Projector files are not usable in this version."})
            continue
        base, index, total = split_model_filename(name)
        if base is None:
            continue
        row = {"path": path, "name": name, "shard_index": index, "shard_total": total}
        buckets.setdefault((directory, base), []).append(row)
    groups: list[dict] = []
    for (directory, base), entries in sorted(buckets.items(), key=lambda item: (item[0][0], item[0][1])):
        sharded = any(entry["shard_index"] is not None for entry in entries)
        mixed = sharded and any(entry["shard_index"] is None for entry in entries)
        complete = False
        missing: list[str] = []
        problem: str | None = None
        if mixed:
            problem = "The repository mixes split and single files for the same model."
        elif sharded:
            totals = {entry["shard_total"] for entry in entries}
            indexes = [entry["shard_index"] for entry in entries]
            if None in totals or len(totals) != 1:
                problem = "The split set names more than one shard total."
            else:
                total = next(iter(totals))
                if total is None or total < 2:
                    problem = "The split set has an invalid shard total."
                elif any(i is None or i < 1 or i > total for i in indexes) or len(set(indexes)) != len(indexes):
                    problem = "The split set has an invalid or repeated shard number."
                else:
                    have = set(indexes)
                    missing = [f"{base}-{i:05d}-of-{total:05d}.gguf" for i in range(1, total + 1) if i not in have]
                    complete = not missing
                    if missing:
                        problem = "The split set is incomplete: " + ", ".join(missing) + " missing."
        else:
            if len(entries) != 1:
                problem = "The model group has more than one single-file model."
            else:
                complete = True
        entries.sort(key=lambda entry: (entry["shard_index"] is None, entry["shard_index"] or 0, entry["name"]))
        group_key = f"{directory}/{base}" if directory else base
        groups.append({
            "group_key": group_key,
            "dir": directory,
            "base": base,
            "name": base,
            "quant": quant_label(base),
            "files": entries,
            "complete": complete,
            "missing_shards": missing,
            "problem": problem,
        })
    return groups, projectors


def file_hint(base_stem: str, tags: Iterable[str] = ()) -> tuple[bool, str | None]:
    """Pre-download text-chat hint from repository tags and file names only."""
    lowered_tags = {str(tag).lower() for tag in tags}
    for word in _NON_CHAT_TAG_WORDS:
        if any(word in tag for tag in lowered_tags):
            return True, f"Tagged as {word}; this may not be a text-chat model."
    if _NON_CHAT_NAME.search(base_stem or ""):
        return True, "The file name looks like an embedding, reranker or audio model; this may not be a text-chat model."
    if _DEEPSEEK_V41_NAME.search(base_stem or ""):
        return True, DEEPSEEK_V41_REASON
    return False, None


def classify_metadata(*, architecture: str | None, projector_type: str | None = None,
                      filename: str = "", repo: str = "", tags: Iterable[str] = ()) -> dict:
    """Post-download classification from the GGUF header and name hints."""
    arch = (architecture or "").strip().lower()
    if arch == DEEPSEEK_V41_ARCH or _DEEPSEEK_V41_NAME.search(filename or "") or _DEEPSEEK_V41_NAME.search(repo or ""):
        return {"status": "unsupported", "reason": DEEPSEEK_V41_REASON, "loadable": False}
    if projector_type or arch == "clip" or is_projector_name(filename or ""):
        return {"status": "unsupported", "reason": "This is a projector (vision) file. Projectors are not usable in this version.",
                "loadable": False}
    if not arch:
        return {"status": "unverified", "reason": "Nostroma could not read the model architecture; this file is not verified for text chat.",
                "loadable": True}
    if arch in NON_CHAT_ARCHITECTURES:
        return {"status": "unsupported", "reason": f"This is not a text-chat model (architecture: {arch}).", "loadable": False}
    if arch in SUPPORTED_CHAT_ARCHITECTURES:
        return {"status": "usable", "reason": None, "loadable": True}
    return {"status": "unverified",
            "reason": f"This model architecture ({arch}) is not in the verified text-chat list; it may still load.",
            "loadable": True}


def token_header_for_url(url: str, token: str | None, endpoint: str) -> dict[str, str]:
    """Authorization header only for the configured Hugging Face endpoint origin."""
    if not token:
        return {}
    if _same_origin(url, endpoint):
        return {"Authorization": f"Bearer {token}"}
    return {}
