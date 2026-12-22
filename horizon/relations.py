"""The ripple map and the hypothesis lab.

Question one: when oil jumps, what moves WITH it?  (useful for understanding and hedging)
Question two: when oil jumps, what moves NEXT?     (useful for trading, and far rarer)

The lab writes thousands of hypotheses of the second kind, tests them on the first 70% of history,
corrects for how many it tried, then makes the survivors prove themselves on the last 30%.
"""
from __future__ import annotations

import numpy as np
import pandas as pd
from scipy.stats import t as tdist

from .stats import bh

SHOCKS = {  # key: (label, source, id, how to measure the move)
    "oil": ("Oil", "price", "CL=F", "log"), "gold": ("Gold", "price", "GC=F", "log"),
    "copper": ("Copper", "price", "HG=F", "log"), "natgas": ("Natural gas", "price", "NG=F", "log"),
    "stocks": ("US stocks", "price", "SPY", "log"), "chips": ("Semiconductors", "price", "SMH", "log"),
    "bitcoin": ("Bitcoin", "price", "BTC-USD", "log"), "euro": ("Euro vs dollar", "price", "EURUSD=X", "log"),
    "yen": ("Japanese yen", "price", "JPY=X", "log"),
    "rates": ("10-year yield", "macro", "DGS10", "diff"), "real_yield": ("Real yields", "macro", "DFII10", "diff"),
    "credit": ("Credit spreads", "macro", "BAA10Y", "diff"), "vix": ("VIX", "macro", "VIXCLS", "log"),
    "curve": ("Yield curve", "macro", "T10Y2Y", "diff"),
    "policy_fear": ("Policy uncertainty", "macro", "USEPUINDXD", "smooth"),
    "war_risk": ("Geopolitical risk", "macro", "GPR", "smooth"),
    "supply_chain": ("Supply-chain pressure", "macro", "GSCPI", "diff"),
    "crypto_mood": ("Crypto mood", "macro", "FNG", "diff"),
}


def shocks(market, win=21) -> pd.DataFrame:
    """One-month move in each driver, in standard deviations of its own past."""
    out = {}
    for k, (_, src, sid, how) in SHOCKS.items():
        table = market.close if src == "price" else market.macro
        if sid not in table:
            continue
        s = table[sid]
        if how == "log":
            m = np.log(s.where(s > 0)).diff(win)
        elif how == "smooth":
            l = np.log(s.where(s > 0)).rolling(win, min_periods=10).mean(); m = l - l.shift(win)
        else:
            m = s.diff(win)
        sd = m.rolling(1260, min_periods=400).std()
        out[k] = (m / sd).clip(-6, 6)
    return pd.DataFrame(out, index=market.dates)


def _event_t(E, Y, lag):
    """Average outcome after an event minus the usual outcome.

    A shock lasts for weeks, and so does its aftermath. Ten weekly readings of one oil spike are ONE piece of evidence,
    so readings are grouped into separate episodes and the test counts episodes.
    """
    ok = np.isfinite(Y)
    rows = np.where(E)[0]
    N = Y.shape[1]
    none = (np.zeros(N), np.zeros(N), np.zeros(N, int), np.ones(N))
    if len(rows) < 2:
        return none
    starts = np.r_[0, np.where(np.diff(rows) > lag)[0] + 1]
    base = np.where(ok, Y, 0).sum(0) / np.maximum(ok.sum(0), 1)
    e = ok[rows]
    n = e.sum(0)
    U = np.where(e, Y[rows] - base, 0.0)
    diff = U.sum(0) / np.maximum(n, 1)
    S = np.add.reduceat(np.where(e, U - diff, 0.0), starts, axis=0)
    G = (np.add.reduceat(e.astype(int), starts, axis=0) > 0).sum(0)
    v = (S ** 2).sum(0) * G / np.maximum(G - 1, 1)
    good = (G >= 3) & (v > 0)
    t = np.where(good, diff * n / np.sqrt(np.where(good, v, 1)), 0.0)
    p = np.where(good, 2 * tdist.sf(np.abs(t), np.maximum(G - 1, 1)), 1.0)
    return diff, t, G, p


def lab(market, vol, ok, threshold=1.25, horizons=(21, 63), split=0.70, q=0.10):
    idx, cols = market.dates, list(market.close)
    wk = np.where(idx.day_of_week == 2)[0]
    Z = shocks(market)
    lp = np.log(market.close)
    keep = [c for c in cols if market.meta.at[c, "leverage"] == 1]
    okk = ok[keep]
    cut = int(len(wk) * split)
    rows = []
    for h in horizons:
        fwd = ((lp.shift(-(h + 1)) - lp.shift(-1)) / (vol * np.sqrt(h))).where(ok)[keep].clip(-4, 4).values[wk]
        lag = int(np.ceil(h / 5))
        gap = lag + 1                                  # embargo so no outcome straddles the split
        for k in Z:
            z = Z[k].values[wk]
            for sign, word in ((1, "jumps"), (-1, "drops")):
                E = (np.nan_to_num(z) * sign > threshold)
                d1, t1, n1, p1 = _event_t(E[:cut - gap], fwd[:cut - gap], lag)
                d2, t2, n2, p2 = _event_t(E[cut:], fwd[cut:], lag)
                for i, c in enumerate(keep):
                    if n1[i] >= 8 and n2[i] >= 4:
                        rows.append((k, word, sign, c, h, d1[i], t1[i], n1[i], p1[i], d2[i], t2[i], n2[i], p2[i]))
    H = pd.DataFrame(rows, columns="driver word sign asset h d1 t1 n1 p1 d2 t2 n2 p2".split())
    if H.empty:
        return dict(tested=0, survived_first=0, confirmed=0, expected_false=0, findings=[]), Z
    H["pass1"] = bh(H.p1.values, q)
    # the holdout is judged once, only for survivors, in the direction already claimed
    H["p2"] = np.where(np.sign(H.d2) == np.sign(H.d1), H.p2 / 2, 1 - H.p2 / 2)
    H["confirmed"] = False
    s = H.index[H.pass1]
    H.loc[s, "confirmed"] = bh(H.loc[s, "p2"].values, q)
    nowz = Z.ffill(limit=5).iloc[-1]
    H["live"] = [bool(np.nan_to_num(nowz.get(k, 0)) * sg > threshold) for k, sg in zip(H.driver, H.sign)]
    F = H[H.pass1].copy()
    F["rank"] = F.confirmed * 100 + F.live * 10 + F.t1.abs()
    F = F.sort_values("rank", ascending=False).head(60)
    return dict(tested=len(H), survived_first=int(H.pass1.sum()), confirmed=int(H.confirmed.sum()),
                expected_false=round(float(H.confirmed.sum()) * q, 1), split=str(idx[wk[cut]].date()),
                findings=[dict(driver=r.driver, label=SHOCKS[r.driver][0], word=r.word, asset=r.asset, horizon=int(r.h),
                               effect=float(r.d1), t=float(r.t1), n=int(r.n1), effect2=float(r.d2), t2=float(r.t2),
                               n2=int(r.n2), confirmed=bool(r.confirmed), live=bool(r.live)) for r in F.itertuples()]), Z


def ripple(market, vol, ok, Z, years=5):
    """For each driver: which assets move with it now, and did that link hold in the earlier period too?"""
    cols = [c for c in market.close if market.meta.at[c, "leverage"] == 1]
    lp = np.log(market.close[cols])
    m = (lp.diff(21) / (vol[cols] * np.sqrt(21))).where(ok[cols])
    out = {}
    recent, older = market.dates[-252 * years:], market.dates[-252 * years * 2:-252 * years]
    for k in Z:
        def corr(win):
            z, y = Z[k].reindex(win).iloc[::5], m.reindex(win).iloc[::5]
            n = y.notna().mul(z.notna(), axis=0).sum()
            return y.corrwith(z).where(n >= 60), n
        a, n = corr(recent)
        b, _ = corr(older) if len(older) > 300 else (a * np.nan, None)
        # monthly moves sampled weekly: about one independent reading in four
        t = a * np.sqrt((n / 4.2 - 2).clip(lower=1) / (1 - a ** 2).clip(lower=1e-6))
        self_id = SHOCKS[k][2]
        rows = [dict(asset=c, corr=float(a[c]), before=None if not np.isfinite(b[c]) else float(b[c]), t=float(t[c]),
                     stable=bool(np.isfinite(b[c]) and np.sign(a[c]) == np.sign(b[c]) and abs(b[c]) > .15))
                for c in a.dropna().index if c != self_id]
        rows.sort(key=lambda r: -abs(r["corr"]))
        out[k] = dict(label=SHOCKS[k][0], now=float(np.nan_to_num(Z[k].ffill(limit=5).iloc[-1])), links=rows[:40])
    return out
