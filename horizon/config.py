"""Loads the constitution, the asset list and the macro list."""
from __future__ import annotations

import hashlib
import pathlib
import re

import pandas as pd
import yaml

ROOT = pathlib.Path(__file__).resolve().parent.parent
CONFIG = ROOT / "config"
CLASSES = ("index", "sector", "equity", "bond", "metal", "commodity", "fx", "crypto")
SYMBOL_RE = re.compile(r"^[A-Z0-9][A-Z0-9.\-]{0,14}(=[XF])?$|^\^[A-Z0-9]{1,10}$")


def load_constitution(path=None) -> dict:
    raw = (path or CONFIG / "constitution.yaml").read_bytes()
    c = yaml.safe_load(raw)
    c["fingerprint"] = hashlib.sha256(raw).hexdigest()[:12]
    return c


def load_assets(path=None) -> pd.DataFrame:
    rows = yaml.safe_load((path or CONFIG / "assets.yaml").read_text(encoding="utf-8"))["assets"]
    df = pd.DataFrame(rows).set_index("symbol")
    if df.index.duplicated().any():
        raise ValueError(f"duplicate symbols: {list(df.index[df.index.duplicated()])}")
    bad = set(df["class"]) - set(CLASSES)
    if bad:
        raise ValueError(f"unknown asset class: {bad}")
    for col, default in (("watch", False), ("invert", False), ("managed", False), ("leverage", 1)):
        df[col] = df[col].fillna(default) if col in df else default
    df = df.astype({"watch": bool, "invert": bool, "managed": bool})
    for col in ("cot", "wiki", "chain", "cg", "group", "parent"):
        df[col] = df[col].where(df[col].notna(), None) if col in df else None
    for col in ("target", "target2"):
        df[col] = pd.to_numeric(df[col], errors="coerce") if col in df else float("nan")
    return df


def load_extras(path=None) -> list[dict]:
    """Assets that are displayed but cannot be scored."""
    return yaml.safe_load((path or CONFIG / "assets.yaml").read_text(encoding="utf-8")).get("extras") or []


def load_macro(path=None) -> dict:
    return yaml.safe_load((path or CONFIG / "macro.yaml").read_text())["fred"]
