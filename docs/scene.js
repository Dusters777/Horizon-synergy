// The living horizon. One sea and one sky, drawn on the graphics card, shaped by the day's data:
//   sun height  = how many assets are favored        waves = market stress
//   haze        = how unclear the economic season is  night = dark theme
// If the browser cannot draw it, the plain gradient behind the canvas stays.

const VERT = `attribute vec2 a; void main(){ gl_Position = vec4(a, 0., 1.); }`;

const FRAG = `
precision highp float;
uniform vec2 uRes;      // canvas size in pixels
uniform float uUnit;    // pixels per scene unit
uniform float uLine;    // horizon, pixels from the bottom
uniform float uTime, uNight, uChop, uHaze;
uniform vec2 uSun;      // position relative to the horizon, in scene units
uniform vec3 uLight[24];// lights above the water: x, y, strength

float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p){ float v = 0., a = .5; for(int i = 0; i < 5; i++){ v += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= .5; } return v; }

vec3 warm(){ return mix(vec3(1.0, .56, .24), vec3(.62, .74, .86), uNight); }

vec3 air(vec2 p){
  float h = max(p.y, 0.);
  float up = clamp(uSun.y * 2.2, 0., 1.);
  vec3 zen = mix(mix(vec3(.022, .070, .145), vec3(.040, .135, .255), up), vec3(.006, .018, .040), uNight);
  vec3 mid = mix(mix(vec3(.080, .200, .300), vec3(.150, .330, .460), up), vec3(.018, .055, .100), uNight);
  vec3 low = mix(mix(vec3(.420, .400, .400), vec3(.560, .600, .610), up), vec3(.070, .145, .205), uNight);
  vec3 rim = mix(mix(vec3(.930, .470, .220), vec3(.980, .720, .460), up), vec3(.150, .250, .320), uNight);
  float reach = exp(-pow((p.x - uSun.x) * .95, 2.));               // the warm rim hugs the sun's side of the sky
  vec3 c = mix(mid, zen, smoothstep(.10, .85, h));
  c = mix(c, low, exp(-h * mix(9., 5.5, uHaze)) * mix(.55, .95, reach));
  c = mix(c, rim, exp(-h * 22.) * (.25 + .75 * reach) * mix(1., .8, uHaze));
  return c;
}

vec3 sun(vec2 p){
  float d = length(p - uSun);
  vec3 c = warm() * (.34 * exp(-d * 5.) + .55 * exp(-d * 17.));
  float r = mix(.046, .030, uNight);
  c += mix(vec3(1., .80, .52), vec3(.86, .92, .96), uNight) * smoothstep(r, r - .004, d) * mix(1., .55, uHaze * .6);
  return c * mix(1., .62, uNight);
}

vec3 sky(vec2 p){
  vec3 c = air(p);
  float h = max(p.y, 0.);
  // thin, high cloud, seen in perspective
  vec2 q = vec2(p.x, 1.) / (h + .16);
  float n = fbm(q * vec2(.85, 1.9) + vec2(uTime * .030, uTime * .009));
  float cloud = smoothstep(.50, .92, n) * smoothstep(.015, .20, h) * mix(.55, .9, uHaze);
  float lit = exp(-length(p - uSun) * 1.9);
  c = mix(c, mix(air(vec2(p.x, h * .35)), warm(), .20 + .55 * lit), cloud * mix(.55, .30, uNight));
  // stars
  vec2 g = p * 95., id = floor(g);
  float star = hash(id);
  vec2 off = fract(g) - .5 - .6 * (vec2(hash(id + 7.), hash(id + 13.)) - .5);
  c += uNight * step(.984, star) * smoothstep(.16, .0, length(off)) * (.45 + .55 * sin(uTime * (.6 + star * 1.5) + star * 90.)) * smoothstep(.04, .3, h) * (1. - cloud) * vec3(.80, .90, 1.);
  float disc = step(0., p.y);
  return c + sun(p) * mix(1., .75, cloud) * disc;
}

// slope of the sea at a point. A long swell rolls in toward the viewer, wind waves ride on it, and gusts
// wander across the surface, so no two moments look the same. Finer waves fade with distance.
vec2 slope(vec2 w, float dist){
  float t = uTime * 1.25;
  float gust = .62 + .76 * noise(w * vec2(.10, .16) + vec2(uTime * .07, uTime * .22));
  vec2 g = vec2(0.);
  float bend = .55 * sin(w.x * .13 + uTime * .11);
  float a1 = w.y * .30 + bend + t * .74, a2 = w.y * .19 + w.x * .085 + t * .58;
  g.y += (.50 * cos(a1) * exp(sin(a1) - 1.) + .30 * cos(a2)) / (1. + dist * .010);
  g.x += .10 * cos(a2);
  float f = .55, a = .62;
  for(int i = 0; i < 10; i++){
    float k = float(i), turn = 1.25 * sin(k * 2.399 + .4) * min(1., .35 + k * .16);    // spread around the wind, never against it
    vec2 d = vec2(sin(turn), cos(turn));
    float ph = dot(d, w) * f + t * sqrt(f) * 1.5 + k * 1.7;
    float s = exp(sin(ph) - 1.) * cos(ph);
    g += d * s * f * a * gust / (1. + pow(dist * f * .020, 2.));
    w -= d * s * a * .35;                                            // crests lean and bunch, which keeps it from looking like a grid
    f *= 1.42; a *= .66;
  }
  return g;
}

void main(){
  vec2 px = gl_FragCoord.xy;
  vec2 p = vec2((px.x - .5 * uRes.x) / uUnit, (px.y - uLine) / uUnit);
  vec3 c;
  if(p.y >= 0.){ c = sky(p); }
  else {
    float dist = .42 / (-p.y + .0015);
    vec2 w = vec2(p.x * dist, dist) * 2.6;
    vec2 g = slope(w, dist) * uChop;
    vec3 n = normalize(vec3(-g.x, 2.4, -g.y));
    vec3 v = normalize(vec3(p.x * .8, p.y * .9 - .02, 1.));
    vec3 r = reflect(v, n); r.y = abs(r.y);
    vec2 q = r.xy / max(r.z, .15); q.x /= .8; q.y /= .9;
    float fres = .03 + .97 * pow(1. - clamp(dot(n, -v), 0., 1.), 5.);
    vec3 deep = mix(vec3(.010, .058, .092), vec3(.003, .015, .028), uNight);
    vec3 body = deep + mix(vec3(.010, .075, .085), vec3(.004, .020, .030), uNight) * clamp(.5 + g.y * .35, 0., 1.);
    vec3 up = air(q) + sun(q) * 1.15;
    c = mix(body, up, clamp(fres * 1.05, 0., 1.));
    // glitter: a road of light under the sun, broken up by the waves
    float road = exp(-pow((p.x - uSun.x) / (.05 + .42 * (-p.y) + .10 * uChop), 2.));
    float spark = pow(clamp(1. - abs(g.x * .9 + g.y * .25), 0., 1.), 5.) * smoothstep(.05, .5, abs(g.y));
    float wink = .45 + 1.15 * noise(w * vec2(1.1, .45) + vec2(uTime * .8, uTime * 1.9));      // the light on the water comes and goes
    c += warm() * road * spark * wink * mix(.62, .30, uNight) * exp(p.y * 2.0) * smoothstep(-.06, .10, uSun.y + .03);
    // every favored asset leaves its own thin reflection
    for(int i = 0; i < 24; i++){
      vec3 L = uLight[i];
      if(L.z <= 0.) break;
      float dx = p.x - L.x + g.x * .012;
      c += vec3(.70, .86, .98) * L.z * exp(-pow(dx * 150. / (1. - p.y * 7.), 2.)) * exp(p.y * 7.5) * (.35 + .65 * spark);
    }
    // distance melts into the sky
    vec3 far = air(vec2(p.x, .004));
    c = mix(c, far, exp(p.y * mix(34., 13., uHaze)) * mix(.55, .88, uHaze));
  }
  // a hairline of light where the two meet
  c += warm() * exp(-abs(p.y) * 420.) * mix(.30, .16, uNight);
  c = c / (1. + max(c - .82, 0.) * .9);
  c = pow(clamp(c, 0., 1.), vec3(.84));
  c += (hash(px + fract(uTime)) - .5) / 210.;                       // breaks up banding
  gl_FragColor = vec4(c, 1.);
}`;

export function start(canvas, box) {
  const now = { sunX: .34, sunY: .02, chop: .8, haze: .4, night: 0, line: .56 }, want = { ...now };
  let gl, prog, U = {}, lights = [], scale = 1, playing = true, seen = true, raf = 0, last = 0, clock = 40, late = 0, frames = 0, away = true, ok = false;
  let pace = innerWidth >= 1080 ? 15 : 30;                            // shortest time between frames, in ms
  const calm = matchMedia("(prefers-reduced-motion: reduce)");

  const boot = () => {
    gl = canvas.getContext("webgl", { alpha: false, antialias: false, powerPreference: "low-power" });
    if (!gl) return false;
    const part = (type, src) => { const x = gl.createShader(type); gl.shaderSource(x, src); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
    prog = gl.createProgram();
    gl.attachShader(prog, part(gl.VERTEX_SHADER, VERT)); gl.attachShader(prog, part(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error("link");
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const at = gl.getAttribLocation(prog, "a"); gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    ["uRes", "uUnit", "uLine", "uTime", "uNight", "uChop", "uHaze", "uSun", "uLight"].forEach(k => { U[k] = gl.getUniformLocation(prog, k); });
    return true;
  };
  try { ok = boot(); } catch (e) { console.warn("Scene unavailable:", e.message); }
  if (!ok) { canvas.remove(); return { set() {}, lights() {}, play() {}, get playing() { return false; }, get ok() { return false; } }; }

  const paint = () => {
    const w = box.clientWidth, h = box.clientHeight;
    // the picture is soft by nature, so it can be drawn smaller than the screen and scaled up
    const k = Math.min(1, 1280 / w) * scale * Math.min(devicePixelRatio || 1, w < 700 ? 1.25 : 1);
    const W = Math.max(2, Math.round(w * k)), H = Math.max(2, Math.round(h * k));
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; gl.viewport(0, 0, W, H); }
    const unit = 700 * k, line = H * (1 - now.line);
    gl.uniform2f(U.uRes, W, H); gl.uniform1f(U.uUnit, unit); gl.uniform1f(U.uLine, line);
    gl.uniform1f(U.uTime, clock); gl.uniform1f(U.uNight, now.night); gl.uniform1f(U.uChop, now.chop); gl.uniform1f(U.uHaze, now.haze);
    gl.uniform2f(U.uSun, now.sunX * w / 700, now.sunY);
    const L = new Float32Array(72);
    lights.slice(0, 24).forEach((l, i) => { L[i * 3] = (l.x - w / 2) / 700; L[i * 3 + 1] = (now.line * h - l.y) / 700; L[i * 3 + 2] = l.s; });
    gl.uniform3fv(U.uLight, L);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  const settle = dt => {
    let moving = false;
    for (const k in want) { const d = want[k] - now[k]; if (Math.abs(d) > 5e-4) { now[k] += d * (1 - Math.exp(-dt * 2.6)); moving = true; } else now[k] = want[k]; }
    return moving;
  };
  const tick = t => {
    raf = 0;
    const gap = t - last;
    if (away || gap >= pace) {
      const dt = away ? .033 : Math.min(gap, 100) / 1000; last = t;
      if (playing) clock += dt;
      const moving = settle(dt), t0 = performance.now();
      paint();
      gl.flush();
      // Ease off on machines that struggle: fewer frames, then a softer picture, then fewer frames still.
      // Time spent scrolled away or in another tab is not slowness, and the sea never stops by itself.
      if (!away) { frames++; late = late * .95 + (gap > pace + 26 || performance.now() - t0 > 26 ? .05 : 0); }
      if (frames > 40 && late > .6) {
        if (pace < 30) pace = 30; else if (scale > .45) scale *= .75; else pace = Math.min(pace * 1.6, 160);
        frames = 0; late = 0;
      }
      away = false;
      if (!playing && !moving) { away = true; return; }
    }
    wake();
  };
  const wake = () => { if (raf) return; if (seen && !document.hidden) raf = requestAnimationFrame(tick); else away = true; };
  const play = on => { playing = on; canvas.dispatchEvent(new CustomEvent("playing", { detail: on })); wake(); };

  new IntersectionObserver(([e]) => { seen = e.isIntersecting; if (!seen) away = true; wake(); }).observe(box);
  new ResizeObserver(() => { if (seen) { paint(); wake(); } }).observe(box);
  document.addEventListener("visibilitychange", () => { away = true; wake(); });
  canvas.addEventListener("webglcontextlost", e => { e.preventDefault(); cancelAnimationFrame(raf); raf = 0; ok = false; canvas.style.visibility = "hidden"; });
  canvas.addEventListener("webglcontextrestored", () => { try { ok = boot(); canvas.style.visibility = ""; wake(); } catch { /* the gradient stays */ } });
  calm.addEventListener("change", () => play(!calm.matches));
  playing = !calm.matches;
  paint(); wake();
  return {
    set(v, jump) { Object.assign(want, v); if (jump || calm.matches) Object.assign(now, want); wake(); if (calm.matches) paint(); },
    lights(l) { lights = l; wake(); }, play, get playing() { return playing; }, get ok() { return ok; },
  };
}
