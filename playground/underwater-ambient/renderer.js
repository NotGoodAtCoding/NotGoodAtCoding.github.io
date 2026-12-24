// Custom WebGL2 PS2-aesthetic Underwater Renderer:
// - Low-resolution offscreen FBO + NEAREST upscaling
// - 4x4 Bayer ordered dithering + 15/16-bit color banding + subtle scanlines
// - Screen-space PS2 vertex snapping + GPU creature swim & kelp sway animation
// - Procedural animated underwater caustics, exponential biome fog, volumetric god rays,
//   and camera-wrapped marine snow / bioluminescent plankton particles.

import { VERTEX_STRIDE_FLOATS, buildGodRayMesh } from './geometry.js';
import { clamp, createRng } from './math3d.js';
import { createPS2TextureAtlas } from './textures.js';

const BACKDROP_VS = `#version 300 es
precision highp float;
const vec2 POS[3] = vec2[](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
out vec2 vUv;
void main() {
  vec2 p = POS[gl_VertexID];
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.9999, 1.0);
}
`;

const BACKDROP_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform vec3 uWaterTop;
uniform vec3 uWaterMid;
uniform vec3 uWaterBot;
uniform float uSurfaceGlow;
uniform float uTime;
uniform float uPitchOffset;
out vec4 fragColor;

void main() {
  float y = clamp(vUv.y + uPitchOffset * 0.45, 0.0, 1.0);
  vec3 col = y > 0.5
    ? mix(uWaterMid, uWaterTop, smoothstep(0.5, 1.0, y))
    : mix(uWaterBot, uWaterMid, smoothstep(0.0, 0.5, y));

  // Shimmering Snell's window sun-disc glow near the top of the water column
  float sunHalo = pow(smoothstep(0.45, 1.0, y), 2.4) * uSurfaceGlow;
  float ripple = 0.85 + 0.15 * sin(vUv.x * 16.0 + uTime * 1.4) * cos(vUv.x * 9.0 - uTime * 0.9);
  col += vec3(0.28, 0.56, 0.58) * sunHalo * ripple;

  fragColor = vec4(col, 1.0);
}
`;

const SCENE_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec3 aColor;
layout(location = 3) in float aEmissive;
layout(location = 4) in float aAnim;
layout(location = 5) in vec2 aUv;
layout(location = 6) in float aTile;

uniform mat4 uViewProj;
uniform mat4 uModel;
uniform float uTime;
uniform int uAnimMode;
uniform float uAnimPhase;
uniform float uAnimFreq;
uniform float uAnimAmp;
uniform float uVertexSnap;
uniform vec2 uChromaOffset;

out vec3 vWorldPos;
out vec3 vNormal;
out vec3 vColor;
out float vEmissive;
out float vDepth;
out vec2 vUv;
flat out float vTile;

void main() {
  vec3 p = aPos;

  if (uAnimMode == 1) {
    // Lateral swim wave propagating head (+Z) -> tail (-Z) (fish, eels, sharks, baitball, lanternfish)
    float wave = sin(uTime * uAnimFreq + uAnimPhase + p.z * 1.45);
    p.x += wave * uAnimAmp * aAnim;
  } else if (uAnimMode == 2) {
    // Vertical wing / flipper undulation propagating body -> wingtip and leading (+Z) -> trailing (-Z)
    float wave = sin(uTime * uAnimFreq + uAnimPhase - abs(p.x) * 1.15 + p.z * 0.35);
    p.y += wave * uAnimAmp * aAnim;
  } else if (uAnimMode == 3) {
    // Vertical whale / dolphin tail sweep propagating head (+Z) -> tail (-Z)
    float wave = sin(uTime * uAnimFreq + uAnimPhase + p.z * 0.52);
    p.y += wave * uAnimAmp * aAnim;
  } else if (uAnimMode == 4) {
    // Bioluminescent jellyfish / octopus / nautilus pulse + waving tentacles
    float pulse = sin(uTime * uAnimFreq + uAnimPhase - p.y * 1.35 + length(p.xz) * 0.8);
    p.xz *= 1.0 + pulse * uAnimAmp * aAnim;
    p.y += cos(uTime * uAnimFreq * 0.85 + uAnimPhase + p.x * 1.3 + p.z * 1.3) * 0.16 * aAnim;
    p.x += sin(uTime * 1.3 + uAnimPhase + p.y * 1.1) * 0.22 * aAnim * aAnim;
  } else if (uAnimMode == 5) {
    // Kelp, sea fans, anemones, seagrass underwater current sway
    float worldSeed = uModel[3].x * 0.17 + uModel[3].z * 0.13;
    p.x += sin(uTime * 1.25 + worldSeed + p.y * 0.30) * 0.78 * aAnim;
    p.z += cos(uTime * 0.96 + worldSeed * 1.3 + p.y * 0.26) * 0.62 * aAnim;
  }

  vec4 world = uModel * vec4(p, 1.0);
  vWorldPos = world.xyz;
  vNormal = normalize(mat3(uModel) * aNormal);
  vColor = aColor;
  vEmissive = aEmissive;
  vUv = aUv;
  vTile = aTile;

  vec4 clip = uViewProj * world;
  vDepth = clip.w;

  // Authentic PS2/PS1 screen-space vertex quantization
  if (uVertexSnap > 1.0 && clip.w > 0.1) {
    vec2 ndc = clip.xy / clip.w;
    ndc = floor(ndc * uVertexSnap + 0.5) / uVertexSnap;
    clip.xy = ndc * clip.w;
  }

  // Selective slight chromatic aberration RGB shift (non-zero only for fastest moving fish)
  if (clip.w > 0.1) {
    clip.xy += uChromaOffset * clip.w;
  }

  gl_Position = clip;
}
`;

const SCENE_FS = `#version 300 es
precision highp float;

in vec3 vWorldPos;
in vec3 vNormal;
in vec3 vColor;
in float vEmissive;
in float vDepth;
in vec2 vUv;
flat in float vTile;

uniform sampler2D uAtlas;
uniform vec3 uCamPos;
uniform vec3 uLightDir;
uniform vec3 uSunColor;
uniform vec3 uAmbientColor;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uCausticStrength;
uniform float uTime;
uniform vec3 uColorTint;

out vec4 fragColor;

// Fast dual-layer procedural water caustics
float caustics(vec2 xz, float t) {
  vec2 p1 = xz * 0.17 + vec2(t * 0.34, t * 0.21);
  vec2 p2 = xz * 0.23 - vec2(t * 0.27, -t * 0.31);
  float w1 = sin(p1.x + sin(p1.y * 1.3)) * cos(p1.y + cos(p1.x * 1.1));
  float w2 = sin(p2.x * 1.2 - cos(p2.y)) * cos(p2.y * 1.1 + sin(p2.x));
  float c = abs(w1 + w2) * 0.5;
  return pow(clamp(1.0 - c, 0.0, 1.0), 3.4);
}

void main() {
  vec3 N = normalize(vNormal);
  vec3 L = normalize(uLightDir);
  vec3 V = normalize(uCamPos - vWorldPos);

  // Sample tiled 4x4 PS2 pixel texture atlas with safe inner margin (zero bleed)
  float tid = floor(vTile + 0.5);
  vec2 tileOrig = vec2(mod(tid, 4.0), floor(tid / 4.0)) * 0.25;
  vec2 localUv = fract(vUv) * 0.242 + 0.004;
  vec3 texCol = texture(uAtlas, tileOrig + localUv).rgb;

  float ndl = max(dot(N, L), 0.0);
  // Soft PS2 Gouraud wrap lighting
  float wrap = clamp((dot(N, L) + 0.40) / 1.40, 0.0, 1.0);
  float hemi = N.y * 0.5 + 0.5;

  vec3 baseCol = vColor * uColorTint * texCol;
  vec3 lit = baseCol * (uAmbientColor * (0.54 + 0.46 * hemi) + uSunColor * (0.28 * ndl + 0.72 * wrap));

  // Projected underwater caustics on upward-facing facets
  float upMask = smoothstep(0.05, 0.75, N.y);
  float depthFade = smoothstep(-44.0, -5.0, vWorldPos.y);
  float caust = caustics(vWorldPos.xz, uTime) * uCausticStrength * upMask * depthFade;
  lit += uSunColor * caust * 0.55;

  // Subtle aquatic fresnel rim highlight
  float rim = pow(1.0 - max(dot(N, V), 0.0), 3.2) * 0.24;
  lit += mix(uFogColor, uSunColor, 0.48) * rim * (0.35 + 0.65 * depthFade);

  // Bioluminescent emissive bypasses deep-sea darkness
  vec3 glow = baseCol * (1.32 + 0.22 * sin(uTime * 2.8 + vWorldPos.x * 0.2)) * vEmissive;
  vec3 finalCol = mix(lit, glow, clamp(vEmissive, 0.0, 1.0));

  // Exponential underwater distance fog (emissive glow cuts through deeper fog!)
  float dist = max(0.0, vDepth);
  float fogAmt = 1.0 - exp(-pow(dist * uFogDensity, 1.45));
  fogAmt = clamp(fogAmt * (1.0 - vEmissive * 0.52), 0.0, 0.99);

  finalCol = mix(finalCol, uFogColor, fogAmt);
  fragColor = vec4(finalCol, 1.0);
}
`;

const GODRAY_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in float aFade;

uniform mat4 uViewProj;
uniform mat4 uModel;
uniform float uTime;
uniform float uPhase;

out float vFade;
out float vDist;

void main() {
  vec3 p = aPos;
  p.x += sin(uTime * 0.45 + uPhase) * 1.8 * (1.0 - aFade);
  vec4 world = uModel * vec4(p, 1.0);
  vec4 clip = uViewProj * world;
  vFade = aFade;
  vDist = clip.w;
  gl_Position = clip;
}
`;

const GODRAY_FS = `#version 300 es
precision highp float;
in float vFade;
in float vDist;
uniform vec3 uRayColor;
uniform float uIntensity;
out vec4 fragColor;

void main() {
  float distFade = smoothstep(105.0, 18.0, vDist) * smoothstep(3.0, 12.0, vDist);
  float alpha = pow(vFade, 1.4) * uIntensity * distFade * 0.22;
  fragColor = vec4(uRayColor * alpha, alpha);
}
`;

const PARTICLE_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aSeed; // [0..1]^3 wrapped around camera

uniform mat4 uViewProj;
uniform vec3 uCamPos;
uniform float uTime;
uniform float uBoxSize;
uniform float uRiseSpeed;
uniform float uPointScale;

out float vAlpha;
out float vSeed;

void main() {
  // Toroidally wrap particle box around camera so ocean is always richly populated
  vec3 drift = vec3(
    sin(uTime * 0.35 + aSeed.y * 19.0) * 1.4,
    uTime * uRiseSpeed * (0.55 + aSeed.z * 0.9),
    cos(uTime * 0.28 + aSeed.x * 17.0) * 1.4
  );
  vec3 base = aSeed * uBoxSize + drift;
  vec3 rel = mod(base - uCamPos + uBoxSize * 0.5, uBoxSize) - uBoxSize * 0.5;
  vec3 worldPos = uCamPos + rel;

  vec4 clip = uViewProj * vec4(worldPos, 1.0);
  float d = max(1.0, clip.w);
  float edge = 1.0 - smoothstep(uBoxSize * 0.32, uBoxSize * 0.5, length(rel));
  vAlpha = edge * smoothstep(1.2, 5.0, d);
  vSeed = aSeed.x;
  gl_Position = clip;
  gl_PointSize = clamp((uPointScale * (0.7 + 0.9 * aSeed.z)) / d, 1.0, 5.0);
}
`;

const PARTICLE_FS = `#version 300 es
precision highp float;
in float vAlpha;
in float vSeed;
uniform vec3 uParticleColor;
uniform vec3 uBiolumColor;
uniform float uBiolumMix;
out vec4 fragColor;

void main() {
  vec2 c = gl_PointCoord - 0.5;
  if (dot(c, c) > 0.25) discard;
  float glow = vSeed > 0.72 ? uBiolumMix : 0.0;
  vec3 col = mix(uParticleColor, uBiolumColor, glow);
  float a = vAlpha * mix(0.45, 0.95, glow);
  fragColor = vec4(col * a, a);
}
`;

const POST_VS = `#version 300 es
precision highp float;
const vec2 POS[3] = vec2[](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
out vec2 vUv;
void main() {
  vec2 p = POS[gl_VertexID];
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

const POST_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uSceneTex;
uniform vec2 uInternalRes;
uniform float uDitherStrength;
uniform float uColorSteps;
uniform float uScanlineStrength;
out vec4 fragColor;

// Classic 4x4 ordered Bayer matrix for authentic PS2/PS1 color dithering
float bayer4(vec2 p) {
  int x = int(mod(p.x, 4.0));
  int y = int(mod(p.y, 4.0));
  int idx = y * 4 + x;
  const float M[16] = float[16](
     0.0,  8.0,  2.0, 10.0,
    12.0,  4.0, 14.0,  6.0,
     3.0, 11.0,  1.0,  9.0,
    15.0,  7.0, 13.0,  5.0
  );
  return (M[idx] + 0.5) / 16.0 - 0.5;
}

void main() {
  vec3 col = texture(uSceneTex, vUv).rgb;

  // Subtle retro underwater lens vignette
  vec2 centered = vUv * 2.0 - 1.0;
  float vig = 1.0 - dot(centered * vec2(0.55, 0.72), centered * vec2(0.55, 0.72)) * 0.36;
  col *= clamp(vig, 0.65, 1.0);

  // Ordered Bayer dithering + PS2 color quantization
  if (uDitherStrength > 0.01) {
    vec2 pix = floor(vUv * uInternalRes);
    float b = bayer4(pix) * uDitherStrength;
    col = floor(clamp(col + b / uColorSteps, 0.0, 1.0) * uColorSteps + 0.5) / uColorSteps;
  }

  // Optional gentle CRT scanline texture
  if (uScanlineStrength > 0.005) {
    float scan = sin(vUv.y * uInternalRes.y * 3.14159265);
    col *= 1.0 - uScanlineStrength * (0.5 - 0.5 * scan);
  }

  fragColor = vec4(col, 1.0);
}
`;

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`Shader compile error: ${info}`);
  }
  return sh;
}

function createProgram(gl, vsSrc, fsSrc) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(prog);
    gl.deleteProgram(prog);
    throw new Error(`Program link error: ${info}`);
  }
  return prog;
}

export class PS2UnderwaterRenderer {
  constructor(canvas) {
    const gl = canvas.getContext('webgl2', {
      antialias: false,
      alpha: false,
      depth: true,
      powerPreference: 'high-performance',
    });
    if (!gl) {
      throw new Error('WebGL2 is required to render the PS2 underwater world.');
    }
    this.gl = gl;
    this.canvas = canvas;
    this.retroMode = 'ps2'; // 'ps1' | 'ps2' | 'crisp'
    this.fbo = null;
    this.colorTex = null;
    this.depthRb = null;
    this.internalW = 480;
    this.internalH = 270;

    this._initPrograms();
    this.atlasTex = createPS2TextureAtlas(gl);
    this._initParticles();
    this._initGodRayMesh();
    this.resize();
  }

  _initPrograms() {
    const gl = this.gl;

    this.backdropProg = createProgram(gl, BACKDROP_VS, BACKDROP_FS);
    this.backdropLocs = {
      uWaterTop: gl.getUniformLocation(this.backdropProg, 'uWaterTop'),
      uWaterMid: gl.getUniformLocation(this.backdropProg, 'uWaterMid'),
      uWaterBot: gl.getUniformLocation(this.backdropProg, 'uWaterBot'),
      uSurfaceGlow: gl.getUniformLocation(this.backdropProg, 'uSurfaceGlow'),
      uTime: gl.getUniformLocation(this.backdropProg, 'uTime'),
      uPitchOffset: gl.getUniformLocation(this.backdropProg, 'uPitchOffset'),
    };
    this.emptyVao = gl.createVertexArray();

    this.sceneProg = createProgram(gl, SCENE_VS, SCENE_FS);
    this.sceneLocs = {
      uViewProj: gl.getUniformLocation(this.sceneProg, 'uViewProj'),
      uModel: gl.getUniformLocation(this.sceneProg, 'uModel'),
      uTime: gl.getUniformLocation(this.sceneProg, 'uTime'),
      uAnimMode: gl.getUniformLocation(this.sceneProg, 'uAnimMode'),
      uAnimPhase: gl.getUniformLocation(this.sceneProg, 'uAnimPhase'),
      uAnimFreq: gl.getUniformLocation(this.sceneProg, 'uAnimFreq'),
      uAnimAmp: gl.getUniformLocation(this.sceneProg, 'uAnimAmp'),
      uVertexSnap: gl.getUniformLocation(this.sceneProg, 'uVertexSnap'),
      uAtlas: gl.getUniformLocation(this.sceneProg, 'uAtlas'),
      uCamPos: gl.getUniformLocation(this.sceneProg, 'uCamPos'),
      uLightDir: gl.getUniformLocation(this.sceneProg, 'uLightDir'),
      uSunColor: gl.getUniformLocation(this.sceneProg, 'uSunColor'),
      uAmbientColor: gl.getUniformLocation(this.sceneProg, 'uAmbientColor'),
      uFogColor: gl.getUniformLocation(this.sceneProg, 'uFogColor'),
      uFogDensity: gl.getUniformLocation(this.sceneProg, 'uFogDensity'),
      uCausticStrength: gl.getUniformLocation(this.sceneProg, 'uCausticStrength'),
      uColorTint: gl.getUniformLocation(this.sceneProg, 'uColorTint'),
      uChromaOffset: gl.getUniformLocation(this.sceneProg, 'uChromaOffset'),
    };

    this.godRayProg = createProgram(gl, GODRAY_VS, GODRAY_FS);
    this.godRayLocs = {
      uViewProj: gl.getUniformLocation(this.godRayProg, 'uViewProj'),
      uModel: gl.getUniformLocation(this.godRayProg, 'uModel'),
      uTime: gl.getUniformLocation(this.godRayProg, 'uTime'),
      uPhase: gl.getUniformLocation(this.godRayProg, 'uPhase'),
      uRayColor: gl.getUniformLocation(this.godRayProg, 'uRayColor'),
      uIntensity: gl.getUniformLocation(this.godRayProg, 'uIntensity'),
    };

    this.particleProg = createProgram(gl, PARTICLE_VS, PARTICLE_FS);
    this.particleLocs = {
      uViewProj: gl.getUniformLocation(this.particleProg, 'uViewProj'),
      uCamPos: gl.getUniformLocation(this.particleProg, 'uCamPos'),
      uTime: gl.getUniformLocation(this.particleProg, 'uTime'),
      uBoxSize: gl.getUniformLocation(this.particleProg, 'uBoxSize'),
      uRiseSpeed: gl.getUniformLocation(this.particleProg, 'uRiseSpeed'),
      uPointScale: gl.getUniformLocation(this.particleProg, 'uPointScale'),
      uParticleColor: gl.getUniformLocation(this.particleProg, 'uParticleColor'),
      uBiolumColor: gl.getUniformLocation(this.particleProg, 'uBiolumColor'),
      uBiolumMix: gl.getUniformLocation(this.particleProg, 'uBiolumMix'),
    };

    this.postProg = createProgram(gl, POST_VS, POST_FS);
    this.postLocs = {
      uSceneTex: gl.getUniformLocation(this.postProg, 'uSceneTex'),
      uInternalRes: gl.getUniformLocation(this.postProg, 'uInternalRes'),
      uDitherStrength: gl.getUniformLocation(this.postProg, 'uDitherStrength'),
      uColorSteps: gl.getUniformLocation(this.postProg, 'uColorSteps'),
      uScanlineStrength: gl.getUniformLocation(this.postProg, 'uScanlineStrength'),
    };
  }

  _initParticles() {
    const gl = this.gl;
    const count = 900;
    const rng = createRng(9091);
    const data = new Float32Array(count * 3);
    for (let i = 0; i < count * 3; i++) data[i] = rng();

    this.particleVao = gl.createVertexArray();
    gl.bindVertexArray(this.particleVao);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
    gl.bindVertexArray(null);
    this.particleCount = count;
  }

  _initGodRayMesh() {
    const gl = this.gl;
    const geom = buildGodRayMesh();
    this.godRayVao = gl.createVertexArray();
    gl.bindVertexArray(this.godRayVao);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, geom.vertices, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 16, 12);
    gl.bindVertexArray(null);
    this.godRayVertCount = geom.vertexCount;
  }

  uploadMesh(meshData) {
    const gl = this.gl;
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, meshData.vertices, gl.STATIC_DRAW);

    const stride = VERTEX_STRIDE_FLOATS * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, stride, 24);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, stride, 36);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 1, gl.FLOAT, false, stride, 40);
    gl.enableVertexAttribArray(5);
    gl.vertexAttribPointer(5, 2, gl.FLOAT, false, stride, 44);
    gl.enableVertexAttribArray(6);
    gl.vertexAttribPointer(6, 1, gl.FLOAT, false, stride, 52);

    gl.bindVertexArray(null);
    return { vao, vbo, count: meshData.vertexCount };
  }

  setRetroMode(mode) {
    this.retroMode = mode;
    this.resize();
  }

  resize() {
    const gl = this.gl;
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const dispW = Math.max(2, Math.round(rect.width * dpr));
    const dispH = Math.max(2, Math.round(rect.height * dpr));
    if (this.canvas.width !== dispW || this.canvas.height !== dispH) {
      this.canvas.width = dispW;
      this.canvas.height = dispH;
    }

    const aspect = dispW / Math.max(1, dispH);
    let targetH;
    if (this.retroMode === 'ps1') targetH = 192;
    else if (this.retroMode === 'ps2') targetH = 300;
    else targetH = dispH;

    const targetW = Math.max(160, Math.round(targetH * aspect));
    targetH = Math.max(120, Math.round(targetH));

    if (this.fbo && targetW === this.internalW && targetH === this.internalH) {
      return;
    }

    this.internalW = targetW;
    this.internalH = targetH;

    if (this.fbo) gl.deleteFramebuffer(this.fbo);
    if (this.colorTex) gl.deleteTexture(this.colorTex);
    if (this.depthRb) gl.deleteRenderbuffer(this.depthRb);

    this.fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);

    this.colorTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.colorTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, targetW, targetH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.colorTex, 0);

    this.depthRb = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.depthRb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, targetW, targetH);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.depthRb);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  renderFrame({ viewProj, camPos, camPitch, time, env, drawables, godRays }) {
    const gl = this.gl;
    this.resize();

    // ---- Bind low-res offscreen PS2 framebuffer ----
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, this.internalW, this.internalH);
    gl.clear(gl.DEPTH_BUFFER_BIT);

    // 1. Water column gradient backdrop
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.useProgram(this.backdropProg);
    gl.uniform3fv(this.backdropLocs.uWaterTop, env.waterTop);
    gl.uniform3fv(this.backdropLocs.uWaterMid, env.waterMid);
    gl.uniform3fv(this.backdropLocs.uWaterBot, env.waterBot);
    gl.uniform1f(this.backdropLocs.uSurfaceGlow, env.surfaceGlow);
    gl.uniform1f(this.backdropLocs.uTime, time);
    gl.uniform1f(this.backdropLocs.uPitchOffset, clamp(camPitch, -0.8, 0.8));
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 2. Opaque 3D low-poly world & creatures
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);

    gl.useProgram(this.sceneProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
    gl.uniform1i(this.sceneLocs.uAtlas, 0);
    gl.uniformMatrix4fv(this.sceneLocs.uViewProj, false, viewProj);
    gl.uniform1f(this.sceneLocs.uTime, time);
    gl.uniform3fv(this.sceneLocs.uCamPos, camPos);
    gl.uniform3fv(this.sceneLocs.uLightDir, [0.35, 0.90, 0.25]);
    gl.uniform3fv(this.sceneLocs.uSunColor, env.sunColor);
    gl.uniform3fv(this.sceneLocs.uAmbientColor, env.ambientColor);
    gl.uniform3fv(this.sceneLocs.uFogColor, env.fogColor);
    gl.uniform1f(this.sceneLocs.uFogDensity, env.fogDensity);
    gl.uniform1f(this.sceneLocs.uCausticStrength, env.causticStrength);

    const snap = this.retroMode === 'ps1' ? 115.0 : this.retroMode === 'ps2' ? 235.0 : 0.0;
    gl.uniform1f(this.sceneLocs.uVertexSnap, snap);
    gl.uniform2f(this.sceneLocs.uChromaOffset, 0.0, 0.0);
    gl.depthFunc(gl.LEQUAL);

    let lastVao = null;
    for (let i = 0; i < drawables.length; i++) {
      const d = drawables[i];
      if (d.cull === false) gl.disable(gl.CULL_FACE);
      else gl.enable(gl.CULL_FACE);

      if (d.mesh.vao !== lastVao) {
        gl.bindVertexArray(d.mesh.vao);
        lastVao = d.mesh.vao;
      }
      gl.uniformMatrix4fv(this.sceneLocs.uModel, false, d.model);
      gl.uniform1i(this.sceneLocs.uAnimMode, d.animMode || 0);
      gl.uniform1f(this.sceneLocs.uAnimPhase, d.animPhase || 0);
      gl.uniform1f(this.sceneLocs.uAnimFreq, d.animFreq || 2.0);
      gl.uniform1f(this.sceneLocs.uAnimAmp, d.animAmp || 0.25);
      gl.uniform3fv(this.sceneLocs.uColorTint, d.tint || [1, 1, 1]);

      if (d.chroma && d.chroma > 0.01) {
        // Project the fast fish's 3D swim direction into screen space for motion-aligned RGB split
        const vx = d.velDir ? d.velDir[0] : 1;
        const vy = d.velDir ? d.velDir[1] : 0;
        const vz = d.velDir ? d.velDir[2] : 0;
        const sx = viewProj[0] * vx + viewProj[4] * vy + viewProj[8] * vz;
        const sy = viewProj[1] * vx + viewProj[5] * vy + viewProj[9] * vz;
        const slen = Math.hypot(sx, sy);
        const dirX = slen > 0.001 ? sx / slen : 1.0;
        const dirY = slen > 0.001 ? sy / slen : 0.0;
        // Subtle ~1.8-2.4 PS2 pixel NDC chromatic split along swim axis
        const mag = 0.0056 * d.chroma;
        const offX = dirX * mag;
        const offY = dirY * mag;

        // 1. Center Green pass writes depth cleanly
        gl.colorMask(false, true, false, true);
        gl.depthMask(true);
        gl.uniform2f(this.sceneLocs.uChromaOffset, 0.0, 0.0);
        gl.drawArrays(gl.TRIANGLES, 0, d.mesh.count);

        // 2. Leading Red & Trailing Blue passes test depth with tiny polygon bias (no self-z-fighting)
        gl.depthMask(false);
        gl.enable(gl.POLYGON_OFFSET_FILL);
        gl.polygonOffset(-1.0, -2.0);

        gl.colorMask(true, false, false, false);
        gl.uniform2f(this.sceneLocs.uChromaOffset, offX, offY);
        gl.drawArrays(gl.TRIANGLES, 0, d.mesh.count);

        gl.colorMask(false, false, true, false);
        gl.uniform2f(this.sceneLocs.uChromaOffset, -offX, -offY);
        gl.drawArrays(gl.TRIANGLES, 0, d.mesh.count);

        // Restore standard state for remaining drawables
        gl.disable(gl.POLYGON_OFFSET_FILL);
        gl.colorMask(true, true, true, true);
        gl.depthMask(true);
        gl.uniform2f(this.sceneLocs.uChromaOffset, 0.0, 0.0);
      } else {
        gl.drawArrays(gl.TRIANGLES, 0, d.mesh.count);
      }
    }

    // 3. Additive volumetric sun god-rays
    if (env.godRayIntensity > 0.02 && godRays && godRays.length > 0) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.depthMask(false);
      gl.disable(gl.CULL_FACE);
      gl.useProgram(this.godRayProg);
      gl.uniformMatrix4fv(this.godRayLocs.uViewProj, false, viewProj);
      gl.uniform1f(this.godRayLocs.uTime, time);
      gl.uniform3fv(this.godRayLocs.uRayColor, env.sunColor);
      gl.uniform1f(this.godRayLocs.uIntensity, env.godRayIntensity);
      gl.bindVertexArray(this.godRayVao);

      for (let i = 0; i < godRays.length; i++) {
        const gr = godRays[i];
        gl.uniformMatrix4fv(this.godRayLocs.uModel, false, gr.model);
        gl.uniform1f(this.godRayLocs.uPhase, gr.phase);
        gl.drawArrays(gl.TRIANGLES, 0, this.godRayVertCount);
      }
    }

    // 4. Marine snow, bubbles & bioluminescent plankton
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.depthMask(false);
    gl.useProgram(this.particleProg);
    gl.uniformMatrix4fv(this.particleLocs.uViewProj, false, viewProj);
    gl.uniform3fv(this.particleLocs.uCamPos, camPos);
    gl.uniform1f(this.particleLocs.uTime, time);
    gl.uniform1f(this.particleLocs.uBoxSize, 76.0);
    gl.uniform1f(this.particleLocs.uRiseSpeed, 0.85);
    gl.uniform1f(this.particleLocs.uPointScale, this.retroMode === 'crisp' ? 38.0 : 22.0);
    gl.uniform3fv(this.particleLocs.uParticleColor, env.particleColor);
    gl.uniform3fv(this.particleLocs.uBiolumColor, env.biolumColor);
    gl.uniform1f(this.particleLocs.uBiolumMix, env.biolumMix);
    gl.bindVertexArray(this.particleVao);
    gl.drawArrays(gl.POINTS, 0, this.particleCount);

    gl.disable(gl.BLEND);
    gl.depthMask(true);

    // ---- 5. PS2 Post-Process Blit to Screen ----
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);

    gl.useProgram(this.postProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.colorTex);
    gl.uniform1i(this.postLocs.uSceneTex, 0);
    gl.uniform2f(this.postLocs.uInternalRes, this.internalW, this.internalH);

    if (this.retroMode === 'ps1') {
      gl.uniform1f(this.postLocs.uDitherStrength, 1.0);
      gl.uniform1f(this.postLocs.uColorSteps, 20.0);
      gl.uniform1f(this.postLocs.uScanlineStrength, 0.14);
    } else if (this.retroMode === 'ps2') {
      gl.uniform1f(this.postLocs.uDitherStrength, 0.72);
      gl.uniform1f(this.postLocs.uColorSteps, 31.0);
      gl.uniform1f(this.postLocs.uScanlineStrength, 0.06);
    } else {
      gl.uniform1f(this.postLocs.uDitherStrength, 0.0);
      gl.uniform1f(this.postLocs.uColorSteps, 255.0);
      gl.uniform1f(this.postLocs.uScanlineStrength, 0.0);
    }

    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
