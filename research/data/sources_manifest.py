#!/usr/bin/env python3
"""P4.2: pinned snapshots for the licensed sources proposed in docs/OWN_MODEL_DATA.md.

Each row names one repository snapshot at a pinned tag and commit. The archive is the
GitHub tarball of that commit. `license_expected` is the license read from the snapshot's
own LICENSE files by fetch_sources.py before the row can be recorded. `select` lists the
top-level paths read from that snapshot and the allowed per-file license expressions.
"""
from __future__ import annotations

ALLOWED_LICENSES = (
    "MIT", "BSD-2-Clause", "BSD-3-Clause", "ISC", "0BSD", "Apache-2.0", "PSF-2.0",
    "Unlicense", "CC0-1.0", "project-owned",
)

# id, repo, tag, commit, license_expected, select (top-level prefixes; None = whole tree)
SOURCES = [
    {"id": "CPYTHON-SRC", "repo": "python/cpython", "tag": "v3.15.3",
     "commit": "3c3c05ec04b647b404a16fc93ec6ab8bd2e1e2d3", "license_expected": "PSF-2.0",
     "select": ["Lib/", "Modules/", "Objects/", "Parser/", "Python/", "Include/", "Tools/", "Programs/"]},
    {"id": "GO-SRC", "repo": "golang/go", "tag": "go1.27.5",
     "commit": "f5502b774a978526436e7e00b1ddcdd37467d183", "license_expected": "BSD-3-Clause",
     "select": ["src/"]},
    {"id": "RUST-SRC", "repo": "rust-lang/rust", "tag": "1.101.0",
     "commit": "4fe83d837d4fb63f0c49e9bf5c74ea07cb8ced25", "license_expected": "MIT OR Apache-2.0",
     "select": ["compiler/", "library/"]},
    {"id": "RUST-CARGO-SRC", "repo": "rust-lang/cargo", "tag": "0.102.0",
     "commit": "6b5fa4792519f6f5da5af5cc67d7f00ae8170532", "license_expected": "MIT OR Apache-2.0",
     "select": ["src/"]},
    {"id": "RUST-STDARCH-SRC", "repo": "rust-lang/stdarch", "tag": "0.0.4",
     "commit": "5edacd9877358f18579d264ad9da65e8c69f9e92", "license_expected": "MIT OR Apache-2.0",
     "select": ["coresimd/", "src/", "stdsimd-test/", "stdsimd-verify/"]},
    {"id": "FREEBSD-SRC", "repo": "freebsd/freebsd-src", "tag": "release/15.2.0",
     "commit": "188a89823921121b43c933fdee8060a1775d8dab", "license_expected": "BSD-3-Clause",
     "select": ["sys/", "lib/", "libexec/", "bin/", "sbin/", "usr.bin/", "usr.sbin/"]},
    {"id": "PERMISSIVE-JS-EXPRESS", "repo": "expressjs/express", "tag": "v5.3.0",
     "commit": "cf6722bf89a86905281d9160b6482e08166b5ef0", "license_expected": "MIT",
     "select": None},
    {"id": "PERMISSIVE-JS-AXIOS", "repo": "axios/axios", "tag": "v1.23.0",
     "commit": "18688132587885a6e376057b1cf7daaffdeae9d0", "license_expected": "MIT",
     "select": ["lib/", "index.d.ts", "index.js", "package.json", "README.md"]},
    {"id": "PERMISSIVE-JS-LODASH", "repo": "lodash/lodash", "tag": "4.18.1",
     "commit": "cb0b9b9212521c08e3eafe7c8cb0af1b42b6649e", "license_expected": "MIT",
     "select": None},
    {"id": "PERMISSIVE-JS-PREACT", "repo": "preactjs/preact", "tag": "11.3.0",
     "commit": "961992ede77efea32797e0ed466eca2e5b492773", "license_expected": "MIT",
     "select": ["src/", "compat/", "hooks/", "debug/", "test/"]},
    {"id": "PERMISSIVE-JS-VITE", "repo": "vitejs/vite", "tag": "v8.4.6",
     "commit": "b7d48ab6fa701064221b49f1fb1c4bd653b5af9b", "license_expected": "MIT",
     "select": ["packages/"]},
    {"id": "PERMISSIVE-JS-TYPESCRIPT", "repo": "microsoft/TypeScript", "tag": "v7.1.2",
     "commit": "715a8bf8d11b6ffac48be74167ea8caefa09e7a7", "license_expected": "Apache-2.0",
     "select": ["tsc/internal/", "tsc/cmd/", "packages/", "tools/"]},
]


def archive_name(row: dict) -> str:
    return row["id"].lower() + ".tar.gz"


def archive_url(row: dict) -> str:
    return f"https://codeload.github.com/{row['repo']}/tar.gz/{row['commit']}"
