"""The tests that matter most: can this engine fool itself?"""
import numpy as np
import pandas as pd
import pytest

from horizon import engine, relations, risk
from horizon.data import lagged
from worlds import world


@pytest.mark.parametrize("back", [3, 170])
def test_no_look_ahead(planted, planted_run, rules, back):
    """Hide the future completely. Yesterday's scores must come out identical, to the last decimal."""
    d = planted.dates[-back]
    then = engine.analyse(planted.upto(d), rules)
    for name, full, cut in (("score", planted_run["model"].score, then["model"].score), ("trend", planted_run["trend"], then["trend"])):
        a, b = full.loc[:d].iloc[-300:], cut.iloc[-300:]
        pd.testing.assert_frame_equal(a, b, check_exact=False, atol=1e-6, obj=f"{name} seen from {d.date()}")
    assert then["model"].score.iloc[-1].notna().sum() > 20


def test_macro_data_waits_until_it_was_published():
    cal = pd.bdate_range("2024-01-01", "2024-04-30")
    cpi = pd.Series([1.0, 2.0], pd.to_datetime(["2024-01-01", "2024-02-01"]))
    s = lagged(cpi, 45, cal)
    assert np.isnan(s["2024-02-14"]) and s["2024-02-15"] == 1.0
    assert s["2024-03-15"] == 1.0 and s["2024-03-18"] == 2.0


def test_noise_earns_no_trust(noise_run):
    assert abs(noise_run["model"].evidence_t.iloc[-1]) < 2


def test_real_edge_is_found(planted_run):
    m = planted_run["model"]
    assert m.evidence_t.iloc[-1] > 5
    states = {f["key"]: f["state"] for f in m.factor_report()}
    assert states["trend"] == "active" and states["snapback"] == "retired"


def test_lab_confirms_nothing_in_noise():
    """Six different meaningless worlds, thousands of hypotheses. Allowed: one false alarm in total."""
    from horizon.features import ewvol
    tested = confirmed = 0
    for s in range(40, 46):
        m = world(n=40, years=12, seed=s)
        r, _ = relations.lab(m, ewvol(m.ret), m.close.notna())
        tested, confirmed = tested + r["tested"], confirmed + r["confirmed"]
    assert tested > 4000 and confirmed <= 1


def test_lab_finds_a_planted_ripple():
    """Make copper follow oil a month later. The lab should catch it."""
    m = world(n=30, years=20, seed=8)
    lp = np.log(m.close)
    z = (lp["CL=F"].diff(21) / lp["CL=F"].diff(21).std()).fillna(0)
    lp["HG=F"] += (0.0035 * z.shift(2).rolling(21).mean().fillna(0)).cumsum()
    m.close["HG=F"] = np.exp(lp["HG=F"])
    from horizon.features import ewvol
    r, _ = relations.lab(m, ewvol(m.ret), m.close.notna())
    assert any(f["driver"] == "oil" and f["asset"] == "HG=F" and f["confirmed"] for f in r["findings"])


def test_shuffled_scores_do_not_beat_real_ones(planted, planted_run, rules):
    bt = risk.backtest(planted_run["model"], planted, planted_run["trend"], planted_run["vol"], planted_run["regime"], rules, placebos=15)
    assert bt["summary"]["placebo"]["beaten"] > 0.9
    assert bt["summary"]["strategy"]["sharpe"] > bt["summary"]["benchmark"]["sharpe"]


def test_benchmark_is_a_fair_opponent(rules):
    """Beating a rival that was tied to its chair proves nothing. With 150 assets the benchmark must still be invested."""
    m = world(n=150, years=5, seed=9)
    from horizon.features import ewvol
    from horizon.risk import simulate
    T, N = m.close.shape
    flat = np.full((T, N), 50.0)
    r = simulate(flat, flat, np.zeros(T), np.zeros(T), m.ret.values, ewvol(m.ret).values, m.meta["class"].values, rules, 300,
                 mode="benchmark", days=m.dates.day_of_week == 2)
    assert r["gross"][60:].mean() > 0.6
