"""Statistics that make it hard to fool yourself."""
from __future__ import annotations

import numpy as np
import pandas as pd
from scipy import stats as st


def nw_t(x, lag=5) -> tuple[float, float, int]:
    """Mean and Newey-West t-statistic. Overlapping forecasts are not independent evidence; this accounts for it."""
    x = np.asarray(x, float)
    x = x[np.isfinite(x)]
    n = len(x)
    if n < 20:
        return (float(np.mean(x)) if n else 0.0), 0.0, n
    m, e = x.mean(), x - x.mean()
    v = e @ e / n
    for k in range(1, min(lag, n - 1) + 1):
        v += 2 * (1 - k / (lag + 1)) * (e[k:] @ e[:-k]) / n
    return float(m), float(m / np.sqrt(max(v, 1e-18) / n)), n


def bh(p, q=0.10):
    """Benjamini-Hochberg. Which findings survive once you admit how many things you tried?"""
    p = np.asarray(p, float)
    ok = np.isfinite(p)
    keep = np.zeros(len(p), bool)
    ps = p[ok]
    if not len(ps):
        return keep
    order = np.argsort(ps)
    passed = ps[order] <= q * np.arange(1, len(ps) + 1) / len(ps)
    if passed.any():
        cut = ps[order][np.where(passed)[0].max()]
        keep[ok] = ps <= cut
    return keep


def perf(r: pd.Series, rf=0.0, freq=252) -> dict:
    """Return and risk. Sharpe and Sortino are measured above what cash was paying."""
    r = r.dropna()
    x = r - (rf.reindex(r.index).fillna(0) if isinstance(rf, pd.Series) else rf)
    if len(r) < 20:
        return dict(cagr=0, vol=0, sharpe=0, sortino=0, maxdd=0, total=0, years=0)
    eq = (1 + r).cumprod()
    dd = eq / eq.cummax() - 1
    vol = x.std() * np.sqrt(freq)
    down = np.sqrt((x.clip(upper=0) ** 2).mean()) * np.sqrt(freq)
    ann = x.mean() * freq
    years = len(r) / freq
    return dict(cagr=float(eq.iloc[-1] ** (1 / years) - 1), vol=float(vol), sharpe=float(ann / vol) if vol > 1e-9 else 0.0,
                sortino=float(ann / down) if down > 1e-9 else 0.0, maxdd=float(dd.min()), total=float(eq.iloc[-1] - 1),
                years=round(years, 1))


def deflated_sharpe(r: pd.Series, trials: int, freq=252) -> float:
    """Probability the true Sharpe is above zero after allowing for the number of strategies tried (Bailey & Lopez de Prado)."""
    r = r.dropna()
    n = len(r)
    if n < 60 or r.std() == 0:
        return 0.0
    sr = r.mean() / r.std()
    g3, g4 = st.skew(r), st.kurtosis(r, fisher=False)
    trials = max(trials, 2)
    # the best of N worthless strategies still looks this good
    emc = 0.5772156649
    sr0 = np.sqrt(1 / n) * ((1 - emc) * st.norm.ppf(1 - 1 / trials) + emc * st.norm.ppf(1 - 1 / (trials * np.e)))
    den = np.sqrt(max(1 - g3 * sr + (g4 - 1) / 4 * sr ** 2, 1e-9))
    return float(st.norm.cdf((sr - sr0) * np.sqrt(n - 1) / den))


def boot_sharpe_diff(a: pd.Series, b: pd.Series, reps=1000, block=21, seed=7) -> dict:
    """Block bootstrap: how often does the strategy beat the benchmark when history is reshuffled in monthly blocks?"""
    d = pd.concat([a, b], axis=1).dropna().values
    n = len(d)
    if n < 250:
        return dict(diff=0.0, lo=0.0, hi=0.0, p_better=0.5)
    rng = np.random.default_rng(seed)
    k = int(np.ceil(n / block))
    sh = lambda x: x.mean(0) / x.std(0) * np.sqrt(252)
    out = np.empty(reps)
    for i in range(reps):
        idx = (rng.integers(0, n - block, k)[:, None] + np.arange(block)).ravel()[:n]
        s = sh(d[idx])
        out[i] = s[0] - s[1]
    s = sh(d)
    return dict(diff=float(s[0] - s[1]), lo=float(np.quantile(out, .05)), hi=float(np.quantile(out, .95)),
                p_better=float((out > 0).mean()))


def rank_ic(f: np.ndarray, y: np.ndarray, min_n=8) -> np.ndarray:
    """Row-by-row rank correlation between a signal and what happened next."""
    out = np.full(len(f), np.nan)
    ok = np.isfinite(f) & np.isfinite(y)
    for i in np.where(ok.sum(1) >= min_n)[0]:
        a, b = f[i, ok[i]], y[i, ok[i]]
        ra, rb = st.rankdata(a), st.rankdata(b)
        sa, sb = ra.std(), rb.std()
        if sa > 0 and sb > 0:
            out[i] = ((ra - ra.mean()) * (rb - rb.mean())).mean() / (sa * sb)
    return out
