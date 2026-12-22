// Run with: node --test "tests/*.test.mjs"
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// the site ships plain .js modules, so load the source directly
const src = readFileSync(new URL("../docs/calc.js", import.meta.url), "utf8");
const { cdf, touchOdds, usd, portfolio, advise, fromCsv, toCsv, fromHydra } = await import("data:text/javascript;base64," + Buffer.from(src).toString("base64"));
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} is not close to ${b}`);
const rules = { limits: { max_position: .1, max_class: .3, max_crypto: .15, max_gross: 1, target_vol: .12 } };
const A = (symbol, cls, price, x = {}) => ({ symbol, name: symbol, cls, price, invert: false, call: "HOLD", ta: {}, ...x });

test("normal distribution", () => { near(cdf(0), .5, 1e-6); near(cdf(1.96), .975, 1e-4); near(cdf(-1), .158655, 1e-5); });
test("touch odds", () => {
  near(touchOdds(100, 100, .2), 1, 1e-6);
  near(touchOdds(100, 100 * Math.exp(.2), .2), .3173, 1e-3);           // one standard deviation away
  near(touchOdds(100, 100 * Math.exp(-.2), .2), .3173, 1e-3);
  assert.ok(touchOdds(.77, 10, .8) < .01 && touchOdds(1, 0, .2) === null);
});
test("currencies quoted per dollar are flipped", () => { near(usd(A("MXN=X", "fx", 20, { invert: true }), 20), .05); near(usd(A("X", "equity", 5), 7), 7); near(usd(A("X", "equity", 5), null), 5); });

const T = 156, wave = k => Array.from({ length: T }, (_, i) => Math.log(1 + .02 * Math.sin(i * k)));
const returns = { dates: Array(T).fill("2026-01-01"), r: { G: wave(1), S: wave(2.3), H: wave(1) } };
const assets = [A("G", "metal", 100), A("S", "equity", 50), A("H", "metal", 10)];
test("portfolio values, weights and risk", () => {
  const P = portfolio([{ id: 1, sym: "G", qty: 5, cost: 80 }, { id: 2, sym: "S", qty: 8, cost: null }], 100, assets, a => a.price, returns, rules);
  near(P.total, 1000); near(P.gain, 100); near(P.cost, 400); near(P.w.G, .5); near(P.w.S, .4);
  assert.equal(P.rows.find(r => r.sym === "G").each, 80);                  // cost per unit survives next to total cost
  near(P.risk.G + P.risk.S, 1, 1e-9);
  const g = returns.r.G.map(Math.expm1), s = returns.r.S.map(Math.expm1), mix = g.map((x, i) => .5 * x + .4 * s[i]), m = mix.reduce((a, b) => a + b) / T;
  near(P.vol, Math.sqrt(mix.reduce((a, b) => a + (b - m) ** 2, 0) / (T - 1) * 52), 1e-9);
  assert.equal(P.breaches.filter(b => /limit for one asset/.test(b)).length, 2);
});
test("two lots of one asset count as one position", () => {
  const P = portfolio([{ id: 1, sym: "G", qty: 1, cost: 1 }, { id: 2, sym: "G", qty: 1, cost: 1 }], 800, assets, a => a.price, returns, rules);
  near(P.w.G, .2); near(P.risk.G, 1); assert.equal(P.breaches.length, 1);
});
test("an asset the engine does not follow is valued at cost and flagged", () => {
  const P = portfolio([{ id: 1, sym: "ZZZ", qty: 2, cost: 30 }], 0, assets, a => a.price, returns, rules);
  near(P.total, 60); assert.equal(P.rows[0].live, false); assert.equal(advise(P.rows[0], 1, rules, String)[0], "No signal");
});
test("rulebook order", () => {
  const r = x => ({ value: 100, a: A("G", "metal", 100, x) }), say = (x, w) => advise(r(x), w, rules, v => v.toFixed(0))[0];
  assert.equal(say({ call: "SELL" }, .5), "Exit"); assert.equal(say({ call: "REDUCE" }, .5), "Trim"); assert.equal(say({ call: "BUY" }, .5), "Trim");
  assert.equal(say({ call: "BUY", weight: .08 }, .02), "Room to add"); assert.equal(say({ call: "HOLD", ta: { stop: 110 } }, .02), "Review"); assert.equal(say({}, .02), "Hold");
});
test("csv round trip and bad lines", () => {
  const { out, bad } = fromCsv("Ticker,Shares,Price\nAAPL,10,$150\nBTC-USD,0.5,\n,3,1\nXYZ,abc,1\n");
  assert.deepEqual(out.map(o => [o.sym, o.qty, o.cost]), [["AAPL", 10, 150], ["BTC-USD", .5, null]]); assert.deepEqual(bad, [4, 5]);
  assert.equal(fromCsv(toCsv(out)).out.length, 2);
  assert.deepEqual(fromCsv("GC=F;2;2900").out[0].sym, "GC=F");
});

test("reads a Hydra watchlist without changing it", () => {
  const eng = [A("SI=F", "metal", 40), A("AGQ", "metal", 30), A("XRP-USD", "crypto", 1, { cg: "ripple" }), A("IQD=X", "fx", 1300, { invert: true })];
  const st = { v: 2, assets: [
    { id: "silver", name: "Silver", feed: { metal: "XAG", yahoo: "SI=F" }, fpp: { mode: "defined", base: 1000 }, subs: [{ label: "Spot", feed: { metal: "XAG" } }, { label: "AGQ", feed: { yahoo: "AGQ" } }, { label: "Options", optionsOf: "AGQ" }] },
    { id: "xrp", name: "XRP", feed: { cg: "ripple" }, fpp: { mode: "unknown" }, subs: [] },
    { id: "dinar", name: "Dinar", feed: { fx: "IQD", yahoo: "IQD=X" }, fpp: { mode: "defined", base: 3.2 } },
    { id: "odd", name: "Odd Coin", feed: { dex: "bsc:0x1" }, fpp: { mode: "defined", base: 9 } }],
    holdings: [{ key: "silver", units: 10, cost: 25 }, { key: "silver:1", units: 4, cost: 20 }, { key: "silver:2", units: 1, cost: 2 }, { key: "xrp", units: 500, cost: 0 }, { key: "dinar", units: 1e6, cost: .00076 }] };
  const before = JSON.stringify(st), r = fromHydra(st, eng);
  assert.deepEqual(r.holdings.map(x => [x.sym, x.qty, x.cost]), [["SI=F", 10, 25], ["AGQ", 4, 20], ["XRP-USD", 500, null], ["IQD=X", 1e6, .00076]]);
  assert.deepEqual(r.targets, { "SI=F": 1000, "XRP-USD": null, "IQD=X": 3.2 });
  assert.deepEqual(r.missing, ["Odd Coin", "Options"]);
  assert.equal(JSON.stringify(st), before);
  for (const junk of [null, {}, { assets: "x", holdings: 3 }]) assert.deepEqual(fromHydra(junk, eng).holdings, []);
});
test("Hydra tokens match by contract address or name", () => {
  const eng = [A("WIKI", "crypto", null, { dex: "bsc:0xAB" }), { ...A("ZIMBABWE", "fx", null), name: "Zim (Zimbabwe)" }];
  const r = fromHydra({ assets: [{ id: "w", name: "Cat", feed: { dex: "bsc:0xab" } }, { id: "zim", name: "Zim (Zimbabwe)", feed: {} }], holdings: [{ key: "w", units: 5, cost: 1 }, { key: "zim", units: 100, cost: 2 }] }, eng);
  assert.deepEqual(r.holdings.map(x => x.sym), ["WIKI", "ZIMBABWE"]); assert.deepEqual(r.missing, []);
  const P = portfolio(r.holdings, 0, eng, () => null, returns, rules);
  near(P.total, 205); assert.deepEqual(P.blind, ["WIKI", "ZIMBABWE"]);
});
test("reaching a target comes first", () => {
  const r = { value: 1, price: 12, live: true, a: A("G", "metal", 12, { call: "HOLD" }) };
  assert.equal(advise(r, .01, rules, String, 10)[0], "Target reached"); assert.equal(advise(r, .01, rules, String, 20)[0], "Hold"); assert.equal(advise(r, .01, rules, String, null)[0], "Hold");
});
