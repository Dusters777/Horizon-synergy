"""The constitution must hold no matter what the research desk wants."""
import numpy as np
import pandas as pd

from horizon import data, explain, ledger, pairs, risk
from horizon.config import SYMBOL_RE, load_assets, load_macro
from horizon.risk import BUY, HOLD, REDUCE, SELL, STRONG, WATCH


def test_calls(rules):
    s, t = np.array([95, 95, 75, 60, 60, 50, 20, 5, np.nan]), np.array([80, 40, 20, 50, 50, 50, 50, 50, 50])
    was = np.array([0, 0, 0, 1, 0, 0, 0, 0, 0], bool)
    assert list(risk.decide(s, t, was, 3.0, rules)) == [STRONG, BUY, WATCH, BUY, HOLD, HOLD, REDUCE, SELL, HOLD]
    weak = risk.decide(s, t, was, 1.0, rules)
    assert STRONG not in weak and SELL not in weak


def test_limits_always_hold(rules):
    rng = np.random.default_rng(0)
    cls = np.array(["crypto"] * 20 + ["equity"] * 20 + ["bond"] * 20)
    for _ in range(200):
        s = rng.uniform(0, 100, 60)
        v = rng.uniform(.03, 1.5, 60)
        w = risk.size(risk.decide(s, np.full(60, 60.), np.zeros(60, bool), 3, rules), s, v, np.diag((v ** 2) / 252), cls, rules)
        L = rules["limits"]
        assert (w >= 0).all() and w.sum() <= L["max_gross"] + 1e-9 and w.max() <= L["max_position"] + 1e-9
        assert w[cls == "crypto"].sum() <= L["max_crypto"] + 1e-9 and w[cls == "equity"].sum() <= L["max_class"] + 1e-9
        assert (w > 0).sum() <= L["max_names"] and np.sqrt((w ** 2 * v ** 2).sum()) <= L["target_vol"] + 1e-9


def test_brakes(rules):
    assert risk.brake(0, .2, rules) == 1.0
    assert risk.brake(-.30, .2, rules) == rules["brakes"]["drawdown_floor"]
    assert risk.brake(0, .95, rules) == 0.5


def test_trades_fill_the_day_after_the_signal(rules):
    """A signal on Wednesday must not earn Wednesday's or Thursday's return."""
    idx = pd.bdate_range("2024-01-01", periods=30)
    ret = np.zeros((30, 1)); t = int(np.where(idx.day_of_week == 2)[0][0])
    ret[t:t + 2] = 0.5
    score = np.full((30, 1), 95.0)
    r = risk.simulate(score, np.full((30, 1), 80.0), np.full(30, 3.0), np.zeros(30), np.log1p(ret), np.full((30, 1), .01),
                      np.array(["equity"]), rules, 0, days=np.arange(30) == t)
    assert r["pnl"].max() <= 0 and r["gross"][t + 1] > 0


def test_managed_and_jittery_prices_are_not_scored(noise):
    from horizon.features import ewvol
    from horizon.model import eligibility
    rng = np.random.default_rng(1)
    m = noise.upto(noise.dates[-1])
    m.close, m.meta = m.close.copy(), m.meta.copy()
    m.close["A10"] = 1 / 1310.0 * np.exp(rng.normal(size=len(m.dates)) * .002)     # noise around one level
    m.meta.loc["A11", "managed"] = True
    ok, why = eligibility(m, ewvol(m.ret), {"min_history_days": 300, "max_stale_days": 5, "max_flat_share": .4, "max_vol": 2.0})
    assert not ok["A10"].iloc[-1] and not ok["A11"].iloc[-1] and ok["GC=F"].iloc[-1]


def test_official_rates_are_marked():
    a = load_assets()
    assert a.managed[["IQD=X", "VES=X", "VND=X"]].all() and not a.managed["MXN=X"]
    lev = a[a.leverage != 1]
    assert lev.parent.isin(a.index).all()


def test_targets_never_reach_the_model():
    """Personal targets are for display. If they could move a score, wishes would become signals."""
    import pathlib
    import horizon
    a = load_assets()
    assert a.target["SI=F"] == 1000 and a.target["IQD=X"] == 3.2 and np.isnan(a.target["GC=F"])
    src = pathlib.Path(horizon.__file__).parent
    assert not any('"target"' in (src / f).read_text() for f in ("features.py", "model.py", "risk.py", "relations.py", "pairs.py", "regime.py"))


def test_grade_needs_money_not_just_rankings():
    bt = dict(start="2009-01-01", strategy=dict(cagr=.05, maxdd=-.1), benchmark=dict(cagr=.06, maxdd=-.16),
              vs_benchmark=dict(p_better=.5), placebo=dict(beaten=.99))
    assert explain.evidence_text(5, .05, 200, 1, bt)[0::2] == ("UNPROVEN", False)
    bt["vs_benchmark"]["p_better"] = .99
    assert explain.evidence_text(5, .05, 200, 1, bt)[0::2] == ("STRONG", True)
    assert explain.evidence_text(.5, .05, 200, 1, bt)[0::2] == ("NONE", False)


def test_glitches_are_removed_but_real_crashes_stay():
    idx = pd.bdate_range("2024-01-01", periods=6)
    f = lambda v: pd.DataFrame({k: v for k in ("High", "Low", "Close", "Volume")}, idx, dtype=float)
    assert len(data.clean(f([10, 10, 100, 10, 10, 10]))) == 5
    assert len(data.clean(f([10, 10, 6, 6, 6.1, 6]))) == 6
    assert len(data.clean(f([10, 10, -37, 9, 10, 10]))) == 5


def test_late_crypto_bar_uses_the_weekend_price():
    meta = pd.DataFrame({"class": ["crypto", "equity"], "invert": False}, index=["C", "E"])
    f = lambda idx, v: pd.DataFrame({k: v for k in ("High", "Low", "Close", "Volume")}, idx, dtype=float)
    fri, sun, mon = pd.to_datetime(["2026-12-18", "2026-12-20", "2026-12-21"])
    out, seen = data.assemble(meta, {"C": f([fri, sun], [100, 90]), "E": f([fri, mon], [10, 11])})
    assert out["Close"].at[mon, "C"] == 90 and seen["C"] == sun


def test_pairs_need_a_real_tie():
    rng = np.random.default_rng(4)
    x = np.cumsum(rng.normal(size=504) * .012)
    gap = np.zeros(504)
    for i in range(1, 504):
        gap[i] = .92 * gap[i - 1] + rng.normal() * .01
    good = pairs.test_pair(1.1 * x + gap, x)
    bad = pairs.test_pair(np.cumsum(rng.normal(size=504) * .012), x)
    assert good["p"] < .01 and 4 < good["half_life"] < 20 and bad["p"] > .05


def test_ledger_never_rewrites_history(tmp_path):
    row = lambda c: pd.DataFrame([dict(date="2026-01-05", symbol="X", call=c, score=80, trend=60, price=1.0, engine="t")])
    assert ledger.append(tmp_path, row("BUY")) == 1
    assert ledger.append(tmp_path, row("SELL")) == 0
    assert list(ledger.read(tmp_path).call) == ["BUY"]


def test_ledger_marks_calls_fairly(tmp_path, rules):
    idx = pd.bdate_range("2026-01-01", periods=60)
    c = pd.DataFrame({"UP": np.linspace(100, 160, 60), "FLAT": 100.0, "DOWN": np.linspace(100, 60, 60)}, idx)
    ledger.append(tmp_path, pd.DataFrame([dict(date=str(idx[5].date()), symbol=s, call=k, score=1, trend=1, price=1, engine="t")
                                          for s, k in (("UP", "BUY"), ("DOWN", "SELL"), ("FLAT", "HOLD"))]))
    r = ledger.review(tmp_path, c, 21, rules["live_money_gate"])
    assert r["finished"] == 2 and r["hit"] == 1.0 and r["ready"] is False


def test_llm_cannot_add_numbers(monkeypatch):
    import requests
    items = [dict(title="Season", text="Growth is rising at 52% confidence and stress is low across the board right now.")]
    for k, v in dict(LLM_API_KEY="x", LLM_BASE_URL="https://e.test", LLM_MODEL="m").items():
        monkeypatch.setenv(k, v)

    class R:
        def __init__(self, t): self.t = t
        def json(self): return {"choices": [{"message": {"content": self.t}}]}
    ok = "Growth looks to be rising, with 52% confidence, while market stress remains low across the board for the time being."
    monkeypatch.setattr(requests, "post", lambda *a, **k: R(ok))
    assert explain.polish(items) == ok
    monkeypatch.setattr(requests, "post", lambda *a, **k: R(ok + " Expect gold to gain 20% soon."))
    assert explain.polish(items) is None


def test_config_loads():
    a = load_assets()
    assert len(a) > 100 and a.watch.sum() > 10 and all(SYMBOL_RE.match(s) for s in a.index)
    assert all(v["lag"] >= 1 for v in load_macro().values())
    for bad in ("$(rm)", "a b", "AAPL;ls", "../x", ""):
        assert not SYMBOL_RE.match(bad)
