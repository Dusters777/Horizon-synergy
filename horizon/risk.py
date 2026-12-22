"""The risk desk. It can overrule the research desk; the research desk cannot overrule it."""
from __future__ import annotations

import numpy as np
import pandas as pd

from .stats import perf

CALLS = ["SELL", "REDUCE", "HOLD", "WATCH", "BUY", "STRONG BUY"]
SELL, REDUCE, HOLD, WATCH, BUY, STRONG = range(6)


def decide(score, trend, was_long, evidence_t, rules):
    """Turn scores into calls. The live site and the backtest both use this exact function."""
    c = rules["calls"]
    score, trend = np.asarray(score, float), np.nan_to_num(np.asarray(trend, float), nan=50.0)
    out = np.full(score.shape, HOLD)
    s = np.nan_to_num(score, nan=50.0)
    out[s <= c["reduce"]] = REDUCE
    out[s <= c["sell"]] = SELL
    long = (s >= c["buy"]) | (np.asarray(was_long, bool) & (s >= c["exit_buy"]))
    out[long] = BUY
    if evidence_t >= c["min_evidence_t"]:
        out[(s >= c["strong_buy"]) & (trend >= 50)] = STRONG
    else:
        out[out == SELL] = REDUCE
    falling = trend < c["min_trend_to_buy"]
    out[(out >= BUY) & falling] = WATCH
    return out


def size(calls, score, vol_y, cov, cls, rules, exposure=1.0):
    """Position sizes: risk-balanced, capped by the constitution, then scaled to the volatility target."""
    lim = rules["limits"]
    n = len(calls)
    w = np.zeros(n)
    pick = np.where((calls >= BUY) & np.isfinite(vol_y) & (vol_y > 0))[0]
    if not len(pick):
        return w
    pick = pick[np.argsort(-score[pick], kind="stable")][: lim["max_names"]]
    conviction = np.clip((score[pick] - 50) / 50, 0.1, 1)
    w[pick] = conviction / np.maximum(vol_y[pick], 0.05)
    w *= lim["max_gross"] / w.sum()
    cap_c = {c: lim["max_crypto"] if c == "crypto" else lim["max_class"] for c in set(cls[pick])}
    for _ in range(4):
        w = np.minimum(w, lim["max_position"])
        for c, cap in cap_c.items():
            k = cls == c
            tot = w[k].sum()
            if tot > cap:
                w[k] *= cap / tot
    if cov is not None:
        v = np.sqrt(max(w @ cov @ w, 0) * 252)
        if v > lim["target_vol"]:
            w *= lim["target_vol"] / v
    return w * exposure


def brake(drawdown, stress, rules):
    """Cut exposure as losses mount or markets seize up."""
    b = rules["brakes"]
    x = (abs(drawdown) - b["drawdown_start"]) / (b["drawdown_full"] - b["drawdown_start"])
    e = 1 - np.clip(x, 0, 1) * (1 - b["drawdown_floor"])
    return float(e * (b["stress_multiplier"] if stress >= b["stress_trigger"] else 1.0))


def simulate(score, trend, evidence, stress, ret, vol, cls, rules, start, mode="model", days=None, cash=None):
    """Weekly decisions at the close, filled at the NEXT day's close, costs paid, brakes applied. Idle cash earns T-bills."""
    cash = np.zeros(len(ret)) if cash is None else cash
    # the benchmark holds many small positions, so it needs a finer band or it could never buy anything
    band = rules["min_trade"] if mode == "model" else rules["min_trade"] / 20
    R = np.nan_to_num(np.expm1(ret))
    T, N = R.shape
    cost = np.array([rules["costs_bps"][c] for c in cls]) / 1e4
    w, pending, was_long = np.zeros(N), None, np.zeros(N, bool)
    pnl, turn, gross, log = np.zeros(T), np.zeros(T), np.zeros(T), {}
    eq = peak = 1.0
    since = 0
    for t in range(start, T):
        g = w @ R[t] + (1 - w.sum()) * cash[t]        # yesterday's holdings earn today's return
        w = w * (1 + R[t]) / (1 + g)
        c = 0.0
        if pending is not None:                       # fill yesterday's decision at today's close
            tr = np.abs(pending - w)
            c = tr @ cost
            turn[t], w, pending = tr.sum(), pending, None
        pnl[t] = g - c
        gross[t] = w.sum()
        eq *= 1 + pnl[t]
        peak = max(peak, eq)
        since += 1
        if days[t]:
            sc, vy = score[t], vol[t] * np.sqrt(252)
            if mode == "model":
                calls = decide(sc, trend[t], was_long, evidence[t], rules)
                calls[~np.isfinite(sc)] = HOLD
                was_long = calls >= BUY
            else:                                     # benchmark: own everything that is eligible, same rules
                calls = np.where(np.isfinite(sc), BUY, HOLD)
                sc = np.where(np.isfinite(sc), 75.0, np.nan)
            dd = eq / peak - 1
            if dd < -rules["brakes"]["drawdown_full"] and since > 252:
                peak, since = eq, 0                   # start afresh after a bad year instead of sulking forever
            x = brake(dd, stress[t], rules)
            held = np.where(calls >= BUY)[0]
            cov = None
            if len(held):
                k = R[max(0, t - 125):t + 1][:, held]
                cov = np.zeros((N, N)); cov[np.ix_(held, held)] = k.T @ k / len(k)
            rr = rules if mode == "model" else {**rules, "limits": {**rules["limits"], "max_names": 10_000}}
            tgt = size(calls, np.nan_to_num(sc, nan=0), vy, cov, cls, rr, x)
            small = (np.abs(tgt - w) < band) & ((tgt > 0) | (w == 0))   # skip small trades, but always finish an exit
            pending = np.where(small, w, tgt)
            if pending.sum() > rules["limits"]["max_gross"]:
                pending *= rules["limits"]["max_gross"] / pending.sum()
            log[t] = calls
    return dict(pnl=pnl[start:], turnover=turn[start:], gross=gross[start:], calls=log, weights=w, pending=pending)


def backtest(model, market, trend, vol, regime, rules, placebos=100, seed=11):
    from .stats import boot_sharpe_diff, deflated_sharpe
    if model.start is None:
        return None
    start = model.start
    idx, cols = market.dates, list(market.close)
    use = model.train_cols                           # leveraged funds are scored but never traded here
    cls = model.cls[use]
    S, Tr = model.score.values[:, use], trend.reindex(columns=cols).values[:, use]
    ret, V = market.ret.values[:, use], vol.values[:, use]
    ev, st = model.evidence_t.values, regime["stress"].fillna(0.5).values
    days = (idx.day_of_week == 2)
    tb = market.macro["DTB3"].ffill().fillna(0).clip(lower=0) / 100 / 252 if "DTB3" in market.macro else pd.Series(0.0, idx)
    kw = dict(cash=tb.values, evidence=ev, stress=st, ret=ret, vol=V, cls=cls, rules=rules, start=start, days=days)
    sim = simulate(S, Tr, **kw)
    ben = simulate(S, Tr, mode="benchmark", **kw)
    d = idx[start:]
    r, b = pd.Series(sim["pnl"], d), pd.Series(ben["pnl"], d)
    spy = np.expm1(market.ret["SPY"]).reindex(d).fillna(0) if "SPY" in cols else None
    bond = np.expm1(market.ret["IEF"]).reindex(d).fillna(0) if "IEF" in cols else None
    out = dict(start=str(d[0].date()), end=str(d[-1].date()), strategy=perf(r, tb), benchmark=perf(b, tb),
               turnover=float(sim["turnover"].sum() / max(len(d) / 252, 1e-9)), avg_exposure=float(sim["gross"].mean()), benchmark_exposure=float(ben["gross"].mean()))
    if spy is not None:
        out["spy"] = perf(spy, tb)
        if bond is not None:
            out["sixty_forty"] = perf(0.6 * spy + 0.4 * bond, tb)
    x = tb.reindex(d)
    out["vs_benchmark"] = boot_sharpe_diff(r - x, b - x)
    out["deflated_sharpe"] = deflated_sharpe(r - x, trials=30)
    # placebo test: give each asset some other asset's scores. Skill should vanish.
    rng, fake = np.random.default_rng(seed), []
    for _ in range(placebos):
        p = rng.permutation(S.shape[1])
        X = np.where(np.isfinite(S), np.nan_to_num(S[:, p], nan=50.0), np.nan)
        q = simulate(X, Tr[:, p], **kw)["pnl"]
        q = q - x.values
        fake.append(q.mean() / q.std() * np.sqrt(252) if q.std() > 0 else 0.0)
    out["placebo"] = dict(n=placebos, median=float(np.median(fake)) if fake else 0,
                          beaten=float(np.mean(out["strategy"]["sharpe"] > np.array(fake))) if fake else 0)
    curves = pd.DataFrame({"strategy": (1 + r).cumprod(), "benchmark": (1 + b).cumprod()})
    if spy is not None:
        curves["spy"] = (1 + spy).cumprod()
    out["yearly"] = [dict(year=int(y), strategy=float((1 + g).prod() - 1), benchmark=float((1 + b[b.index.year == y]).prod() - 1),
                          spy=float((1 + spy[spy.index.year == y]).prod() - 1) if spy is not None else None)
                     for y, g in r.groupby(r.index.year)]
    dd = curves["strategy"].iloc[-1] / curves["strategy"].cummax().iloc[-1] - 1
    return dict(summary=out, curves=curves, last_long=_last_long(sim, use, cols), drawdown=float(dd))


def _last_long(sim, use, cols):
    if not sim["calls"]:
        return {}
    last = sim["calls"][max(sim["calls"])]
    names = [c for c, u in zip(cols, use) if u]
    return {n: bool(k >= BUY) for n, k in zip(names, last)}
