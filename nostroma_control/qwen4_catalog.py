"""Qwen4-35B-A3B: every Unsloth quantization, built into the catalog (nostroma_control/qwen4_catalog.py).

The signed feed carries the q4_lite engine and first listed Qwen4 with one size. The app and the Terminal read the same
setup.py tables as every other model, so the other Unsloth sizes are registered here as a built-in family on the model's
own shape (`q4_lite`). Every file is pinned to the repository revision and its exact SHA-256, as in
packaging/qwen4-35b-a3b.entry.json (the release feed's entry).

The catalog keys are `qwen4-<quant>` so the run config tag stays `qwen4-<quant>` (the tag of an already prepared Qwen4
pack on this computer) and no size name clashes with Qwen3.8-Flash-Next's size table.

Rebuild this table with the pinned revision's Hugging Face tree (`X-Linked-ETag` is the LFS SHA-256); BF16, MTP and the
picture projector are not offered as size choices.
"""
from __future__ import annotations

FAMILY = "qwen4-35b-a3b"
TITLE = "Qwen4 35B A3B"
REPO = "unsloth/Qwen4-35B-A3B-GGUF"
REVISION = "3260a77d6f04ad2a5b227b1915b6a1d148140fad"

QUANTS = {
    'Q8_0': {"about": "8-bit; 60.0 GB download. RAM is the intake estimate, not a measurement.", "download_gb": 60.0, "ram_gb": 84, "arena_gb": 32.0, "files": [["Qwen4-35B-A3B-Q8_0-00001-of-00002.gguf", 38232743776, "6c05843b3969dfe5cddd363859390cbd3c945442feee71928c03a15ac539ba04"], ["Qwen4-35B-A3B-Q8_0-00002-of-00002.gguf", 21760487616, "537fac733dd303202d4d13e517fd27eb0726b4e6452a45ae6540fa5db067ba0e"]]},
    'UD-IQ1_M': {"about": "1-bit; 22.3 GB download. RAM is the intake estimate, not a measurement.", "download_gb": 22.3, "ram_gb": 31, "arena_gb": 12.3, "files": [["Qwen4-35B-A3B-UD-IQ1_M-00001-of-00002.gguf", 10825818208, "0853d8fb30bf39283ae641ace1a882db3525618c7a3e08c0dd56c9d4655810fe"], ["Qwen4-35B-A3B-UD-IQ1_M-00002-of-00002.gguf", 11520258240, "419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4"]]},
    'UD-IQ1_S': {"about": "1-bit; 21.3 GB download. RAM is the intake estimate, not a measurement.", "download_gb": 21.3, "ram_gb": 30, "arena_gb": 11.7, "files": [["Qwen4-35B-A3B-UD-IQ1_S-00001-of-00002.gguf", 9752076384, "4356054864a5999aabbf931e13198f0c05bc3e9a65f95ab625caa412a2ce25ee"], ["Qwen4-35B-A3B-UD-IQ1_S-00002-of-00002.gguf", 11520258240, "419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4"]]},
    'UD-IQ2_M': {"about": "2-bit; 26.6 GB download. RAM is the intake estimate, not a measurement.", "download_gb": 26.6, "ram_gb": 37, "arena_gb": 14.6, "files": [["Qwen4-35B-A3B-UD-IQ2_M-00001-of-00002.gguf", 15092736096, "8d1e8959bfc6d8311ddb67caf71b3334fccff0d74550abccf89b92babd1327cd"], ["Qwen4-35B-A3B-UD-IQ2_M-00002-of-00002.gguf", 11520258240, "419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4"]]},
    'UD-IQ2_S': {"about": "2-bit; 25.5 GB download. RAM is the intake estimate, not a measurement.", "download_gb": 25.5, "ram_gb": 36, "arena_gb": 14.0, "files": [["Qwen4-35B-A3B-UD-IQ2_S-00001-of-00002.gguf", 14020075616, "b3564a9210e118b22a3062d741ab28a8e1038f6a94ae9b8e0ae3217cb368f8c4"], ["Qwen4-35B-A3B-UD-IQ2_S-00002-of-00002.gguf", 11520258240, "419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4"]]},
    'UD-IQ2_XS': {"about": "2-bit; 24.5 GB download. RAM is the intake estimate, not a measurement.", "download_gb": 24.5, "ram_gb": 34, "arena_gb": 13.5, "files": [["Qwen4-35B-A3B-UD-IQ2_XS-00001-of-00002.gguf", 12954108000, "790e2aa968be66f52fd0a0c0d34d41f7f4c1695e63bdb6e72212027076a2b155"], ["Qwen4-35B-A3B-UD-IQ2_XS-00002-of-00002.gguf", 11520258240, "419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4"]]},
    'UD-IQ2_XXS': {"about": "2-bit; 23.4 GB download. RAM is the intake estimate, not a measurement.", "download_gb": 23.4, "ram_gb": 33, "arena_gb": 12.9, "files": [["Qwen4-35B-A3B-UD-IQ2_XXS-00001-of-00002.gguf", 11876524128, "a3279790ac5ed52479275f9d7877f473f98261620541184d51a46d4414e2cc3b"], ["Qwen4-35B-A3B-UD-IQ2_XXS-00002-of-00002.gguf", 11520258240, "419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4"]]},
    'UD-IQ3_S': {"about": "3-bit; 29.8 GB download. RAM is the intake estimate, not a measurement.", "download_gb": 29.8, "ram_gb": 42, "arena_gb": 16.4, "files": [["Qwen4-35B-A3B-UD-IQ3_S-00001-of-00002.gguf", 18288935008, "f90fbe8b2910dab37fb5302320f68282c760370834011f3b914f07641f02380b"], ["Qwen4-35B-A3B-UD-IQ3_S-00002-of-00002.gguf", 11520258240, "419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4"]]},
    'UD-IQ3_XXS': {"about": "3-bit; 28.7 GB download. RAM is the intake estimate, not a measurement.", "download_gb": 28.7, "ram_gb": 40, "arena_gb": 15.8, "files": [["Qwen4-35B-A3B-UD-IQ3_XXS-00001-of-00002.gguf", 17214963808, "baf836c679dd4613b4a91948a70e9aa7ca7ce4f5195083f9e46b60b6c0cd9f30"], ["Qwen4-35B-A3B-UD-IQ3_XXS-00002-of-00002.gguf", 11520258240, "419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4"]]},
    'UD-IQ4_NL': {"about": "4-bit; 33.1 GB download. RAM is the intake estimate, not a measurement.", "download_gb": 33.1, "ram_gb": 46, "arena_gb": 18.2, "files": [["Qwen4-35B-A3B-UD-IQ4_NL-00001-of-00002.gguf", 21581766752, "4bf992f33edca0846495fd2ca4cf2ebd1bebca039447bebeb0d990d816b6d119"], ["Qwen4-35B-A3B-UD-IQ4_NL-00002-of-00002.gguf", 11520258240, "419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4"]]},
    'UD-IQ4_XS': {"about": "4-bit; 32.0 GB download. RAM is the intake estimate, not a measurement.", "download_gb": 32.0, "ram_gb": 45, "arena_gb": 17.6, "files": [["Qwen4-35B-A3B-UD-IQ4_XS-00001-of-00002.gguf", 20516282464, "9ac1d6d207656af457571f7acd06896f0af1a71c40cd14ea1c99d2c1d2bd1832"], ["Qwen4-35B-A3B-UD-IQ4_XS-00002-of-00002.gguf", 11520258240, "419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4"]]},
    'UD-Q2_K_XL': {"about": "2-bit; 27.7 GB download. RAM is the intake estimate, not a measurement.", "download_gb": 27.7, "ram_gb": 39, "arena_gb": 15.2, "files": [["Qwen4-35B-A3B-UD-Q2_K_XL-00001-of-00002.gguf", 16161538144, "f24fad17c2c44302e95b501338790ab60b71da283e91460c4222a420cf01d406"], ["Qwen4-35B-A3B-UD-Q2_K_XL-00002-of-00002.gguf", 11520258240, "419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4"]]},
    'UD-Q3_K_XL': {"about": "3-bit; 30.9 GB download. RAM is the intake estimate, not a measurement.", "download_gb": 30.9, "ram_gb": 43, "arena_gb": 17.0, "files": [["Qwen4-35B-A3B-UD-Q3_K_XL-00001-of-00002.gguf", 19360743520, "8f74f0d5a9dda914c5dc2046249002d529cdbb84155559514921779d68b61810"], ["Qwen4-35B-A3B-UD-Q3_K_XL-00002-of-00002.gguf", 11520258240, "419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4"]]},
    'UD-Q4_K_M': {"about": "4-bit; 35.2 GB download. RAM is the intake estimate, not a measurement.", "download_gb": 35.2, "ram_gb": 49, "arena_gb": 19.4, "files": [["Qwen4-35B-A3B-UD-Q4_K_M-00001-of-00002.gguf", 23664328800, "d37d19099ff3c2eebc58c0bea9e0919fb4a1a4697d61e6081660762489b5f433"], ["Qwen4-35B-A3B-UD-Q4_K_M-00002-of-00002.gguf", 11520258240, "419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4"]]},
    'UD-Q4_K_S': {"about": "4-bit; 34.2 GB download. RAM is the intake estimate, not a measurement.", "download_gb": 34.2, "ram_gb": 48, "arena_gb": 18.8, "files": [["Qwen4-35B-A3B-UD-Q4_K_S-00001-of-00002.gguf", 22655508576, "abc32169ddeeec56f2a246a9372d2456ffe03073b5ef0fd901a9f38fe77f3080"], ["Qwen4-35B-A3B-UD-Q4_K_S-00002-of-00002.gguf", 11520258240, "419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4"]]},
    'UD-Q4_K_XL': {"about": "4-bit; 36.2 GB download. RAM is the intake estimate, not a measurement.", "download_gb": 36.2, "ram_gb": 51, "arena_gb": 20.0, "files": [["Qwen4-35B-A3B-UD-Q4_K_XL-00001-of-00002.gguf", 24719106144, "df7f699db92f4950ec820c89925eb40d912ea6a4c3f0388610b37ffe8a9421e6"], ["Qwen4-35B-A3B-UD-Q4_K_XL-00002-of-00002.gguf", 11520258240, "419b93856e79a6f2338160d98d3b6b75042c57786af92c3010405b7b808dc4b4"]]},
    'UD-Q5_K_M': {"about": "5-bit; 42.4 GB download. RAM is the intake estimate, not a measurement.", "download_gb": 42.4, "ram_gb": 59, "arena_gb": 23.3, "files": [["Qwen4-35B-A3B-UD-Q5_K_M-00001-of-00002.gguf", 27017822816, "c771c1adb2327a9948a272853e727b2e416a2e8f05b1f2dd4dfc73a9cb05db5d"], ["Qwen4-35B-A3B-UD-Q5_K_M-00002-of-00002.gguf", 15360344256, "936673997e4764f046df6db5b59875c26b2b7cd0dfeb4e369458b02bb9c2f25e"]]},
    'UD-Q5_K_S': {"about": "5-bit; 41.3 GB download. RAM is the intake estimate, not a measurement.", "download_gb": 41.3, "ram_gb": 58, "arena_gb": 22.7, "files": [["Qwen4-35B-A3B-UD-Q5_K_S-00001-of-00002.gguf", 25898205792, "e65c5fe755ffb60147fd533a185d310a0a25d09237537dd8081a0d8595401f46"], ["Qwen4-35B-A3B-UD-Q5_K_S-00002-of-00002.gguf", 15360344256, "936673997e4764f046df6db5b59875c26b2b7cd0dfeb4e369458b02bb9c2f25e"]]},
    'UD-Q5_K_XL': {"about": "5-bit; 43.2 GB download. RAM is the intake estimate, not a measurement.", "download_gb": 43.2, "ram_gb": 60, "arena_gb": 23.8, "files": [["Qwen4-35B-A3B-UD-Q5_K_XL-00001-of-00002.gguf", 27838636640, "22db74d363c3e30d1c5d6aee2a73cecbf845cb4d072119bafe2b942cd26639a3"], ["Qwen4-35B-A3B-UD-Q5_K_XL-00002-of-00002.gguf", 15360344256, "936673997e4764f046df6db5b59875c26b2b7cd0dfeb4e369458b02bb9c2f25e"]]},
    'UD-Q6_K': {"about": "6-bit; 50.9 GB download. RAM is the intake estimate, not a measurement.", "download_gb": 50.9, "ram_gb": 71, "arena_gb": 28.0, "files": [["Qwen4-35B-A3B-UD-Q6_K-00001-of-00002.gguf", 29186981984, "7a514ffeccea084e8e3713aac9b63f0df1d14c39b2aa806b845ae2645d4d550a"], ["Qwen4-35B-A3B-UD-Q6_K-00002-of-00002.gguf", 21760487616, "537fac733dd303202d4d13e517fd27eb0726b4e6452a45ae6540fa5db067ba0e"]]},
    'UD-Q6_K_XL': {"about": "6-bit; 52.2 GB download. RAM is the intake estimate, not a measurement.", "download_gb": 52.2, "ram_gb": 73, "arena_gb": 28.7, "files": [["Qwen4-35B-A3B-UD-Q6_K_XL-00001-of-00002.gguf", 30450999392, "106ea147064cf7844dd3c078c294542cdf71280bb71cd9fed33a3cfebbf41f33"], ["Qwen4-35B-A3B-UD-Q6_K_XL-00002-of-00002.gguf", 21760487616, "537fac733dd303202d4d13e517fd27eb0726b4e6452a45ae6540fa5db067ba0e"]]},
    'UD-Q8_K_XL': {"about": "8-bit; 62.3 GB download. RAM is the intake estimate, not a measurement.", "download_gb": 62.3, "ram_gb": 87, "arena_gb": 34.3, "files": [["Qwen4-35B-A3B-UD-Q8_K_XL-00001-of-00002.gguf", 40530169952, "30782cc438e6bf541166a1794252426276413fcb038ad1acd742ebc543011ee8"], ["Qwen4-35B-A3B-UD-Q8_K_XL-00002-of-00002.gguf", 21760487616, "537fac733dd303202d4d13e517fd27eb0726b4e6452a45ae6540fa5db067ba0e"]]},
}


class _HfTable:
    """setup's `hf` value: the repository folder of one quantization (`{q}`), with the mirror read at call time."""
    def __init__(self, endpoint, repo=REPO, revision=REVISION):
        self.endpoint, self.repo, self.revision = endpoint, repo, revision

    def format(self, *args, **kw):
        return f"{self.endpoint()}/{self.repo}/resolve/{self.revision}/{kw['q']}/"

    def __repr__(self):
        return f"{self.endpoint()}/{self.repo}/resolve/{self.revision}/"

    __str__ = __repr__


def register(setup) -> None:
    """Add the built-in Qwen4 family and its sizes to setup's tables (idempotent; never replaces an existing entry).

    `setup` is setup.py's module or its globals dict (the script runs with a dict)."""
    def get(name):
        return setup[name] if isinstance(setup, dict) else getattr(setup, name)
    families, models = get("FAMILIES"), get("MODELS")
    if FAMILY in families:
        return
    fam_pins = {}
    for info in QUANTS.values():
        for name, size, sha256 in info["files"]:
            fam_pins[name] = (size, sha256)
    get("HF_REVISIONS").setdefault(REPO, REVISION)
    get("REV_PINS").setdefault((REPO, REVISION), {}).update(fam_pins)
    get("REPO_PINS").setdefault(REPO, {}).update(fam_pins)
    families[FAMILY] = {
        "title": TITLE,
        "by": "Unsloth",
        "about": "A 35B model with 3B active parameters. It runs on its own q4_lite engine, text only, with no draft layer and up to 128K context.",
        "hf": _HfTable(get("hf_endpoint")),
        "file": "Qwen4-35B-A3B-{q}-0000{i}-of-00002.gguf",
        "shards": 2,
        "tag": "",
        "name": "qwen4",
        "arch": "qwen4exp",
        "vision": False,
        "pack_args": ["--compat-bf16"],
        "sha256": fam_pins,
        "license": "Apache-2.0: https://huggingface.co/Qwen/Qwen4-35B-A3B",
        "feed": True,
        "drafter": "none",
        "shape": "q4_lite",
    }
    for quant, info in QUANTS.items():
        models[f"qwen4-{quant}"] = {
            "about": info["about"],
            "download_gb": info["download_gb"],
            "ram_gb": info["ram_gb"],
            "arena_gb": info["arena_gb"],
            "families": (FAMILY,),
            "shards": 2,
            "quant": quant,
            "vision": False,
            "budget": True,
        }
