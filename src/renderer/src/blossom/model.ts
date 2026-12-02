// @ts-nocheck
// The yoji blossom, the flower on yoji.sh and on first run's welcome: its geometry, camera, breathing pose and band look,
// with every constant an option whose default draws that flower. live.ts draws it with WebGL2; renderRGBA here is the same
// frame on the CPU, for where there is no GPU. The module imports nothing.

const TAU = Math.PI * 2, DEG = Math.PI / 180;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const freeze = (o) => { Object.values(o).forEach((v) => v && typeof v === "object" && freeze(v)); return Object.freeze(o); };

/** One loop of the motion in seconds. */
export const PERIOD = 14;
export const duration = PERIOD;
/** The yoji.sh hero still: t = 11.80 s of the loop. */
export const HERO_TIME = 11.8;

/**
 * Every number the model reads, grouped as the options take them. The defaults are the hero blossom shader: geometry,
 * camera and look draw the hero frame byte for byte. Petal values are the open flower's; the closed bud keeps its own.
 */
export const DEFAULTS = freeze({
  open: 1,
  detail: 1,
  petal: {
    length: 0.44, lengthJitter: 0.04, width: 0.38, widest: 0.56, claw: 0.16,
    cleft: 0.11, lobeSpread: 0.4, lobeRadius: 0.51, cleftSoftness: 0.012,
    thickness: 0.62, clawThickness: 0.45, thicknessReach: 0.55, cup: 0.35,
    baseAngle: 72, tipAngle: 84, curl: 0.8, baseJitter: 3, tipJitter: 4, turnJitter: 2.5,
    clawRadius: 0.06, clawHeight: 0.01, stagger: 0.05, openSpan: 0.8,
  },
  disk: { height: 0.03, depth: 0.06, radius: 0.13 },
  pose: { tilt: 24, yaw: 180, roll: 0, x: 0, y: -0.048, z: 0, frameHeight: 1.45, distance: 7, breath: 0.015, breaths: 2 },
  look: {
    depth: 0.28, phaseOffset: 0, background: "#0b0d12",
    ramp: [[40, "#163343"], [56, "#1d395d"], [72, "#304783"], [88, "#4a549a"], [104, "#615eab"], [120, "#8963a3"], [136, "#9f79a3"], [152, "#b68caa"], [168, "#bb99bd"], [184, "#d4a8c5"], [200, "#e3bbd5"], [216, "#eecbdf"], [232, "#f6ddea"], [246.9, "#fff0f6"]],
  },
});

// The closed bud's values: open runs each petal from these to the options' values.
const BUD = { length: 0.3, cleft: 0.05, cup: 0.9, baseAngle: 4, tipAngle: 12, clawRadius: 0.03, diskHeight: 0.004, diskDepth: 0.03, diskRadius: 0.072 };
// Petal ranks in the bud: the order in which petals overlap, outermost first (quincuncial aestivation).
const RANK = [0, 2, 4, 1, 3];
const GROUPS = ["petal", "disk", "pose", "look"];

/** Merges partial options over DEFAULTS group by group. Throws a RangeError on an unknown key or a value the model cannot draw. */
export function resolveOptions(options = {}) {
  const out = { open: DEFAULTS.open, detail: DEFAULTS.detail };
  for (const key of Object.keys(options)) if (!["open", "detail", ...GROUPS].includes(key)) throw new RangeError("unknown option " + key);
  if (options.open !== undefined) out.open = options.open;
  if (options.detail !== undefined) out.detail = options.detail;
  if (!(out.open >= 0 && out.open <= 1)) throw new RangeError("open must be in [0, 1]");
  if (!(out.detail > 0 && out.detail <= 3)) throw new RangeError("detail must be in (0, 3]");
  for (const group of GROUPS) {
    const given = options[group] ?? {};
    for (const key of Object.keys(given)) if (!(key in DEFAULTS[group])) throw new RangeError("unknown option " + group + "." + key);
    out[group] = { ...DEFAULTS[group], ...given };
    for (const [key, value] of Object.entries(out[group])) if (key !== "ramp" && key !== "background" && !Number.isFinite(value)) throw new RangeError(group + "." + key + " must be a finite number");
  }
  const { look, pose, petal } = out;
  if (!/^#[0-9a-f]{6}$/i.test(look.background)) throw new RangeError("look.background must be #rrggbb");
  if (!Array.isArray(look.ramp) || look.ramp.length < 2) throw new RangeError("look.ramp needs at least two stops");
  look.ramp = look.ramp.map((stop, k) => {
    if (!Array.isArray(stop) || !Number.isFinite(stop[0]) || !/^#[0-9a-f]{6}$/i.test(stop[1])) throw new RangeError("look.ramp stop " + k + " must be [number, #rrggbb]");
    return [stop[0], stop[1].toLowerCase()];
  });
  look.background = look.background.toLowerCase();
  if (look.ramp.some(([at], k) => k > 0 && !(at > look.ramp[k - 1][0]))) throw new RangeError("look.ramp heights must rise");
  if (!(pose.frameHeight > 0 && pose.distance > 0)) throw new RangeError("pose.frameHeight and pose.distance must be above 0");
  if (!(petal.length > 0 && petal.width > 0 && petal.widest > 0 && petal.widest < 1 && petal.lobeRadius > petal.lobeSpread && petal.openSpan > 0 && petal.thicknessReach > 0)) throw new RangeError("petal: length, width and openSpan must be above 0, widest in (0, 1), thicknessReach above 0 and lobeRadius above lobeSpread");
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------------
// Geometry: the hero blossom shader's model, positions only (the look is unlit), with its constants read from the options.

class Part {
  constructor(name) { Object.assign(this, { name, p: [], i: [] }); }
  v(p) { this.p.push(p[0], p[1], p[2]); return this.p.length / 3 - 1; }
  tri(a, b, c) { this.i.push(a, b, c); }
  quad(a, b, c, d) { this.i.push(a, b, c, a, c, d); }
}

// A profile curve in the (radial, up) plane whose direction phi(sigma) is measured from the flower axis, integrated from (r0, h0).
const profile = (L, r0, h0, phi, steps = 96) => {
  const r = new Float64Array(steps + 1), h = new Float64Array(steps + 1), f = new Float64Array(steps + 1);
  r[0] = r0; h[0] = h0; f[0] = phi(0);
  for (let k = 1; k <= steps; k++) {
    f[k] = phi(k / steps); const m = (f[k] + f[k - 1]) / 2, ds = L / steps;
    r[k] = r[k - 1] + Math.sin(m) * ds; h[k] = h[k - 1] + Math.cos(m) * ds;
  }
  return (sigma) => { const x = clamp(sigma, 0, 1) * steps, k = Math.min(steps - 1, Math.floor(x)), t = x - k; return [mix(r[k], r[k + 1], t), mix(h[k], h[k + 1], t), mix(f[k], f[k + 1], t)]; };
};

// A puffy closed petal: a flat outline (a half width along the length, less a cleft at the tip) inflated into a pillow whose
// thickness falls to nothing round the rim as an ellipsoid's does, laid along a profile whose angle from the flower axis is
// integrated along its length, and cupped across its width. beta runs from the top pole over the rim to the bottom pole and psi
// runs round the outline. The outline's reach along a direction depends on psi only, so it is found once per column.
const pillow = (part, B, nb, npsi) => {
  const prof = profile(B.L, B.r0, B.h0, B.phi, 192);
  const er = [Math.cos(B.theta), 0, Math.sin(B.theta)], et = [-Math.sin(B.theta), 0, Math.cos(B.theta)], up = [0, 1, 0];
  const cy = B.center * B.L, inside = (x, y, notch) => y >= 0 && y <= B.L - notch * B.notch(x) && Math.abs(x) <= B.halfWidth(y);
  const ray = (psi, notch) => { const dx = Math.sin(psi), dy = Math.cos(psi); let lo = 0, hi = 2 * B.L; for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2; if (inside(dx * m, cy + dy * m, notch)) lo = m; else hi = m; } return lo; };
  const column = (psi) => { const r0 = ray(psi, 0); return { psi, r0, cut: r0 - ray(psi, 1) }; };
  const at = (beta, c) => {
    const s = Math.sin(beta), R = c.r0 * s - c.cut * Math.pow(s, 1.5), x = Math.sin(c.psi) * R, y = cy + Math.cos(c.psi) * R, [r, h, f] = prof(y / B.L);
    const N = add(mul(er, -Math.cos(f)), mul(up, Math.sin(f))), off = B.thick(y) * Math.cos(beta) + B.cup * x * x;
    return add(add(add(mul(er, r), mul(up, h)), mul(et, x)), mul(N, off));
  };
  const pole = column(0), cols = [];
  for (let k = 0; k <= npsi; k++) cols.push(column(Math.PI + (k / npsi) * TAU + 0.6 * Math.sin((k / npsi) * TAU)));
  const rows = [];
  for (let a = 0; a <= nb; a++) {
    const beta = (a / nb) * Math.PI;
    rows.push(a === 0 || a === nb ? [part.v(at(beta, pole))] : cols.map((c) => part.v(at(beta, c))));
  }
  for (let a = 0; a < nb; a++) for (let k = 0; k < npsi; k++) {
    const A = rows[a], C = rows[a + 1];
    if (A.length === 1) part.tri(A[0], C[k], C[k + 1]); else if (C.length === 1) part.tri(A[k], C[0], A[k + 1]); else part.quad(A[k], C[k], C[k + 1], A[k + 1]);
  }
};

// A closed surface of revolution about the y axis from a profile of [r, y] points that starts and ends on the axis.
const revolve = (part, pts, seg) => {
  const rows = pts.map(([r, y]) => (r < 1e-9 ? [part.v([0, y, 0])] : Array.from({ length: seg + 1 }, (_, s) => { const a = (s / seg) * TAU; return part.v([r * Math.cos(a), y, r * Math.sin(a)]); })));
  for (let k = 0; k < pts.length - 1; k++) {
    const A = rows[k], B = rows[k + 1];
    for (let s = 0; s < seg; s++) { if (A.length === 1) part.tri(A[0], B[s], B[s + 1]); else if (B.length === 1) part.tri(A[s], B[0], A[s + 1]); else part.quad(A[s], B[s], B[s + 1], A[s + 1]); }
  }
};

const ellipsoid = (part, center, ax, radii, nu, nv) => {
  const [X, Y, Z] = ax, [a, b, c] = radii, rows = [];
  for (let k = 0; k <= nv; k++) {
    const th = (k / nv) * Math.PI, st = Math.sin(th), ct = Math.cos(th);
    if (k === 0 || k === nv) { rows.push([part.v(add(center, mul(X, a * (k === 0 ? 1 : -1))))]); continue; }
    const row = [];
    for (let s = 0; s <= nu; s++) { const ph = (s / nu) * TAU, l = [ct, st * Math.cos(ph), st * Math.sin(ph)]; row.push(part.v(add(center, add(add(mul(X, a * l[0]), mul(Y, b * l[1])), mul(Z, c * l[2]))))); }
    rows.push(row);
  }
  for (let k = 0; k < nv; k++) for (let s = 0; s < nu; s++) {
    const A = rows[k], B = rows[k + 1];
    if (A.length === 1) part.tri(A[0], B[s], B[s + 1]); else if (B.length === 1) part.tri(A[s], B[0], A[s + 1]); else part.quad(A[s], B[s], B[s + 1], A[s + 1]);
  }
};

/**
 * Builds the blossom's mesh for resolved or partial options: five petals and the calyx with its domed disk, merged into one
 * position and index list. The flower axis is +y and the top of the calyx sits at the origin; the open flower is about 1 unit across.
 */
export function buildBlossom(options = {}) {
  const { open: o, detail, petal: S, disk } = resolveOptions({ open: options.open, detail: options.detail, petal: options.petal, disk: options.disk });
  const q = (n) => Math.max(3, Math.round(n * detail));
  const parts = [], E = smooth(o);
  for (let i = 0; i < 5; i++) {
    const rank = RANK[i], e = smooth((o - S.stagger * rank) / S.openSpan), j = (k) => hash(i * 7.31 + k) - 0.5;
    const part = new Part("petal_" + i);
    const L = mix(BUD.length, S.length, e) * (1 + S.lengthJitter * j(1)), W = S.width * L, ym = S.widest * L, nd = mix(BUD.cleft, S.cleft, e) * L;
    const base = [mix(BUD.baseAngle, S.baseAngle, e) + S.baseJitter * j(2), mix(BUD.tipAngle, S.tipAngle, e) + S.tipJitter * j(3)];
    pillow(part, {
      L, theta: (i * 72 + 90 + S.turnJitter * j(4) * e) * DEG, r0: mix(BUD.clawRadius, S.clawRadius, e), h0: S.clawHeight, center: 0.5,
      halfWidth: (y) => (y <= ym ? W * (S.claw + (1 - S.claw) * (1 - Math.pow(1 - y / ym, 2))) : W * Math.sqrt(Math.max(0, 1 - Math.pow((y - ym) / (L - ym), 2)))),
      notch: (x) => { const cap = ym + (L - ym) * Math.sqrt(Math.max(0, 1 - (x / W) ** 2)), xc = S.lobeSpread * W, r = S.lobeRadius * W, yc = L - nd - Math.sqrt(r * r - xc * xc), u = Math.min(0, Math.abs(x) - xc), lobe = yc + Math.sqrt(r * r - u * u), h = clamp(0.5 + (lobe - cap) / (2 * S.cleftSoftness * L), 0, 1); return L - (mix(lobe, cap, h) - S.cleftSoftness * L * h * (1 - h)); },
      thick: (y) => S.thickness * W * (S.clawThickness + (1 - S.clawThickness) * smooth(y / (S.thicknessReach * L))),
      cup: mix(BUD.cup, S.cup, e),
      phi: (s) => mix(base[0], base[1], Math.pow(s, S.curl)) * DEG,
    }, q(36), 2 * q(72));
    parts.push(part);
  }
  const calyx = new Part("calyx"), prof = [];
  for (let k = 0; k <= q(32); k++) { const a = (k / q(32)) * Math.PI; prof.push([0.085 * Math.pow(Math.sin(a), 0.9) * (1 + 0.16 * Math.cos(a + Math.PI)), -0.095 - 0.1 * Math.cos(a)]); }
  revolve(calyx, prof, q(36));
  for (let i = 0; i < 5; i++) {
    const th = (i * 72 + 126 + 3 * (hash(i * 3.17 + 40) - 0.5)) * DEG, er = [Math.cos(th), 0, Math.sin(th)], et = [-Math.sin(th), 0, Math.cos(th)];
    const dir = norm(add(mul(er, Math.cos(mix(-10, 35, E) * DEG)), [0, -Math.sin(mix(-10, 35, E) * DEG), 0]));
    ellipsoid(calyx, add(add(mul(er, 0.06), [0, -0.05, 0]), mul(dir, 0.04)), [dir, et, norm(cross(dir, et))], [0.07, 0.036, 0.026], q(14), q(9));
  }
  ellipsoid(calyx, [0, mix(BUD.diskHeight, disk.height, E), 0], [[0, 1, 0], [1, 0, 0], [0, 0, 1]], [mix(BUD.diskDepth, disk.depth, E), mix(BUD.diskRadius, disk.radius, E), mix(BUD.diskRadius, disk.radius, E)], q(24), q(12));
  parts.push(calyx);
  let nv = 0, ni = 0; for (const p of parts) { nv += p.p.length / 3; ni += p.i.length; }
  const positions = new Float32Array(nv * 3), indices = new Uint32Array(ni), list = [];
  let v0 = 0, i0 = 0;
  for (const p of parts) {
    positions.set(p.p, v0 * 3);
    for (let k = 0; k < p.i.length; k++) indices[i0 + k] = p.i[k] + v0;
    list.push({ name: p.name, firstIndex: i0, indexCount: p.i.length });
    v0 += p.p.length / 3; i0 += p.i.length;
  }
  return { positions, indices, parts: list };
}

/** The options that shape the mesh, as one string: two option sets with the same key build the same mesh. */
export const meshKey = (options = {}) => { const r = resolveOptions(options); return JSON.stringify([r.open, r.detail, r.petal, r.disk]); };

// ---------------------------------------------------------------------------------------------------------------------------
// The yoji look: every point takes its colour from the ramp by a band value, the colour phase plus look.depth per unit of
// nearness to the camera, run through a band profile measured from the reference flower clip (the luminance of its colour
// cycle, 210 samples, looked up linearly). No lights, shadows, glow or tone mapping: the ramp is the whole shade.

/** The band profile, 210 samples of one colour cycle from 0 to 1. */
export const BAND = Float32Array.from(atob("WGt/kqOttr/U5ebLnXtfPScaGSQ4WHOQs9fh3cmwoJOIhIWMmay6spRvTSwhMlNxjqe3vc7j7ezNnn5mVUQ5NC0lHhQLBAYTL1Z2lq+7w8/c59qxh2Q+HxIWJj5banmGlZ+ptsHR2+Tm39LGx9bezKJ6WTQjLUptiqSrppyaoa68zNPV0MjCvsDK2ev1+//88LmCYDwvN1p1karF4O/y6sSYfWldUUhFQ0ZJTE9QTkc6KxsOCBEpUnKNpbTC1uLbtYlnQB0JAQADBwoNDxUaIjFB"), (ch) => ch.charCodeAt(0) / 255);
/** Entries in the colour lookup a band value indexes, rounded to the nearest. */
export const LUT_SIZE = 1024;
const hexRGB = (hex) => [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16));

/** The colour lookup for a ramp: LUT_SIZE sRGB colours from 0 to 1, three per entry, evenly over the ramp's heights. */
export function rampLUT(ramp) {
  const stops = ramp.map(([at, colour]) => [at, ...hexRGB(colour)]), n = LUT_SIZE, t = new Float32Array(n * 3), a = stops[0][0], b = stops[stops.length - 1][0];
  for (let i = 0, k = 0; i < n; i++) {
    const l = a + ((b - a) * i) / (n - 1); while (k < stops.length - 2 && stops[k + 1][0] < l) k++;
    const p = stops[k], q = stops[k + 1], f = clamp((l - p[0]) / (q[0] - p[0]), 0, 1);
    for (let c = 0; c < 3; c++) t[i * 3 + c] = mix(p[c + 1], q[c + 1], f) / 255;
  }
  return t;
}
const bandAt = (u) => { const x = (u - Math.floor(u)) * BAND.length, k = Math.floor(x), f = x - k; return mix(BAND[k], BAND[(k + 1) % BAND.length], f); };

// The colour phase measured frame by frame from the reference clip, which closes every 420 frames (14 s): frames on top of one cycle
// per loop, as [mean, cos, sin, cos, sin, ...] over the listed harmonics, plus a fixed offset in frames.
const PHASE = { h: [1, 2, 3, 4, 8, 16, 24], c: [-0.026, -1.14, 1.583, -0.594, 0.644, -1.818, 1.32, -1.967, -1.997, -0.98, 0.404, -0.314, 0.605, -0.153, -0.353], offset: 322 };
const LOOP = 420;
const rotX = (a) => [1, 0, 0, 0, Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a)], rotY = (a) => [Math.cos(a), 0, Math.sin(a), 0, 1, 0, -Math.sin(a), 0, Math.cos(a)], rotZ = (a) => [Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), 0, 0, 0, 1];
const mat = (A, B) => [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c]));

/**
 * The frame at a time in the 14 s loop for resolved or partial options: the blossom's rotation (row-major, flower space to camera
 * space), its position, its breathing scale and the band phase in colour cycles. The face is turned to the camera from pose.tilt
 * degrees above its axis, turned pose.yaw about it and pose.roll in the frame.
 */
export function motion(time, options = {}) {
  const { pose, look, open } = resolveOptions(options);
  const f = ((((time * LOOP) / PERIOD) % LOOP) + LOOP) % LOOP;
  const phase = PHASE.h.reduce((v, h, k) => v + PHASE.c[1 + 2 * k] * Math.cos((TAU * h * f) / LOOP) + PHASE.c[2 + 2 * k] * Math.sin((TAU * h * f) / LOOP), PHASE.c[0]);
  const face = mat(rotX(Math.PI / 2 - pose.tilt * DEG), rotY(pose.yaw * DEG));
  return {
    time: (f * PERIOD) / LOOP, open, rotation: pose.roll ? mat(rotZ(pose.roll * DEG), face) : face, position: [pose.x, pose.y, pose.z],
    scale: 1 + pose.breath * Math.sin((TAU * pose.breaths * f) / LOOP), phase: (f + phase + PHASE.offset) / LOOP + look.phaseOffset,
  };
}

// ---------------------------------------------------------------------------------------------------------------------------
// The CPU renderer: the frame live.js draws, rasterised in software with perspective-correct interpolation and ss x ss samples a
// pixel, for previews and exports without a GPU. The camera sits on +z at pose.distance with pose.frameHeight world units filling
// the frame height. It works in bands of rows so a 4K frame stays in memory.

const meshes = new Map();
const meshFor = (options) => { const key = meshKey(options); if (!meshes.has(key)) { meshes.set(key, buildBlossom(options)); if (meshes.size > 4) meshes.delete(meshes.keys().next().value); } return meshes.get(key); };

/**
 * Renders one frame: { width, height, data } with RGBA bytes. Options: width and height in px, ss samples per pixel side (1 to 4,
 * 2 by default), time in seconds (HERO_TIME by default), transparent (no ground: alpha is coverage and colour is unpremultiplied),
 * and the model's options.
 */
export function renderRGBA(options = {}) {
  const { width = 500, height = 500, ss = 2, time = HERO_TIME, transparent = false, ...model } = options;
  if (!(Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0 && Number.isInteger(ss) && ss >= 1 && ss <= 4)) throw new RangeError("width and height must be positive integers and ss an integer from 1 to 4");
  const resolved = resolveOptions(model), m = motion(time, resolved), { positions: P, indices: I } = meshFor(resolved), lut = rampLUT(resolved.look.ramp);
  const nv = P.length / 3, nt = I.length / 3, W = width * ss, H = height * ss, D = resolved.pose.distance, f = (H * D) / resolved.pose.frameHeight, depth = resolved.look.depth;
  const A = m.rotation, T = m.position, sc = m.scale;
  const wz = new Float32Array(nv), sx = new Float32Array(nv), sy = new Float32Array(nv), iz = new Float32Array(nv);
  for (let k = 0; k < nv; k++) {
    const x = P[k * 3], y = P[k * 3 + 1], z = P[k * 3 + 2];
    const px = (A[0] * x + A[1] * y + A[2] * z) * sc + T[0], py = (A[3] * x + A[4] * y + A[5] * z) * sc + T[1], pz = (A[6] * x + A[7] * y + A[8] * z) * sc + T[2];
    const zc = D - pz; wz[k] = pz; iz[k] = 1 / zc; sx[k] = W / 2 + (f * px) / zc; sy[k] = H / 2 - (f * py) / zc;
  }
  const out = new Uint8ClampedArray(width * height * 4), band = Math.max(ss, Math.floor((1 << 21) / W / ss) * ss);
  const bins = []; for (let y = 0; y < H; y += band) bins.push([]);
  for (let t = 0; t < nt; t++) { const a = I[t * 3], b = I[t * 3 + 1], c = I[t * 3 + 2]; const y0 = Math.max(0, Math.floor(Math.min(sy[a], sy[b], sy[c]))), y1 = Math.min(H - 1, Math.ceil(Math.max(sy[a], sy[b], sy[c]))); for (let k = Math.floor(y0 / band); k <= Math.floor(y1 / band) && k < bins.length; k++) bins[k].push(t); }
  const bg = hexRGB(resolved.look.background).map((v) => v / 255), n2 = ss * ss;
  const Z = new Float32Array(W * band), U = new Float32Array(W * band), acc = new Float32Array(width * 4);
  for (let bi = 0; bi < bins.length; bi++) {
    const yb = bi * band, rows = Math.min(band, H - yb); Z.fill(0, 0, W * rows);
    for (const t of bins[bi]) {
      const a = I[t * 3], b = I[t * 3 + 1], c = I[t * 3 + 2];
      if (iz[a] <= 0 || iz[b] <= 0 || iz[c] <= 0) continue;
      const area = (sx[b] - sx[a]) * (sy[c] - sy[a]) - (sx[c] - sx[a]) * (sy[b] - sy[a]); if (Math.abs(area) < 1e-9) continue;
      const x0 = Math.max(0, Math.floor(Math.min(sx[a], sx[b], sx[c]))), x1 = Math.min(W - 1, Math.ceil(Math.max(sx[a], sx[b], sx[c])));
      const y0 = Math.max(yb, Math.floor(Math.min(sy[a], sy[b], sy[c]))), y1 = Math.min(yb + rows - 1, Math.ceil(Math.max(sy[a], sy[b], sy[c])));
      for (let y = y0; y <= y1; y++) {
        const py = y + 0.5, row = (y - yb) * W;
        for (let x = x0; x <= x1; x++) {
          const px = x + 0.5;
          const w0 = ((sx[b] - px) * (sy[c] - py) - (sx[c] - px) * (sy[b] - py)) / area, w1 = ((sx[c] - px) * (sy[a] - py) - (sx[a] - px) * (sy[c] - py)) / area, w2 = 1 - w0 - w1;
          if (w0 < 0 || w1 < 0 || w2 < 0) continue;
          const z = w0 * iz[a] + w1 * iz[b] + w2 * iz[c], o = row + x; if (z <= Z[o]) continue;
          const b1 = (w1 * iz[b]) / z, b2 = (w2 * iz[c]) / z;
          Z[o] = z; U[o] = (1 - b1 - b2) * wz[a] + b1 * wz[b] + b2 * wz[c];
        }
      }
    }
    for (let ry = 0; ry < rows; ry += ss) {
      acc.fill(0);
      for (let s2 = 0; s2 < ss; s2++) for (let x = 0; x < W; x++) {
        const o = (ry + s2) * W + x, px = Math.floor(x / ss) * 4;
        if (Z[o] <= 0) { if (!transparent) { acc[px] += bg[0]; acc[px + 1] += bg[1]; acc[px + 2] += bg[2]; acc[px + 3]++; } continue; }
        const k = Math.round(bandAt(m.phase + depth * U[o]) * (LUT_SIZE - 1)) * 3;
        acc[px] += lut[k]; acc[px + 1] += lut[k + 1]; acc[px + 2] += lut[k + 2]; acc[px + 3]++;
      }
      const yo = (yb + ry) / ss;
      for (let x = 0; x < width; x++) {
        const o = (yo * width + x) * 4, cover = acc[x * 4 + 3], d = transparent ? cover || 1 : n2;
        out[o] = Math.round((acc[x * 4] / d) * 255); out[o + 1] = Math.round((acc[x * 4 + 1] / d) * 255); out[o + 2] = Math.round((acc[x * 4 + 2] / d) * 255); out[o + 3] = transparent ? Math.round((cover / n2) * 255) : 255;
      }
    }
  }
  return { width, height, data: out };
}

const crcTable = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
/** Encodes RGBA bytes as an uncompressed RGBA PNG. */
export function encodePNG(w, h, rgba) {
  const raw = new Uint8Array(h * (w * 4 + 1)); let o = 0;
  for (let y = 0; y < h; y++) { raw[o++] = 0; raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), o); o += w * 4; }
  const z = new Uint8Array(2 + raw.length + Math.ceil(raw.length / 65535) * 5 + 4); let p = 0, a = 1, b = 0;
  z[p++] = 0x78; z[p++] = 0x01;
  for (let s = 0; s < raw.length; s += 65535) {
    const n = Math.min(65535, raw.length - s);
    z[p++] = s + n >= raw.length ? 1 : 0; z[p++] = n & 255; z[p++] = n >> 8; z[p++] = ~n & 255; z[p++] = (~n >> 8) & 255;
    z.set(raw.subarray(s, s + n), p); p += n;
  }
  for (let i = 0; i < raw.length; i++) { a = (a + raw[i]) % 65521; b = (b + a) % 65521; }
  z[p++] = b >> 8; z[p++] = b & 255; z[p++] = a >> 8; z[p++] = a & 255;
  const chunk = (type, body) => { const c = new Uint8Array(12 + body.length), v = new DataView(c.buffer); v.setUint32(0, body.length); for (let i = 0; i < 4; i++) c[4 + i] = type.charCodeAt(i); c.set(body, 8); v.setUint32(8 + body.length, crc32(c.subarray(4, 8 + body.length))); return c; };
  const head = new Uint8Array(13), hv = new DataView(head.buffer); hv.setUint32(0, w); hv.setUint32(4, h); head[8] = 8; head[9] = 6;
  const parts = [Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk("IHDR", head), chunk("IDAT", z), chunk("IEND", new Uint8Array(0))];
  const all = new Uint8Array(parts.reduce((n, q) => n + q.length, 0)); let k = 0;
  parts.forEach((q) => { all.set(q, k); k += q.length; });
  return all;
}

/**
 * The effect: { duration, width, height, options, transparent, clock, at, mesh, render }. clock(time) is the loop time
 * at a host time, at(time) the motion state there, mesh() the mesh (built once), and render(time) a 500 x 500 SVG wrapping the
 * CPU raster at scale. live.ts draws the same effect on the GPU.
 */
export function createEffect(options = {}) {
  const { start = 0, speed = 1, loop = true, scale = 1, ss = 2, transparent = false, ...model } = options;
  if (!(Number.isFinite(start) && Number.isFinite(speed) && speed > 0 && scale > 0 && scale <= 8)) throw new RangeError("start must be finite, speed positive and scale in (0, 8]");
  const resolved = resolveOptions(model), clock = (time) => { const u = (time - start) * speed; return loop ? ((u % PERIOD) + PERIOD) % PERIOD : clamp(u, 0, PERIOD); };
  const size = Math.round(500 * scale);
  let mesh = null;
  return {
    duration: PERIOD / speed, width: 500, height: 500, options: resolved, transparent: Boolean(transparent),
    clock,
    at: (time) => motion(clock(time), resolved),
    mesh: () => (mesh ??= meshFor(resolved)),
    render: (time) => {
      const f = renderRGBA({ width: size, height: size, ss, time: clock(time), transparent, ...resolved }), png = encodePNG(f.width, f.height, f.data);
      let s = ""; for (let i = 0; i < png.length; i += 8192) s += String.fromCharCode.apply(null, png.subarray(i, i + 8192));
      return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 500" width="500" height="500" style="overflow:hidden"><image width="500" height="500" href="data:image/png;base64,' + btoa(s) + '" style="image-rendering:auto"/></svg>';
    },
  };
}
