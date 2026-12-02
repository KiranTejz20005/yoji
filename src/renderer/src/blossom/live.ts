// @ts-nocheck
// The live renderer for the yoji blossom: the frame model.ts rasterises on the CPU, drawn with WebGL2 so it plays at the display's
// rate. Each frame draws the mesh into a float scene target at ss x ss samples a pixel and resolves the samples into the canvas
// with a box filter, as renderRGBA averages them. A frame too large for one target is drawn in bands of rows. The mesh is uploaded
// once and again only when its options change; a look or pose change rewrites uniforms and the colour lookup and creates no GPU object.

import { BAND, LUT_SIZE, rampLUT } from "./model";

/** The most samples one scene target holds; a frame with more is drawn in bands of rows, so a large canvas stays within memory. */
export const MAX_SCENE_SAMPLES = 4096 * 4096;

const MESH_VS = `#version 300 es
in vec3 position;
uniform mat3 rotation;
uniform vec3 offset;
uniform float scale, eye;
uniform vec2 focal;
uniform vec2 depth;
uniform vec4 tile;
out float z;
void main() {
  vec3 p = rotation * position * scale + offset;
  float zc = eye - p.z;
  z = p.z;
  gl_Position = vec4((focal * p.xy - tile.xy * zc) * tile.zw, depth.x * zc + depth.y, zc);
}`;

const MESH_FS = `#version 300 es
precision highp float;
precision highp int;
in float z;
uniform float phase, weight;
uniform highp sampler2D band, lut;
out vec4 colour;
void main() {
  float x = fract(phase + weight * z) * float(${BAND.length});
  int k = int(floor(x));
  float v = mix(texelFetch(band, ivec2(k, 0), 0).r, texelFetch(band, ivec2((k + 1) % ${BAND.length}, 0), 0).r, x - float(k));
  colour = vec4(texelFetch(lut, ivec2(int(floor(v * float(${LUT_SIZE - 1}) + 0.5)), 0), 0).rgb, 1.0);
}`;

const QUAD_VS = `#version 300 es
void main() { vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0; gl_Position = vec4(p, 0.0, 1.0); }`;

// mode 0 is opaque on the ground, 1 premultiplied for a transparent canvas, 2 straight alpha for an export.
const RESOLVE_FS = `#version 300 es
precision highp float;
uniform highp sampler2D scene;
uniform int ss, mode;
uniform ivec2 origin;
uniform vec3 ground;
out vec4 colour;
void main() {
  ivec2 p = (ivec2(gl_FragCoord.xy) - origin) * ss;
  vec4 sum = vec4(0.0);
  for (int y = 0; y < ss; y++) for (int x = 0; x < ss; x++) sum += texelFetch(scene, p + ivec2(x, y), 0);
  vec4 mean = sum / float(ss * ss);
  colour = mode == 0 ? vec4(mean.rgb + ground * (1.0 - mean.a), 1.0) : mode == 1 ? mean : vec4(sum.a > 0.0 ? sum.rgb / sum.a : vec3(0.0), mean.a);
}`;

const hexRGB = (hex) => [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16) / 255);
const meshOptions = (o) => JSON.stringify([o.open, o.detail, o.petal, o.disk]);

/**
 * Mounts the live renderer on a canvas and returns { draw, update, setMesh, setSamples, pixels, size, dispose }, or null without
 * WebGL2 and float render targets. The backing store follows the canvas's box in device px unless options.pixelSize fixes it.
 * options: ss (samples per pixel side, 1 to 4, 2 by default), mesh (a buildBlossom result to use instead of effect.mesh()), onLost
 * and onRestored.
 */
export function mountLive(canvas, effect, options = {}) {
  const { pixelSize = null, onLost, onRestored } = options;
  let ss = options.ss ?? 2;
  if (!(Number.isInteger(ss) && ss >= 1 && ss <= 4)) throw new RangeError("ss must be an integer from 1 to 4");
  const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: "high-performance" });
  if (!gl) return null;
  let current = effect, mesh = options.mesh ?? null, ramp = "", lost = false, disposed = false, drawn = null, size = [0, 0], scene = [0, 0, 0], res = null;

  const compile = (type, source) => { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error("blossom shader: " + gl.getShaderInfoLog(s)); return s; };
  const link = (vs, fs) => {
    const p = gl.createProgram(); gl.attachShader(p, compile(gl.VERTEX_SHADER, vs)); gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error("blossom program: " + gl.getProgramInfoLog(p));
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS), u = {};
    for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name; u[name] = gl.getUniformLocation(p, name); }
    return { p, u };
  };
  const texture = (internal, format, type, w, h, data = null) => {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
    return t;
  };
  const upload = (m) => {
    mesh = m;
    if (!res || lost) return;
    gl.bindVertexArray(res.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, res.positions); gl.bufferData(gl.ARRAY_BUFFER, m.positions, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, res.indices); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    res.count = m.indices.length;
  };

  // Every GPU object the renderer holds, made once per context: at mount, and again after a lost context is restored.
  const create = () => {
    if (!gl.getExtension("EXT_color_buffer_float")) return false;
    const meshProgram = link(MESH_VS, MESH_FS), resolveProgram = link(QUAD_VS, RESOLVE_FS);
    const vao = gl.createVertexArray(), positions = gl.createBuffer(), indices = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, positions);
    const at = gl.getAttribLocation(meshProgram.p, "position"); gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
    gl.bindVertexArray(null);
    res = {
      meshProgram, resolveProgram, vao, positions, indices, count: 0,
      band: texture(gl.R32F, gl.RED, gl.FLOAT, BAND.length, 1, BAND), lut: texture(gl.RGBA32F, gl.RGBA, gl.FLOAT, LUT_SIZE, 1, null),
      colour: null, depth: gl.createRenderbuffer(), frame: gl.createFramebuffer(), out: null, outFrame: gl.createFramebuffer(), outSize: [0, 0],
    };
    ramp = ""; scene = [0, 0, 0];
    if (mesh) upload(mesh);
    return true;
  };
  const lookup = () => {
    const key = JSON.stringify(current.options.look.ramp);
    if (key === ramp) return;
    ramp = key;
    const rgb = rampLUT(current.options.look.ramp), rgba = new Float32Array(LUT_SIZE * 4);
    for (let i = 0; i < LUT_SIZE; i++) { rgba[i * 4] = rgb[i * 3]; rgba[i * 4 + 1] = rgb[i * 3 + 1]; rgba[i * 4 + 2] = rgb[i * 3 + 2]; rgba[i * 4 + 3] = 1; }
    gl.bindTexture(gl.TEXTURE_2D, res.lut); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, LUT_SIZE, 1, gl.RGBA, gl.FLOAT, rgba);
  };
  // The scene target holds ss x ss samples per pixel for a band of rows as tall as fits the GPU's limits and MAX_SCENE_SAMPLES;
  // ss steps down only where one row of the frame is wider than the GPU allows.
  const target = (w, h) => {
    const most = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
    let s = ss; while (s > 1 && w * s > most) s--;
    const rows = Math.max(1, Math.min(h, Math.floor(most / s), Math.floor(MAX_SCENE_SAMPLES / (w * s * s))));
    if (scene[0] === w && scene[1] === rows && scene[2] === s) return [s, rows];
    scene = [w, rows, s];
    h = rows;
    if (res.colour) gl.deleteTexture(res.colour);
    res.colour = texture(gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, w * s, h * s);
    gl.bindRenderbuffer(gl.RENDERBUFFER, res.depth); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w * s, h * s);
    gl.bindFramebuffer(gl.FRAMEBUFFER, res.frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, res.colour, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, res.depth);
    return [s, rows];
  };

  // Draws the frame at a host time band by band: the mesh into the scene target, then its samples resolved into the rows of the
  // framebuffer into with mode (0 opaque on the ground, 1 premultiplied, 2 straight alpha).
  const render = (time, w, h, mode, into) => {
    const [s, rows] = target(w, h), o = current.options, m = current.at(time), D = o.pose.distance, near = Math.min(0.05, D / 2), far = D + 50;
    lookup();
    for (let y0 = 0; y0 < h; y0 += rows) {
      const th = Math.min(rows, h - y0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, res.frame);
      gl.viewport(0, 0, w * s, th * s);
      gl.clearColor(0, 0, 0, 0); gl.clearDepth(1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      if (res.count) {
        const { p, u } = res.meshProgram;
        gl.useProgram(p);
        gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS);
        gl.uniformMatrix3fv(u.rotation, true, m.rotation);
        gl.uniform3fv(u.offset, m.position);
        gl.uniform1f(u.scale, m.scale); gl.uniform1f(u.eye, D);
        gl.uniform2f(u.focal, (2 * h * D) / (o.pose.frameHeight * w), (2 * D) / o.pose.frameHeight);
        gl.uniform2f(u.depth, (far + near) / (far - near), (-2 * far * near) / (far - near));
        gl.uniform4f(u.tile, 0, (2 * y0 + th) / h - 1, 1, h / th);
        gl.uniform1f(u.phase, m.phase - Math.floor(m.phase)); gl.uniform1f(u.weight, o.look.depth);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, res.band); gl.uniform1i(u.band, 0);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, res.lut); gl.uniform1i(u.lut, 1);
        gl.bindVertexArray(res.vao);
        gl.drawElements(gl.TRIANGLES, res.count, gl.UNSIGNED_INT, 0);
        gl.bindVertexArray(null);
        gl.disable(gl.DEPTH_TEST);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, into);
      gl.viewport(0, y0, w, th);
      const { p, u } = res.resolveProgram;
      gl.useProgram(p);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, res.colour); gl.uniform1i(u.scene, 0);
      gl.uniform1i(u.ss, s); gl.uniform1i(u.mode, mode); gl.uniform2i(u.origin, 0, y0); gl.uniform3fv(u.ground, hexRGB(o.look.background));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    return m;
  };

  const setSize = (w, h) => { size = [Math.max(1, w), Math.max(1, h)]; if (canvas.width !== size[0]) canvas.width = size[0]; if (canvas.height !== size[1]) canvas.height = size[1]; };
  const measure = () => { const box = canvas.getBoundingClientRect(), r = devicePixelRatio || 1; setSize(Math.round(box.width * r), Math.round(box.height * r)); };
  const observer = pixelSize || typeof ResizeObserver === "undefined" ? null : new ResizeObserver((entries) => {
    const box = entries[0].devicePixelContentBoxSize?.[0];
    if (box) setSize(box.inlineSize, box.blockSize); else measure();
    if (drawn !== null) draw(drawn);
  });
  const onLostEvent = (event) => { event.preventDefault(); lost = true; res = null; onLost?.(); };
  const onRestoredEvent = () => { lost = false; if (create()) { onRestored?.(); if (drawn !== null) draw(drawn); } };

  if (!create()) return null;
  if (pixelSize) setSize(pixelSize[0], pixelSize[1]); else measure();
  if (observer) { try { observer.observe(canvas, { box: "device-pixel-content-box" }); } catch { observer.observe(canvas); } }
  canvas.addEventListener("webglcontextlost", onLostEvent);
  canvas.addEventListener("webglcontextrestored", onRestoredEvent);
  if (!mesh) upload(effect.mesh());

  /** Draws the frame at a host time into the canvas and returns the motion state it drew. */
  function draw(time) {
    drawn = time;
    if (lost || disposed || !res) return current.at(time);
    return render(time, size[0], size[1], current.transparent ? 1 : 0, null);
  }
  return {
    draw,
    /**
     * Takes a new effect from createEffect: its look and pose at once. nextMesh is the mesh to draw: a buildBlossom result, null to
     * keep the current one (while a worker builds the next), or left out to build it here when the effect's mesh options changed.
     */
    update(next, nextMesh) {
      const reshape = meshOptions(next.options) !== meshOptions(current.options);
      current = next;
      if (nextMesh) upload(nextMesh); else if (nextMesh === undefined && reshape) upload(next.mesh());
    },
    /** Uploads a mesh built elsewhere, a worker's buildBlossom for instance, without changing the effect. */
    setMesh: upload,
    /** Sets the samples per pixel side from the next frame on. */
    setSamples(value) { if (!(Number.isInteger(value) && value >= 1 && value <= 4)) throw new RangeError("ss must be an integer from 1 to 4"); ss = value; },
    /** The frame at a host time as RGBA bytes, top row first and unpremultiplied, at width x height (the backing store's size by default). */
    pixels(time, width = size[0], height = size[1]) {
      if (lost || !res) throw new Error("The WebGL context is lost.");
      if (res.outSize[0] !== width || res.outSize[1] !== height) {
        if (res.out) gl.deleteTexture(res.out);
        res.out = texture(gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, width, height); res.outSize = [width, height];
        gl.bindFramebuffer(gl.FRAMEBUFFER, res.outFrame); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, res.out, 0);
      }
      render(time, width, height, current.transparent ? 2 : 0, res.outFrame);
      const raw = new Uint8Array(width * height * 4), out = new Uint8Array(width * height * 4);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, raw);
      for (let y = 0; y < height; y++) out.set(raw.subarray((height - 1 - y) * width * 4, (height - y) * width * 4), y * width * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      if (drawn !== null) draw(drawn);
      return { width, height, data: out };
    },
    /** The backing store in device px, and the samples per pixel side and rows per band the last frame used. */
    size: () => ({ width: size[0], height: size[1], ss: scene[2], rows: scene[1] }),
    dispose() {
      disposed = true;
      observer?.disconnect();
      canvas.removeEventListener("webglcontextlost", onLostEvent);
      canvas.removeEventListener("webglcontextrestored", onRestoredEvent);
      if (res && !lost) {
        for (const t of [res.band, res.lut, res.colour, res.out]) if (t) gl.deleteTexture(t);
        gl.deleteBuffer(res.positions); gl.deleteBuffer(res.indices); gl.deleteVertexArray(res.vao);
        gl.deleteRenderbuffer(res.depth); gl.deleteFramebuffer(res.frame); gl.deleteFramebuffer(res.outFrame);
        gl.deleteProgram(res.meshProgram.p); gl.deleteProgram(res.resolveProgram.p);
      }
      res = null;
    },
  };
}
