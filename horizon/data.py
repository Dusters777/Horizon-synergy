"""Data layer. Every source is free and none needs a key.

Three rules:
  1. A source that fails is reported in the health list. It never stops the run
     and it is never silently replaced by a made-up number.
  2. Macro numbers appear on the day the public could see them, not the day they describe.
  3. Everything downstream reads one object, `Market`, on one business-day calendar.
"""
from __future__ import annotations

import datetime as dt
import io
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field

import numpy as np
import pandas as pd
import requests

UA = {"User-Agent": "horizon-synergy/1.0 (+https://github.com/Dusters777/horizon-synergy)"}
BROWSER_UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36"}
START = "2005-01-01"


@dataclass
class Market:
    meta: pd.DataFrame
    close: pd.DataFrame
    high: pd.DataFrame
    low: pd.DataFrame
    volume: pd.DataFrame
    macro: pd.DataFrame                       # as the public could see it on each date
    alt: dict = field(default_factory=dict)   # name -> frame of dates x assets, or series
    health: list = field(default_factory=list)
    last_seen: dict = field(default_factory=dict)  # symbol -> last real price date

    @property
    def dates(self):
        return self.close.index

    @property
    def ret(self):
        return np.log(self.close).diff()

    def upto(self, date) -> "Market":
        """The same market, seen from `date`. Used to prove nothing looks ahead."""
        cut = lambda x: x.loc[:date]
        return Market(self.meta, cut(self.close), cut(self.high), cut(self.low), cut(self.volume),
                      cut(self.macro), {k: cut(v) for k, v in self.alt.items()}, self.health, self.last_seen)


def get(url, params=None, timeout=30, tries=3, headers=None):
    err = None
    for i in range(tries):
        try:
            r = requests.get(url, params=params, timeout=timeout, headers=headers or UA)
            if r.status_code == 200:
                return r
            err = f"HTTP {r.status_code}"
            if r.status_code in (400, 403, 404):
                break
        except requests.RequestException as e:
            err = type(e).__name__
        time.sleep(1.5 * (i + 1))
    raise RuntimeError(err)


# ---------------------------------------------------------------- prices
def _yahoo_batch(symbols, start):
    import yfinance as yf
    df = yf.download(symbols, start=start, auto_adjust=True, progress=False,
                     group_by="ticker", threads=True, timeout=30)
    out = {}
    for s in symbols:
        try:
            x = df[s] if isinstance(df.columns, pd.MultiIndex) else df
            x = x[["High", "Low", "Close", "Volume"]].dropna(subset=["Close"])
            if len(x):
                x.index = pd.to_datetime(x.index).tz_localize(None).normalize()
                out[s] = x[~x.index.duplicated(keep="last")]
        except KeyError:
            continue
    return out


def _yahoo_direct(sym, start):
    p1 = int(pd.Timestamp(start).timestamp())
    r = get(f"https://query2.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(sym)}",
            {"period1": p1, "period2": int(time.time()), "interval": "1d"}, headers=BROWSER_UA)
    j = r.json()["chart"]["result"][0]
    q = j["indicators"]["quote"][0]
    df = pd.DataFrame({"High": q["high"], "Low": q["low"], "Close": q["close"], "Volume": q["volume"]},
                      index=pd.to_datetime(j["timestamp"], unit="s").normalize(), dtype=float)
    adj = (j["indicators"].get("adjclose") or [{}])[0].get("adjclose")
    if adj:
        ratio = pd.Series(adj, index=df.index, dtype=float) / df["Close"]
        df[["High", "Low", "Close"]] = df[["High", "Low", "Close"]].mul(ratio, axis=0)
    df = df.dropna(subset=["Close"])
    return df[~df.index.duplicated(keep="last")]


def _stooq(sym, start):
    s = sym.lower()
    if s.endswith("=f"):
        s = s[:-2] + ".f"
    elif s.endswith("-usd"):
        s = s[:-4] + ".v"
    elif any(c in s for c in "=^"):
        raise RuntimeError("not on Stooq")
    else:
        s = s.replace(".", "-") + ".us"
    r = get("https://stooq.com/q/d/l/", {"s": s, "i": "d"}, headers=BROWSER_UA)
    df = pd.read_csv(io.StringIO(r.text))
    if "Close" not in df:
        raise RuntimeError("no data")
    df = df.set_index(pd.to_datetime(df["Date"])).loc[start:]
    if "Volume" not in df:
        df["Volume"] = np.nan
    return df[["High", "Low", "Close", "Volume"]].astype(float)


def clean(x: pd.DataFrame, crypto=False) -> pd.DataFrame:
    """Drop impossible prices and one-day glitches that fully reverse the next day."""
    x = x.where(x > 0)
    x["Close"] = x["Close"].where(np.isfinite(x["Close"]))
    x = x.dropna(subset=["Close"])
    r = np.log(x["Close"]).diff()
    nxt = r.shift(-1)
    glitch = (r.abs() > (0.60 if crypto else 0.25)) & ((r + nxt).abs() < 0.15 * r.abs())
    return x[~glitch]


def fetch_prices(meta, start=START, health=None):
    health = health if health is not None else []
    symbols, got, via = list(meta.index), {}, {}
    try:
        for i in range(0, len(symbols), 50):
            batch = _yahoo_batch(symbols[i:i + 50], start)
            got.update(batch)
            via.update({s: "Yahoo Finance" for s in batch})
            time.sleep(1)
    except Exception as e:  # noqa: BLE001 - backups follow
        health.append(dict(source="Yahoo Finance (batch)", ok=False, note=f"{type(e).__name__}: {e}"[:160]))
    missed = [s for s in symbols if s not in got]
    if missed and got:                         # a busy free feed often answers on the second ask
        time.sleep(15)
        try:
            again = _yahoo_batch(missed, start)
            got.update(again)
            via.update({s: "Yahoo Finance" for s in again})
        except Exception:  # noqa: BLE001 - backups follow
            pass
    for s in [s for s in symbols if s not in got]:
        for name, fn in (("Yahoo Finance (direct)", _yahoo_direct), ("Stooq", _stooq)):
            try:
                df = fn(s, start)
                if len(df):
                    got[s], via[s] = df, name
                    break
            except Exception:  # noqa: BLE001
                continue
    missing = [s for s in symbols if s not in got]
    counts = pd.Series(via).value_counts().to_dict() if via else {}
    health.append(dict(source="Prices", ok=bool(got) and len(missing) <= 0.1 * len(symbols),
                       note=", ".join(f"{v} from {k}" for k, v in counts.items())
                            + (f"; missing: {', '.join(missing)}" if missing else "")))
    return got, via


def last_complete_day(now=None) -> pd.Timestamp:
    """Only finished trading days count. Before 22:00 UTC, today's bar is still being drawn."""
    now = now or dt.datetime.now(dt.timezone.utc)
    d = pd.Timestamp(now.date())
    return d if now.hour >= 22 else d - pd.Timedelta(days=1)


def assemble(meta, raw):
    """Put every asset on one weekday calendar. Weekend crypto trading rolls into Friday-to-Monday moves."""
    frames, last_seen = {}, {}
    for s, x in raw.items():
        x = clean(x.copy(), meta.at[s, "class"] == "crypto")
        if x.empty:
            continue
        if meta.at[s, "invert"]:
            x = pd.DataFrame({"High": 1 / x["Low"], "Low": 1 / x["High"], "Close": 1 / x["Close"],
                              "Volume": x["Volume"]})
        x["High"], x["Low"] = x[["High", "Close"]].max(axis=1), x[["Low", "Close"]].min(axis=1)
        last_seen[s] = x.index[-1]
        if meta.at[s, "class"] == "crypto":     # if Monday's bar is late, Sunday's price is the best one, not Friday's
            days = pd.date_range(x.index[0], x.index[-1] + pd.Timedelta(days=2))
            px = x[["High", "Low", "Close"]].reindex(days).ffill(limit=3)
            x = px.join(x["Volume"])
        frames[s] = x
    if not frames:
        raise RuntimeError("No prices from any source. Nothing to analyse.")
    first, last = min(f.index[0] for f in frames.values()), max(last_seen.values())
    cal = pd.bdate_range(first, last)
    out = {}
    for f in ("Close", "High", "Low", "Volume"):
        p = pd.DataFrame({s: frames[s][f].reindex(cal) for s in meta.index if s in frames})
        out[f] = p if f == "Volume" else p.ffill(limit=5)
    return out, last_seen


# ---------------------------------------------------------------- macro
def lagged(s: pd.Series, lag: int, cal: pd.DatetimeIndex) -> pd.Series:
    """Move each observation to the date it became public, then carry it forward."""
    s = s.dropna()
    s = pd.Series(s.values, index=s.index + pd.Timedelta(days=lag))
    s = s[~s.index.duplicated(keep="last")].sort_index()
    return s.reindex(s.index.union(cal)).ffill().reindex(cal)


def fetch_fred(series, cal, health):
    def one(item):
        sid, spec = item
        try:
            r = get("https://fred.stlouisfed.org/graph/fredgraph.csv", {"id": sid, "cosd": "1995-01-01"}, timeout=45)
            df = pd.read_csv(io.StringIO(r.text), na_values=[".", ""])
            s = pd.Series(pd.to_numeric(df.iloc[:, 1], errors="coerce").values,
                          index=pd.to_datetime(df.iloc[:, 0]), name=sid).dropna()
            if s.empty:
                raise RuntimeError("empty")
            return sid, s
        except Exception as e:  # noqa: BLE001
            return sid, str(e)[:80] or type(e).__name__
    raw, failed = {}, []
    with ThreadPoolExecutor(4) as ex:
        for sid, s in ex.map(one, series.items()):
            if isinstance(s, str):
                failed.append(f"{sid} ({s})")
            else:
                raw[sid] = s
    health.append(dict(source="FRED macro data", ok=len(failed) <= 3,
                       note=f"{len(raw)} of {len(series)} series" + (f"; failed: {', '.join(failed)}" if failed else "")))
    return pd.DataFrame({k: lagged(v, series[k]["lag"], cal) for k, v in raw.items()}, index=cal), raw


def fetch_gscpi(cal, health):
    try:
        r = get("https://www.newyorkfed.org/medialibrary/research/interactives/gscpi/downloads/gscpi_data.xlsx",
                headers=BROWSER_UA)
        engine = "openpyxl" if r.content[:2] == b"PK" else "xlrd"
        book = pd.read_excel(io.BytesIO(r.content), sheet_name=None, header=None, engine=engine)
        best = None
        for df in book.values():
            d = pd.to_datetime(df.iloc[:, 0], errors="coerce", format="mixed")
            for c in range(1, min(df.shape[1], 6)):
                v = pd.to_numeric(df.iloc[:, c], errors="coerce")
                ok = d.notna() & v.notna() & (d.dt.year > 1990)
                if ok.sum() > 200 and (best is None or ok.sum() > len(best)):
                    best = pd.Series(v[ok].values, index=d[ok])
        if best is None:
            raise RuntimeError("layout changed")
        health.append(dict(source="NY Fed supply-chain pressure", ok=True, note=f"to {best.index[-1]:%b %Y}"))
        return lagged(best, 12, cal)   # printed at month end, released early the next month
    except Exception as e:  # noqa: BLE001
        health.append(dict(source="NY Fed supply-chain pressure", ok=False, note=str(e)[:100]))


def fetch_gpr(cal, health):
    try:
        r = get("https://www.matteoiacoviello.com/gpr_files/data_gpr_daily_recent.xls", headers=BROWSER_UA)
        df = pd.read_excel(io.BytesIO(r.content))
        dcol = next(c for c in df.columns if str(c).lower() == "date")
        s = pd.Series(pd.to_numeric(df["GPRD"], errors="coerce").values, index=pd.to_datetime(df[dcol])).dropna()
        health.append(dict(source="Geopolitical Risk Index", ok=True, note=f"to {s.index[-1]:%Y-%m-%d}"))
        return lagged(s, 7, cal)       # refreshed weekly
    except Exception as e:  # noqa: BLE001
        health.append(dict(source="Geopolitical Risk Index", ok=False, note=str(e)[:100]))


def fetch_fear_greed(cal, health):
    try:
        j = get("https://api.alternative.me/fng/", {"limit": 0, "format": "json"}).json()["data"]
        s = pd.Series({pd.to_datetime(int(d["timestamp"]), unit="s").normalize(): float(d["value"]) for d in j}).sort_index()
        health.append(dict(source="Crypto Fear & Greed", ok=True, note=f"to {s.index[-1]:%Y-%m-%d}"))
        return lagged(s, 1, cal)
    except Exception as e:  # noqa: BLE001
        health.append(dict(source="Crypto Fear & Greed", ok=False, note=str(e)[:100]))


# ---------------------------------------------------------------- alternative data, per asset
def fetch_cot(meta, cal, health):
    """CFTC futures positioning: speculators' net position as a share of open interest."""
    codes = meta["cot"].dropna()
    out, failed = {}, []
    for sym, code in codes.items():
        try:
            j = get("https://publicreporting.cftc.gov/resource/6dca-aqww.json",
                    {"cftc_contract_market_code": code, "$order": "report_date_as_yyyy_mm_dd", "$limit": 5000,
                     "$select": "report_date_as_yyyy_mm_dd,open_interest_all,noncomm_positions_long_all,"
                                "noncomm_positions_short_all"}).json()
            df = pd.DataFrame(j)
            idx = pd.to_datetime(df.pop("report_date_as_yyyy_mm_dd"))
            df = df.astype(float).set_index(idx)
            net = (df["noncomm_positions_long_all"] - df["noncomm_positions_short_all"]) / df["open_interest_all"]
            out[sym] = lagged(net.replace([np.inf, -np.inf], np.nan), 4, cal)  # Tuesday data, out on Friday
        except Exception:  # noqa: BLE001
            failed.append(sym)
        time.sleep(0.15)
    health.append(dict(source="CFTC futures positioning", ok=bool(out) and len(failed) < 5,
                       note=f"{len(out)} markets" + (f"; failed: {', '.join(failed)}" if failed else "")))
    return pd.DataFrame(out, index=cal)


def fetch_wiki(meta, cal, health):
    """Daily Wikipedia readers: a free, official, hard-to-fake measure of public attention."""
    out, failed = {}, []
    end = (dt.date.today() - dt.timedelta(days=1)).strftime("%Y%m%d")
    for sym, page in meta["wiki"].dropna().items():
        try:
            url = ("https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user/"
                   f"{urllib.parse.quote(page, safe='')}/daily/20150701/{end}")
            j = get(url).json()["items"]
            s = pd.Series({pd.to_datetime(d["timestamp"][:8]): float(d["views"]) for d in j})
            s = s.reindex(pd.date_range(s.index[0], s.index[-1])).rolling(7, min_periods=4).mean()
            out[sym] = lagged(s, 2, cal)
        except Exception:  # noqa: BLE001
            failed.append(sym)
        time.sleep(0.1)
    health.append(dict(source="Wikipedia attention", ok=bool(out) and len(failed) < 5,
                       note=f"{len(out)} pages" + (f"; failed: {', '.join(failed)}" if failed else "")))
    return pd.DataFrame(out, index=cal)


def fetch_chain(meta, cal, health):
    """Active addresses per network from Coin Metrics' free community API."""
    ids = meta["chain"].dropna()
    out, failed = {}, []
    for sym, cid in ids.items():
        try:
            url, params, rows = "https://community-api.coinmetrics.io/v4/timeseries/asset-metrics", dict(
                assets=cid, metrics="AdrActCnt", frequency="1d", page_size=10000, start_time="2010-01-01"), []
            while url:
                j = get(url, params).json()
                rows += j["data"]
                url, params = j.get("next_page_url"), None
            s = pd.Series({pd.to_datetime(d["time"][:10]): float(d["AdrActCnt"]) for d in rows if d.get("AdrActCnt")})
            if s.empty or s.index[-1] < cal[-1] - pd.Timedelta(days=30):
                raise RuntimeError("stale")
            out[sym] = lagged(s.sort_index().rolling(7, min_periods=4).mean(), 2, cal)
        except Exception:  # noqa: BLE001
            failed.append(sym)
        time.sleep(0.7)
    health.append(dict(source="Coin Metrics on-chain", ok=bool(out),
                       note=f"{len(out)} networks" + (f"; failed: {', '.join(failed)}" if failed else "")))
    return pd.DataFrame(out, index=cal)


def fetch_headlines(names: dict, health, per=4):
    """Recent headlines, shown for context only. News cannot vote until it can be tested."""
    import xml.etree.ElementTree as ET
    out = {}
    for sym, q in names.items():
        try:
            r = get("https://news.google.com/rss/search", {"q": f"{q} when:7d", "hl": "en-US", "gl": "US", "ceid": "US:en"},
                    tries=1, timeout=12)
            items = []
            for it in list(ET.fromstring(r.content).iter("item"))[:per]:
                link = it.findtext("link") or ""
                if link.startswith("https://"):
                    items.append(dict(title=(it.findtext("title") or "")[:180], url=link,
                                      date=(it.findtext("pubDate") or "")[5:16]))
            if items:
                out[sym] = items
        except Exception:  # noqa: BLE001
            continue
        time.sleep(0.2)
    health.append(dict(source="News headlines", ok=bool(out), note=f"{len(out)} of {len(names)} assets (context only)"))
    return out


def load_market(meta, macro_spec, start=START) -> Market:
    health = []
    raw, via = fetch_prices(meta, start, health)
    done = last_complete_day()
    raw = {s: x.loc[:done] for s, x in raw.items()}
    px, last_seen = assemble(meta, raw)
    cal = px["Close"].index
    macro, _ = fetch_fred(macro_spec, cal, health)
    for name, fn in (("GSCPI", fetch_gscpi), ("GPR", fetch_gpr), ("FNG", fetch_fear_greed)):
        s = fn(cal, health)
        if s is not None:
            macro[name] = s
    alt = dict(cot=fetch_cot(meta, cal, health), wiki=fetch_wiki(meta, cal, health), chain=fetch_chain(meta, cal, health))
    meta = meta.loc[px["Close"].columns].copy()
    meta["source"] = pd.Series(via)
    return Market(meta, px["Close"], px["High"], px["Low"], px["Volume"], macro, alt, health, last_seen)
