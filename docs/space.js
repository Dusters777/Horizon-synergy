// The other horizon: the same data seen from orbit.
//   sun height above the planet's edge = how many assets are favored
//   storms and lightning               = market stress
//   aurora and thicker air             = how unclear the economic season is
//   night side (city lights)           = dark theme
// Today looks down on a living planet. Every other page has a world of its own.

const F = 1.2;                                     // focal length of the camera, in scene units (700 px)

/** Height of the planet's edge at x, in scene units, where 0 is its highest point. The shader draws exactly this curve. */
export function limb(x, alt) {
  const D = 1 + alt, k = Math.sqrt(D * D - 1), q = 1 - k * k;
  return Math.abs(q) < 1e-4 ? -x * x / (2 * F) : k * (F - Math.sqrt(Math.max(F * F + q * x * x, 0))) / q;
}

// kind: gas, rock, living. Colors are linear light. lamp: where the light comes from. moon: x, y, size as shares of the main world.
const WORLDS = {
  today:     { kind: [1, 0, 0], ring: 1,   a: [.62, .47, .28], b: [.36, .25, .14], c: [.80, .70, .50], air: [.55, .48, .36], lamp: [.62, .10, .78], glow: "#6cc3ff" },
  watchlist: { kind: [1, 0, 0], ring: 0,   a: [.62, .47, .33], b: [.33, .135, .060], c: [.82, .74, .62], air: [.48, .40, .34], lamp: [.66, .30, .69], glow: "#ffb27a" },
  portfolio: { kind: [1, 0, 0], ring: 1,   a: [.72, .54, .29], b: [.48, .33, .16], c: [.88, .76, .50], air: [.62, .52, .34], lamp: [.60, .38, .70], glow: "#ffd27a" },
  economy:   { kind: [0, 0, 1], ring: 0,   a: [.10, .16, .05], b: [.34, .24, .12], c: [.010, .045, .12], air: [.20, .48, 1.0], lamp: [.70, .34, .62], glow: "#7cc7ff" },
  ripples:   { kind: [1, 0, 0], ring: .22, a: [.045, .17, .52], b: [.020, .080, .34], c: [.30, .55, .85], air: [.16, .38, .95], lamp: [.68, .32, .66], glow: "#7fa8ff" },
  pairs:     { kind: [0, 1, 0], ring: 0,   a: [.44, .33, .25], b: [.20, .12, .080], c: [.66, .58, .50], air: [.10, .12, .18], lamp: [.66, .36, .66], glow: "#ffa58c" },
  proof:     { kind: [0, 1, 0], ring: 0,   a: [.26, .26, .27], b: [.10, .10, .11], c: [.42, .42, .42], air: [0, 0, 0], lamp: [.80, .26, .54], glow: "#dfe6f2" },
};
export const glow = page => WORLDS[page].glow;

/** Where everything in the space view sits for one page, on a stage of this size. All plain numbers, so worlds melt into each other. */
export function world(page, W, H, line, night) {
  const w = WORLDS[page], hw = W / 1400, narrow = W < 1080, home = page === "today", ringed = w.ring > .5;
  let x, y, r;
  if (home) { r = narrow ? .034 : .062; x = narrow ? -.42 * hw : .80 * hw; y = narrow ? .235 : .245; }
  else if (narrow) { r = Math.min(.20, .52 * hw) * (ringed ? .62 : 1); x = .50 * hw; y = ringed ? .02 : .13 - r; }
  else { r = Math.min(.36, .34 * hw) * (ringed ? .62 : 1); x = .60 * hw; y = ringed ? .07 : -.02; }
  const m = page === "pairs" ? (narrow ? [-1.75, .42, .46] : W < 1300 ? [-1.25, .42, .32] : [-1.46, .34, .40]) : home ? [narrow ? 0 : -16.2, narrow ? 0 : .5, narrow ? 0 : .30] : page === "economy" ? [-1.55, .62, .20] : ringed ? [-2.35, .70, .13] : page === "proof" ? [-1.75, .45, .10] : [-1.5, .55, .12];
  const l = night ? [w.lamp[0] + .25, w.lamp[1] + .1, -.12] : w.lamp;
  return {
    ground: home ? 1 : 0, alt: narrow ? (W < 700 ? .42 : .16) : .042, ring: w.ring, gx: x, gy: y, gr: r,
    k0: w.kind[0], k1: w.kind[1], k2: w.kind[2], a0: w.a[0], a1: w.a[1], a2: w.a[2], b0: w.b[0], b1: w.b[1], b2: w.b[2], c0: w.c[0], c1: w.c[1], c2: w.c[2],
    r0: w.air[0], r1: w.air[1], r2: w.air[2], l0: l[0], l1: l[1], l2: l[2], mx: m[0], my: m[1], mr: m[2],
  };
}

export const NAMES = ["uGround", "uAlt", "uGlobe", "uKind", "uA", "uB", "uC", "uAir", "uLamp", "uMoon", "uRing"];
export function load(gl, U, n) {
  gl.uniform1f(U.uGround, n.ground); gl.uniform1f(U.uAlt, n.alt); gl.uniform1f(U.uRing, n.ring);
  gl.uniform3f(U.uGlobe, n.gx, n.gy, n.gr); gl.uniform3f(U.uKind, n.k0, n.k1, n.k2);
  gl.uniform3f(U.uA, n.a0, n.a1, n.a2); gl.uniform3f(U.uB, n.b0, n.b1, n.b2); gl.uniform3f(U.uC, n.c0, n.c1, n.c2);
  gl.uniform3f(U.uAir, n.r0, n.r1, n.r2); gl.uniform3f(U.uLamp, n.l0, n.l1, n.l2); gl.uniform3f(U.uMoon, n.mx, n.my, n.mr);
}

export const SPACE = `
precision highp float;
float ss(float a, float b, float x){ float t = clamp((x - a) / (b - a), 0., 1.); return t * t * (3. - 2. * t); }   // like smoothstep, but safe when a > b
uniform vec2 uRes, uSun;
uniform float uUnit, uLine, uTime, uNight, uChop, uHaze, uJump, uGround, uAlt, uRing;
uniform vec3 uGlobe, uKind, uA, uB, uC, uAir, uLamp, uMoon;
uniform vec3 uLight[24];
const float F = 1.2;

float h1(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float h3(vec3 p){ p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
vec3 h33(vec3 p){ p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(h1(i), h1(i + vec2(1, 0)), f.x), mix(h1(i + vec2(0, 1)), h1(i + vec2(1, 1)), f.x), f.y); }
float n3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(mix(h3(i), h3(i + vec3(1, 0, 0)), f.x), mix(h3(i + vec3(0, 1, 0)), h3(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(h3(i + vec3(0, 0, 1)), h3(i + vec3(1, 0, 1)), f.x), mix(h3(i + vec3(0, 1, 1)), h3(i + vec3(1, 1, 1)), f.x), f.y), f.z); }
const mat3 M = mat3(.00, 1.60, 1.20, -1.60, .72, -.96, -1.20, -.96, 1.28);
float f3(vec3 p){ float v = 0., a = .5; for(int i = 0; i < 3; i++){ v += a * n3(p); p = M * p; a *= .5; } return v / .875; }
float f5(vec3 p, float fine){ float v = 0., a = .5, s = 0.; for(int i = 0; i < 6; i++){ float w = i > 2 ? a * fine : a; v += w * n3(p); s += w; p = M * p; a *= .54; } return v / s; }
float fb2(vec2 p){ float v = 0., a = .5; for(int i = 0; i < 5; i++){ v += a * n2(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 3.7; a *= .5; } return v; }
vec3 spin(vec3 v, vec3 k, float a){ float c = cos(a), s = sin(a); return v * c + cross(k, v) * s + k * dot(k, v) * (1. - c); }

/* ---- deep sky ---- */
vec3 tint(float h){ return h < .62 ? mix(vec3(.72, .82, 1.), vec3(1.), h / .62) : mix(vec3(1.), vec3(1., .72, .46), (h - .62) / .38); }
vec3 stars(vec2 q, float n, float keep, float px, float gain){
  vec2 g = q * n, id = floor(g); float h = h1(id + n);
  if(h < keep) return vec3(0.);
  float m = pow((h - keep) / (1. - keep), 7.);                          // a few bright ones, a great many faint
  vec2 off = (vec2(h1(id + 3.1), h1(id + 9.7)) - .5) * .5;
  vec2 d = (fract(g) - .5 - off) / n;
  float r = length(d), v = exp(-r * r / (px * px * (.34 + .9 * m))) * (.13 + 1.7 * m) + m * .30 * exp(-r / (px * 2.4));
  return tint(h1(id + 17.3)) * v * gain;
}
vec3 deep(vec2 p, float px){
  float a = .35 + uTime * .0016; vec2 s = mat2(cos(a), -sin(a), sin(a), cos(a)) * (p + vec2(0., 1.6));
  // the galaxy: a band of unresolved stars, cut by lanes of dust
  vec2 m = mat2(.80, -.60, .60, .80) * (s - vec2(.55, 1.42));
  float w = m.y + .10 * (fb2(m * 1.7) - .5);
  float band = exp(-w * w * 9.), cloud = fb2(m * vec2(2.6, 4.2) + 4.), lane = fb2(m * vec2(3.4, 7.5) + 11.);
  float dust = ss(.40, .68, lane) * exp(-w * w * 42.);
  vec3 c = mix(vec3(.085, .125, .26), vec3(.30, .23, .20), exp(-dot(m, m) * 2.4)) * band * (.12 + 1.15 * cloud * cloud) * (1. - .86 * dust);
  c += vec3(.20, .045, .070) * band * ss(.56, .80, fb2(m * 5. + 21.)) * .55;
  c *= .24;
  c += stars(s, 11., .68, px, 1.25) + stars(s + 5., 30., .86, px, .42);
  c += stars(s + 9., 85., mix(.95, .68, band), px, .34) * (1. - .6 * dust);
  return c;
}

/* ---- surfaces ---- */
// Weather over a living world. Cyclones turn around a clear eye; market stress decides how many there are.
vec3 swirl(vec3 P, out float eye, out float wall){
  float c = .523599, phi = atan(P.z, P.y), id = floor(phi / c), h = h1(vec2(id, 3.7)); eye = 0.; wall = 0.;
  if(h > .15 + .55 * uChop) return P;
  float at = (id + .5) * c + (h1(vec2(id, 9.1)) - .5) * .06, x = (h1(vec2(id, 5.3)) - .42) * .34;
  vec3 C = normalize(vec3(x, cos(at), sin(at))); float d = length(P - C), k = ss(.235, .10, d);
  eye = ss(.0075, .0035, d); wall = ss(.075, .016, d);
  return spin(P, C, k * (2.3 * exp(-d * 24.) + 2.2 * exp(-d * 60.)) + uTime * .03 * k * exp(-d * 22.));
}
float weatherAt(vec3 P, float S, float fine, out float storm){
  float eye, wall; vec3 Q = swirl(P, eye, wall) * S;
  vec3 w = vec3(n3(Q * 2.3 + 7.), n3(Q * 2.3 + 19.), n3(Q * 2.3 + 31.)) - .5;
  float n = f5(Q * 3.1 + w * 1.7 + uTime * .004, fine), wide = n3(Q * .62 + 3.) * .65 + n3(Q * 1.5 + 13.) * .35;
  storm = wall;
  float cover = .535 - .04 * min(uChop, 1.3) - .62 * (wide - .5) - .20 * wall;
  n += (n3(Q * 41.) - .5) * .085 * fine + (n3(Q * 83.) - .5) * .05 * fine;
  return clamp((n - cover) * 5.6, 0., 1.) * (1. - eye);
}
vec3 living(vec3 P, vec3 N, vec3 L, vec3 V, float fine, float close){
  float mu = dot(N, L), day = ss(-.10, .20, mu), storm, st2, S = mix(2.3, 13., close), Z = mix(2.1, 5.6, close);
  float shape = f5(P * Z + 2.3, 1.), land = ss(.548, .558, shape);
  float dry = n3(P * Z * 1.7 + 9.), relief = f5(P * Z * 14., fine);
  vec3 ground = mix(vec3(.050, .078, .018), vec3(.24, .155, .080), ss(.36, .62, dry + .35 * (relief - .5)));
  ground = mix(ground, vec3(.12, .095, .075), ss(.52, .70, relief) * .7) * (.42 + 1.15 * relief);
  vec3 sea = mix(vec3(.003, .018, .070), vec3(.006, .072, .115), ss(.505, .550, shape) * .85);
  vec3 base = mix(sea, ground, land);
  float cl = weatherAt(P, S, fine, storm);
  vec3 T = normalize(L - N * mu + 1e-4);
  float cs = weatherAt(normalize(P + T * .040 / S), S, fine * .5, st2);   // the same weather a little sunward: shadow and relief
  float shade = clamp(.80 + (cl - cs) * 1.25, .22, 1.5);
  vec3 lamp = mix(vec3(1.30, .52, .20), vec3(1.16, 1.08, 1.0), ss(-.02, .30, mu));
  vec3 c = base * lamp * max(mu, 0.) * 1.75 * (1. - .75 * cs) + base * vec3(.10, .17, .30) * day * .4;
  float sp = max(dot(reflect(-L, N), V), 0.), rough = .45 + 1.1 * n3(P * S * 26.) * n3(P * S * 7.);
  c += lamp * (pow(sp, 60.) * 1.1 + pow(sp, 12.) * .16) * rough * (1. - land) * (1. - cl) * day;
  vec3 white = lamp * (max(mu, 0.) * .92 + .05) * shade * day + vec3(.035, .060, .11) * day;
  c = mix(c, white, cl * (.55 + .42 * cl));
  // after dark: towns along the coasts, roads between them, lightning inside the storms
  float dark = ss(.05, -.09, mu);
  if(dark > .001){
    float coast = ss(.64, .556, shape), pop = n3(P * S * 1.1 + 5.) * .5 + n3(P * S * 3.7) * .32 + n3(P * S * 11.) * .18;
    float town = ss(.47 - .07 * coast, .76, pop);
    float r1 = pow(1. - abs(2. * n3(P * S * 5.3 + 3.) - 1.), 70.), r2 = pow(1. - abs(2. * n3(P * S * 14. + 8.) - 1.), 34.);
    float many = clamp(town * town * .92 + (r1 * .60 + r2 * .55 * town) * ss(.30, .55, pop) + .006, 0., 1.);
    // single lamps close by, a soft glow where they are too far away to tell apart
    vec3 gp = M * P * S * 76. + 40., gi = floor(gp); float hh = h3(gi), dot_ = ss(.34, .06, length(fract(gp) - .5 - .5 * (h33(gi + 3.) - .5))) * step(1. - many * .8, hh) * (.5 + 5. * pow(h3(gi + 7.), 3.));
    float lit = land * (mix(many * .40, dot_, fine) + town * town * .09 + r1 * .05 * ss(.35, .6, pop));
    vec3 lamps = mix(vec3(1., .47, .14), vec3(1., .84, .62), ss(.35, .7, n3(P * S * 11.)));
    vec3 nc = (base * .55 + cl * vec3(.50, .58, .72) * shade) * vec3(.022, .032, .056) + lamps * lit * (1. - .86 * cl) * .9;
    vec3 cs3 = floor(P * S * 1.1), fe = fract(P * S * 1.1); fe = min(fe, 1. - fe); float who = h3(cs3 + floor(uTime * .9) * .37), beat = h1(vec2(floor(uTime * 11.), who * 91.));
    vec3 bolt = (cs3 + .2 + .6 * h33(cs3 + floor(uTime * .9))) / (S * 1.1);
    nc += vec3(.58, .70, 1.) * step(1. - .20 * uChop * uChop - .5 * storm, who) * step(.5, beat) * beat * exp(-length(P - bolt) * S * 5.) * ss(0., .20, min(min(fe.x, fe.y), fe.z)) * (.05 + cl * shade) * 2.4;
    c = mix(c, nc, dark);
  }
  return c;
}
vec3 gas(vec3 P, vec3 ax, float fine){
  float lat = dot(P, ax); vec3 flat_ = P - ax * lat;
  float storm = 1. - uRing;
  vec3 S = normalize(-ax * .36 + normalize(cross(ax, vec3(.3, .1, 1.))) * .93);
  vec3 d = P - S; float dl = dot(d, ax), ds = length(vec2(length(d - ax * dl) * .55, dl)), spot = ss(.115, .085, ds) * storm * step(0., dot(P, S));
  P = spin(P, S, storm * 5. * exp(-ds * 16.)); lat = dot(P, ax); flat_ = P - ax * lat;
  vec3 Q = flat_ * 2.4 + ax * lat * 13.;
  float w = f3(Q * 1.5 + uTime * .010), curl = f5(Q * 3.4 + w * 2.6 - uTime * .016, fine);
  float b = lat * 6.4 + (w - .5) * (.30 + .30 * uChop) * storm + (w - .5) * .10;
  float t1 = n2(vec2(b * 1.9, 3.5)), t2 = n2(vec2(b * 6.3 + (curl - .5) * 1.4 * storm, 8.5));
  vec3 c = mix(uA, uB, ss(.30, .72, t1));
  c = mix(c, uC, ss(.45, .85, t2) * .62);
  c *= mix(.93, .74, storm) + mix(.14, .52, storm) * curl;
  c = mix(c, uA * .62 + uB * .20, ss(.62, .98, abs(lat)));
  vec3 red = mix(uB * vec3(1.55, .80, .62), uC, ss(.35, .75, curl) * .35);
  return mix(c, red, spot * step(uB.b, uB.r));
}
// Craters at several sizes. Returns brightness; bends the normal so their walls catch the light.
float rock(vec3 P, inout vec3 N, float fine, float seed){
  float tone = 1.; vec3 bend = vec3(0.); float n = 3.2, amp = 1.;
  for(int o = 0; o < 4; o++){
    vec3 g = P * n + seed, id = floor(g);
    for(int i = 0; i < 8; i++){
      vec3 c = id + vec3(mod(float(i), 2.), mod(floor(float(i) * .5), 2.), floor(float(i) * .25));
      vec3 h = h33(c); vec3 v = g - (c + (h - .5) * .5 );
      float R = .16 + .30 * h.x * h.y, d = length(v) / R;
      if(d < 1.7 && h.z > .30){
        float in_ = ss(1.02, .80, d), rim = exp(-pow((d - 1.) * 5.5, 2.));
        bend += normalize(v) * (d < 1. ? 1. : -1.) * (d < 1. ? ss(.15, .95, d) * .85 : .60 * exp(-(d - 1.) * 5.)) * amp;
        tone *= 1. - .20 * in_ * amp + .14 * rim * amp;
        if(h.z > .90) tone += .35 * exp(-(d - .9) * 2.2) * step(.9, d) * ss(.35, .8, n2(vec2(atan(v.y, v.x) * 5., h.x * 40.)));
      }
    }
    n *= 2.15; amp *= mix(.45, .80, fine);
  }
  N = normalize(N + bend * .62 + (vec3(n3(P * 60.), n3(P * 60. + 9.), n3(P * 60. + 21.)) - .5) * .30 * fine);
  return tone;
}

/* ---- a world in the sky, with rings ---- */
float ringAt(float r, float fine){
  if(r < 1.22 || r > 2.30) return 0.;
  float c = ss(1.23, 1.30, r) * ss(1.53, 1.50, r) * .22, b = ss(1.50, 1.56, r) * ss(1.955, 1.94, r) * .96, a = ss(2.02, 2.04, r) * ss(2.27, 2.255, r) * .66;
  float g = n2(vec2(r * 46., .5)) * .6 + n2(vec2(r * 150., 4.5)) * .4;
  return max((c + b + a) * mix(.86, .52 + .72 * g, fine) - .5 * ss(.008, .003, abs(r - 2.205)) * fine, 0.);
}
vec4 globe(vec2 p, vec3 G, vec3 L, float px){
  vec2 q = (p - G.xy) / G.z; float r = length(q), e = px / G.z;
  if(r > 2.6) return vec4(0.);
  vec3 ax = normalize(vec3(-.36, .86, .30 + .05 * sin(uTime * .05))), sph = vec3(0.); float fine = ss(.05, .012, e), body = ss(1. + e, 1. - e, r), z = sqrt(max(1. - r * r, 0.));
  if(r < 1. + e){
    vec3 N = normalize(vec3(q, z)), V = vec3(0., 0., 1.), P = spin(N, ax, -uTime * .035); vec3 c = vec3(0.);
    float mu = dot(N, L);
    if(uKind.x > .01) c += uKind.x * gas(P, ax, fine) * ss(-.06, 1.02, mu) * 1.30 * (.48 + .52 * z);
    if(uKind.y > .01){ vec3 B = P; float t = rock(P, B, fine, 3.); vec3 n = normalize(N + spin(B - P, ax, uTime * .035));
      float sea = ss(.40, .62, f5(P * 2.2 + 5., fine)); c += uKind.y * mix(uB, mix(uA, uC, ss(.55, .85, f3(P * 5.))), sea) * t * max(dot(n, L), 0.) * ss(-.12, .10, mu) * 1.55; }
    if(uKind.z > .01) c += uKind.z * living(P, N, L, V, fine, .0) * .80;
    float t = -dot(N, ax) / (dot(L, ax) + 1e-4);
    if(uRing > .01 && t > 0.) c *= 1. - .82 * min(uRing, 1.) * ringAt(length(N + L * t), .4);
    float rim = pow(1. - z, 3.2); c += uAir * rim * ss(-.18, .55, mu) * .95;
    sph = c;
  }
  vec3 out_ = sph * body; float a = body;
  if(r > 1.){ float g = exp(-(r - 1.) * 24.) * ss(-.22, .60, dot(vec3(q / r, .0), L)); out_ += uAir * g * .60 * (1. - body); a = max(a, g * .4); }
  if(uRing > .01){
    float zr = -dot(q, ax.xy) / ax.z; vec3 X = vec3(q, zr); float R = length(X), d = ringAt(R, fine) * min(uRing, 1.);
    float s = dot(X, L), sh = s < 0. ? ss(.96, 1.04, length(X - L * s)) : 1.;
    vec3 rc = mix(vec3(.50, .40, .29), vec3(.86, .77, .62), ss(1.3, 1.9, R)) * mix(vec3(1.), uC, .35) * (.30 + 1.25 * abs(dot(L, ax))) * (.05 + .95 * sh);
    float see = zr > 0. ? 1. : 1. - body; d *= see;
    out_ = mix(out_, rc * .92, d); a = max(a, d);
  }
  return vec4(out_, a);
}
vec4 moonlet(vec2 p, vec3 G, vec3 L, float px){
  vec2 q = (p - G.xy) / G.z; float r = length(q), e = px / G.z; if(r > 1. + e) return vec4(0.);
  vec3 N = normalize(vec3(q, sqrt(max(1. - r * r, 0.)))), P = spin(N, vec3(.1, .99, .1), uTime * .02 + 2.), B = P; float fine = ss(.09, .02, e);
  float t = rock(P, B, fine, 11.); vec3 n = normalize(N + spin(B - P, vec3(.1, .99, .1), -uTime * .02 - 2.));
  vec3 c = mix(vec3(.15, .15, .16), vec3(.38, .37, .36), ss(.36, .64, f3(P * 2.7 + 8.))) * t * max(dot(n, L), 0.) * ss(-.1, .1, dot(N, L)) * 1.5;
  return vec4(c, ss(1. + e, 1. - e, r));
}

/* ---- the edge of the home planet ---- */
vec3 airAt(float s, float az, float lit, float px){
  float near = exp(-abs(az) * mix(1.1, 2.6, uNight)), thick = 1. + .7 * uHaze;
  vec3 blue = vec3(.10, .34, 1.), pale = vec3(.55, .82, 1.), warm = vec3(1., .42, .12);
  float amp = mix(1., .035 + .965 * near, uNight) * lit;
  vec3 c = blue * exp(-s / (.034 * thick)) * .85 + pale * exp(-s / (.0095 * thick)) * 1.05;
  c = mix(c, c * vec3(1.25, .85, .62) + warm * exp(-s / .010) * 1.5, near * near * .85);
  return c * amp + vec3(.10, .32, .16) * exp(-pow((s - .046) / .007, 2.)) * .10 * uNight;       // the thin green line of airglow
}
vec3 aurora(vec2 p, float s){
  if(s < 0. || s > .26) return vec3(0.);
  float t = uTime, on = ss(.42, .74, n2(vec2(p.x * 2.3 + t * .035, t * .021)));
  float base = .016 + .030 * n2(vec2(p.x * 3.1 - t * .05, 4.)), fold = n2(vec2(p.x * 7. + t * .16, 9.));
  float ray = .30 + .70 * n2(vec2(p.x * 74. + fold * 9., t * .45));
  float up = max(s - base, 0.), v = ss(base - .008, base + .002, s) * exp(-up / (.018 + .030 * fold)) * ray * on * .42;
  return mix(vec3(.10, 1., .42), vec3(.52, .14, .82), ss(.02, .11, up)) * v;
}

float edge(float x){ float D = 1. + uAlt, k = sqrt(D * D - 1.), q = 1. - k * k; return k * (F - sqrt(max(F * F + q * x * x, 0.))) / q; }

vec3 warp(vec2 v, float j){
  float r = length(v) + 1e-3, a = atan(v.y, v.x) / 6.28318 + .5; vec3 c = vec3(0.);
  for(int i = 0; i < 4; i++){
    float k = float(i), n = 150. + 130. * k, id = floor(a * n), h = h1(vec2(id, k * 7. + 1.)), f = abs(fract(a * n) - .5);
    float z = fract(h * 7.31 + uTime * (.55 + .85 * h)), head = z * z * 2.2, len = .03 + 1.05 * j * head;
    float s = ss(head - len, head, r) * ss(head + .012, head, r);
    c += tint(h1(vec2(id, k + 40.))) * s * ss(.30, .02, f * (.55 + .9 * r)) * (.25 + 2.2 * h * h);
  }
  return c;
}

void main(){
  vec2 px2 = gl_FragCoord.xy; float px = 1. / uUnit, j = uJump;
  vec2 p0 = vec2((px2.x - .5 * uRes.x) / uUnit, (px2.y - uLine) / uUnit), focus = mix(uGlobe.xy, uSun, uGround);
  vec2 p = focus + (p0 - focus) * (1. - .55 * j * j);
  vec3 L = normalize(uLamp), c = vec3(0.);
  float D = 1. + uAlt, sa = 1. / D, ca = sqrt(max(1. - sa * sa, 0.));
  vec2 g = p + vec2(0., (1. - uGround) * 1.3);                                                  // away from Today, the home planet sinks out of view
  vec3 ro = vec3(0., sa, -ca) * D, rd = normalize(vec3(g, F));
  float tb = -dot(ro, rd), b2 = D * D - tb * tb;
  vec3 S = normalize(vec3(uSun, F)), Sl = normalize(S + vec3(0., 1., -.2) * mix(.62, .02, uNight));
  float s = g.y - edge(g.x);                                                                    // height above the edge, in scene units
  vec3 Nt = normalize(ro + rd * tb); float lit = ss(-.10, .12, dot(Nt, Sl));
  bool hit = b2 < 1. && tb > 0. && uGround > .001;
  if(!hit){
    c = deep(p, px);
    vec3 Gm = vec3(uGlobe.xy + uMoon.xy * uGlobe.z, uMoon.z * uGlobe.z);
    float sw = uTime * .05; Gm.xy += uGlobe.z * vec2(.10 * sin(sw), .05 * cos(sw)) * (1. - uGround);
    if(Gm.z > .001){ vec4 m = moonlet(p, Gm, L, px); c = mix(c, m.rgb, m.a); }
    if(uGlobe.z > .001){ vec4 w = globe(p, uGlobe, L, px); c = c * (1. - w.a) + w.rgb; }
    if(uGround > .001){
      // the sun itself: too bright to have an edge
      float d = length(p - uSun); c += vec3(1., .95, .86) * (ss(.019, .012, d) * 26. + .0011 / (d * d + .0004) * .55) * uGround;
      c = mix(c, vec3(0.), .55 * exp(-s / .05) * uGround * (1. - uNight));
      c += airAt(s, g.x - uSun.x, lit, px) * uGround + aurora(g, s) * (.35 + 1.1 * uHaze) * mix(.16, .85, uNight) * uGround;
      // every favored asset is a satellite with a trail along its orbit
      for(int i = 0; i < 24; i++){
        vec3 k = uLight[i]; if(k.z <= 0.) break;
        float dx = k.x - p.x; if(dx < 0. || dx > .8) continue;
        float bend = edge(p.x) - edge(k.x);
        c += vec3(.55, .80, 1.) * k.z * exp(-abs(p.y - k.y - bend) / (px * 1.1)) * exp(-dx * 6.5) * .55;
      }
    }
  } else {
    vec3 N = ro + rd * (tb - sqrt(1. - b2)), V = -rd; float gr = max(dot(N, V), 0.);
    float roll = uTime * (.0075 + .012 * uAlt) + .52; vec3 P = spin(N, vec3(1., 0., 0.), -roll);
    vec3 surf = living(P, N, Sl, V, ss(.03, .16, gr), ss(.75, .05, uAlt));
    float fog = exp(-gr * mix(17., 13., uHaze)), hereLit = ss(-.14, .16, dot(N, Sl));
    c = surf * (1. - fog * .92) + airAt(0., g.x - uSun.x, max(hereLit, lit * fog), px) * fog * .33;
    c += vec3(.022, .060, .14) * hereLit * (1. - uNight) * .45 * (1. - fog);
    float gl = exp(-pow((g.x - uSun.x) * (2.2 - g.y), 2.) * 3.) * exp(g.y * 3.6);
    c += vec3(1., .62, .30) * gl * mix(.08, .10, uNight) * lit;
    c = mix(c, airAt(0., g.x - uSun.x, lit, px), ss(-2.6 * px, 0., s));
    c *= mix(1., ss(0., .5, uGround), step(uGround, .5));
  }
  if(uGround > .001){
    // the light it throws into the lens
    vec2 v = p - uSun; float d = length(v), a = atan(v.y, v.x);
    float rays = pow(abs(cos(a * 3. + .52)), 180.) + .35 * pow(abs(cos(a * 8. + 1.3)), 40.) * n2(vec2(a * 9., 2.));
    vec3 fl = vec3(1., .80, .58) * (.42 * exp(-d * 13.) + .045 * exp(-d * 3.6)) + vec3(1., .92, .80) * rays * exp(-d * 10.) * .38;
    fl += vec3(.45, .68, 1.) * exp(-abs(v.y) * 210.) * exp(-abs(v.x) * 3.4) * .30;
    for(int i = 0; i < 3; i++){ float k = float(i); vec2 o = uSun * (-.35 - .42 * k) + vec2(0., .16); float q = length(p - o) / (.018 + .020 * k); fl += mix(vec3(.20, .55, .65), vec3(.65, .35, .20), k * .5) * ss(1., .82, q) * .020; }
    c += fl * uGround * (1. - .30 * uNight) * ss(-.06, .02, uSun.y - edge(uSun.x));
  }
  c += warp(p0 - focus, j) * ss(0., .30, j) * 1.5;
  c = c * 1.12; c = (c * (2.51 * c + .03)) / (c * (2.43 * c + .59) + .14);                    // film response
  c = pow(clamp(c, 0., 1.), vec3(1. / 2.2));
  c = mix(vec3(.008, .014, .028), c, ss(0., 90. * uUnit / 700., px2.y));                                  // the picture dissolves into the page
  c = mix(c, vec3(1., .97, .92), ss(.72, 1., j));
  c += (h1(px2 + fract(uTime) * 61.) - .5) / 200.;
  gl_FragColor = vec4(c, 1.);
}`;
