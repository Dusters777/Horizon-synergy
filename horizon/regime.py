"""The economic machine: what season are we in?

Four dials, each built from several series and scaled against its own past ten years:
  growth, inflation, liquidity, stress.
Growth and inflation give four seasons. Probabilities are kept soft, because regimes
blend into one another and pretending otherwise causes whipsaw.
"""
from __future__ import annotations

import numpy as np
import pandas as pd
from scipy.stats import norm

SEASONS = {
    "goldilocks": ("Goldilocks", "Growth rising, inflation falling"),
    "reflation": ("Reflation", "Growth rising, inflation rising"),
    "stagflation": ("Stagflation", "Growth falling, inflation rising"),
    "slowdown": ("Slowdown", "Growth falling, inflation falling"),
}
DIALS = ("growth", "inflation", "liquidity", "stress")


def z(s: pd.Series, win=2520, minp=504) -> pd.Series:
    m = s.rolling(win, min_periods=minp).median()
    d = s.rolling(win, min_periods=minp).std()
    return ((s - m) / d.replace(0, np.nan)).clip(-3, 3)


def components(m: pd.DataFrame, close: pd.DataFrame) -> dict[str, dict[str, pd.Series]]:
    g = lambda k: m[k] if k in m and m[k].notna().any() else None
    lg = lambda s, n: np.log(s.where(s > 0)).diff(n)
    out = {d: {} for d in DIALS}

    def add(dial, name, s, sign=1):
        if s is not None and s.notna().sum() > 600:
            out[dial][name] = sign * z(s)

    def on(k, f):
        return f(g(k)) if g(k) is not None else None

    # growth: is activity speeding up or slowing down?
    add("growth", "Industrial production, 6-month change", on("INDPRO", lambda s: lg(s, 126)))
    add("growth", "Payrolls, 3-month change", on("PAYEMS", lambda s: lg(s, 63)))
    add("growth", "Jobless claims, 3-month change (inverted)", on("ICSA", lambda s: lg(s.rolling(20).mean(), 63)), -1)
    add("growth", "Building permits, 6-month change", on("PERMIT", lambda s: lg(s, 126)))
    add("growth", "Weekly economic index", on("WEI", lambda s: s - s.rolling(252, min_periods=126).mean()))
    add("growth", "Consumer sentiment, 6-month change", on("UMCSENT", lambda s: s.diff(126)))
    if {"HG=F", "GC=F"} <= set(close):
        add("growth", "Copper versus gold, 3-month change", lg(close["HG=F"] / close["GC=F"], 63))

    # inflation: is it running hotter or cooler than the past year?
    add("inflation", "Consumer prices, 3-month pace versus 1-year pace", on("CPIAUCSL", lambda s: lg(s, 63) * 4 - lg(s, 252)))
    add("inflation", "Core PCE, 3-month pace versus 1-year pace", on("PCEPILFE", lambda s: lg(s, 63) * 4 - lg(s, 252)))
    add("inflation", "Breakeven inflation, 3-month change", on("T10YIE", lambda s: s.diff(63)))
    add("inflation", "Wages, 6-month pace versus 1-year pace", on("CES0500000003", lambda s: lg(s, 126) * 2 - lg(s, 252)))
    if "CL=F" in close:
        add("inflation", "Oil, 6-month change", lg(close["CL=F"], 126))

    # liquidity: is money getting easier or tighter?
    if all(g(k) is not None for k in ("WALCL", "WDTGAL")):
        rrp = g("RRPONTSYD").fillna(0) * 1000 if g("RRPONTSYD") is not None else 0   # billions to millions
        net = g("WALCL") - g("WDTGAL") - rrp
        add("liquidity", "Fed net liquidity, 3-month change", lg(net, 63))
    add("liquidity", "Money supply, 6-month change", on("M2SL", lambda s: lg(s, 126)))
    add("liquidity", "Financial conditions (inverted)", on("NFCI", lambda s: s), -1)
    add("liquidity", "Real yields, 3-month change (inverted)", on("DFII10", lambda s: s.diff(63)), -1)
    add("liquidity", "Fed funds rate, 6-month change (inverted)", on("DFF", lambda s: s.diff(126)), -1)

    # stress: are markets worried?
    add("stress", "VIX", on("VIXCLS", lambda s: np.log(s)))
    add("stress", "Corporate credit spread", on("BAA10Y", lambda s: s))
    add("stress", "Financial conditions", on("NFCI", lambda s: s))
    add("stress", "Market turbulence", turbulence(close))
    return out


def turbulence(close, names=("SPY", "TLT", "GC=F", "EEM", "HYG", "CL=F"), win=504) -> pd.Series | None:
    """How unusual are today's cross-market moves, given how these markets normally move together? (Kritzman & Li)"""
    c = [n for n in names if n in close]
    if len(c) < 3:
        return None
    r = np.log(close[c]).diff().dropna()
    if len(r) < win + 50:
        return None
    v, out = r.values, np.full(len(r), np.nan)
    inv = mu = None
    for i in range(win, len(v)):
        if inv is None or i % 21 == 0:
            past = v[i - win:i]
            mu, inv = past.mean(0), np.linalg.pinv(np.cov(past.T) + np.eye(len(c)) * 1e-8)
        d = v[i] - mu
        out[i] = d @ inv @ d / len(c)
    return np.log(pd.Series(out, r.index).rolling(10, min_periods=5).mean()).reindex(close.index).ffill(limit=5)


def build(market) -> dict:
    comp = components(market.macro, market.close)
    dials = pd.DataFrame(index=market.dates)
    for d in DIALS:
        x = pd.DataFrame(comp[d], index=market.dates)
        n = x.notna().sum(axis=1)
        # averaging k noisy dials shrinks their spread; scale back up so probabilities stay meaningful
        dials[d] = (x.mean(axis=1) * np.sqrt(n.clip(lower=1)) / np.sqrt(1 + 0.3 * (n.clip(lower=1) - 1))).where(n >= 1)
        dials[d] = dials[d].ewm(span=10).mean().where(n >= 1)
    pg, pi = (pd.Series(norm.cdf(dials[d]), dials.index) for d in ("growth", "inflation"))
    probs = pd.DataFrame({"goldilocks": pg * (1 - pi), "reflation": pg * pi,
                          "stagflation": (1 - pg) * pi, "slowdown": (1 - pg) * (1 - pi)})
    stress = pd.Series(norm.cdf(dials["stress"]), dials.index)
    return dict(dials=dials, probs=probs, stress=stress, components=comp)
