"""The factors.

Every factor here was given a direction BEFORE it was tested, for a reason written next to it.
If history disagrees, the factor is retired. It is never flipped to fit, because flipping is
how backtests learn to lie. Values run from about -1 (bearish) to +1 (bullish).
"""
from __future__ import annotations

import numpy as np
import pandas as pd

FACTORS = {
    # key: (label, family, the reason it should work)
    "trend": ("Trend", "technical", "Prices under-react to news, so moves tend to continue"),
    "momentum": ("12-month momentum", "technical", "Winners of the past year, skipping the last month, tend to keep winning"),
    "breakout": ("Near its high", "technical", "Investors anchor on old highs and are slow to pay up past them"),
    "snapback": ("Short-term snapback", "technical", "One-week plunges without news are often forced selling that reverses"),
    "stretch": ("Long-term value", "technical", "Prices far above their multi-year average tend to give some back"),
    "calm": ("Low volatility", "technical", "Calmer assets have paid more per unit of risk than exciting ones"),
    "money_flow": ("Money flow", "technical", "Closing near the high on heavy volume suggests real buyers"),
    "macro_tailwind": ("Macro tailwind", "macro", "Rates, dollar, oil and credit trends pull on assets that are sensitive to them"),
    "season_fit": ("Season fit", "macro", "Some assets reliably do better in some economic seasons"),
    "anomaly": ("Unexplained move", "macro", "Moves that macro drivers cannot explain tend to fade"),
    "crowding": ("Futures crowding", "alternative", "When speculators are all on one side, the other side has the fuel"),
    "attention": ("Public attention", "alternative", "Rising curiosity can show up before it reaches the financial statements"),
    "network": ("On-chain use", "alternative", "Network use growing faster than price suggests real demand"),
}
DRIVERS = ("real_yield", "breakeven", "dollar", "credit", "oil", "stocks", "vix")


def ewvol(ret, span=60, minp=40):
    return ret.ewm(span=span, min_periods=minp).std()


def drivers(market) -> pd.DataFrame:
    """Daily changes in the forces that move everything."""
    m, c = market.macro, market.close
    d = pd.DataFrame(index=market.dates)
    if "DFII10" in m: d["real_yield"] = m["DFII10"].diff()
    if "T10YIE" in m: d["breakeven"] = m["T10YIE"].diff()
    if "BAA10Y" in m: d["credit"] = m["BAA10Y"].diff()
    if "VIXCLS" in m: d["vix"] = np.log(m["VIXCLS"]).diff()
    # market prices are same-day, while FRED prints a day late: shift so that all drivers line up
    if "EURUSD=X" in c: d["dollar"] = -np.log(c["EURUSD=X"]).diff().shift(1)
    if "CL=F" in c: d["oil"] = np.log(c["CL=F"]).diff().shift(1)
    if "SPY" in c: d["stocks"] = np.log(c["SPY"]).diff().shift(1)
    d = d[[k for k in DRIVERS if k in d]]
    sd = d.rolling(252, min_periods=120).std()
    return (d / sd).clip(-6, 6)


def macro_model(market, ret, vol, halflife=126, ridge=0.10, step=5):
    """What each asset is sensitive to right now, and how far it has wandered from what those forces explain."""
    D = drivers(market)
    # drivers are aligned to yesterday, so returns are too; the model simply learns one day late
    Y = (ret / vol.shift(1)).shift(1).clip(-6, 6)
    if D.shape[1] < 2:
        nan = pd.DataFrame(np.nan, ret.index, ret.columns)
        return nan, nan, {}, D
    X, Yv = D.fillna(0).values, Y.values
    mask = np.isfinite(Yv)
    Y0 = np.where(mask, Yv, 0.0)
    T, N, K = len(X), Y0.shape[1], X.shape[1]
    lam = 0.5 ** (1 / halflife)
    Sxx, Sxy, w, n = np.zeros((K, K)), np.zeros((K, N)), 0.0, np.zeros(N)
    betas = np.full((T, K, N), np.nan)
    B = None
    for t in range(T):
        if B is not None:
            betas[t] = B
        Sxx = lam * Sxx + np.outer(X[t], X[t]); Sxy = lam * Sxy + np.outer(X[t], Y0[t]); w = lam * w + 1
        n = lam * n + mask[t]
        if t % step == 0 and t > 252:
            B = np.linalg.solve(Sxx + ridge * w * np.eye(K), Sxy)
            B = np.where(n > 60, B * np.clip(w / np.maximum(n, 1), 1, 2), np.nan)
    fitted = np.einsum("tk,tkn->tn", X, betas)
    resid = pd.DataFrame(np.where(mask, Yv - fitted, np.nan), ret.index, ret.columns)
    rs = resid.rolling(252, min_periods=120).std()
    gap = resid.rolling(20, min_periods=15).sum() / (rs * np.sqrt(20))
    push = D.ewm(span=63, min_periods=40).mean() * np.sqrt(63)      # the trend in each driver
    tail = pd.DataFrame(np.einsum("tk,tkn->tn", push.fillna(0).values, np.nan_to_num(betas)), ret.index, ret.columns)
    tail = tail.where(np.isfinite(betas).any(1))
    latest = {} if B is None else {c: dict(zip(D.columns, B[:, i].round(3).tolist()))
                                   for i, c in enumerate(ret.columns) if np.isfinite(B[:, i]).all()}
    return tail, gap, latest, D


def season_fit(probs, target, lag, prior=60.0):
    """Average result of each asset in each season so far, weighted to the season we appear to be in now."""
    past = target.shift(lag)                     # only outcomes that have already finished
    p_then, p_now = probs.shift(lag), probs
    ok = past.notna()
    base = past.expanding(min_periods=252).mean()
    fit = 0
    for q in probs:
        wq = ok.mul(p_then[q].fillna(0), axis=0)
        num, den = (past.fillna(0) * wq).cumsum(), wq.cumsum()
        edge = (num - base * den) / (den + prior * 21)   # days overlap, so 21 of them count as one
        fit = fit + edge.mul(p_now[q], axis=0)
    return fit.where(base.notna())


def tanh(x, k=1.0):
    return np.tanh(x / k)


def build(market, regime, target_ts, horizon=21):
    c, ret, meta = market.close, market.ret, market.meta
    vol = ewvol(ret)
    lp = np.log(c)
    F = {}

    # --- technical
    parts = []
    for s, l in ((8, 24), (16, 48), (32, 96)):
        x = c.ewm(halflife=np.log(.5) / np.log(1 - 1 / s), min_periods=l).mean() - \
            c.ewm(halflife=np.log(.5) / np.log(1 - 1 / l), min_periods=l).mean()
        y = x / c.rolling(63, min_periods=40).std()
        u = y / y.rolling(252, min_periods=120).std()
        parts.append(u * np.exp(-u ** 2 / 4) / 0.858)            # fades when a trend is overextended
    F["trend"] = sum(parts) / 3
    F["momentum"] = tanh((lp.shift(21) - lp.shift(252)) / (vol * np.sqrt(231)), 1.0)
    hi, lo = c.rolling(252, min_periods=200).max(), c.rolling(252, min_periods=200).min()
    F["breakout"] = 2 * (c - lo) / (hi - lo).replace(0, np.nan) - 1
    F["snapback"] = -tanh((lp - lp.shift(5)) / (vol * np.sqrt(5)), 1.5)
    ma = lp.rolling(756, min_periods=500).mean()
    F["stretch"] = -tanh((lp.shift(21) - ma) / (vol * np.sqrt(378)), 1.0)
    calm = pd.DataFrame(np.nan, c.index, c.columns)
    v126 = ret.rolling(126, min_periods=100).std()
    for _, cols in meta.groupby("class").groups.items():
        cols = [x for x in cols if x in c]
        if len(cols) >= 4:
            calm[cols] = 1 - 2 * v126[cols].rank(axis=1, pct=True)
    F["calm"] = calm
    rng = (market.high - market.low).replace(0, np.nan)
    dollar_vol = (market.volume * c).where(market.volume > 0)
    clv = ((c - market.low) - (market.high - c)) / rng
    mf = (clv * dollar_vol).rolling(42, min_periods=30).sum() / dollar_vol.rolling(42, min_periods=30).sum()
    F["money_flow"] = tanh(mf - mf.rolling(504, min_periods=200).mean(), 0.12)

    # --- macro
    tail, gap, betas, D = macro_model(market, ret, vol)
    F["macro_tailwind"] = tanh(tail, 0.6)
    F["season_fit"] = tanh(season_fit(regime["probs"], target_ts, horizon + 2), 0.12)
    F["anomaly"] = -tanh(gap, 2.0)

    # --- alternative
    nan = pd.DataFrame(np.nan, c.index, c.columns)
    cot = market.alt.get("cot")
    if cot is not None and cot.shape[1]:
        pct = cot.rolling(756, min_periods=300).rank(pct=True)
        F["crowding"] = -(2 * pct - 1).reindex(columns=c.columns)
    else:
        F["crowding"] = nan
    wiki = market.alt.get("wiki")
    if wiki is not None and wiki.shape[1]:
        lw = np.log1p(wiki)
        F["attention"] = tanh(lw.rolling(21, min_periods=15).mean() - lw.rolling(252, min_periods=150).mean(), 0.4) \
            .reindex(columns=c.columns)
    else:
        F["attention"] = nan
    chain = market.alt.get("chain")
    if chain is not None and chain.shape[1]:
        use = np.log(chain.where(chain > 0)).diff(90)
        px = lp.reindex(columns=chain.columns).diff(90)
        F["network"] = tanh(use - 0.5 * px, 0.4).reindex(columns=c.columns)
    else:
        F["network"] = nan

    F = {k: F[k].reindex(columns=c.columns).astype(float).clip(-1.5, 1.5) for k in FACTORS}
    return F, dict(vol=vol, gap=gap, betas=betas, drivers=D)


def trend_score(market) -> pd.DataFrame:
    """0-100. Purely descriptive: which way is it going, and how firmly? Makes no forecast."""
    c, vol = market.close, ewvol(market.ret)
    lp = np.log(c)
    s = 0
    for n, w in ((21, .2), (63, .3), (126, .3), (252, .2)):
        s = s + w * np.tanh((lp - lp.shift(n)).fillna(0) / (vol * np.sqrt(n)))
    ma = lambda n: c.rolling(n, min_periods=int(n * .8)).mean()
    above = (np.sign(c - ma(50)).fillna(0) + np.sign(c - ma(200)).fillna(0) + np.sign(ma(50) - ma(200)).fillna(0)) / 3
    out = 50 + 50 * (0.65 * s + 0.35 * above)
    return out.where(lp.shift(63).notna() & vol.notna()).clip(0, 100)


def technicals(market, sym) -> dict:
    """The classic readings a chart reader expects, for display."""
    c, h, l = (x[sym].dropna() for x in (market.close, market.high, market.low))
    if len(c) < 60:
        return {}
    d = c.diff()
    up, dn = d.clip(lower=0).ewm(alpha=1 / 14).mean(), (-d.clip(upper=0)).ewm(alpha=1 / 14).mean()
    rsi = 100 - 100 / (1 + up / dn.replace(0, np.nan))
    macd = c.ewm(span=12).mean() - c.ewm(span=26).mean()
    tr = pd.concat([h - l, (h - c.shift()).abs(), (l - c.shift()).abs()], axis=1).max(axis=1)
    atr = tr.ewm(alpha=1 / 14).mean()
    m20, s20 = c.rolling(20).mean(), c.rolling(20).std()
    f = lambda x: None if not np.isfinite(x) else float(x)
    return dict(rsi=f(rsi.iloc[-1]), macd=f((macd - macd.ewm(span=9).mean()).iloc[-1] / c.iloc[-1] * 100),
                atr_pct=f(atr.iloc[-1] / c.iloc[-1] * 100), atr=f(atr.iloc[-1]),
                sma50=f(c.rolling(50).mean().iloc[-1]), sma200=f(c.rolling(200).mean().iloc[-1]) if len(c) >= 200 else None,
                boll=f(((c - m20) / (2 * s20)).iloc[-1]), high52=f(c.iloc[-252:].max()), low52=f(c.iloc[-252:].min()),
                stop=f(h.iloc[-22:].max() - 3 * atr.iloc[-1]))
