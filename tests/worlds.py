"""Artificial markets where the truth is known, so the engine can be marked like an exam."""
import numpy as np
import pandas as pd

from horizon.data import Market

CLS = ["index", "sector", "equity", "bond", "metal", "commodity", "fx", "crypto"]
SPECIAL = {"SPY": "index", "EEM": "index", "TLT": "bond", "IEF": "bond", "HYG": "bond", "GC=F": "metal", "HG=F": "metal",
           "CL=F": "commodity", "EURUSD=X": "fx", "BTC-USD": "crypto"}


def world(n=60, years=12, edge=0.0, seed=0, start="2010-01-01"):
    """edge > 0 plants slow-moving drifts, so trends genuinely persist. edge = 0 is pure noise."""
    rng = np.random.default_rng(seed)
    T = 252 * years
    idx = pd.bdate_range(start, periods=T)
    names = list(SPECIAL) + [f"A{i:02d}" for i in range(n - len(SPECIAL))]
    cls = list(SPECIAL.values()) + [CLS[i % len(CLS)] for i in range(n - len(SPECIAL))]
    vol = np.array([{"bond": .004, "fx": .005, "crypto": .03}.get(c, .011) for c in cls]) * rng.uniform(.8, 1.25, n)
    common = rng.normal(size=(T, 1)) * .4
    drift = np.zeros((T, n))
    if edge:
        a = 1 - 1 / 120
        e = rng.normal(size=(T, n)) * np.sqrt(1 - a * a)
        for t in range(1, T):
            drift[t] = a * drift[t - 1] + e[t]
    r = vol * (common + rng.normal(size=(T, n)) + edge * drift)
    c = pd.DataFrame(100 * np.exp(np.cumsum(r, 0)), idx, names)
    w = np.abs(rng.normal(size=(T, n))) * vol * .6
    hi, lo = c * (1 + w), c * (1 - w)
    v = pd.DataFrame(rng.lognormal(13, .4, (T, n)), idx, names)
    for i, k in enumerate(cls):
        if k == "fx":
            v.iloc[:, i] = 0
    rw = lambda s, x0=0.0: pd.Series(x0 + np.cumsum(rng.normal(size=T) * s), idx)
    macro = pd.DataFrame({"DFII10": rw(.04, 1), "T10YIE": rw(.03, 2), "BAA10Y": rw(.02, 2.5), "DGS10": rw(.05, 3), "T10Y2Y": rw(.03, 1),
                          "VIXCLS": 18 * np.exp(rw(.02) * .3), "INDPRO": 100 * np.exp(rw(.0006)), "PAYEMS": 1.4e5 * np.exp(rw(.0003)),
                          "ICSA": 2.5e5 * np.exp(rw(.004)), "CPIAUCSL": 220 * np.exp(rw(.0002)), "NFCI": rw(.01), "DFF": rw(.01, 2),
                          "WALCL": 4e6 * np.exp(rw(.001)), "WDTGAL": 4e5 * np.exp(rw(.004)), "RRPONTSYD": 100 * np.exp(rw(.004)),
                          "USEPUINDXD": 100 * np.exp(pd.Series(rng.normal(size=T) * .3, idx))})
    meta = pd.DataFrame({"name": names, "class": cls, "watch": [i % 3 == 0 for i in range(n)], "invert": False, "managed": False, "leverage": 1, "parent": None,
                         "cot": None, "wiki": None, "chain": None, "cg": None, "group": None, "target": np.nan, "target2": np.nan}, index=names)
    k = names[10:22]
    alt = dict(cot=pd.DataFrame({s: np.tanh(rw(.02)) for s in k}), wiki=pd.DataFrame({s: 1000 * np.exp(rw(.03)) for s in k}),
               chain=pd.DataFrame({"BTC-USD": 1e6 * np.exp(rw(.01))}))
    return Market(meta, c, hi, lo, v, macro, alt, [], {s: idx[-1] for s in names})
