// Small helpers for building the page. Text always goes in as text, never as HTML.
export const $ = s => document.querySelector(s);

export function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  return fill(e, props, kids);
}
export function s(tag, props, ...kids) {
  return fill(document.createElementNS("http://www.w3.org/2000/svg", tag), props, kids);
}
function fill(e, props, kids) {
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "style" && typeof v === "object") for (const [a, b] of Object.entries(v)) e.style.setProperty(a, b);
    else if (k === "value") e.value = v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  e.append(...kids.flat(3).filter(x => x != null && x !== false));
  return e;
}

/** Number with a real minus sign, and never "-0.0". */
export const num = (x, d = 1) => { if (x == null || !isFinite(x)) return "n/a"; const t = Math.abs(x).toFixed(d); return (x < 0 && Number(t) !== 0 ? "\u2212" : "") + t; };
export const pct = (x, d = 1) => { if (x == null || !isFinite(x)) return "n/a"; const t = num(x * 100, d); return (t[0] === "\u2212" || Number(t) === 0 ? "" : "+") + t + "%"; };
export const plain = (x, d = 0) => (x == null || !isFinite(x) ? "n/a" : `${(x * 100).toFixed(d)}%`);
export const money = (x, d) => (x == null || !isFinite(x) ? "n/a" : (x < 0 ? "\u2212$" : "$") + Math.abs(x).toLocaleString("en-US", { minimumFractionDigits: d ?? (Math.abs(x) < 1000 ? 2 : 0), maximumFractionDigits: d ?? (Math.abs(x) < 1000 ? 2 : 0) }));
export function price(x) {
  if (x == null || !isFinite(x)) return "n/a";
  const a = Math.abs(x);
  return a >= 1000 ? x.toLocaleString("en-US", { maximumFractionDigits: a >= 10000 ? 0 : 1 }) : a >= 1 ? x.toFixed(2) : a >= 0.01 ? x.toFixed(4) : x.toPrecision(3).replace(/e(.*)/, "e$1");
}
export const day = d => new Date(d + (d.length === 10 ? "T12:00:00Z" : "")).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

const tip = $("#tip");
export function hint(x, y, ...kids) {
  const host = $("#sheet").open ? $("#sheet") : document.body;       // an open dialog sits above everything else
  if (tip.parentNode !== host) host.append(tip);
  tip.replaceChildren(...kids.flat());
  tip.hidden = false;
  const r = tip.getBoundingClientRect();
  tip.style.left = Math.max(8, Math.min(innerWidth - r.width - 8, x + 14)) + "px";
  tip.style.top = (y - r.height - 12 < 8 ? y + 18 : y - r.height - 12) + "px";
}
export const unhint = () => { tip.hidden = true; };

const ticks = (lo, hi, n = 4) => {
  const raw = (hi - lo) / n, p = 10 ** Math.floor(Math.log10(raw)), st = [1, 2, 2.5, 5, 10].map(k => k * p).find(k => k >= raw), out = [];
  for (let v = Math.ceil(lo / st) * st; v <= hi + 1e-9; v += st) out.push(+v.toPrecision(10));
  return out;
};

/** Line chart. series: [{name, color, values}], one shared scale, crosshair on hover or touch. */
export function lines({ dates, series, fmt = price, height = 270, label, refs = [], zero = false, narrow = false }) {
  const W = innerWidth < 700 ? 400 : narrow ? 660 : innerWidth <= 1080 ? innerWidth - 64 : 1180, H = height, L = 6, R = 62, T = 10, B = 26;
  const all = series.flatMap(x => x.values).concat(refs.map(r => r.value)).filter(v => v != null && isFinite(v));
  if (all.length < 2) return h("p", { class: "note" }, "Not enough history to draw this yet.");
  let lo = Math.min(...all), hi = Math.max(...all);
  if (zero) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
  const pad = (hi - lo || Math.abs(hi) || 1) * .06; lo -= pad; hi += pad;
  const n = dates.length, X = i => L + i / Math.max(n - 1, 1) * (W - L - R), Y = v => T + (hi - v) / (hi - lo) * (H - T - B);
  const path = v => { let d = "", on = false; v.forEach((y, i) => { if (y == null) { on = false; return; } d += `${on ? "L" : "M"}${X(i).toFixed(1)} ${Y(y).toFixed(1)}`; on = true; }); return d; };
  // the wash under a single line stops at the reference line if there is one, otherwise at the floor
  const floor = refs.length === 1 && refs[0].value > lo && refs[0].value < hi && !refs[0].name.startsWith("Your") ? Y(refs[0].value) : H - B;
  const under = v => { const k = v.map((y, i) => (y == null ? null : i)).filter(i => i != null); return k.length < 2 ? "" : `M${X(k[0]).toFixed(1)} ${floor}` + k.map(i => `L${X(i).toFixed(1)} ${Y(v[i]).toFixed(1)}`).join("") + `L${X(k.at(-1)).toFixed(1)} ${floor}Z`; };
  const grid = ticks(lo, hi).map(v => [s("line", { x1: L, x2: W - R, y1: Y(v), y2: Y(v), stroke: "var(--hair)" }), s("text", { x: W - R + 8, y: Y(v) + 4 }, fmt(v))]);
  const years = [];
  const span = (new Date(dates[n - 1]) - new Date(dates[0])) / 864e5;
  let last = "", lx = -99;
  dates.forEach((d, i) => {
    const key = span > 900 ? d.slice(0, 4) : d.slice(0, 7);
    if (key !== last && X(i) - lx > (span > 900 ? 56 : 72) && X(i) < W - R - 20 && i) { years.push(s("text", { x: X(i), y: H - 6 }, span > 900 ? key : new Date(d + "T12:00Z").toLocaleDateString("en-US", { month: "short", year: "2-digit" }).replace(" ", " \u2019"))); lx = X(i); }
    last = key;
  });
  const cross = s("line", { y1: T, y2: H - B, stroke: "var(--faint)", visibility: "hidden" });
  const dots = series.map(x => s("circle", { r: 4.5, fill: x.color, stroke: "var(--surface)", "stroke-width": 2, visibility: "hidden" }));
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": label }, grid, years,
    refs.map(r => s("g", null, s("line", { x1: L, x2: W - R, y1: Y(r.value), y2: Y(r.value), stroke: "var(--soft)", "stroke-width": 1.5, "stroke-dasharray": "6 4" }), null)),
    cross, series.length === 1 && s("path", { class: "wash", d: under(series[0].values), fill: series[0].color, "fill-opacity": .09 }),
    series.map(x => s("path", { class: "ln", pathLength: 1, d: path(x.values), fill: "none", stroke: x.color, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" })), refs.map(r => s("text", { class: "halo", x: L + 4, y: Y(r.value) - 6 }, r.name)), dots);
  const move = ev => {
    const b = svg.getBoundingClientRect(), i = Math.max(0, Math.min(n - 1, Math.round(((ev.clientX - b.left) / b.width * W - L) / (W - L - R) * (n - 1))));
    cross.setAttribute("x1", X(i)); cross.setAttribute("x2", X(i)); cross.setAttribute("visibility", "visible");
    series.forEach((x, k) => { const v = x.values[i]; dots[k].setAttribute("visibility", v == null ? "hidden" : "visible"); if (v != null) { dots[k].setAttribute("cx", X(i)); dots[k].setAttribute("cy", Y(v)); } });
    hint(ev.clientX, ev.clientY, h("div", null, day(dates[i])), series.map(x => h("div", null, `${x.name}: ${x.values[i] == null ? "n/a" : fmt(x.values[i])}`)));
  };
  const out = () => { unhint(); [cross, ...dots].forEach(e => e.setAttribute("visibility", "hidden")); };
  svg.addEventListener("pointermove", move); svg.addEventListener("pointerdown", move); svg.addEventListener("pointerleave", out);
  return h("div", { class: "chart" }, series.length > 1 && h("div", { class: "key" }, series.map(x => h("span", { style: { "--c": x.color } }, x.name))), svg);
}

/** Bars growing from a centre line (signed) or from the left edge. rows: [{name, sub, value, text, tip, onclick}] */
export function bars(rows, { signed = true, max, color } = {}) {
  const top = max || Math.max(...rows.map(r => Math.abs(r.value)), 1e-9);
  return h("div", { class: "bars" }, rows.map(r => {
    const k = Math.min(Math.abs(r.value) / top, 1) * (signed ? 50 : 100), c = color || (r.value >= 0 ? "var(--for)" : "var(--against)");
    const st = { width: k + "%", background: c, left: signed ? (r.value >= 0 ? "50%" : 50 - k + "%") : "0" };
    const t = h("div", { class: `t ${signed ? "mid" : "zero"}` }, h("b", { class: signed && r.value < 0 ? "neg" : null, style: st }));
    if (r.tip) { t.addEventListener("pointermove", e => hint(e.clientX, e.clientY, r.tip)); t.addEventListener("pointerleave", unhint); }
    return [h("div", { class: "n" }, r.onclick ? h("button", { class: "link", type: "button", onclick: r.onclick }, r.name) : r.name, r.sub && h("em", null, r.sub)), t, h("div", { class: "v" }, r.text)];
  }));
}

/** A small price line for table rows and tooltips. */
export function trace(v, { w = 108, h: H = 30, color, label = "Price over the past year" } = {}) {
  const k = (v || []).filter(x => x != null);
  if (k.length < 8) return null;
  const lo = Math.min(...k), hi = Math.max(...k), X = i => 2 + i / (k.length - 1) * (w - 7), Y = x => 3 + (hi - x) / (hi - lo || 1) * (H - 6);
  const d = k.map((x, i) => `${i ? "L" : "M"}${X(i).toFixed(1)} ${Y(x).toFixed(1)}`).join(""), c = color || "var(--soft)";
  return s("svg", { class: "trace", width: w, height: H, viewBox: `0 0 ${w} ${H}`, preserveAspectRatio: "xMinYMid meet", role: "img", "aria-label": label }, s("path", { d, fill: "none", stroke: c, "stroke-width": 1.5, "stroke-linejoin": "round" }), s("circle", { cx: X(k.length - 1), cy: Y(k.at(-1)), r: 2.6, fill: c }));
}
