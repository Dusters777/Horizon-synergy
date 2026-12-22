"""The track record that cannot be edited afterwards.

Every run writes down its calls before the outcome is known. The file is committed to git, so each call carries
a public timestamp. Nothing is ever deleted, including the embarrassing ones.
"""
from __future__ import annotations

import pathlib

import numpy as np
import pandas as pd

COLS = ["date", "symbol", "call", "score", "trend", "price", "engine"]


def path(root) -> pathlib.Path:
    return pathlib.Path(root) / "ledger" / "calls.csv"


def read(root) -> pd.DataFrame:
    p = path(root)
    return pd.read_csv(p, parse_dates=["date"]) if p.exists() else pd.DataFrame(columns=COLS)


def append(root, rows: pd.DataFrame) -> int:
    """Add today's calls. A date already written is never overwritten."""
    old = read(root)
    rows = rows[COLS].copy()
    if len(old):
        seen = set(zip(old.date.dt.strftime("%Y-%m-%d"), old.symbol))
        rows = rows[[(d, s) not in seen for d, s in zip(rows.date, rows.symbol)]]
    if len(rows):
        p = path(root)
        p.parent.mkdir(parents=True, exist_ok=True)
        rows.to_csv(p, mode="a", header=not p.exists(), index=False, lineterminator="\n")
    return len(rows)


def review(root, close: pd.DataFrame, horizon: int, gate: dict) -> dict:
    """Mark finished calls. A Buy is right if the asset beat the typical asset; a Sell is right if it lagged."""
    L = read(root)
    empty = dict(calls=0, open=int(len(L)), finished=0, months=0.0, hit=None, rows=[], ready=False, since=None)
    if L.empty:
        return empty
    idx = close.index
    L["pos"] = idx.searchsorted(L.date)
    exact = L.pos < len(idx)
    L = L[exact & (idx[L.pos.clip(upper=len(idx) - 1)] == L.date.values)]
    lp = np.log(close)
    fwd = lp.shift(-(horizon + 1)) - lp.shift(-1)               # entered the day after, like the backtest
    med = fwd.median(axis=1)
    L = L[L.symbol.isin(close.columns)]
    if L.empty:
        return empty
    f = np.array([fwd.iat[p, close.columns.get_loc(s)] for p, s in zip(L.pos, L.symbol)])
    L["ret"], L["edge"] = np.expm1(f), f - med.values[L.pos]
    L["side"] = L.call.map({"STRONG BUY": 1, "BUY": 1, "REDUCE": -1, "SELL": -1}).fillna(0)
    done = L[L.ret.notna() & (L.side != 0)].copy()
    done["right"] = np.sign(done.edge) == done.side
    # one row per asset per month, so a call repeated for 20 days is not counted as 20 wins
    done["m"] = done.pos // horizon
    once = done.drop_duplicates(["symbol", "m"])
    months = (L.date.max() - L.date.min()).days / 30.4
    hit = float(once.right.mean()) if len(once) else None
    by = [dict(call=k, n=int(len(g)), hit=float(g.right.mean()), avg=float(g.ret.mean())) for k, g in once.groupby("call")]
    ready = bool(len(once) >= gate["min_live_calls"] and months >= gate["min_live_months"] and hit is not None
                 and hit - .5 >= gate["min_live_hit_edge"])
    recent = once.sort_values("date", ascending=False).head(60)
    return dict(calls=int((L.side != 0).sum()), open=int((L.ret.isna() & (L.side != 0)).sum()), finished=int(len(once)),
                months=round(months, 1), hit=hit, by=by, ready=ready, since=str(L.date.min().date()),
                rows=[dict(date=str(r.date.date()), symbol=r.symbol, call=r.call, score=float(r.score), ret=float(r.ret),
                           right=bool(r.right)) for r in recent.itertuples()])
