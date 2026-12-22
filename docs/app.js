import { $, h, s, num, pct, plain, money, price, day, hint, unhint, lines, bars } from "./ui.js";
import { touchOdds, usd, portfolio, advise, toCsv, fromCsv, fromHydra, NAMES } from "./calc.js";

const REPO = "Dusters777/Horizon-synergy";
const RAW = `https://raw.githubusercontent.com/${REPO}/data/`;
const LOCAL = ["localhost", "127.0.0.1", ""].includes(location.hostname);
const KEY = "horizon.v1";
const D = {};                      // what the engine published
const live = {};                   // symbol -> { p, d1, src }
const PAGES = { today: "Today", watchlist: "Watchlist", portfolio: "Portfolio", economy: "Economy", ripples: "Ripples", pairs: "Pairs", proof: "Proof" };

/* ---------- your own data, kept only in this browser ---------- */
const blank = { on: [], off: [], targets: {}, prices: {}, holdings: [], cash: 0, theme: null };
let my = { ...blank };
try { my = { ...blank, ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch { /* private window: works, but will not be remembered */ }
const target = a => (Object.hasOwn(my.targets, a.symbol) ? my.targets[a.symbol] : a.target) || null;      // US dollars each
const setTarget = (a, text) => { const v = Number(String(text).replace(/[$,\s]/g, "")); my.targets[a.symbol] = v > 0 ? v : null; save(); };
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(my)); } catch { /* same */ } };
const mine = a => (a.watch && !my.off.includes(a.symbol)) || my.on.includes(a.symbol);
const toggle = a => {
  if (mine(a)) { my.on = my.on.filter(x => x !== a.symbol); if (a.watch) my.off.push(a.symbol); }
  else { my.off = my.off.filter(x => x !== a.symbol); if (!a.watch) my.on.push(a.symbol); }
  save();
};

/* ---------- loading ---------- */
async function grab(name) {
  const at = LOCAL ? ["data/", RAW] : [RAW, "data/"];
  for (const base of at) {
    try { const r = await fetch(`${base}${name}.json?t=${Math.floor(Date.now() / 3e5)}`); if (r.ok) return await r.json(); } catch { /* try the next place */ }
  }
  return null;
}
const find = sym => D.signals.assets.find(a => a.symbol === sym);
const quote = a => live[a.symbol]?.p ?? a.price ?? my.prices[a.symbol] ?? null;
const dollars = a => usd(a, quote(a));

async function crypto() {
  const ids = D.signals.assets.filter(a => a.cg);
  if (!ids.length || document.hidden) return;
  try {
    const r = await fetch(`https://api.coingecko.com/api/v3/simple/price?vs_currencies=usd&include_24hr_change=true&include_market_cap=true&ids=${ids.map(a => a.cg).join(",")}`);
    if (!r.ok) return;
    const j = await r.json();
    ids.forEach(a => { const q = j[a.cg]; if (q?.usd > 0) live[a.symbol] = { p: q.usd, d1: q.usd_24h_change / 100, cap: q.usd_market_cap, src: "live" }; });
    refresh();
  } catch { /* keep the last price */ }
}
/** Small tokens by contract address, from the pool with the most money in it. */
async function tokens() {
  const list = D.signals.assets.filter(a => a.dex);
  if (!list.length || document.hidden) return;
  try {
    const r = await fetch("https://api.dexscreener.com/latest/dex/tokens/" + list.map(a => a.dex.split(":")[1]).join(","));
    if (!r.ok) return;
    const pairs = (await r.json()).pairs || [];
    list.forEach(a => {
      const [chain, at] = a.dex.toLowerCase().split(":");
      const best = pairs.filter(p => p.chainId === chain && p.baseToken?.address?.toLowerCase() === at && +p.priceUsd > 0).sort((x, y) => (y.liquidity?.usd || 0) - (x.liquidity?.usd || 0))[0];
      if (best) live[a.symbol] = { p: +best.priceUsd, d1: best.priceChange?.h24 == null ? null : best.priceChange.h24 / 100, cap: best.marketCap, pool: best.liquidity?.usd, src: "live" };
    });
    refresh();
  } catch { /* keep the last price */ }
}
async function quotes() {
  const q = await grab("quotes");
  if (!q || q.time < D.signals.generated) return;
  Object.entries(q.q).forEach(([k, v]) => { if (live[k]?.src !== "live") live[k] = { p: v[0], d1: v[1], src: "delayed" }; });
  refresh();
}

/** Redraw after an edit, but keep the cursor where the person has moved it. */
const redraw = () => setTimeout(() => { const k = document.activeElement?.dataset?.k, y = scrollY; draw(); scrollTo(0, y); if (k) document.querySelector(`[data-k="${CSS.escape(k)}"]`)?.focus({ preventScroll: true }); });
const targetBox = a => h("input", { class: "target", inputmode: "decimal", "data-k": "t" + a.symbol, "aria-label": `Your target for ${a.name}, US dollars each`, placeholder: "Set", value: target(a) ?? "", onchange: e => { setTarget(a, e.target.value); redraw(); } });
const byHand = a => a.price == null && !a.dex;            // no feed anywhere, so the person sets the price
const priceCell = a => (byHand(a) ? h("input", { class: "target", inputmode: "decimal", "data-k": "p" + a.symbol, "aria-label": `Price for ${a.name}, US dollars`, placeholder: "Your price", value: my.prices[a.symbol] ?? "", onchange: e => { const v = Number(String(e.target.value).replace(/[$,\s]/g, "")); if (v > 0) my.prices[a.symbol] = v; else delete my.prices[a.symbol]; save(); redraw(); } }) : price(dollars(a)));
const distance = a => { const t = target(a), p = dollars(a); return !t || !p ? "\u2013" : t / p > 11 ? h("span", { class: "up" }, `${Math.round(t / p).toLocaleString()}x`) : move(t / p - 1); };

/* ---------- shared pieces ---------- */
const title = c => c.toLowerCase().replace(/^./, x => x.toUpperCase());
const tag = c => h("span", { class: "call " + ({ "STRONG BUY": "for strong", BUY: "for", REDUCE: "against", SELL: "against", "NOT SCORED": "off" }[c] || "") }, title(c));
const tone = x => (x == null ? "" : x >= 0 ? "up" : "down");
const move = x => h("span", { class: tone(x) }, pct(x));
function gauge(v) {
  if (v == null) return "\u2013";
  const w = Math.abs(v - 50);
  return h("span", { class: "gauge" }, h("span", null, v.toFixed(0)), h("i", null, h("b", { style: { left: (v >= 50 ? 50 : v) + "%", width: w + "%", background: v >= 50 ? "var(--for)" : "var(--against)" } })));
}
const namecell = a => h("td", null, h("button", { class: "link", type: "button", onclick: e => { e.stopPropagation(); open(a.symbol); } }, a.name), " ", h("span", { class: "sym" }, a.symbol));
const go = a => ({ class: "go", onclick: e => { if (!e.target.closest("button,input,a")) open(a.symbol); } });
const star = a => h("button", { class: "btn small", type: "button", "aria-label": `${mine(a) ? "Remove" : "Add"} ${a.name} ${mine(a) ? "from" : "to"} watchlist`, onclick: () => { toggle(a); draw(); } }, mine(a) ? "Remove" : "Watch");

function horizon(list, { height = innerWidth < 700 ? 520 : 760 } = {}) {
  const W = innerWidth < 700 ? 480 : 820, H = height, P = 30, X = t => P + t / 100 * (W - 2 * P), Y = v => 24 + (100 - v) / 100 * (H - 48);
  const pts = list.filter(a => a.score != null && a.trend != null);
  const boxes = [], hits = (x, y, w) => boxes.some(b => x < b[0] + b[2] && x + w > b[0] && Math.abs(y - b[1]) < 17);
  pts.forEach(a => boxes.push([X(a.trend) - 7, Y(a.score) + 4, 14]));
  const label = {};
  [...pts].sort((a, b) => (mine(b) - mine(a)) || Math.abs(b.score - 50) - Math.abs(a.score - 50)).forEach(a => {
    const w = a.name.length * 7.3 + 6, x = X(a.trend), y = Y(a.score) + 5;
    for (const [lx, anchor] of [[x + 11, "start"], [x - 11 - w, "end"]]) {
      const crosses = Math.abs(y - 5 - H / 2) < 11;
      if (lx > 4 && lx + w < W - 4 && !hits(lx, y, w) && !crosses) { boxes.push([lx, y, w]); label[a.symbol] = [anchor === "start" ? x + 11 : x - 11, y, anchor]; break; }
    }
  });
  const up = document.documentElement.dataset.theme === "dark" ? "#e4edf3" : "#12354d";
  const col = a => (a.score >= 50 ? up : "var(--sea-ink)");
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, role: "group", "aria-label": "Every asset by opportunity score, up and down, and trend, left to right" },
    s("line", { x1: 0, x2: W, y1: H / 2, y2: H / 2, stroke: "var(--sun)", "stroke-width": 2.5 }),
    s("text", { x: 12, y: 22, fill: up, "font-size": 14, "font-weight": 600 }, "Favored"),
    s("text", { x: W - 12, y: H - 12, fill: "var(--sea-ink)", "font-size": 14, "font-weight": 600, "text-anchor": "end" }, "Out of favor"),
    pts.map(a => {
      const x = X(a.trend), y = Y(a.score), l = label[a.symbol];
      const g = s("g", { class: "dot", tabindex: 0, role: "button", "aria-label": `${a.name}: ${title(a.call)}, score ${a.score.toFixed(0)}, trend ${a.trend.toFixed(0)}` },
        s("circle", { class: "hit", cx: x, cy: y, r: 13, fill: "transparent" }),
        s("circle", { cx: x, cy: y, r: mine(a) ? 6 : 4.5, fill: col(a), stroke: a.score >= 50 ? "var(--sky)" : "var(--sea)", "stroke-width": 2, "fill-opacity": mine(a) ? 1 : .72 }),
        l && s("text", { x: l[0], y: l[1], "text-anchor": l[2], "font-size": 14, fill: col(a), "font-weight": mine(a) ? 600 : 400 }, a.name));
      g.addEventListener("click", () => open(a.symbol));
      g.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(a.symbol); } });
      g.addEventListener("pointermove", e => hint(e.clientX, e.clientY, h("div", null, a.name), h("div", null, `${title(a.call)}. Score ${a.score.toFixed(0)}, trend ${a.trend.toFixed(0)}`)));
      g.addEventListener("pointerleave", unhint);
      return g;
    }));
  return pts.length ? h("div", null, h("div", { class: "sea" }, svg), h("div", { class: "ends" }, h("span", null, "Trend falling"), h("span", null, "Trend rising"))) : h("p", { class: "empty" }, "None of these assets has a score yet.");
}

function seg(options, now, pick) {
  return h("div", { class: "seg", role: "group" }, Object.entries(options).map(([k, v]) => h("button", { type: "button", "aria-pressed": String(k === now), onclick: () => pick(k) }, v)));
}

/* ---------- pages ---------- */
let view = "mine";
const pages = {};

pages.today = () => {
  const d = D.signals, all = d.assets, list = all.filter(mine), scored = list.filter(a => a.score != null), over = scored.filter(a => a.score >= 50).length;
  const buys = scored.filter(a => /BUY/.test(a.call)).length;
  const head = scored.length ? `${over} of your ${scored.length} scored assets ${over === 1 ? "is" : "are"} above the horizon${buys ? `, and ${buys} ${buys === 1 ? "earns" : "earn"} a Buy` : ". None earns a Buy"}` : "Add assets to your watchlist to see them here";
  const wild = d.wildcards.map(find), show = view === "mine" ? list : view === "wild" ? [...wild, ...d.avoid.map(find)] : all;
  return [
    h("h1", null, head + "."),
    h("p", { class: "lede" }, "Height is the opportunity score: what the model expects over the next month compared with a typical asset. Left to right is the trend: where the price has been heading. They often disagree, and that is worth knowing."),
    h("section", { class: "two", style: { "margin-top": "22px" } },
      h("div", null, h("div", { class: "row", style: { "margin-bottom": "10px" } }, seg({ mine: "My watchlist", wild: "Wildcards", all: "Everything" }, view, k => { view = k; draw(); })), horizon(show),
        view === "wild" && h("p", { class: "note", style: { "margin-top": "8px" } }, "The strongest and weakest assets that are not on the default watchlist.")),
      h("div", { class: "brief panel" }, d.briefing_ai ? h("div", null, h("h3", null, "Today's briefing"), h("p", null, d.briefing_ai)) : null,
        d.briefing.map(b => h("div", null, h("h3", null, b.title), h("p", null, b.title === "On your watchlist" ? yours(scored) : b.text))))),
    h("section", null, h("h2", null, "Wildcards"), h("p", { class: "note" }, "The engine's highest scores outside the default watchlist. A high score means it is expected to do better than the typical asset, not that it is sure to rise."),
      wild.length ? table(wild, { why: true }) : h("p", { class: "empty" }, "Nothing outside your list earns a Buy today.")),
    h("section", null, h("h2", null, "Data sources"), h("p", { class: "note" }, "If a source fails, it is listed here and left out. Nothing is filled in with a guess."),
      h("ul", { class: "check panel" }, d.health.map(x => h("li", null, h("b", { class: x.ok ? "up" : "down" }, x.ok ? "Working" : "Problem"), h("span", null, `${x.source}: ${x.note}`))))),
  ];
};
function yours(scored) {
  const b = scored.filter(a => /BUY/.test(a.call)), weak = [...scored].sort((x, y) => x.score - y.score)[0];
  if (b.length) return b.slice(0, 2).map(a => a.why).join(" ");
  const best = [...scored].sort((x, y) => y.score - x.score)[0];
  return best ? `Nothing on your list earns a Buy. At the top, ${best.why} The weakest is ${weak.name} at ${weak.score.toFixed(0)}.` : "Your watchlist is empty.";
}

function table(list, { why = false, targets = false, act = false } = {}) {
  return h("div", { class: "scroll" }, h("table", null,
    h("thead", null, h("tr", null, h("th", null, "Asset"), h("th", { class: "l" }, "Call"), h("th", null, "Score"), h("th", null, "Trend"), h("th", null, "Price"), h("th", null, "Day"), !targets && h("th", { class: "opt" }, "Month"), !targets && h("th", { class: "opt" }, "Year"),
      targets && [h("th", null, "Your target, US$"), h("th", { class: "opt" }, "To target"), h("th", { class: "opt" }, "Odds of touching", h("br"), "it in a year")], why && h("th", { class: "l opt" }, "Why"), act && h("th", null, h("span", null, "")))),
    h("tbody", null, list.map(a => {
      const p = dollars(a), q = quote(a), tgt = target(a);
      return h("tr", go(a), namecell(a), h("td", { class: "l" }, tag(a.call)), h("td", null, gauge(a.score)), h("td", null, gauge(a.trend)), h("td", null, price(q), a.invert && h("span", { class: "sym" }, " per $")), h("td", null, move(live[a.symbol]?.d1 ?? a.d1)),
        !targets && h("td", { class: "opt" }, move(a.m1)), !targets && h("td", { class: "opt" }, move(a.y1)),
        targets && [h("td", null, targetBox(a)), h("td", { class: "opt" }, distance(a)), h("td", { class: "opt" }, !tgt ? "\u2013" : a.vol && !managed(a) ? odds(touchOdds(p, tgt, a.vol)) : "unknowable")],
        why && h("td", { class: "wrap l opt" }, a.why), act && h("td", null, star(a)));
    }))));
}
const big = x => { const [k, w] = x >= 1e15 ? [1e15, " quadrillion"] : x >= 1e12 ? [1e12, " trillion"] : x >= 1e9 ? [1e9, " billion"] : x >= 1e6 ? [1e6, " million"] : [1, ""]; return "$" + (x / k).toLocaleString("en-US", { maximumSignificantDigits: 3 }) + w; };
const managed = a => (a.blocked || []).some(b => /government/.test(b));
const odds = x => (x == null ? "n/a" : x < .01 ? "under 1%" : plain(x));

let sort = "score", adding = null;
pages.watchlist = () => {
  const order = { score: (a, b) => (b.score ?? -1) - (a.score ?? -1), trend: (a, b) => (b.trend ?? -1) - (a.trend ?? -1), target: (a, b) => up(b) - up(a), name: (a, b) => a.name.localeCompare(b.name) };
  const up = a => (target(a) ? target(a) / dollars(a) - 1 : -9);
  const list = D.signals.assets.filter(mine).sort(order[sort]);
  return [h("div", { class: "between" }, h("h1", null, "Watchlist"), h("div", { class: "row" }, seg({ score: "By score", trend: "By trend", target: "By your upside", name: "A to Z" }, sort, k => { sort = k; draw(); }))),
    adder(),
    h("section", { style: { "margin-top": "20px" } }, list.length ? table(list, { targets: true, act: true }) : h("p", { class: "empty" }, "Your watchlist is empty. Add a symbol above."),
      h("p", { class: "note", style: { "margin-top": "10px" } }, "Targets are your own, in US dollars for one unit: one coin, one ounce, one dinar. They never change the engine's score. The odds assume the price simply wanders at its usual volatility, with no view on direction. If your target shows 3%, you are betting that something unusual happens. When a government sets the price, past swings say nothing about the odds, so none are shown.")),
    h("section", null, h("h2", null, "Everything else the engine follows"), table(D.signals.assets.filter(a => !mine(a)), { act: true }))];
};
function adder() {
  const box = h("div"), out = h("div");
  const input = h("input", { name: "sym", placeholder: "Symbol or name", list: "known", autocomplete: "off", "aria-label": "Symbol or name", style: { width: "240px" } });
  const known = h("datalist", { id: "known" }, D.signals.assets.map(a => h("option", { value: a.symbol }, a.name)));
  const submit = e => {
    e.preventDefault();
    const q = input.value.trim(), a = D.signals.assets.find(x => x.symbol.toLowerCase() === q.toLowerCase() || x.name.toLowerCase() === q.toLowerCase());
    if (!q) return;
    if (a) { if (!mine(a)) toggle(a); adding = null; return draw(); }
    adding = q.toUpperCase().replace(/[^A-Z0-9.\-=^]/g, ""); out.replaceChildren(request(adding));
  };
  box.append(h("form", { class: "row", style: { "margin-top": "16px" }, onsubmit: submit }, input, known, h("button", { class: "btn main" }, "Add asset")), out);
  if (adding) out.append(request(adding));
  return box;
}
function request(sym) {
  const guess = /-USD$/.test(sym) ? "crypto" : /=F$/.test(sym) ? "commodity" : /=X$/.test(sym) ? "fx" : "equity";
  const name = h("input", { placeholder: "For example, Palantir" }), cls = h("select", null, Object.entries(NAMES).filter(([k]) => k !== "other").map(([k, v]) => h("option", { value: k, selected: k === guess }, v)));
  const inv = h("select", null, h("option", { value: "No" }, "No"), h("option", { value: "Yes", selected: guess === "fx" && !/USD=X$/.test(sym) }, "Yes, like MXN=X"));
  const send = () => {
    const u = new URL(`https://github.com/${REPO}/issues/new`);
    Object.entries({ template: "add-asset.yml", title: `Add asset ${sym}`, symbol: sym, name: name.value.trim() || sym, class: cls.value, invert: inv.value.slice(0, 3).trim() === "Yes" ? "Yes" : "No" }).forEach(([k, v]) => u.searchParams.set(k, v));
    window.open(u, "_blank", "noopener");
  };
  return h("div", { class: "panel", style: { "margin-top": "14px" } }, h("h3", null, `The engine does not follow ${sym} yet`),
    h("p", { class: "note", style: { "margin": "4px 0 12px" } }, "Send the request below, check the details on the GitHub page that opens, and press Create. The engine checks that Yahoo Finance has prices, adds the asset and scores it, usually within 10 minutes. Use Yahoo's spelling: AAPL, SOL-USD, GC=F, MXN=X."),
    h("div", { class: "row", style: { "align-items": "end" } }, h("label", null, "Name", name), h("label", null, "Type", cls), h("label", null, "Quoted per US dollar?", inv), h("button", { class: "btn main", type: "button", onclick: send }, "Request on GitHub"), h("button", { class: "btn", type: "button", onclick: () => { adding = null; draw(); } }, "Cancel")));
}

pages.portfolio = () => {
  const d = D.signals, P = portfolio(my.holdings, my.cash, d.assets, dollars, D.returns, d.constitution), rules = d.constitution;
  const f = {}, field = (k, label, extra) => h("label", null, label, f[k] = h("input", extra));
  const add = e => {
    e.preventDefault();
    const q = f.sym.value.trim(), a = d.assets.find(x => x.symbol.toLowerCase() === q.toLowerCase() || x.name.toLowerCase() === q.toLowerCase());
    const n = x => Number(String(x).replace(/[$,\s]/g, "")), qty = n(f.qty.value), cost = f.cost.value.trim() ? n(f.cost.value) : null;
    if (!q || !(qty > 0) || (cost != null && !(cost >= 0))) return say("Enter a symbol and a quantity above zero.");
    my.holdings.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), sym: a?.symbol || q.toUpperCase(), qty, cost, date: null }); save(); draw();
  };
  const msg = h("p", { class: "note", role: "status" }), say = t => { msg.textContent = t; };
  /* everything on the watchlist, ready to fill in */
  const held = new Set(my.holdings.map(x => x.sym)), free = d.assets.filter(a => mine(a) && !held.has(a.symbol)).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)), boxes = {};
  const n0 = x => Number(String(x).replace(/[$,\s]/g, ""));
  const saveAll = e => {
    e.preventDefault();
    const add = free.map(a => ({ a, q: n0(boxes[a.symbol][0].value), c: boxes[a.symbol][1].value.trim() ? n0(boxes[a.symbol][1].value) : null })).filter(x => x.q > 0);
    if (!add.length) return say("Type a quantity next to anything you own, then press Save holdings.");
    if (add.some(x => x.c != null && !(x.c >= 0))) return say("One of the costs is not a number.");
    my.holdings.push(...add.map((x, i) => ({ id: Date.now().toString(36) + i, sym: x.a.symbol, qty: x.q, cost: x.c, date: null }))); save(); draw();
  };
  const cell = (a, i, label) => (boxes[a.symbol] ||= [])[i] = h("input", { class: "target", inputmode: "decimal", placeholder: i ? "Optional" : "0", "aria-label": `${label}, ${a.name}` });
  const tracked = free.length > 0 && h("section", null, h("h2", null, held.size ? "Tracked, not held" : "Assets you track"), h("p", { class: "note" }, "Everything on your watchlist. Type how many you own, add your average cost if you know it, and save. Use ounces for gold and silver, pounds for copper, and coins or units for the rest."),
    h("form", { onsubmit: saveAll }, h("div", { class: "scroll" }, h("table", null, h("thead", null, h("tr", null, h("th", null, "Asset"), h("th", { class: "l opt" }, "Call"), h("th", { class: "opt" }, "Price, US$"), h("th", { class: "opt" }, "Your target, US$"), h("th", { class: "opt" }, "To target"), h("th", null, "Quantity"), h("th", null, "Average cost, US$"))),
      h("tbody", null, free.map(a => h("tr", null, namecell(a), h("td", { class: "l opt" }, tag(a.call)), h("td", { class: "opt" }, priceCell(a)), h("td", { class: "opt" }, targetBox(a)), h("td", { class: "opt" }, distance(a)), h("td", null, cell(a, 0, "Quantity")), h("td", null, cell(a, 1, "Average cost"))))))),
      h("div", { style: { "margin-top": "12px" } }, h("button", { class: "btn main" }, "Save holdings"))));
  /* Hydra is on the same site, so its saved data can be read here */
  const take = raw => {
    const r = fromHydra(raw, d.assets);
    my.holdings = my.holdings.filter(x => x.from !== "hydra").concat(r.holdings.map((x, i) => ({ id: "h" + Date.now().toString(36) + i, ...x, from: "hydra" })));
    Object.assign(my.targets, r.targets); Object.assign(my.prices, r.prices);
    r.watch.forEach(k => { const a = find(k); if (a && !mine(a)) toggle(a); });
    my.hydra = true; save(); draw();
    const n = r.holdings.length, t = Object.values(r.targets).filter(Boolean).length;
    $("#pmsg").textContent = `Copied ${n} holding${n === 1 ? "" : "s"} and ${t} target${t === 1 ? "" : "s"} from Hydra.` + (r.missing.length ? ` Not matched: ${r.missing.join(", ")}.` : "");
  };
  let hyd = null;
  try { hyd = JSON.parse(localStorage.getItem("hydra.v1")); } catch { /* none saved here */ }
  const nH = Array.isArray(hyd?.holdings) ? hyd.holdings.length : 0;
  const hydra = hyd?.assets && h("div", { class: "panel between", style: { "margin-top": "18px", "align-items": "center" } }, h("p", null, h("b", null, my.hydra ? "Hydra is connected to this browser. " : "Your Hydra data is in this browser. "), `${nH} holding${nH === 1 ? "" : "s"} and your targets can be copied here. Hydra itself is not changed.`), h("button", { class: "btn main", type: "button", onclick: () => take(hyd) }, my.hydra ? "Copy again" : "Copy from Hydra"));
  const form = h("form", { class: "row panel", style: { "align-items": "end", "margin-top": "18px" }, onsubmit: add },
    field("sym", "Asset", { list: "known2", placeholder: "GC=F or Gold", autocomplete: "off" }), h("datalist", { id: "known2" }, d.assets.map(a => h("option", { value: a.symbol }, a.name))),
    field("qty", "Quantity", { inputmode: "decimal", placeholder: "10" }), field("cost", "Average cost, US$ each", { inputmode: "decimal", placeholder: "Optional" }), h("button", { class: "btn main" }, "Add holding"),
    h("label", { style: { "max-width": "170px" } }, "Cash, US$", h("input", { inputmode: "decimal", value: my.cash || "", placeholder: "0", onchange: e => { my.cash = Math.max(0, Number(String(e.target.value).replace(/[$,\s]/g, "")) || 0); save(); draw(); } })));
  const file = h("input", { type: "file", accept: ".csv,.json,.txt", hidden: true, onchange: async e => {
    const x = e.target.files[0]; if (!x) return;
    const text = await x.text();
    if (x.name.endsWith(".json")) {
      try { const j = JSON.parse(text); if (!Array.isArray(j.holdings)) throw 0; if (Array.isArray(j.assets)) return take(j); my = { ...blank, ...j }; save(); return draw(); } catch { return say("That file is not a Horizon Synergy backup."); }
    }
    const { out, bad } = fromCsv(text);
    if (!out.length) return say("No holdings found. The file needs a symbol column and a quantity column.");
    my.holdings.push(...out.map((o, i) => ({ id: Date.now().toString(36) + i, ...o }))); save(); draw();
    if (bad.length) $("#pmsg").textContent = `Added ${out.length} holdings. Skipped lines ${bad.slice(0, 8).join(", ")} because the symbol or quantity was not readable.`;
  } });
  const dl = (name, text, type) => { const a = h("a", { href: URL.createObjectURL(new Blob([text], { type })), download: name }); document.body.append(a); a.click(); a.remove(); };
  msg.id = "pmsg";
  const tools = h("div", { class: "row" }, h("button", { class: "btn small", type: "button", onclick: () => file.click() }, "Import CSV or backup"), file,
    P.rows.length > 0 && h("button", { class: "btn small", type: "button", onclick: () => dl("horizon-holdings.csv", toCsv(my.holdings), "text/csv") }, "Export CSV"),
    h("button", { class: "btn small", type: "button", onclick: () => dl("horizon-backup.json", JSON.stringify(my, null, 1), "application/json") }, "Back up everything"));
  const top = [h("div", { class: "between" }, h("h1", null, P.rows.length ? `Your portfolio is worth ${money(P.total, 0)}` : "Portfolio"), tools),
    h("p", { class: "lede" }, "Holdings stay in this browser. They are never uploaded, not even to your own repository. Back them up if you switch devices."), hydra, form, msg];
  if (!P.rows.length) return [...top, tracked || h("p", { class: "empty" }, "Your watchlist is empty. Add a holding above.")];
  const riskRows = Object.keys(P.risk).sort((a, b) => P.risk[b] - P.risk[a]).slice(0, 12).map(k => ({ name: find(k).name, sub: `${plain(P.w[k])} of the money`, value: P.risk[k], text: plain(P.risk[k]), onclick: () => open(k) }));
  return [...top,
    h("section", { style: { "margin-top": "22px" } }, h("dl", { class: "facts panel" },
      fact("Gain or loss", P.cost ? h("span", { class: tone(P.gain) }, money(P.gain, 0)) : "n/a", P.cost ? `${pct(P.gain / P.cost)} on ${money(P.cost, 0)} with a known cost` : "Add a cost to see this"),
      fact("Expected swing", plain(P.vol) + " a year", `The rulebook aims for ${plain(rules.limits.target_vol)} or less`),
      fact("Worst month", pct(P.worst4), "What today's mix would have done in its worst four weeks of the past three years"),
      fact("Deepest fall", pct(P.dd), "From peak to trough, same mix, same three years"))),
    P.breaches.length > 0 && h("section", null, h("h2", null, "Limits you are over"), h("ul", { class: "breach" }, P.breaches.map(b => h("li", null, b)))),
    h("section", null, h("h2", null, "Holdings"), h("p", { class: "note" }, `"Rulebook" applies the engine's calls and your limits mechanically. It does not know your taxes, goals or plans. Current model grade: ${title(d.evidence.grade)}.`),
      h("div", { class: "scroll" }, h("table", null, h("thead", null, h("tr", null, h("th", null, "Asset"), h("th", { class: "opt" }, "Quantity"), h("th", { class: "opt" }, "Cost each, US$"), h("th", { class: "opt" }, "Price, US$"), h("th", null, "Value"), h("th", { class: "opt" }, "Gain"), h("th", null, "Share"), h("th", { class: "l opt" }, "Call"), h("th", { class: "l" }, "Rulebook"), h("th", null, ""))),
        h("tbody", null, P.rows.sort((a, b) => b.value - a.value).map(r => {
          const [w, why] = advise(r, P.w[r.sym], rules, x => money(x, 0), r.a && target(r.a));
          const edit = (k, label) => h("input", { class: "target", inputmode: "decimal", "data-k": k + r.id, "aria-label": `${label}, ${r.sym}`, value: (k === "cost" ? r.each : r.qty) ?? "", placeholder: "Add", onchange: e => { const v = e.target.value.trim() ? n0(e.target.value) : null, x = my.holdings.find(y => y.id === r.id); if (k === "qty" ? v > 0 : v == null || v >= 0) { x[k] = v; save(); } redraw(); } });
          return h("tr", null, r.a ? namecell(r.a) : h("td", null, r.sym), h("td", { class: "opt" }, edit("qty", "Quantity")), h("td", { class: "opt" }, edit("cost", "Average cost")), h("td", { class: "opt" }, price(r.price), !r.live && h("div", { class: "sym" }, "your cost")), h("td", null, money(r.value, 0)),
            h("td", { class: "opt" }, r.gainPct == null ? "n/a" : move(r.gainPct)), h("td", null, plain(r.w)), h("td", { class: "l opt" }, r.a ? tag(r.a.call) : "\u2013"), h("td", { class: "wrap l" }, h("b", { style: { color: "var(--ink)" } }, w + ". "), why),
            h("td", null, h("button", { class: "btn small", type: "button", "aria-label": `Delete ${r.sym}`, onclick: () => { my.holdings = my.holdings.filter(x => x.id !== r.id); save(); draw(); } }, "Delete")));
        }), P.total > P.invested && h("tr", null, h("td", null, "Cash"), h("td", { class: "opt" }), h("td", { class: "opt" }), h("td", { class: "opt" }), h("td", null, money(P.total - P.invested, 0)), h("td", { class: "opt" }), h("td", null, plain(1 - P.invested / P.total)), h("td", { class: "opt" }), h("td"), h("td")))))),
    tracked,
    h("section", { class: "half" }, h("div", null, h("h2", null, "Where your risk comes from"), h("p", { class: "note", style: { margin: "6px 0 12px" } }, "Share of the portfolio's total swings. A small position can carry a big share. Negative means it cushions the rest."), bars(riskRows, { signed: riskRows.some(r => r.value < -.005), color: "var(--s1)" })),
      h("div", null, h("h2", null, "Where your money is"), h("p", { class: "note", style: { margin: "6px 0 12px" } }, "Share of total value by type, including cash."), bars([...Object.entries(P.cls).map(([k, v]) => ({ name: NAMES[k], value: v, text: plain(v) })), ...(my.cash ? [{ name: "Cash", value: my.cash / P.total, text: plain(my.cash / P.total) }] : [])].sort((a, b) => b.value - a.value), { signed: false, max: 1, color: "var(--s1)" }))),
    P.blind.length > 0 && h("p", { class: "note", style: { "margin-top": "14px" } }, `No price history for ${P.blind.map(k => find(k)?.name || k).join(", ")}, so they count toward your total but are missing from the risk figures.`),
    P.short.length > 0 && h("p", { class: "note", style: { "margin-top": "14px" } }, `Short price history for ${P.short.map(k => find(k).name).join(", ")}, so the risk figures understate them.`)];
};
const fact = (k, v, sub) => h("div", null, h("dt", null, k), h("dd", null, v, sub && h("small", null, sub)));

pages.economy = () => {
  const r = D.signals.regime, R = D.research, order = ["reflation", "goldilocks", "stagflation", "slowdown"], clear = r.confidence >= .4;
  const say = { growth: ["Slowing", "Steady", "Speeding up"], inflation: ["Cooling", "Steady", "Heating up"], liquidity: ["Tightening", "Neutral", "Easing"], stress: ["Calm", "Normal", "Worried"] };
  const word = (k, v) => say[k][v < -.5 ? 0 : v > .5 ? 2 : 1];
  let pick = r.season;
  const box = h("div"), fillSeason = k => { pick = k; const t = R.seasons[k] || [];
    box.replaceChildren(seg(Object.fromEntries(order.map(o => [o, r.labels[o].name])), pick, fillSeason), h("div", { class: "scroll", style: { "margin-top": "12px" } }, h("table", null, h("thead", null, h("tr", null, h("th", null, "Asset"), h("th", null, "Average next month"), h("th", null, "Rose"), h("th", null, "Months of evidence"))),
      h("tbody", null, [...t].filter(x => x.avg != null).sort((a, b) => b.avg - a.avg).map(x => h("tr", null, h("td", null, find(x.asset)?.name || x.asset), h("td", null, move(x.avg)), h("td", null, plain(x.up)), h("td", null, x.months))))))); };
  fillSeason(pick);
  return [h("h1", null, clear ? `The economy looks like ${r.labels[r.season].name}` : "The economy is not in a clear season"),
    h("p", { class: "lede" }, "Two questions define the season. Is growth speeding up or slowing down? Is inflation heating up or cooling? The engine keeps odds on all four answers, because the seasons blend into each other."),
    h("section", { class: "two" }, h("div", null, h("div", { class: "seasons" }, order.map(k => h("div", { class: "season", style: { "--p": Math.max(0, (r.probs[k] - .2) * 75) } }, h("h3", null, r.labels[k].name), h("b", null, plain(r.probs[k])), h("p", null, r.labels[k].about))))),
      h("div", { class: "panel" }, h("h2", { style: { "margin-bottom": "14px" } }, "The four dials"), bars(["growth", "inflation", "liquidity", "stress"].map(k => ({ name: k.replace(/^./, c => c.toUpperCase()), sub: word(k, r.dials[k] || 0), value: r.dials[k] || 0, text: num(r.dials[k] || 0) })), { max: 2.5, color: "var(--s1)" }),
        h("p", { class: "note", style: { "margin-top": "12px" } }, "Zero is normal for the past ten years. One is unusual. Two is rare."))),
    h("section", null, h("h2", null, "Growth and inflation, past six years"), lines({ dates: r.history.dates, label: "Growth and inflation dials over six years", zero: true, fmt: v => num(v), refs: [{ name: "Normal", value: 0 }], series: [{ name: "Growth", color: "var(--s1)", values: r.history.growth }, { name: "Inflation", color: "var(--s2)", values: r.history.inflation }] })),
    h("section", null, h("h2", null, "Liquidity and stress, past six years"), lines({ dates: r.history.dates, label: "Liquidity and stress dials over six years", zero: true, fmt: v => num(v), refs: [{ name: "Normal", value: 0 }], series: [{ name: "Liquidity", color: "var(--s1)", values: r.history.liquidity }, { name: "Stress", color: "var(--s2)", values: r.history.stress }] })),
    h("section", null, h("h2", null, "What moves each dial"), h("div", { class: "half" }, Object.entries(r.components).map(([k, v]) => h("div", null, h("h3", { style: { "margin-bottom": "8px" } }, k.replace(/^./, c => c.toUpperCase())), bars(v.map(c => ({ name: c.name, value: c.z || 0, text: num(c.z || 0) })), { max: 3, color: "var(--s1)" }))))),
    h("section", null, h("h2", null, "What came next in each season"), h("p", { class: "note" }, "Average result over the month after each reading, across all the history available. This is history, not a forecast. The season factor currently has " + (R.factors.find(f => f.key === "season_fit")?.state === "retired" ? "no vote in the scores, because it failed its test." : "a vote in the scores.")), box)];
};

let driver = "oil";
pages.ripples = () => {
  const R = D.research, rp = R.ripple, x = rp[driver] || rp[driver = Object.keys(rp)[0]], L = R.lab;
  const sel = h("select", { "aria-label": "Driver", onchange: e => { driver = e.target.value; draw(); } }, Object.entries(rp).map(([k, v]) => h("option", { value: k, selected: k === driver }, v.label)));
  const upd = x.links.filter(l => l.corr > 0).slice(0, 10), dn = x.links.filter(l => l.corr < 0).slice(0, 10);
  const rows = l => bars(l.map(k => ({ name: find(k.asset)?.name || k.asset, sub: k.stable ? null : "New or unstable link", value: k.corr, text: num(k.corr, 2), onclick: () => open(k.asset), tip: `Last five years ${k.corr.toFixed(2)}, the five before that ${k.before == null ? "unknown" : k.before.toFixed(2)}` })), { max: 1, signed: false, color: l === upd ? "var(--for)" : "var(--against)" });
  const now = Math.abs(x.now) >= 1.25 ? `It is making an unusual move right now: ${Math.abs(x.now).toFixed(1)} standard deviations ${x.now > 0 ? "up" : "down"} over the past month.` : "Its move over the past month is within the normal range.";
  return [h("h1", null, "When one thing moves, what else does?"),
    h("div", { class: "row", style: { "margin-top": "16px" } }, h("label", null, "Driver", sel)), h("p", { class: "lede" }, now),
    h("section", { class: "half", style: { "margin-top": "22px" } }, h("div", null, h("h2", { style: { "margin-bottom": "12px" } }, `Moves with ${low(x.label)}`), upd.length ? rows(upd) : h("p", { class: "note" }, "Nothing.")), h("div", null, h("h2", { style: { "margin-bottom": "12px" } }, `Moves against ${low(x.label)}`), dn.length ? rows(dn) : h("p", { class: "note" }, "Nothing."))),
    h("p", { class: "note", style: { "margin-top": "14px" } }, "Bars show correlation of one-month moves over five years, from 0 to 1. \"New or unstable\" means the link was weak or pointed the other way in the five years before, so do not lean on it."),
    h("section", null, h("h2", null, "What moves next?"), h("p", { class: "lede", style: { "margin-top": "4px" } }, `Moving together helps you hedge. Moving afterward is what you could trade, and it is far rarer. The lab wrote ${L.tested.toLocaleString()} hypotheses of the form "when X jumps, Y does better over the next month or quarter" and tested each on history up to ${L.split ? day(L.split) : "the split date"}. ${L.survived_first} survived after allowing for that many tries, and ${L.confirmed} held up on the years since.`),
      L.findings.length ? h("div", { class: "scroll" }, h("table", null, h("thead", null, h("tr", null, h("th", null, "Hypothesis"), h("th", { class: "l" }, "Verdict"), h("th", null, "Effect then"), h("th", null, "Effect since"), h("th", { class: "opt" }, "Episodes"), h("th", null, "Triggered now"))),
        h("tbody", null, L.findings.map(f => h("tr", null, h("td", { class: "wrap" }, `When ${low(f.label)} ${f.word}, ${find(f.asset)?.name || f.asset} does ${f.effect > 0 ? "better" : "worse"} over the next ${f.horizon === 21 ? "month" : "quarter"}`), h("td", { class: "l" }, h("span", { class: "call " + (f.confirmed ? "for" : "") }, f.confirmed ? "Confirmed" : "Failed later")), h("td", null, f.effect.toFixed(2) + "\u03c3"), h("td", null, f.effect2.toFixed(2) + "\u03c3"), h("td", { class: "opt" }, `${f.n} + ${f.n2}`), h("td", null, f.live ? "Yes" : "No"))))))
        : h("p", { class: "panel" }, "Nothing survived. That is a real result, not an error: with this data, no single driver reliably tells you what moves next. Anything claiming otherwise should have to pass this same test."))];
};
const low = t => (/^(US|VIX|10-year|Japanese)/.test(t) ? t : t.replace(/^./, c => c.toLowerCase()));

pages.pairs = () => {
  const p = D.research.pairs, st = { normal: "Normal", stretched: "Stretched", broken: "Link broken" };
  return [h("h1", null, "Ten pairs that are not the same bet"), h("p", { class: "lede" }, `The engine tested ${p.tested} related pairs. In each one chosen, the two prices have been tied together for two years. When the gap between them stretches past 2 standard deviations, one side is unusually cheap against the other. The chosen pairs barely move together: their average correlation is ${p.avg_corr?.toFixed(2)}.`),
    h("section", null, h("div", { class: "verdict" }, h("h2", null, p.record.sharpe >= .3 ? "This method has a positive record" : "Do not trade this blindly"), h("p", null, p.record.verdict))),
    h("section", null, p.pairs.length ? h("div", { class: "scroll" }, h("table", null, h("thead", null, h("tr", null, h("th", null, "Pair"), h("th", { class: "l" }, "Status"), h("th", null, "Gap now"), h("th", { class: "l" }, "Cheap side"), h("th", { class: "opt" }, "Usually closes half in"), h("th", null, "Gap over two years"))),
      h("tbody", null, p.pairs.map(x => h("tr", null, h("td", null, `${x.names[0]} and ${x.names[1]}`), h("td", { class: "l" }, h("span", { class: "call " + (x.status === "stretched" ? "for" : x.status === "broken" ? "against" : "") }, st[x.status])), h("td", null, num(x.z) + "\u03c3"), h("td", { class: "l" }, x.status === "stretched" ? find(x.cheap)?.name : "\u2013"), h("td", { class: "opt" }, `${x.half_life.toFixed(0)} trading days`), h("td", null, spark(x.spread))))))) : h("p", { class: "empty" }, "No pair passes the test today.")),
    p.curve && h("section", null, h("h2", null, "How the method would have done"), h("p", { class: "note" }, "Pairs were re-chosen every six months using only the two years before, then traded with costs. $1 at the start."), lines({ dates: p.curve.dates, label: "Growth of one dollar in the pairs method", fmt: v => "$" + v.toFixed(2), refs: [{ name: "Break-even", value: 1 }], series: [{ name: "Pairs", color: "var(--s1)", values: p.curve.pairs }] }))];
};
function spark(v) {
  const W = 150, H = 34, m = 3.2, X = i => i / (v.length - 1) * (W - 8) + 2, Y = z => H / 2 - Math.max(-m, Math.min(m, z)) / m * (H / 2 - 3);
  return s("svg", { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Gap history" }, s("line", { x1: 0, x2: W, y1: H / 2, y2: H / 2, stroke: "var(--line)" }), s("path", { d: v.map((z, i) => `${i ? "L" : "M"}${X(i).toFixed(1)} ${Y(z).toFixed(1)}`).join(""), fill: "none", stroke: "var(--s1)", "stroke-width": 1.6 }), s("circle", { cx: X(v.length - 1), cy: Y(v.at(-1)), r: 3, fill: "var(--s1)" }));
}

pages.proof = () => {
  const d = D.signals, R = D.research, b = R.backtest, e = d.evidence, g = d.constitution.live_money_gate, l = R.live;
  const heads = { STRONG: "The model has a strong record", MODERATE: "The model has a decent record", UNPROVEN: "The model has not proven itself yet", WEAK: "The evidence is weak", NONE: "There is no evidence of skill yet" };
  const cell = (x, f) => h("td", null, f(x)), pf = [["The engine", b?.strategy], ["Own a bit of everything", b?.benchmark], ["60% stocks, 40% bonds", b?.sixty_forty], ["S&P 500", b?.spy]].filter(x => x[1]);
  const sf = { active: "for", retired: "against" };
  const gates = [[l.finished >= g.min_live_calls, `${l.finished} of ${g.min_live_calls} finished live calls`], [l.months >= g.min_live_months, `${l.months} of ${g.min_live_months} months on record`], [l.hit != null && l.hit - .5 >= g.min_live_hit_edge, l.hit == null ? "No finished calls to measure yet" : `Right ${plain(l.hit, 1)} of the time. It needs ${plain(.5 + g.min_live_hit_edge)}`], [/STRONG|MODERATE/.test(e.grade), "Beats the simple alternative in the backtest"]];
  return [h("h1", null, heads[e.grade] + "."), h("p", { class: "lede" }, e.text),
    b && h("section", null, h("h2", null, "Would it have made money?"), h("p", { class: "note" }, `$1 invested in ${b.start.slice(0, 4)}. Each decision used only what was known that day, was filled the next day, and paid trading costs.`),
      lines({ dates: b.curve.dates, label: "Growth of one dollar", height: 340, fmt: v => "$" + v.toFixed(2).replace(/\.00$/, ""), series: [{ name: "The engine", color: "var(--s1)", values: b.curve.strategy }, { name: "Own a bit of everything", color: "var(--s2)", values: b.curve.benchmark }, ...(b.curve.spy ? [{ name: "S&P 500", color: "var(--s3)", values: b.curve.spy }] : [])] }),
      h("div", { class: "scroll", style: { "margin-top": "16px" } }, h("table", null, h("thead", null, h("tr", null, h("th", null, ""), h("th", null, "Per year"), h("th", null, "Swings per year"), h("th", null, "Worst fall"), h("th", null, "Return per unit of risk"))), h("tbody", null, pf.map(([n, x]) => h("tr", null, h("td", null, n), cell(x.cagr, v => pct(v)), cell(x.vol, v => plain(v, 1)), cell(x.maxdd, v => pct(v, 0)), cell(x.sharpe, v => v.toFixed(2)))))) ),
      h("ul", { class: "check panel", style: { "margin-top": "16px" } },
        chk(b.vs_benchmark.p_better >= .9, `In ${plain(b.vs_benchmark.p_better)} of 1,000 reshuffled histories it beat owning a bit of everything, after adjusting for risk. 90% is the bar.`),
        chk(b.placebo.beaten >= .95, `It beat ${plain(b.placebo.beaten)} of ${b.placebo.n} fake versions of itself that were given the wrong asset's scores. 95% is the bar.`),
        chk(b.deflated_sharpe >= .95, `Confidence that it really beats cash, after allowing for the number of ideas tried, is ${plain(b.deflated_sharpe)}. 95% is the bar.`)),
      h("p", { class: "note", style: { "margin-top": "10px" } }, "Single stocks were chosen today, so they are companies that survived. That flatters every line except the S&P 500 and the 60/40 mix. Compare the engine with \"own a bit of everything\", which gets the same flattery.")),
    h("section", null, h("h2", null, "Live record"), h("p", { class: "note" }, "Every call is written to the repository before the outcome is known, and git keeps the timestamp. Paper trade until all four lines say yes."),
      h("ul", { class: "check panel" }, gates.map(([ok, t]) => chk(ok, t))), l.rows.length > 0 && h("div", { class: "scroll", style: { "margin-top": "14px" } }, h("table", null, h("thead", null, h("tr", null, h("th", null, "Date"), h("th", { class: "l" }, "Asset"), h("th", { class: "l" }, "Call"), h("th", null, "Next month"), h("th", null, "Right?"))), h("tbody", null, l.rows.slice(0, 25).map(r => h("tr", null, h("td", null, day(r.date)), h("td", { class: "l" }, find(r.symbol)?.name || r.symbol), h("td", { class: "l" }, tag(r.call)), h("td", null, move(r.ret)), h("td", null, r.right ? "Yes" : "No"))))))),
    h("section", null, h("h2", null, "When it said this, what happened?"), h("p", { class: "note" }, "Past scores grouped by level, with how often the asset then rose and how often it beat the typical asset over the next month. 50% is a coin flip."),
      h("div", { class: "scroll" }, h("table", null, h("thead", null, h("tr", null, h("th", null, "Score"), h("th", null, "Rose"), h("th", null, "Beat the typical asset"), h("th", null, "Average month"), h("th", null, "Months of evidence"))), h("tbody", null, [...d.calibration].reverse().map(c => h("tr", null, h("td", null, `${c.lo} to ${Math.round(c.hi)}`), h("td", null, plain(c.up, 1)), h("td", null, plain(c.beat, 1)), h("td", null, move(c.avg)), h("td", null, c.months))))))),
    h("section", null, h("h2", null, "The factors"), h("p", { class: "note" }, "Each idea was given a direction before testing. If history disagrees it is retired, never flipped to fit. Skill is the average rank correlation with the next month, where 0.03 is respectable. Certainty above 2 is unlikely to be luck."),
      h("div", { class: "scroll" }, h("table", null, h("thead", null, h("tr", null, h("th", null, "Factor"), h("th", { class: "l" }, "Status"), h("th", null, "Vote"), h("th", null, "Skill"), h("th", null, "Certainty"), h("th", { class: "l opt" }, "Why it might work"))), h("tbody", null, [...R.factors].sort((x, y) => y.weight - x.weight || y.t - x.t).map(f => h("tr", null, h("td", null, f.label), h("td", { class: "l" }, h("span", { class: "call " + (sf[f.state] || "") }, f.state.replace(/^./, c => c.toUpperCase()))), h("td", null, plain(f.weight)), h("td", null, num(f.ic, 3)), h("td", null, num(f.t)), h("td", { class: "wrap l opt" }, f.why)))))),
      R.gbm.ic != null && h("p", { class: "note", style: { "margin-top": "10px" } }, `A machine-learning model (gradient-boosted trees) sees the same factors and scored ${R.gbm.ic.toFixed(3)} against ${R.gbm.linear_ic.toFixed(3)} for the simple weighted vote. ${R.gbm.used ? "It has earned half the vote." : "It has not earned a vote."}`)),
    h("section", null, h("h2", null, "The constitution"), h("p", { class: "note" }, `Rules the engine obeys and cannot change. Version ${d.constitution.fingerprint}. Edit config/constitution.yaml on GitHub to change them.`),
      h("dl", { class: "facts panel" }, fact("One asset", `${plain(d.constitution.limits.max_position)} at most`), fact("One type", `${plain(d.constitution.limits.max_class)} at most`), fact("Crypto", `${plain(d.constitution.limits.max_crypto)} at most`), fact("Borrowing", d.constitution.limits.max_gross <= 1 ? "Never" : `${d.constitution.limits.max_gross}x`), fact("Loss brake", `From ${plain(d.constitution.brakes.drawdown_start)}`, `Down to ${plain(d.constitution.brakes.drawdown_floor)} invested at a ${plain(d.constitution.brakes.drawdown_full)} loss`), fact("Exposure now", plain(d.exposure), "After the loss and stress brakes")))];
};
const chk = (ok, t) => h("li", null, h("b", { class: ok ? "up" : "down" }, ok ? "Yes" : "Not yet"), h("span", null, t));

/* ---------- one asset, in depth ---------- */
function open(sym) {
  const a = find(sym), box = $("#sheet"), t = a.ta || {}, scored = a.call !== "NOT SCORED", news = D.signals.headlines?.[sym] || [];
  const F = D.research.factors, push = [...a.pro, ...a.con].sort((x, y) => y.push - x.push);
  const lab = { real_yield: "Real yields", breakeven: "Inflation expectations", dollar: "US dollar", credit: "Credit spreads", oil: "Oil", stocks: "Stocks", vix: "VIX" };
  const beta = Object.entries(a.beta || {}).filter(([, v]) => Math.abs(v) >= .05).sort((x, y) => Math.abs(y[1]) - Math.abs(x[1])).slice(0, 5);
  const rsi = t.rsi == null ? null : t.rsi > 70 ? "Overbought territory" : t.rsi < 30 ? "Oversold territory" : "Neutral";
  const tgt = target(a), p0 = dollars(a), near = tgt && !a.invert && tgt / p0 < 2 && tgt / p0 > .5;       // a far target would flatten the chart
  const cap = live[sym]?.cap, implied = tgt && cap > 0 ? cap * tgt / p0 : null;
  box.replaceChildren(h("div", { class: "in" }, h("button", { class: "btn small close", type: "button", onclick: () => box.close() }, "Close"),
    h("h1", null, a.name), h("p", { class: "note" }, `${a.symbol}, ${NAMES[a.cls].toLowerCase()}${a.invert ? ", quoted per US dollar" : ""}`),
    h("div", { class: "row", style: { margin: "14px 0" } }, tag(a.call), h("b", { style: { "font-size": "22px" } }, price(quote(a))), move(live[sym]?.d1 ?? a.d1), star(a)),
    h("p", null, a.why),
    a.hist && h("section", null, lines({ narrow: true, height: 230, dates: a.hist.dates, label: `${a.name} price over one year`, refs: near ? [{ name: `Your target ${price(tgt)}`, value: tgt }] : [], series: [{ name: a.name, color: "var(--s1)", values: a.hist.px }] })),
    scored && h("section", null, h("dl", { class: "facts" }, fact("Opportunity score", a.score.toFixed(0), "50 is typical"), fact("Trend score", a.trend?.toFixed(0) ?? "n/a", a.trend >= 60 ? "Rising" : a.trend <= 40 ? "Falling" : "Sideways"),
      a.odds && fact("Rose next month", plain(a.odds.up), `For past scores like this. All assets: ${plain(D.signals.calibration[0]?.base_up)}`), a.odds && fact("Beat the typical asset", plain(a.odds.beat), "For past scores like this. A coin flip is 50%"),
      a.weight > 0 && fact("Model would hold", plain(a.weight, 1), "Of a whole portfolio"))),
    tgt && h("section", null, h("h2", { style: { "margin-bottom": "12px" } }, "Your target"), h("dl", { class: "facts" }, fact("Target", "$" + price(tgt), a.target2 ? `Second scenario: $${price(a.target2)}` : "Yours. It does not affect the score"), fact("Distance", distance(a), `From $${price(p0)} now`),
      fact("Odds within a year", managed(a) ? "Unknowable" : a.vol ? odds(touchOdds(p0, tgt, a.vol)) : "n/a", managed(a) ? "A government sets this price" : "If the price only wanders at its usual volatility"),
      implied && fact("What it would take", big(implied), `Value of every ${a.name} coin at your target. Today it is ${big(cap)}`))),
    push.length > 0 && scored && h("section", null, h("h2", { style: { "margin-bottom": "12px" } }, "What pushes the score"), bars(push.map(p => ({ name: p.label, sub: `${plain(F.find(f => f.key === p.key)?.weight)} of the vote`, value: p.push, text: (p.push > 0 ? "+" : "\u2212") + Math.abs(p.push).toFixed(2) })))),
    live[sym]?.pool != null && h("section", null, h("dl", { class: "facts" }, fact("Money in the trading pool", big(live[sym].pool), "A small pool means a large sale would crash the price"))),
    t.rsi != null && h("section", null, h("h2", { style: { "margin-bottom": "12px" } }, "Chart readings"), h("dl", { class: "facts" }, t.rsi != null && fact("RSI, 14 days", t.rsi.toFixed(0), rsi), t.macd != null && fact("MACD", t.macd > 0 ? "Positive" : "Negative", "Short-term momentum"), t.sma50 && !a.invert && fact("50-day average", price(t.sma50), a.price > t.sma50 ? "Price is above" : "Price is below"), t.sma200 && !a.invert && fact("200-day average", price(t.sma200), a.price > t.sma200 ? "Price is above" : "Price is below"),
      a.vol && fact("Yearly swings", plain(a.vol)), t.stop && !a.invert && t.stop > 0 && fact("Exit level", price(t.stop), a.price < t.stop ? "Already below it" : "Three average daily ranges under the recent high"))),
    beta.length > 0 && h("section", null, h("h2", { style: { "margin-bottom": "6px" } }, "What it reacts to"), h("p", { class: "note", style: { "margin-bottom": "12px" } }, "How it tends to move on a day when each force rises."), bars(beta.map(([k, v]) => ({ name: lab[k] || k, value: v, text: num(v, 2) })), { max: Math.max(.5, ...beta.map(x => Math.abs(x[1]))) }),
      a.gap != null && h("p", { class: "note", style: { "margin-top": "12px" } }, Math.abs(a.gap) >= 2 ? `Over the past month it moved ${Math.abs(a.gap).toFixed(1)} standard deviations ${a.gap > 0 ? "more" : "less"} than these forces explain. That is an anomaly worth a look.` : "Its past month is in line with these forces.")),
    news.length > 0 && h("section", null, h("h2", null, "Recent headlines"), h("p", { class: "note" }, "For context. Headlines do not affect the score."), h("ul", { class: "news" }, news.filter(n => /^https:\/\//.test(n.url)).map(n => h("li", null, h("a", { href: n.url, target: "_blank", rel: "noopener noreferrer" }, n.title), h("small", null, n.date)))))));
  if (!box.open) box.showModal();
  box.scrollTop = 0;
}

/* ---------- frame ---------- */
const here = () => (PAGES[location.hash.slice(1)] ? location.hash.slice(1) : "today");
function draw() {
  const k = here();
  $("#nav").replaceChildren(...Object.entries(PAGES).map(([a, b]) => h("a", { href: "#" + a, "aria-current": a === k ? "page" : null }, b)));
  document.title = `${PAGES[k]}, Horizon Synergy`;
  $("#main").replaceChildren(...pages[k]().flat().filter(Boolean));
}
/** New prices must not wipe a form that is being filled in. */
function refresh() {
  if (/^(INPUT|SELECT)$/.test(document.activeElement?.tagName) || $("#sheet").open || adding) return;
  if (["today", "watchlist", "portfolio"].includes(here())) { const y = scrollY; draw(); scrollTo(0, y); }
}
function theme(t) { document.documentElement.dataset.theme = t; $("#theme").textContent = t === "dark" ? "Light" : "Dark"; }
theme(my.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
$("#theme").addEventListener("click", () => { my.theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark"; save(); theme(my.theme); if (D.signals) draw(); });
$("#sheet").addEventListener("click", e => { if (e.target === $("#sheet")) $("#sheet").close(); });
$("#sheet").addEventListener("close", () => { unhint(); draw(); });
addEventListener("hashchange", () => { if (D.signals) { draw(); scrollTo(0, 0); $("#main").focus({ preventScroll: true }); } });
addEventListener("scroll", unhint, { passive: true });

const [a, b, c] = await Promise.all([grab("signals"), grab("research"), grab("returns")]);
if (a && b && c) {
  Object.assign(D, { signals: a, research: b, returns: c });
  const old = (Date.now() - new Date(a.generated)) / 36e5;
  $("#status").textContent = `Prices to ${day(a.asof)}. ${old > 96 ? "The engine has not run for " + Math.round(old / 24) + " days. Check the Actions tab on GitHub." : ""}`;
  $("#foot").replaceChildren(h("p", null, "Research output, not financial advice. Scores describe past patterns and can be wrong. Prices are free feeds and may be delayed. "), h("p", { style: { "margin-top": "6px" } }, "Data: Yahoo Finance, FRED, CFTC, New York Fed, Wikimedia, Coin Metrics, CoinGecko, DEX Screener, Google News, Alternative.me, and the Geopolitical Risk Index by Caldara and Iacoviello. ", h("a", { href: `https://github.com/${REPO}` }, "Code and method on GitHub")));
  draw(); crypto(); tokens(); quotes();
  setInterval(crypto, 6e4); setInterval(tokens, 6e4); setInterval(quotes, 6e5);
} else {
  $("#status").textContent = "";
  $("#main").replaceChildren(h("h1", null, "No results yet"), h("p", { class: "empty" }, "The engine publishes its first results a few minutes after it runs. On GitHub, open the Actions tab, choose Run engine and press Run workflow. Then reload this page."));
}
