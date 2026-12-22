"""Ten relative-value pairs that are not secretly the same bet.

Two assets inside a pair must be tied together (cointegrated). The ten pairs must NOT be tied to each other.
"""
from __future__ import annotations

import warnings
from itertools import combinations

import numpy as np
import pandas as pd

from .stats import bh, perf

FORM, TRADE = 504, 126
ENTER, EXIT, STOP = 2.0, 0.5, 4.0


def candidates(market):
    meta, c = market.meta, market.close
    groups = {}
    for s in c:
        m = meta.loc[s]
        if m["leverage"] != 1 or m["class"] in ("crypto", "fx"):
            continue
        key = m["group"] if isinstance(m["group"], str) else m["class"]
        groups.setdefault(key, []).append(s)
    return [(a, b, g) for g, l in groups.items() for a, b in combinations(l, 2)]


def hedge(x, y):
    vx = x - x.mean()
    b = float(vx @ (y - y.mean()) / max(vx @ vx, 1e-12))
    return b, float(y.mean() - b * x.mean())


def test_pair(a, b):
    """Engle-Granger both ways, plus how fast the gap closes."""
    from statsmodels.tsa.stattools import coint
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        p1, p2 = coint(a, b, maxlag=5, autolag=None)[1], coint(b, a, maxlag=5, autolag=None)[1]
    y, x, flip = (a, b, False) if p1 <= p2 else (b, a, True)
    beta, alpha = hedge(x, y)
    s = y - beta * x - alpha
    ds, sl = np.diff(s), s[:-1]
    k = float(sl @ ds / max(sl @ sl, 1e-12))
    hl = np.log(2) / -np.log1p(k) if -1 < k < 0 else np.inf
    return dict(p=min(1.0, 2 * min(p1, p2)), beta=beta, alpha=alpha, flip=flip, half_life=hl, sd=float(s.std()))


def scan(lp, cand, q=0.20):
    rows = []
    for a, b, g in cand:
        x = lp[[a, b]].values
        if not np.isfinite(x).all():
            continue
        r = np.diff(x, axis=0)
        if r.std(0).min() < 1e-6 or np.corrcoef(r.T)[0, 1] < 0.4:
            continue
        t = test_pair(x[:, 0], x[:, 1])
        if t["p"] < 0.10 and 3 <= t["half_life"] <= 60 and 0.2 < t["beta"] < 4 and t["sd"] > 0:
            rows.append(dict(a=a, b=b, group=g, **t))
        else:
            rows.append(dict(a=a, b=b, group=g, **{**t, "sd": np.nan}))
    D = pd.DataFrame(rows)
    if D.empty:
        return D
    D["survives"] = bh(D.p.values, q)
    return D.dropna(subset=["sd"]).sort_values("p")


def pair_returns(ry, rx, beta):
    """Return on one unit of capital split across both legs."""
    return (ry - beta * rx) / (1 + abs(beta))


def trade(z, ry, rx, beta, cost):
    pos, out, trades = 0, np.zeros(len(z)), 0
    dead = False
    for t in range(1, len(z)):
        out[t] = pos * pair_returns(ry[t], rx[t], beta)     # position set at yesterday's close or earlier
        new = pos
        if pos and (abs(z[t]) < EXIT or np.sign(z[t]) == np.sign(pos) or abs(z[t]) > STOP):
            dead = dead or abs(z[t]) > STOP
            new = 0
        elif not pos and not dead and ENTER < abs(z[t]) < STOP:
            new = -int(np.sign(z[t]))
        if new != pos:
            out[t] -= cost
            trades += new != 0
            pos = new
    return out, trades, pos


def select(D, P, n=10, max_corr=0.4):
    """Best pairs first, skipping any that move like one already chosen."""
    chosen = []
    for r in D.itertuples():
        x = P[(r.a, r.b)]
        if all(abs(np.corrcoef(x, P[(c.a, c.b)])[0, 1]) < max_corr for c in chosen):
            chosen.append(r)
        if len(chosen) == n:
            break
    return chosen


def run(market, rules):
    lp = np.log(market.close)
    cand = candidates(market)
    ret = lp.diff().fillna(0).values
    col = {c: i for i, c in enumerate(lp)}
    cost = 2 * rules["costs_bps"]["equity"] / 1e4               # two legs, each time a pair is opened or closed
    T, pnl, n_trades, n_pairs = len(lp), [], 0, 0
    starts = list(range(T - 1 - TRADE, FORM, -TRADE))[::-1]

    def prep(end):
        win = lp.iloc[end - FORM:end]
        D = scan(win, cand)
        P = {}
        for r in D.itertuples():
            y, x = (r.b, r.a) if r.flip else (r.a, r.b)
            P[(r.a, r.b)] = pair_returns(ret[end - FORM + 1:end, col[y]], ret[end - FORM + 1:end, col[x]], r.beta)
        return D, P

    for s in starts:                                            # form on two years, trade the next six months, repeat
        D, P = prep(s)
        book = np.zeros(TRADE)
        sel = select(D, P) if len(D) else []
        for r in sel:
            y, x = (r.b, r.a) if r.flip else (r.a, r.b)
            z = (lp[y].values[s:s + TRADE] - r.beta * lp[x].values[s:s + TRADE] - r.alpha) / r.sd
            z = np.nan_to_num(z)
            o, k, _ = trade(z, ret[s:s + TRADE, col[y]], ret[s:s + TRADE, col[x]], r.beta, cost)
            book += o / 10                                      # always ten equal slots, empty ones sit in cash
            n_trades += k; n_pairs += 1
        pnl.append(pd.Series(book, lp.index[s:s + TRADE]))
    hist = pd.concat(pnl) if pnl else pd.Series(dtype=float)
    hist = hist[~hist.index.duplicated()]

    D, P = prep(T)
    out = []
    for r in (select(D, P) if len(D) else []):
        y, x = (r.b, r.a) if r.flip else (r.a, r.b)
        spread = (lp[y].iloc[-FORM:] - r.beta * lp[x].iloc[-FORM:] - r.alpha) / r.sd
        z = float(spread.iloc[-1])
        b2, _ = hedge(lp[x].values[-126:], lp[y].values[-126:])
        broken = abs(z) > STOP or b2 <= 0
        status = "broken" if broken else "stretched" if abs(z) >= ENTER else "normal"
        out.append(dict(y=y, x=x, group=r.group, beta=float(r.beta), z=z, p=float(r.p), survives=bool(r.survives),
                        half_life=float(r.half_life), status=status,
                        cheap=(x if z > 0 else y), rich=(y if z > 0 else x),
                        spread=[round(float(v), 2) for v in spread.iloc[::4]]))
    X = np.array([P[(r["y"], r["x"])] if (r["y"], r["x"]) in P else P[(r["x"], r["y"])] for r in out]) if out else None
    avg = float((np.corrcoef(X).sum() - len(X)) / (len(X) * (len(X) - 1))) if X is not None and len(X) > 1 else 0.0
    return dict(pairs=out, tested=len(cand), avg_corr=avg, record=dict(**perf(hist), trades=n_trades, pairs_traded=n_pairs),
                curve=(1 + hist).cumprod() if len(hist) else hist)
