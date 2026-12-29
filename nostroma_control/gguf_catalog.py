"""Hugging Face catalog metadata, naming and text-chat hints for generic GGUF models.

This module is the read-only side of the generic GGUF library: repository references,
model groups, pinned files and classification hints. It never downloads model files.
"""

from __future__ import annotations

import ipaddress
import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request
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
            projectors.append({"path": path, "name": name})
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
        return {"status": "unsupported", "reason": "This is a projector (vision) file. Add it with its text model.",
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


# ----------------------------------------------------------------------------------------------------------- catalog requests

class _CatalogRedirects(urllib.request.HTTPRedirectHandler):
    """Keep the Hugging Face token only on the configured origin across redirects."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        new = super().redirect_request(req, fp, code, msg, headers, newurl)
        if new is not None:
            old_origin = _endpoint_origin(req.full_url)
            new_origin = _endpoint_origin(new.full_url)
            if old_origin != new_origin:
                for name in list(new.headers):
                    if name.lower() == "authorization":
                        del new.headers[name]
            parsed = urllib.parse.urlparse(new.full_url)
            if parsed.scheme not in ("http", "https") or (parsed.scheme == "http" and not _is_loopback(parsed.hostname or "")):
                raise GGUFError("Hugging Face redirected to an address that is not secure.", "redirect")
        return new


_OPENER = urllib.request.build_opener(_CatalogRedirects)
_USER_AGENT = "nostroma-gguf/1"
_JSON_LIMIT = 16 << 20


def _card_url(repo: str, endpoint: str) -> str:
    return f"{endpoint}/{repo}"


def _license_of(meta: dict) -> str | None:
    card = meta.get("cardData")
    if isinstance(card, dict):
        value = card.get("license")
        if isinstance(value, str) and value.strip():
            return value.strip()
        if isinstance(value, list) and value and all(isinstance(item, str) for item in value):
            return ", ".join(item.strip() for item in value if item.strip()) or None
    tags = meta.get("tags")
    if isinstance(tags, list):
        for tag in tags:
            if isinstance(tag, str) and tag.lower().startswith("license:"):
                name = tag.split(":", 1)[1].strip()
                if name:
                    return name
    return None


def _tags_of(meta: dict) -> list[str]:
    tags = meta.get("tags")
    out = [tag.strip() for tag in tags if isinstance(tag, str) and tag.strip()] if isinstance(tags, list) else []
    pipeline = meta.get("pipeline_tag")
    if isinstance(pipeline, str) and pipeline.strip() and pipeline.strip() not in out:
        out.append(pipeline.strip())
    return out


def _gated_of(meta: dict) -> bool:
    gated = meta.get("gated")
    return gated is True or (isinstance(gated, str) and gated.lower() not in ("", "false", "none"))


def _number_or_none(value: Any) -> int | None:
    return value if type(value) is int and value >= 0 else None


def _plain_http_error(exc: urllib.error.HTTPError, repo: str, card_url: str, what: str) -> GGUFError:
    if exc.code in (401, 403):
        return GGUFError(
            f"This Hugging Face repository needs access. Open its model card, accept its license, and set HF_TOKEN if it still "
            f"refuses access: {card_url}",
            "gated",
        )
    if exc.code == 404:
        return GGUFError(f"The Hugging Face repository or revision was not found: {repo}.", "not_found")
    if exc.code == 429:
        return GGUFError("Hugging Face is rate-limiting requests. Wait a moment and try again.", "rate_limited")
    return GGUFError(f"Hugging Face answered {exc.code} while {what} for {repo}.", "http")


def _get_json(url: str, *, endpoint: str, token: str | None, repo: str, card_url: str, what: str) -> Any:
    headers = {"User-Agent": _USER_AGENT, "Accept": "application/json", **token_header_for_url(url, token, endpoint)}
    request = urllib.request.Request(url, headers=headers, method="GET")
    try:
        with _OPENER.open(request, timeout=30) as response:
            raw = response.read(_JSON_LIMIT + 1)
    except urllib.error.HTTPError as exc:
        raise _plain_http_error(exc, repo, card_url, what) from None
    except GGUFError:
        raise
    except (urllib.error.URLError, OSError, TimeoutError) as exc:
        reason = getattr(exc, "reason", exc)
        raise GGUFError(f"Hugging Face could not be reached at {endpoint} ({type(reason).__name__}). Check your connection and try again.",
                        "offline") from None
    if len(raw) > _JSON_LIMIT:
        raise GGUFError(f"Hugging Face returned more than {_JSON_LIMIT // (1 << 20)} MB while {what} for {repo}.", "too_large")
    try:
        return json.loads(raw.decode("utf-8-sig"))
    except (UnicodeError, ValueError):
        raise GGUFError(f"Hugging Face returned an invalid answer while {what} for {repo}.", "invalid_response") from None


def _token_from(environ, token: str | None) -> str | None:
    if token is not None:
        value = token
    else:
        value = (_env(environ).get(ENV_HF_TOKEN) or "")
    value = value.strip() if isinstance(value, str) else ""
    return value or None


def _env(environ=None):
    return os.environ if environ is None else environ


def download_url(endpoint: str, repo: str, commit: str, repo_path: str) -> str:
    """The commit-pinned download address for one sanitized repository path."""
    validate_relative_path(repo_path)
    if not isinstance(repo, str) or not _OWNER_REPO.fullmatch(repo):
        raise GGUFError("A download needs a valid Hugging Face repository.", "repo")
    if not isinstance(commit, str) or not _COMMIT_HEX.fullmatch(commit.lower()):
        raise GGUFError("A download needs a pinned commit SHA from Hugging Face.", "pin")
    quoted = "/".join(urllib.parse.quote(segment, safe="") for segment in repo_path.split("/"))
    return f"{endpoint.rstrip('/')}/{repo}/resolve/{commit.lower()}/{quoted}"


def _repo_from_meta(meta: Any, fallback: str) -> str:
    if isinstance(meta, dict):
        value = meta.get("id") or meta.get("modelId")
        if isinstance(value, str) and value:
            try:
                return parse_repo_ref(value)
            except GGUFError:
                pass
    return fallback


def search_repositories(query: str, *, limit: int = 20, endpoint: str | None = None, environ=None,
                        token: str | None = None) -> dict:
    """Search Hugging Face for GGUF repositories. Returns plain metadata, never the token."""
    text = query.strip() if isinstance(query, str) else ""
    if not text or len(text) > 200 or any(ord(c) < 32 for c in text):
        raise GGUFError("Enter a model name or keyword to search Hugging Face.", "query")
    if type(limit) is not int or not 1 <= limit <= 100:
        raise GGUFError("Search limit must be between 1 and 100.", "query")
    ep = endpoint or hf_endpoint(environ)
    token_value = _token_from(environ, token)
    params = urllib.parse.urlencode({"search": text, "filter": "gguf", "limit": limit, "sort": "downloads",
                                     "direction": -1})
    url = f"{ep}/api/models?{params}"
    data = _get_json(url, endpoint=ep, token=token_value, repo=text, card_url=_card_url("", ep).rstrip("/"), what="searching")
    if not isinstance(data, list):
        raise GGUFError("Hugging Face returned an unexpected search answer.", "invalid_response")
    repos = []
    for item in data[:limit]:
        if not isinstance(item, dict):
            continue
        try:
            repo = parse_repo_ref(item.get("id") or item.get("modelId") or "", endpoint=ep)
        except GGUFError:
            continue
        repos.append({
            "repo": repo,
            "url": _card_url(repo, ep),
            "downloads": _number_or_none(item.get("downloads")),
            "likes": _number_or_none(item.get("likes")),
            "license": _license_of(item),
            "tags": _tags_of(item),
            "gated": _gated_of(item),
        })
    return {"query": text, "repos": repos, "count": len(repos)}


def _tree_metadata(entry: Any, endpoint: str, token: str | None, repo: str, card_url: str) -> dict:
    if not isinstance(entry, dict) or entry.get("type") not in (None, "file"):
        return {}
    path = entry.get("path")
    if not isinstance(path, str):
        return {}
    # Only GGUF files matter, but unsafe GGUF paths fail the whole operation.
    if path.lower().endswith(".gguf"):
        validate_relative_path(path)
    lfs = entry.get("lfs") if isinstance(entry.get("lfs"), dict) else {}
    lfs_size = lfs.get("size")
    tree_size = entry.get("size")
    sha = str(lfs.get("oid") or "").lower()
    sha = sha if _SHA256.fullmatch(sha) else None
    if type(lfs_size) is int and lfs_size >= 0:
        size = lfs_size
    elif type(tree_size) is int and tree_size >= 0:
        size = tree_size
    else:
        size = None
    pin_reason = None
    if sha is None:
        pin_reason = "Hugging Face publishes no SHA-256 in LFS metadata for this file, so it cannot be downloaded safely."
    elif size is None or size < 1:
        pin_reason = "Hugging Face publishes no exact size in LFS metadata for this file, so it cannot be downloaded safely."
    return {"path": path, "sha256": sha, "size": size, "pin_valid": pin_reason is None, "pin_reason": pin_reason}


def open_repository(ref: str, *, revision: str = "main", endpoint: str | None = None, environ=None,
                    token: str | None = None) -> dict:
    """Resolve one revision to a commit and return its pinned GGUF groups and projectors."""
    ep = endpoint or hf_endpoint(environ)
    repo = parse_repo_ref(ref, endpoint=ep)
    rev = revision.strip() if isinstance(revision, str) else ""
    if not rev or len(rev) > MAX_REVISION_REF or not _REVISION_SAFE.fullmatch(rev) or ".." in rev:
        raise GGUFError("Enter a revision name such as main, a tag or a commit hash.", "revision")
    token_value = _token_from(environ, token)
    card_url = _card_url(repo, ep)
    info_url = f"{ep}/api/models/{repo}/revision/{urllib.parse.quote(rev, safe='')}"
    info = _get_json(info_url, endpoint=ep, token=token_value, repo=repo, card_url=card_url, what="reading the repository")
    if not isinstance(info, dict):
        raise GGUFError("Hugging Face returned an unexpected repository answer.", "invalid_response")
    commit = str(info.get("sha") or "").lower()
    if not _COMMIT_HEX.fullmatch(commit):
        raise GGUFError(f"Hugging Face did not name the commit for {repo} at revision {rev}.", "invalid_response")
    tree_url = f"{ep}/api/models/{repo}/tree/{commit}?recursive=true&expand=true"
    tree = _get_json(tree_url, endpoint=ep, token=token_value, repo=repo, card_url=card_url, what="reading the file list")
    if not isinstance(tree, list):
        raise GGUFError("Hugging Face returned an unexpected file list.", "invalid_response")
    if len(tree) > MAX_TREE_FILES:
        raise GGUFError("The repository has too many files to inspect safely.", "too_large")
    metadata: dict[str, dict] = {}
    gguf_paths: list[str] = []
    for entry in tree:
        row = _tree_metadata(entry, ep, token_value, repo, card_url)
        if not row:
            continue
        path = row["path"]
        if not path.lower().endswith(".gguf"):
            continue
        metadata[path] = row
        gguf_paths.append(path)
    raw_groups, raw_projectors = group_gguf_files(gguf_paths)
    tags = _tags_of(info)
    groups: list[dict] = []
    for raw in raw_groups:
        files: list[dict] = []
        reasons: list[str] = []
        if raw["problem"]:
            reasons.append(raw["problem"])
        for item in raw["files"]:
            meta = metadata[item["path"]]
            if not meta["pin_valid"] and meta["pin_reason"] and meta["pin_reason"] not in reasons:
                reasons.append(meta["pin_reason"])
            files.append({
                "path": item["path"],
                "name": item["name"],
                "size": meta["size"],
                "sha256": meta["sha256"],
                "shard_index": item["shard_index"],
            })
        complete = bool(raw["complete"] and all(metadata[f["path"]]["pin_valid"] for f in files))
        hinted, hint = file_hint(raw["base"], tags)
        groups.append({
            "group_key": raw["group_key"],
            "dir": raw["dir"],
            "base": raw["base"],
            "quant": raw["quant"],
            "files": files,
            "total_bytes": sum((f["size"] or 0) for f in files),
            "complete": complete,
            "downloadable": complete,
            "missing_shards": raw["missing_shards"],
            "reason": reasons[0] if reasons else None,
            "not_verified_for_text_chat": hinted,
            "hint": hint,
        })
    projectors = []
    for raw in raw_projectors:
        meta = metadata.get(raw["path"], {})
        downloadable = bool(meta.get("pin_valid") and meta.get("sha256") and meta.get("size"))
        projectors.append({"path": raw["path"], "name": raw["name"], "size": meta.get("size"),
                           "sha256": meta.get("sha256"), "downloadable": downloadable,
                           "usable": downloadable,
                           "reason": None if downloadable else (meta.get("pin_reason") or
                                     "Hugging Face publishes no SHA-256 and exact size for this projector file.")})
    return {
        "repo": _repo_from_meta(info, repo),
        "revision": rev,
        "commit": commit,
        "license": _license_of(info),
        "card_url": card_url,
        "endpoint": ep,
        "gated": _gated_of(info),
        "downloads": _number_or_none(info.get("downloads")),
        "likes": _number_or_none(info.get("likes")),
        "tags": tags,
        "groups": groups,
        "projectors": projectors,
    }
