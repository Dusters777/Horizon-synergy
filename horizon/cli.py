"""horizon run | quotes | serve | add SYMBOL"""
from __future__ import annotations

import argparse
import functools
import http.server
import json
import pathlib
import re
import sys
import time

from .config import CLASSES, CONFIG, ROOT, SYMBOL_RE, load_assets


def quotes(out):
    """A quick refresh of prices between full runs."""
    import numpy as np
    from .data import _yahoo_batch
    meta = load_assets()
    start = time.strftime("%Y-%m-%d", time.gmtime(time.time() - 8 * 86400))
    q = {}
    for i in range(0, len(meta), 50):
        for s, x in _yahoo_batch(list(meta.index[i:i + 50]), start).items():
            c = x["Close"]
            if len(c) and np.isfinite(c.iloc[-1]):
                q[s] = [float(f"{c.iloc[-1]:.8g}"), round(float(c.iloc[-1] / c.iloc[-2] - 1), 5) if len(c) > 1 else None]
                if meta.at[s, "invert"] and q[s][1] is not None:
                    q[s][1] = round(1 / (1 + q[s][1]) - 1, 5)
    if not q:
        sys.exit("No quotes returned; keeping the previous file.")
    p = pathlib.Path(out); p.mkdir(parents=True, exist_ok=True)
    (p / "quotes.json").write_text(json.dumps(dict(time=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), q=q), separators=(",", ":")))
    print(f"{len(q)} quotes")


def add(symbol, name, cls, invert=False, check=True):
    """Add an asset to config/assets.yaml after confirming that a price exists for it."""
    symbol = symbol.strip().upper()
    name = re.sub(r"[^\w .,&'()/+-]", "", name).strip()[:60] or symbol
    if not SYMBOL_RE.match(symbol):
        sys.exit(f"'{symbol}' does not look like a Yahoo Finance symbol.")
    if cls not in CLASSES:
        sys.exit(f"Class must be one of: {', '.join(CLASSES)}")
    p = CONFIG / "assets.yaml"
    text = p.read_text(encoding="utf-8")
    if symbol in load_assets().index:
        old = f"  - {{symbol: {json.dumps(symbol)}, "
        lines = text.splitlines()
        i = next(i for i, l in enumerate(lines) if l.startswith(old))
        if "watch: true" in lines[i]:
            print(f"{symbol} is already on the watchlist.")
            return
        lines[i] = lines[i][:-1] + ", watch: true}"
        p.write_text("\n".join(lines) + "\n", encoding="utf-8")
        print(f"{symbol} was already followed; moved it to the watchlist.")
        return
    if check:
        from .data import _yahoo_batch
        x = _yahoo_batch([symbol], "2015-01-01").get(symbol)
        if x is None or x.empty:
            sys.exit(f"Yahoo Finance has no prices for {symbol}. Check the spelling at finance.yahoo.com.")
        print(f"{symbol}: {len(x)} days of prices, last {x['Close'].iloc[-1]:.6g}")
    line = f"  - {{symbol: {json.dumps(symbol)}, name: {json.dumps(name, ensure_ascii=False)}, class: {cls}, watch: true" + (", invert: true" if invert else "") + "}\n"
    lines = text.splitlines(keepends=True)
    start = lines.index("assets:\n")
    end = next((i for i in range(start + 1, len(lines)) if not lines[i].startswith("  - ")), len(lines))
    p.write_text("".join(lines[:end]) + line + "".join(lines[end:]), encoding="utf-8")
    load_assets()
    print(f"Added {symbol} ({name}) as {cls}.")


def main(argv=None):
    ap = argparse.ArgumentParser(prog="horizon", description=__doc__)
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run", help="full analysis on live data")
    r.add_argument("--out", default=str(ROOT / "docs" / "data")); r.add_argument("--no-ledger", action="store_true")
    q = sub.add_parser("quotes", help="refresh prices only"); q.add_argument("--out", default=str(ROOT / "docs" / "data"))
    s = sub.add_parser("serve", help="open the dashboard locally"); s.add_argument("--port", type=int, default=8000)
    a = sub.add_parser("add", help="add an asset to the watchlist")
    a.add_argument("symbol"); a.add_argument("--name", default=""); a.add_argument("--cls", default="equity"); a.add_argument("--invert", action="store_true")
    x = ap.parse_args(argv)
    if x.cmd == "run":
        from .engine import live
        live(out_dir=x.out, write_ledger=not x.no_ledger)
    elif x.cmd == "quotes":
        quotes(x.out)
    elif x.cmd == "add":
        add(x.symbol, x.name or x.symbol, x.cls, x.invert)
    else:
        h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(ROOT / "docs"))
        print(f"Dashboard: http://localhost:{x.port}")
        http.server.ThreadingHTTPServer(("127.0.0.1", x.port), h).serve_forever()


if __name__ == "__main__":
    main()
