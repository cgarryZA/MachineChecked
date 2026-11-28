// A small WebGL layer for the map: round points with a size and a colour each, and sets of 1-pixel
// lines whose ends take colours. Positions are in the atlas's units; the view is a centre and a
// scale (pixels per unit). It draws on request, and returns null where WebGL is not available.

const POINT_VS = `
attribute vec2 a_pos;
attribute float a_size;
attribute vec4 a_color;
uniform vec2 u_center;
uniform float u_scale;
uniform vec2 u_half;
uniform float u_dpr;
uniform vec2 u_px;
varying vec4 v_color;
varying float v_px;
void main() {
  vec2 p = (a_pos - u_center) * u_scale / u_half;
  gl_Position = vec4(p.x, -p.y, 0.0, 1.0);
  float px = clamp(a_size * u_scale, u_px.x, u_px.y) * 2.0 * u_dpr;
  gl_PointSize = px + 1.0;
  v_px = px;
  v_color = a_color;
}`;
const POINT_FS = `
precision mediump float;
varying vec4 v_color;
varying float v_px;
void main() {
  float d = length(gl_PointCoord - vec2(0.5)) * (v_px + 1.0);
  float a = clamp(v_px * 0.5 - d + 0.5, 0.0, 1.0);
  if (a <= 0.0) discard;
  gl_FragColor = vec4(v_color.rgb * v_color.a * a, v_color.a * a);
}`;
const LINE_VS = `
attribute vec2 a_pos;
attribute vec4 a_color;
uniform vec2 u_center;
uniform float u_scale;
uniform vec2 u_half;
varying vec4 v_color;
void main() {
  vec2 p = (a_pos - u_center) * u_scale / u_half;
  gl_Position = vec4(p.x, -p.y, 0.0, 1.0);
  v_color = a_color;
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
    this.pointBuf = { pos: gl.createBuffer(), size: gl.createBuffer(), color: gl.createBuffer(), count: 0 };
    this.lineSets = new Map();
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const range = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE);
    this.maxPoint = range ? range[1] : 64;
  }

  // The points: positions (x, y pairs), sizes (radius in units) and colours (RGBA bytes).
  setPoints(pos, size, color) {
    const gl = this.gl, b = this.pointBuf;
    gl.bindBuffer(gl.ARRAY_BUFFER, b.pos); gl.bufferData(gl.ARRAY_BUFFER, pos, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, b.size); gl.bufferData(gl.ARRAY_BUFFER, size, gl.STATIC_DRAW);
    this.setPointColors(color);
    b.count = pos.length / 2;
  }
  setPointColors(color) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.pointBuf.color);
    gl.bufferData(gl.ARRAY_BUFFER, color, gl.DYNAMIC_DRAW);
  }

  // A named set of lines: two positions and two colours for each line.
  setLines(name, pos, color) {
    const gl = this.gl;
    let s = this.lineSets.get(name);
    if (!s) { s = { pos: gl.createBuffer(), color: gl.createBuffer(), count: 0 }; this.lineSets.set(name, s); }
    gl.bindBuffer(gl.ARRAY_BUFFER, s.pos); gl.bufferData(gl.ARRAY_BUFFER, pos, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, s.color); gl.bufferData(gl.ARRAY_BUFFER, color, gl.DYNAMIC_DRAW);
    s.count = pos.length / 2;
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

  // Draws the line sets named, in order, then the points. `px` bounds a point's radius in pixels.
  draw(view, lineOrder, px) {
    const gl = this.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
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
    const L = this.lines;
    gl.useProgram(L.p);
    common(L.loc);
    for (const name of lineOrder) {
      const s = this.lineSets.get(name);
      if (!s || !s.count) continue;
      attr(L.loc.a_pos, s.pos, 2, gl.FLOAT, false);
      attr(L.loc.a_color, s.color, 4, gl.UNSIGNED_BYTE, true);
      gl.drawArrays(gl.LINES, 0, s.count);
    }
    const P = this.points, b = this.pointBuf;
    if (!b.count) return;
    gl.useProgram(P.p);
    common(P.loc);
    gl.uniform1f(P.loc.u_dpr, this.dpr);
    gl.uniform2f(P.loc.u_px, px[0], Math.min(px[1], (this.maxPoint - 1) / 2 / this.dpr));
    attr(P.loc.a_pos, b.pos, 2, gl.FLOAT, false);
    attr(P.loc.a_size, b.size, 1, gl.FLOAT, false);
    attr(P.loc.a_color, b.color, 4, gl.UNSIGNED_BYTE, true);
    gl.drawArrays(gl.POINTS, 0, b.count);
  }

  destroy() {
    const ext = this.gl.getExtension("WEBGL_lose_context");
    if (ext) ext.loseContext();
  }
}
