// Pure arithmetic: no page access, so it can be tested on its own.

export function cdf(x) {               // normal distribution, Abramowitz & Stegun 7.1.26
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2), z = x * x / 2;
  const e = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z);
  return x >= 0 ? (1 + e) / 2 : (1 - e) / 2;
}

/** Chance that a price touches a target within `years` if it only wanders at its usual volatility. */
export function touchOdds(price, target, vol, years = 1) {
  if (!(price > 0 && target > 0 && vol > 0)) return null;
  return Math.min(1, 2 * (1 - cdf(Math.abs(Math.log(target / price)) / (vol * Math.sqrt(years)))));
}

/** Everything is valued in US dollars. Currencies quoted per dollar are flipped. */
export function usd(asset, quote) {
  if (quote > 0) return asset.invert ? 1 / quote : quote;
  return asset.price > 0 ? (asset.invert ? 1 / asset.price : asset.price) : null;
}

export function portfolio(holdings, cash, assets, usdPrice, returns, rules) {
  const by = Object.fromEntries(assets.map(a => [a.symbol, a]));
  const rows = holdings.map(h => {
    const a = by[h.sym], p = a ? usdPrice(a) : null, price = p ?? h.cost ?? 0;
    const value = h.qty * price, cost = h.cost > 0 ? h.qty * h.cost : null;
    return { ...h, each: h.cost ?? null, a, price, live: p != null, value, cost, gain: cost ? value - cost : null, gainPct: cost ? value / cost - 1 : null };
  });
  const invested = rows.reduce((s, r) => s + r.value, 0), total = invested + (cash || 0);
  rows.forEach(r => { r.w = total > 0 ? r.value / total : 0; });
  // one line per symbol for risk, however many lots there are
  const w = {};
  rows.forEach(r => { w[r.sym] = (w[r.sym] || 0) + r.w; });
  const syms = Object.keys(w).filter(s => returns?.r?.[s] && by[s]);
  const T = returns?.dates?.length || 0, series = syms.map(s => returns.r[s].map(v => (v == null ? 0 : v)));
  const blind = Object.keys(w).filter(s => !syms.includes(s));       // no price history at all
  const short = syms.filter(s => returns.r[s].filter(v => v == null).length > T / 3);
  const mix = Array.from({ length: T }, (_, t) => syms.reduce((x, s, i) => x + w[s] * Math.expm1(series[i][t]), 0));
  const mean = mix.reduce((a, b) => a + b, 0) / (T || 1);
  const variance = T > 1 ? mix.reduce((a, b) => a + (b - mean) ** 2, 0) / (T - 1) : 0;
  const risk = {};
  syms.forEach((s, i) => {
    const m = series[i].reduce((a, b) => a + Math.expm1(b), 0) / (T || 1);
    let c = 0;
    for (let t = 0; t < T; t++) c += (Math.expm1(series[i][t]) - m) * (mix[t] - mean);
    risk[s] = variance > 0 ? w[s] * c / (T - 1) / variance : 0;
  });
  let eq = 1, peak = 1, dd = 0, worst4 = 0;
  mix.forEach((r, t) => {
    eq *= 1 + r; peak = Math.max(peak, eq); dd = Math.min(dd, eq / peak - 1);
    if (t >= 3) worst4 = Math.min(worst4, mix.slice(t - 3, t + 1).reduce((a, b) => a * (1 + b), 1) - 1);
  });
  const cls = {};
  rows.forEach(r => { const k = r.a?.cls || "other"; cls[k] = (cls[k] || 0) + r.w; });
  const vol = Math.sqrt(variance * 52), L = rules.limits, pct = (x, cap) => `${(x * 100).toFixed(cap && Math.round(x * 100) === Math.round(cap * 100) ? 1 : 0)}%`, breaches = [];
  Object.entries(w).forEach(([s, x]) => {
    if (x > L.max_position + 1e-9) breaches.push(`${by[s]?.name || s} is ${pct(x, L.max_position)} of the portfolio. The limit for one asset is ${pct(L.max_position)}.`);
  });
  Object.entries(cls).forEach(([k, x]) => {
    const cap = k === "crypto" ? L.max_crypto : L.max_class;
    if (x > cap + 1e-9) breaches.push(`${NAMES[k] || k} adds up to ${pct(x, cap)}. The limit is ${pct(cap)}.`);
  });
  if (vol > L.target_vol + 1e-9) breaches.push(`Expected swings are ${pct(vol, L.target_vol)} a year. The target is ${pct(L.target_vol)}.`);
  const cost = rows.reduce((s, r) => s + (r.cost || 0), 0), gain = rows.reduce((s, r) => s + (r.gain || 0), 0);
  return { rows, total, invested, cost, gain, w, cls, vol, risk, short, blind, dd, worst4, breaches, weeks: T };
}

/** What the rulebook says about one holding. The first rule that applies wins. */
export function advise(r, w, rules, money, target) {
  const a = r.a, L = rules.limits;
  if (target > 0 && r.live && r.price >= target) return ["Target reached", "It is at or above the target you set. Decide whether to take profit."];
  if (!a) return ["No signal", "The engine does not follow this one yet."];
  if (a.call === "NOT SCORED") return ["No signal", a.why.replace("Not scored: ", "").replace(/^./, c => c.toUpperCase())];
  if (a.call === "SELL") return ["Exit", "Scores in the bottom tenth. The rulebook would not own it."];
  if (a.call === "REDUCE") return ["Trim", "Expected to lag the typical asset. The rulebook would not own it."];
  if (w > L.max_position) return ["Trim", `${money((w - L.max_position) / w * r.value)} over the ${(L.max_position * 100).toFixed(0)}% limit for one asset.`];
  const stop = a.ta?.stop;
  if (stop && a.price && !a.invert && a.price < stop) return ["Review", "It has fallen through its exit level."];
  if (a.call === "WATCH") return ["Hold", "Scores well, but the trend is still falling."];
  if ((a.call === "BUY" || a.call === "STRONG BUY") && a.weight > w + 0.01)
    return ["Room to add", `The model would hold up to ${(a.weight * 100).toFixed(1)}%.`];
  return ["Hold", "No rule is triggered."];
}

export const NAMES = { index: "Stock indexes", sector: "Sector funds", equity: "Single stocks", bond: "Bonds", metal: "Metals", commodity: "Commodities", fx: "Currencies", crypto: "Crypto", other: "Other" };

export function toCsv(holdings) {
  return "symbol,quantity,average_cost_usd,date\n" + holdings.map(h => [h.sym, h.qty, h.cost ?? "", h.date ?? ""].join(",")).join("\n") + "\n";
}

export function fromCsv(text) {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter(l => l.trim()), out = [], bad = [];
  if (!lines.length) return { out, bad };
  const cells = l => l.split(/[,;\t]/).map(c => c.trim().replace(/^"|"$/g, ""));
  const head = cells(lines[0]).map(c => c.toLowerCase());
  const find = (...n) => head.findIndex(c => n.some(x => c.includes(x)));
  let cs = find("symbol", "ticker"), cq = find("quant", "qty", "shares", "units"), cc = find("cost", "price"), cd = find("date");
  const hasHead = cs >= 0 && cq >= 0;
  if (!hasHead) [cs, cq, cc, cd] = [0, 1, 2, 3];
  lines.slice(hasHead ? 1 : 0).forEach((l, i) => {
    const c = cells(l), num = x => (x === undefined || x === "" ? null : Number(String(x).replace(/[$\s]/g, "")));
    const sym = (c[cs] || "").toUpperCase(), qty = num(c[cq]), cost = cc >= 0 ? num(c[cc]) : null;
    if (/^[\^A-Z0-9][A-Z0-9.\-=]{0,17}$/.test(sym) && qty > 0 && (cost === null || cost >= 0)) out.push({ sym, qty, cost, date: cd >= 0 && /^\d{4}-\d\d-\d\d$/.test(c[cd] || "") ? c[cd] : null });
    else bad.push(i + 1 + (hasHead ? 1 : 0));
  });
  return { out, bad };
}

/**
 * Read a saved Hydra watchlist. Returns holdings, targets (US dollars each) and anything that could not be matched.
 * `assets` is the engine's asset list; Hydra's own data is never changed.
 */
export function fromHydra(state, assets) {
  const known = new Set(assets.map(a => a.symbol)), low = x => String(x || "").toLowerCase(), out = { holdings: [], targets: {}, prices: {}, watch: [], missing: [] }, names = {};
  const symbol = f => (f?.yahoo ? String(f.yahoo).toUpperCase() : f?.metal === "XAG" ? "SI=F" : f?.metal === "XAU" ? "GC=F" : assets.find(a => (a.cg && a.cg === f?.cg) || (a.dex && low(a.dex) === low(f?.dex)))?.symbol || null);
  const list = Array.isArray(state?.assets) ? state.assets : [];
  for (const a of list) {
    const sym = symbol(a.feed) || assets.find(x => low(x.name) === low(a.name))?.symbol;
    names[a.id] = sym;
    if (sym && Number(a.feed?.manual ?? a.manual) > 0) out.prices[sym] = Number(a.feed?.manual ?? a.manual);
    if (!sym || !known.has(sym)) { out.missing.push(a.name || a.id); continue; }
    out.watch.push(sym);
    const t = a.fpp?.mode !== "unknown" && Number(a.fpp?.base);
    out.targets[sym] = t > 0 ? t : null;
  }
  for (const x of Array.isArray(state?.holdings) ? state.holdings : []) {
    const [id, i] = String(x.key).split(":"), a = list.find(y => y.id === id), sub = i === undefined ? null : a?.subs?.[+i];
    const sym = i === undefined ? names[id] : symbol(sub?.feed), qty = Number(x.units);
    if (sym && qty > 0) out.holdings.push({ sym, qty, cost: Number(x.cost) > 0 ? Number(x.cost) : null, date: null });
    else if (qty > 0) out.missing.push(sub?.label || a?.name || String(x.key));
  }
  return out;
}
