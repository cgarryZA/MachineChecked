// A small WebGL layer for the map: round points with a size and a colour each, and sets of 1-pixel
// lines whose ends take colours. Positions are in the atlas's units; the view is a centre and a
// scale (pixels per unit). Each pass has its own opacity, and in the dark look light adds up
// where marks overlap (additive blending), as stars do. It draws on request, and returns null
// where WebGL is not available.

// A point is a quad around its centre, as large as its radius in pixels plus half a pixel of
// soft edge: the edge is smoothed over one pixel, so that a point smaller than a pixel still
// shows as much light as its area. Each point is an instance: centre, radius and colour.
const POINT_VS = `
attribute vec2 a_corner;
attribute vec2 a_pos;
attribute float a_size;
attribute vec4 a_color;
uniform vec2 u_center;
uniform float u_scale;
uniform vec2 u_half;
uniform vec2 u_px;
uniform float u_sizeMul;
uniform vec3 u_alpha;
varying vec4 v_color;
varying vec2 v_unit;
varying float v_r;
void main() {
  float r = clamp(a_size * u_sizeMul * u_scale, u_px.x, u_px.y);
  vec2 off = a_corner * (r + 0.5);
  vec2 p = ((a_pos - u_center) * u_scale + off) / u_half;
  gl_Position = vec4(p.x, -p.y, 0.0, 1.0);
  v_unit = off;
  v_r = r;
  // The colour's alpha is the declaration's presence; the pass gives its opacity
  // (u_alpha.x), the least presence it draws with (u_alpha.y) and its gain (u_alpha.z).
  v_color = vec4(a_color.rgb, u_alpha.x * max(a_color.a, u_alpha.y) * u_alpha.z);
}`;
const POINT_FS = `
precision mediump float;
varying vec4 v_color;
varying vec2 v_unit;
varying float v_r;
void main() {
  float d = length(v_unit);
  float a = smoothstep(d - 0.5, d + 0.5, v_r);
  if (a <= 0.0) discard;
  gl_FragColor = vec4(v_color.rgb * v_color.a * a, v_color.a * a);
}`;
// A thread is a quad from one end to the other, one pixel wide (a thinner thread is drawn at that
// share of its opacity), so that one shorter than a pixel still covers its length, as it would.
// Each thread is an instance: its two ends and its colour.
const LINE_VS = `
attribute vec2 a_corner;
attribute vec2 a_from;
attribute vec2 a_to;
attribute vec4 a_color;
uniform vec2 u_center;
uniform float u_scale;
uniform vec2 u_half;
uniform float u_gain;
varying vec4 v_color;
void main() {
  vec2 a = (a_from - u_center) * u_scale, b = (a_to - u_center) * u_scale;
  vec2 d = b - a;
  float len = length(d);
  vec2 dir = len > 1e-6 ? d / len : vec2(1.0, 0.0);
  vec2 n = vec2(-dir.y, dir.x);
  vec2 p = a + d * a_corner.x + n * a_corner.y * 0.5;
  p = p / u_half;
  gl_Position = vec4(p.x, -p.y, 0.0, 1.0);
  v_color = vec4(a_color.rgb, min(1.0, a_color.a * u_gain));
}`;
const LINE_FS = `
precision mediump float;
varying vec4 v_color;
void main() { gl_FragColor = vec4(v_color.rgb * v_color.a, v_color.a); }`;

function program(gl, vs, fs) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error("map shader: " + gl.getShaderInfoLog(s));
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error("map shader: " + gl.getProgramInfoLog(p));
  const loc = {};
  const na = gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES), nu = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let k = 0; k < na; k++) { const a = gl.getActiveAttrib(p, k); loc[a.name] = gl.getAttribLocation(p, a.name); }
  for (let k = 0; k < nu; k++) { const u = gl.getActiveUniform(p, k); loc[u.name] = gl.getUniformLocation(p, u.name); }
  return { p, loc };
}

export function webglAvailable() {
  try {
    const c = document.createElement("canvas");
    return !!(c.getContext("webgl", { failIfMajorPerformanceCaveat: false }) || c.getContext("experimental-webgl"));
  } catch {
    return false;
  }
}

export class GL {
  static create(canvas) {
    const gl = canvas.getContext("webgl", { antialias: true, premultipliedAlpha: true, alpha: true, preserveDrawingBuffer: false });
    return gl ? new GL(canvas, gl) : null;
  }

  constructor(canvas, gl) {
    this.canvas = canvas;
    this.gl = gl;
    this.points = program(gl, POINT_VS, POINT_FS);
    this.lines = program(gl, LINE_VS, LINE_FS);
    this.inst = gl.getExtension("ANGLE_instanced_arrays");
    if (!this.inst) throw new Error("this browser's WebGL cannot draw the map's threads (ANGLE_instanced_arrays)");
    this.corners = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.corners);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, -1, 1, -1, 0, 1, 0, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    this.squares = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.squares);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    this.pointBuf = { pos: gl.createBuffer(), size: gl.createBuffer(), color: gl.createBuffer(), count: 0 };
    this.lineSets = new Map();
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  // The points: positions (x, y pairs), sizes (radius in units) and colours (RGBA bytes).
  setPoints(pos, size, color) {
    const gl = this.gl, b = this.pointBuf;
    gl.bindBuffer(gl.ARRAY_BUFFER, b.pos); gl.bufferData(gl.ARRAY_BUFFER, pos, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, b.size); gl.bufferData(gl.ARRAY_BUFFER, size, gl.STATIC_DRAW);
    this.setPointColors(color);
    b.count = pos.length / 2;
  }
  setPointPositions(pos) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.pointBuf.pos);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, pos);
  }
  setPointColors(color) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.pointBuf.color);
    gl.bufferData(gl.ARRAY_BUFFER, color, gl.DYNAMIC_DRAW);
  }

  // A named set of lines: two positions (four numbers) and two colours (the first is drawn) for
  // each line.
  setLines(name, pos, color) {
    const gl = this.gl;
    let s = this.lineSets.get(name);
    if (!s) { s = { pos: gl.createBuffer(), color: gl.createBuffer(), count: 0 }; this.lineSets.set(name, s); }
    gl.bindBuffer(gl.ARRAY_BUFFER, s.pos); gl.bufferData(gl.ARRAY_BUFFER, pos, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, s.color); gl.bufferData(gl.ARRAY_BUFFER, color, gl.DYNAMIC_DRAW);
    s.count = pos.length / 2;
  }
  // New ends for a set's lines, the same number of them.
  setLinePositions(name, pos) {
    const s = this.lineSets.get(name);
    if (!s || s.count !== pos.length / 2) return;
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, s.pos);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, pos);
  }
  clearLines(name) {
    const s = this.lineSets.get(name);
    if (s) s.count = 0;
  }

  resize(w, h, dpr) {
    const W = Math.max(1, Math.round(w * dpr)), H = Math.max(1, Math.round(h * dpr));
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
    this.w = w; this.h = h; this.dpr = dpr;
  }

  // Draws the passes in order: `{lines: name, gain}`, or `{points: true, alpha, floor, gain,
  // sizeMul, px: [least, most radius in pixels]}`. With `additive`, light adds up.
  draw(view, passes, additive) {
    const gl = this.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (additive) gl.blendFunc(gl.ONE, gl.ONE); else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const common = (loc) => {
      gl.uniform2f(loc.u_center, view.cx, view.cy);
      gl.uniform1f(loc.u_scale, view.scale);
      gl.uniform2f(loc.u_half, this.w / 2, this.h / 2);
    };
    const attr = (loc, buf, size, type, norm) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, type, norm, 0, 0);
    };
    const L = this.lines, P = this.points, b = this.pointBuf;
    for (const pass of passes) {
      if (pass.lines) {
        const set = this.lineSets.get(pass.lines);
        if (!set || !set.count) continue;
        const I = this.inst, loc = L.loc;
        gl.useProgram(L.p);
        common(loc);
        gl.uniform1f(loc.u_gain, pass.gain ?? 1);
        attr(loc.a_corner, this.corners, 2, gl.FLOAT, false);
        I.vertexAttribDivisorANGLE(loc.a_corner, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, set.pos);
        gl.enableVertexAttribArray(loc.a_from); gl.vertexAttribPointer(loc.a_from, 2, gl.FLOAT, false, 16, 0);
        gl.enableVertexAttribArray(loc.a_to); gl.vertexAttribPointer(loc.a_to, 2, gl.FLOAT, false, 16, 8);
        gl.bindBuffer(gl.ARRAY_BUFFER, set.color);
        gl.enableVertexAttribArray(loc.a_color); gl.vertexAttribPointer(loc.a_color, 4, gl.UNSIGNED_BYTE, true, 8, 0);
        for (const k of [loc.a_from, loc.a_to, loc.a_color]) I.vertexAttribDivisorANGLE(k, 1);
        I.drawArraysInstancedANGLE(gl.TRIANGLES, 0, 6, set.count / 2);
        for (const k of [loc.a_from, loc.a_to, loc.a_color]) I.vertexAttribDivisorANGLE(k, 0);
      } else if (pass.points && b.count) {
        const I = this.inst, loc = P.loc;
        gl.useProgram(P.p);
        common(loc);
        gl.uniform2f(loc.u_px, pass.px[0], pass.px[1]);
        gl.uniform1f(loc.u_sizeMul, pass.sizeMul ?? 1);
        gl.uniform3f(loc.u_alpha, pass.alpha, pass.floor ?? 0, pass.gain ?? 1);
        attr(loc.a_corner, this.squares, 2, gl.FLOAT, false);
        I.vertexAttribDivisorANGLE(loc.a_corner, 0);
        attr(loc.a_pos, b.pos, 2, gl.FLOAT, false);
        attr(loc.a_size, b.size, 1, gl.FLOAT, false);
        attr(loc.a_color, b.color, 4, gl.UNSIGNED_BYTE, true);
        for (const k of [loc.a_pos, loc.a_size, loc.a_color]) I.vertexAttribDivisorANGLE(k, 1);
        I.drawArraysInstancedANGLE(gl.TRIANGLES, 0, 6, b.count);
        for (const k of [loc.a_pos, loc.a_size, loc.a_color]) I.vertexAttribDivisorANGLE(k, 0);
      }
    }
  }

  destroy() {
    const ext = this.gl.getExtension("WEBGL_lose_context");
    if (ext) ext.loseContext();
  }
}
