"""The "why?" engine. Plain English built only from numbers the engine computed.

The words can never change a score. If a free LLM key is present it may rewrite the daily briefing for
readability, and its version is thrown away if it contains any number that is not in the original.
"""
from __future__ import annotations

import os
import re

import numpy as np

from .features import FACTORS
from .regime import SEASONS

SAY = {  # factor: (when it helps, when it hurts)
    "trend": ("its trend is up across fast and slow speeds", "its trend is down across fast and slow speeds"),
    "momentum": ("it has been a strong performer over the past year", "it has been a weak performer over the past year"),
    "breakout": ("it is trading near the top of its one-year range", "it is trading near the bottom of its one-year range"),
    "snapback": ("it fell sharply this week, which often reverses", "it ran up sharply this week, which often reverses"),
    "stretch": ("it is cheap against its own three-year average", "it is expensive against its own three-year average"),
    "calm": ("it is calmer than others in its class", "it is jumpier than others in its class"),
    "money_flow": ("volume is flowing in", "volume is flowing out"),
    "macro_tailwind": ("rates, the dollar, oil and credit are pushing it up", "rates, the dollar, oil and credit are pushing against it"),
    "season_fit": ("it has tended to do well in this economic season", "it has tended to do poorly in this economic season"),
    "anomaly": ("it has dropped more than macro forces explain", "it has risen more than macro forces explain"),
    "crowding": ("speculators are unusually bearish, leaving room to be wrong", "speculators are already crowded in"),
    "attention": ("public interest is rising", "public interest is fading"),
    "network": ("network use is growing faster than price", "price has outrun network use"),
}


def reasons(contrib: dict, top=3):
    """Largest pushes for and against, by actual share of the score."""
    items = sorted(((k, v) for k, v in contrib.items() if abs(v) > 0.02), key=lambda kv: -abs(kv[1]))
    pro = [dict(key=k, label=FACTORS[k][0], push=v, text=SAY[k][0]) for k, v in items if v > 0][:top]
    con = [dict(key=k, label=FACTORS[k][0], push=v, text=SAY[k][1]) for k, v in items if v < 0][:top]
    return pro, con


def sentence(name, call, score, pro, con, note=None):
    lead = f"{name} scores {score:.0f}"
    p, c = [x["text"] for x in pro[:2]], [x["text"] for x in con[:2]]
    if note:
        return f"{lead}. {note}"
    if score >= 50:
        s = f"{lead} because {' and '.join(p)}." if p else f"{lead}, with no strong push either way."
        return s + (f" Working against it: {c[0]}." if c else "")
    s = f"{lead} because {' and '.join(c)}." if c else f"{lead}, with no strong push either way."
    return s + (f" In its favor: {p[0]}." if p else "")


def pct(x, d=1):
    return f"{x * 100:+.{d}f}%"


def briefing(d: dict) -> list[dict]:
    """Five short paragraphs a busy person can read in under a minute."""
    out, r = [], d["regime"]
    name, desc = SEASONS[r["season"]]
    lead = "clearly" if r["confidence"] > .6 else "probably"
    word = lambda v: "high" if v >= .8 else "raised" if v >= .6 else "normal" if v >= .35 else "low"
    text = f"The economy is {lead} in {name} ({desc.lower()}), at {r['confidence'] * 100:.0f}% confidence. Market stress is {word(r['stress'])}."
    if r["confidence"] < .40:
        text = (f"No clear season. Growth and inflation are both close to normal, and the best guess, {name}, gets only "
                f"{r['confidence'] * 100:.0f}%. Market stress is {word(r['stress'])}.")
    elif r.get("season_before") and r["season_before"] != r["season"]:
        text += f" A month ago it looked like {SEASONS[r['season_before']][0]}."
    out.append(dict(title="Season", text=text))

    ch = d.get("changes", [])
    if ch:
        out.append(dict(title="Changed since the last run", text="; ".join(
            f"{c['name']} went from {c['from'].title()} to {c['to'].title()}" for c in ch[:5]) + "."))
    longs = [a for a in d["assets"] if a["call"] in ("STRONG BUY", "BUY")]
    watch = [a for a in longs if a["watch"]]
    if watch:
        out.append(dict(title="On your watchlist", text=" ".join(a["why"] for a in watch[:2])))
    else:
        out.append(dict(title="On your watchlist", text="Nothing on the default watchlist earns a Buy today."))
    wild = d.get("wildcards", [])
    if wild:
        by = {a["symbol"]: a for a in d["assets"]}
        out.append(dict(title="Wildcards", text="Outside your list, the strongest are " +
                        ", ".join(f"{by[w]['name']} ({by[w]['score']:.0f})" for w in wild[:3]) + "."))
    odd = [a for a in d["assets"] if a.get("gap") is not None and abs(a["gap"]) >= 2 and a["call"] != "NOT SCORED"]
    if odd:
        a = max(odd, key=lambda x: abs(x["gap"]))
        out.append(dict(title="Biggest anomaly", text=f"{a['name']} has moved {abs(a['gap']):.1f} standard deviations "
                        f"{'above' if a['gap'] > 0 else 'below'} what macro forces explain over the past month. Find out why before acting."))
    ev = d["evidence"]
    out.append(dict(title="How much to trust this", text=ev["text"]))
    return out


def evidence_text(t, ic, months, start, bt=None):
    """Two separate questions. Can it rank? And did ranking make more money than not bothering?

    The grade is set by the WEAKER answer. Returns (grade, text, whether Strong calls are allowed).
    """
    if start is None or not bt:
        return "NONE", "There is not enough history to judge the model yet, so scores are held near neutral.", False
    a, b, better = bt["strategy"], bt["benchmark"], bt["vs_benchmark"]["p_better"]
    money = (f"Since {bt['start'][:4]}, following it would have made {a['cagr'] * 100:.1f}% a year after costs with a worst loss of "
             f"{abs(a['maxdd']) * 100:.0f}%. Simply owning a bit of everything made {b['cagr'] * 100:.1f}% with a worst loss of {abs(b['maxdd']) * 100:.0f}%.")
    if t < 1:
        return "NONE", f"In {months:.0f} months of unseen history the rankings were no better than guessing (t = {t:.1f}). {money} " \
                       "Read the scores as a description, not a forecast.", False
    rank = f"In {months:.0f} months of unseen history its rankings were slightly better than chance (t = {t:.1f})."
    if better < 0.90:
        return "UNPROVEN", f"{rank} That has not yet turned into a clear advantage. {money} Strong calls stay off until it does.", False
    if better >= 0.975 and t >= 3 and bt["placebo"]["beaten"] >= 0.95:
        return "STRONG", f"{rank} {money} That gap is unlikely to be luck.", True
    return "MODERATE", f"{rank} {money} That gap is probably not luck, but expect long stretches when it is wrong.", True


def pairs_text(r):
    if not r["trades"]:
        return "No pair has passed the test often enough to judge this method."
    if r["sharpe"] < 0.3:
        return (f"Tested over {r['years']:.0f} years and {r['trades']} trades, this method returned {r['cagr'] * 100:+.1f}% a year after costs. "
                "It is not a money-maker on its own. Use it to spot unusual gaps worth investigating.")
    return f"Tested over {r['years']:.0f} years and {r['trades']} trades, this method returned {r['cagr'] * 100:+.1f}% a year after costs."


def numbers(text):
    return set(re.findall(r"\d+(?:\.\d+)?", text))


def polish(items, timeout=60):
    """Optional. Any OpenAI-compatible endpoint works, including NVIDIA's free NIM models."""
    key, base, name = (os.environ.get(k, "").strip() for k in ("LLM_API_KEY", "LLM_BASE_URL", "LLM_MODEL"))
    if not (key and base and name):
        return None
    import requests
    src = "\n".join(f"{i['title']}: {i['text']}" for i in items)
    try:
        r = requests.post(base.rstrip("/") + "/chat/completions", timeout=timeout, headers={"Authorization": f"Bearer {key}"}, json=dict(
            model=name, temperature=0.2, max_tokens=500, messages=[
                dict(role="system", content="Rewrite this market briefing as one clear paragraph for a smart non-expert. Use only facts and "
                     "numbers that appear in it. Keep every caveat. Add no advice, no forecasts and no new numbers."),
                dict(role="user", content=src)]))
        text = r.json()["choices"][0]["message"]["content"].strip()
        text = re.sub(r"<think>.*?</think>", "", text, flags=re.S).strip()
    except Exception as e:  # noqa: BLE001 - never print the key
        print(f"LLM rewrite skipped: {type(e).__name__}")
        return None
    extra = numbers(text) - numbers(src)
    if extra or not 80 < len(text) < 2500:
        print("LLM rewrite rejected: it contained numbers the engine never produced" if extra else "LLM rewrite rejected: bad length")
        return None
    return text


def finite(x, nd=4):
    return None if x is None or not np.isfinite(x) else round(float(x), nd)
