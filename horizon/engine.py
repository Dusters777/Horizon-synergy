"""Runs the whole machine once and writes what the dashboard reads."""
from __future__ import annotations

import datetime as dt
import json
import pathlib
import time

import numpy as np
import pandas as pd

from . import __version__, explain, features, ledger, pairs, regime, relations, risk
from .config import ROOT, load_assets, load_constitution, load_extras, load_macro
from .explain import finite
from .model import Model, calibrate, eligibility, targets
from .stats import nw_t


def analyse(market, rules, use_gbm=True):
    """Everything up to and including scores. Pure function of the market it is given."""
    h = rules["horizon_days"]
    vol = features.ewvol(market.ret)
    reg = regime.build(market)
    fwd, ts = targets(market, vol, h)
    ok, why_not = eligibility(market, vol, rules["eligibility"])
    F, extra = features.build(market, reg, ts, h)
    m = Model(market, F, ts, ok, reg, h, use_gbm=use_gbm).fit()
    return dict(vol=vol, regime=reg, fwd=fwd, ts=ts, ok=ok, why_not=why_not, F=F, extra=extra, model=m,
                trend=features.trend_score(market))


def _regime_block(reg):
    p, dials = reg["probs"].ffill(limit=10), reg["dials"].ffill(limit=10)
    now = p.iloc[-1].fillna(0.25)
    ago = p.iloc[-22] if len(p) > 22 and p.iloc[-22].notna().all() else None
    comps = {}
    for d, c in reg["components"].items():
        comps[d] = sorted((dict(name=k, z=finite(v.ffill(limit=70).iloc[-1], 2), before=finite(v.ffill(limit=70).iloc[-64], 2) if len(v) > 64 else None)
                           for k, v in c.items()), key=lambda r: -abs(r["z"] or 0))
    wk = dials.iloc[-252 * 6::10]
    return dict(season=str(now.idxmax()), confidence=float(now.max()), probs={k: float(v) for k, v in now.items()},
                season_before=None if ago is None else str(ago.idxmax()), stress=float(np.nan_to_num(reg["stress"].ffill(limit=10).iloc[-1], nan=.5)),
                dials={k: finite(v, 2) for k, v in dials.iloc[-1].items()}, components=comps,
                history=dict(dates=[str(x.date()) for x in wk.index], **{k: [finite(v, 2) for v in wk[k]] for k in dials}),
                labels={k: dict(name=n, about=a) for k, (n, a) in regime.SEASONS.items()})


def _season_table(market, A, rules):
    """What did best in each season? Averages per month, with a warning when there is little evidence."""
    p, y = A["regime"]["probs"], A["fwd"].where(A["ok"])
    p, out = p.dropna(), {}
    if p.empty:
        return out
    top = p.idxmax(axis=1)
    names = [s for s in ("SPY", "QQQ", "EEM", "TLT", "IEF", "HYG", "GC=F", "SI=F", "HG=F", "CL=F", "XLE", "XLK", "XLU", "GDX", "BTC-USD") if s in y]
    wk = y.index[y.index.day_of_week == 2]
    for q in p:
        k = [d for d in wk if top.get(d) == q]
        g = y.loc[k, names]
        out[q] = [dict(asset=s, avg=finite(g[s].mean()), up=finite((g[s].dropna() > 0).mean()), months=int(g[s].notna().sum() / 4.2)) for s in names]
    return out


def run(market, rules, root=ROOT, out_dir=None, headlines=True, placebos=100, write_ledger=True, use_gbm=True, extras=()):
    t0 = time.time()
    root, out_dir = pathlib.Path(root), pathlib.Path(out_dir or ROOT / "docs" / "data")
    say = lambda s: print(f"[{time.time() - t0:6.1f}s] {s}", flush=True)
    A = analyse(market, rules, use_gbm)
    model, meta, today = A["model"], market.meta, market.dates[-1]
    say(f"scores ready; model start {market.dates[model.start].date() if model.start else 'never'}")
    bt = risk.backtest(model, market, A["trend"], A["vol"], A["regime"], rules, placebos)
    say("backtest done")
    lab, Z = relations.lab(market, A["vol"], A["ok"])
    rip = relations.ripple(market, A["vol"], A["ok"], Z)
    say(f"lab tested {lab['tested']} hypotheses, {lab['confirmed']} confirmed")
    pr = pairs.run(market, rules)
    say(f"pairs: {len(pr['pairs'])} selected from {pr['tested']}")
    cal = calibrate(model, A["fwd"])

    cols = list(market.close)
    score, trend = model.score.iloc[-1], A["trend"].iloc[-1]
    prev = _previous(out_dir)
    was = np.array([(bt or {}).get("last_long", {}).get(c, False) for c in cols])
    ic_m, ic_t, ic_n = nw_t(model.oos_ic.values)
    grade, etext, trust = explain.evidence_text(ic_t, ic_m, ic_n / 4.2, model.start, (bt or {}).get("summary"))
    ev_t = float(model.evidence_t.iloc[-1]) if trust else 0.0        # no Strong calls until it has beaten the simple alternative
    score = score.copy()
    lev = {s: meta.at[s, "parent"] for s in cols if meta.at[s, "leverage"] != 1 and meta.at[s, "parent"] in cols}
    for s, par in lev.items():                                       # a 2x fund is a bet on its parent, so it takes the parent's score
        score[s] = score[par]
    calls = risk.decide(score.values, trend.reindex(cols).values, was, ev_t, rules)
    okay = A["ok"].iloc[-1]
    stress = float(np.nan_to_num(A["regime"]["stress"].ffill(limit=10).iloc[-1], nan=.5))
    vol_y = (A["vol"].iloc[-1] * np.sqrt(252)).values
    exposure = risk.brake((bt or {}).get("drawdown", 0.0), stress, rules)
    train = model.train_cols
    c2 = np.where(train & okay.values, calls, risk.HOLD)
    R = np.nan_to_num(np.expm1(market.ret.values[-126:]))
    weights = risk.size(c2, np.nan_to_num(score.values, nan=0), vol_y, R.T @ R / len(R), model.cls, rules, exposure)

    assets = []
    stale_cut = today - pd.tseries.offsets.BDay(rules["eligibility"]["max_stale_days"])
    for i, s in enumerate(cols):
        px = market.close[s].dropna()
        if px.empty:
            continue
        old = market.last_seen.get(s, px.index[-1]) < stale_cut
        blocked = [k for k, v in A["why_not"].items() if bool(v[s].iloc[-1])]
        if old:
            blocked = ["no fresh price"]
        inv = bool(meta.at[s, "invert"])
        src = cols.index(lev.get(s, s))
        contrib = {k: float(model.contrib[j, -1, src] / model.scale[-1]) if np.isfinite(model.scale[-1]) else 0.0
                   for j, k in enumerate(model.names)}
        pro, con = explain.reasons(contrib)
        good = okay[s] and not old and model.start is not None
        call = risk.CALLS[calls[i]] if good else "NOT SCORED"
        sc = float(score[s]) if good else None
        tr = finite(trend[s], 1)
        note = None
        if not good:
            note = f"Not scored: {blocked[0]}." if blocked else "Not scored: not enough evidence yet."
        elif call == "WATCH":
            note = f"The score is high but the trend is still falling ({tr:.0f}), so the rules say wait for it to turn."
        why = note if not good else explain.sentence(meta.at[s, "name"], call, sc, pro, con, note)
        if good and meta.at[s, "leverage"] > 1:
            why += (f" The score is for {meta.at[lev[s], 'name'].lower()} itself." if s in lev else "") + \
                f" This {int(meta.at[s, 'leverage'])}x daily fund also loses value in choppy markets."
        b = next((b for b in cal if sc is not None and b["lo"] <= sc < b["hi"] + (b["hi"] == 100)), None)
        r = lambda n: finite(px.iloc[-1] / px.iloc[-1 - n] - 1) if len(px) > n else None
        step = px.iloc[-252:]
        assets.append(dict(
            symbol=s, order=i, target=finite(meta.at[s, "target"], 8), target2=finite(meta.at[s, "target2"], 8), name=meta.at[s, "name"], cls=meta.at[s, "class"], watch=bool(meta.at[s, "watch"]), cg=meta.at[s, "cg"],
            leverage=int(meta.at[s, "leverage"]), invert=inv, price=finite(1 / px.iloc[-1] if inv else px.iloc[-1], 8), asof=str(px.index[-1].date()),
            d1=r(1), w1=r(5), m1=r(21), m3=r(63), y1=r(252), vol=finite(vol_y[i]), score=finite(sc, 1), trend=tr, call=call, why=why,
            blocked=blocked if not good else [], pro=[{**x, "push": round(x["push"], 3)} for x in pro],
            con=[{**x, "push": round(x["push"], 3)} for x in con], gap=finite(A["extra"]["gap"][s].iloc[-1], 2),
            beta=A["extra"]["betas"].get(s), odds=None if b is None else dict(beat=round(b["beat"], 3), up=round(b["up"], 3), months=b["months"]),
            weight=finite(weights[i]) if good and train[i] else 0.0, ta={k: finite(v, 6) for k, v in features.technicals(market, s).items()},
            factors={k: finite(A["F"][k][s].iloc[-1], 2) for k in model.names},
            hist=dict(start=str(step.index[0].date()), dates=[str(d.date()) for d in step.index[::3]] + [str(step.index[-1].date())],
                      px=[finite(1 / v if inv else v, 6) for v in list(step.iloc[::3]) + [step.iloc[-1]]])))
    rank = {"STRONG BUY": 0, "BUY": 1, "WATCH": 2, "HOLD": 3, "REDUCE": 4, "SELL": 5, "NOT SCORED": 6}
    assets.sort(key=lambda a: (rank[a["call"]], -(a["score"] or 0)))
    wild = [a["symbol"] for a in assets if not a["watch"] and a["leverage"] == 1 and a["call"] in ("STRONG BUY", "BUY")][:10]
    avoid = [a["symbol"] for a in reversed([a for a in assets if not a["watch"] and a["call"] in ("REDUCE", "SELL")])][:5]

    past = {a["symbol"]: a["call"] for a in prev.get("assets", [])} if prev else {}
    names = dict(meta["name"])
    d = dict(
        engine=__version__, generated=dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), asof=str(today.date()),
        constitution={k: v for k, v in rules.items()}, exposure=round(exposure, 3), regime=_regime_block(A["regime"]), assets=assets,
        wildcards=wild, avoid=avoid, changes=[dict(symbol=a["symbol"], name=a["name"], **{"from": past[a["symbol"]], "to": a["call"]})
                                              for a in assets if past.get(a["symbol"]) and past[a["symbol"]] != a["call"]],
        evidence=dict(grade=grade, text=etext, t=round(ic_t, 2), ic=round(ic_m, 4), months=round(ic_n / 4.2)), calibration=cal, health=market.health)
    d["briefing"] = explain.briefing(d)
    d["assets"] += [dict(symbol=x["symbol"], order=len(cols) + i, name=x["name"], cls=x["class"], watch=True, leverage=1, invert=False, dex=x.get("dex"),
                         target=x.get("target"), call="NOT SCORED", why="Not scored: no free price history to test. " + x.get("note", ""),
                         blocked=["no free price history"], pro=[], con=[], weight=0.0, ta={}, price=None, score=None, trend=None)
                    for i, x in enumerate(extras)]
    d["briefing_ai"] = explain.polish(d["briefing"])
    if headlines:
        from .data import fetch_headlines
        want = [a for a in assets if a["call"] != "NOT SCORED" and (a["watch"] or a["symbol"] in wild)][:24]
        d["headlines"] = fetch_headlines({a["symbol"]: f'"{names[a["symbol"]]}" {"price" if a["cls"] in ("crypto", "metal", "commodity", "fx") else "stock"}'
                                          for a in want}, market.health)
    if write_ledger:
        rows = pd.DataFrame([dict(date=str(today.date()), symbol=a["symbol"], call=a["call"], score=a["score"], trend=a["trend"],
                                  price=a["price"], engine=__version__) for a in assets if a["call"] != "NOT SCORED"])
        if len(rows):
            say(f"ledger: {ledger.append(root, rows)} new calls recorded")
    live = ledger.review(root, market.close, rules["horizon_days"], rules["live_money_gate"])

    # weekly returns, for the portfolio page's risk maths in the browser
    wk = np.log(market.close).iloc[::-5].iloc[::-1].diff().iloc[-156:]
    returns = dict(dates=[str(x.date()) for x in wk.index], r={c: [finite(v, 4) for v in wk[c]] for c in cols})
    research = dict(factors=model.factor_report(), lab=lab, ripple=rip, seasons=_season_table(market, A, rules), live=live,
                    backtest=None if bt is None else dict(**bt["summary"], curve=_curve(bt["curves"])),
                    gbm=dict(used=bool(model.gbm_votes[-1]), ic=finite(nw_t(model.ic_gbm)[0]) if hasattr(model, "ic_gbm") else None,
                             t=finite(nw_t(model.ic_gbm)[1], 2) if hasattr(model, "ic_gbm") else None,
                             linear_ic=finite(nw_t(np.where(np.isfinite(model.ic_gbm), model.ic_lin, np.nan))[0]) if hasattr(model, "ic_gbm") else None),
                    pairs=dict(pairs=pr["pairs"], tested=pr["tested"], avg_corr=finite(pr["avg_corr"], 2), record={**pr["record"], "verdict": explain.pairs_text(pr["record"])},
                               curve=_curve(pr["curve"].to_frame("pairs")) if len(pr["curve"]) else None))
    for p in pr["pairs"]:
        p["names"] = [names[p["y"]], names[p["x"]]]
    out_dir.mkdir(parents=True, exist_ok=True)
    for name, x in (("signals", d), ("research", research), ("returns", returns)):
        (out_dir / f"{name}.json").write_text(json.dumps(_plain(x), separators=(",", ":"), allow_nan=False))
    (out_dir / "briefing.md").write_text(_markdown(d))
    say(f"wrote {out_dir}")
    return d, research


def _curve(df, n=500):
    k = max(1, len(df) // n)
    x = pd.concat([df.iloc[::k], df.iloc[[-1]]])
    x = x[~x.index.duplicated()]
    return dict(dates=[str(i.date()) for i in x.index], **{c: [finite(v) for v in x[c]] for c in x})


def _previous(out_dir):
    try:
        return json.loads((out_dir / "signals.json").read_text())
    except (OSError, ValueError):
        return None


def _plain(x):
    if isinstance(x, dict):
        return {str(k): _plain(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [_plain(v) for v in x]
    if isinstance(x, np.generic):
        x = x.item()
    if isinstance(x, float):
        return x if np.isfinite(x) else None
    return x


def _markdown(d):
    L = [f"# Horizon Synergy briefing, {d['asof']}", ""]
    L += [f"**{b['title']}.** {b['text']}\n" for b in d["briefing"]]
    L += ["| Asset | Call | Score | Trend | Month |", "|---|---|---|---|---|"]
    for a in d["assets"]:
        if a["call"] != "NOT SCORED" and (a["watch"] or a["symbol"] in d["wildcards"]):
            L.append(f"| {a['name']} | {a['call'].title()} | {a['score']:.0f} | {a['trend'] or 0:.0f} | {explain.pct(a['m1'] or 0)} |")
    return "\n".join(L + ["", "Research output, not financial advice.", ""])


def live(root=ROOT, out_dir=None, **kw):
    from .data import load_market
    rules = load_constitution()
    return run(load_market(load_assets(), load_macro()), rules, root, out_dir, extras=load_extras(), **kw)
