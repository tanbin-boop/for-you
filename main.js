const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
const DEBUG = params.has('debug') || params.has('t');
const dbg = $('#dbg');
function log(...a) {
  if (!DEBUG) return;
  dbg.style.display = 'block';
  dbg.textContent += a.join(' ') + '\n';
}
window.addEventListener('error', (e) => log('ERR', e.message, e.filename + ':' + e.lineno));
window.addEventListener('unhandledrejection', (e) => log('REJ', e.reason && (e.reason.stack || e.reason)));

const stage = $('#stage'), canvas = $('#gl');
const beginEl = $('#begin'), finaleEl = $('#finale'), muteEl = $('#mute'), nomemEl = $('#nomem');
const titleEls = { title1: $('#title1'), title2: $('#title2'), so: $('#so') };

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const ss = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

let gl = null, meta = null, L = null, M = 2304, stageScale = 1, stageW = 1080, stageH = 1620;

// ---------------------------------------------------------------- shaders
const VS = `#version 300 es
precision highp float;
layout(location=0) in vec2 aPosF;
layout(location=1) in vec2 aPosP;
layout(location=2) in vec3 aColF;
layout(location=3) in vec3 aColP;
layout(location=4) in vec4 aMeta;   // tileF, tileY, tileP, seed
layout(location=5) in vec4 aTime;   // relFE, relEP, cellIdx, role
layout(location=6) in vec2 aOffset;
layout(location=7) in vec4 aExtra;   // rotF, scaleF, headline, part

uniform float uT;
uniform vec2 uRes;
uniform vec4 uEye;                  // x, y, w, h
uniform vec2 uGrid;                 // cols, rows
uniform vec2 uEyeTex;
uniform sampler2D uEyeData;
uniform vec4 uTileUV[48];
uniform vec4 uTileInfo[48];
uniform vec4 uAsciiUV[17];
uniform float uEyeFrames, uEyeFps;
uniform float uScaleF, uScaleP, uInstIn;
uniform float uFE, uEyeT, uEyeEnd;

out vec2 vUv;
out float vDot;
out vec4 vRectF, vRectY, vRectC, vRectP;
out vec4 vTintF, vTintY, vTintC, vTintP;

const float PI = 3.14159265359;
const vec2 CORN[6] = vec2[6](vec2(0.,0.), vec2(1.,0.), vec2(0.,1.), vec2(1.,0.), vec2(1.,1.), vec2(0.,1.));

float ss(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0.0, 1.0); return t*t*(3.0-2.0*t); }
float smoo(float t) { t = clamp(t, 0.0, 1.0); return t*t*t*(t*(t*6.0-15.0)+10.0); }
float hash(float n) { return fract(sin(n) * 43758.5453123); }

vec3 camAt(float ct) {
  float zoom = 1.0 + 0.02 * (0.5 - 0.5 * cos(2.0 * PI * ct / 19.0));
  float cx = 5.0 * sin(2.0 * PI * ct / 29.0);
  float cy = 3.0 * (sin(2.0 * PI * ct / 23.0 + 1.3) - sin(1.3));
  return vec3(zoom, cx, cy);
}

vec4 tileInfo(float idx) { return uTileInfo[int(clamp(idx, 0.0, 47.0) + 0.5)]; }
vec4 tileUV(float idx) { return uTileUV[int(clamp(idx, 0.0, 47.0) + 0.5)]; }

void main() {
  vec2 corner = CORN[gl_VertexID];
  float seed = aMeta.w;
  float tileF = aMeta.x, tileY = aMeta.y, tileP = aMeta.z;
  float relFE = aTime.x, relEP = aTime.y, cellF = aTime.z, role = aTime.w;

  int cell = int(cellF + 0.5);
  int cols = int(uGrid.x + 0.5);
  int ccol = cell % cols;
  int crow = cell / cols;
  vec2 cellSize = uEye.zw / uGrid;
  vec2 eyePos = uEye.xy + (vec2(float(ccol), float(crow)) + 0.5) * cellSize;
  vec2 eyeCentre = uEye.xy + uEye.zw * 0.5;

  float ct = clamp(uT - uEyeT, 0.0, uEyeEnd - uEyeT);
  float frame = uT < uEyeT ? 0.0 : (uT >= uEyeEnd ? uEyeFrames - 1.0 : floor(ct * uEyeFps));
  frame = clamp(frame, 0.0, uEyeFrames - 1.0);
  float idx = frame * uGrid.x * uGrid.y + cellF;
  vec4 es = texelFetch(uEyeData, ivec2(int(mod(idx, uEyeTex.x)), int(idx / uEyeTex.x)), 0);
  float eyeK = floor(es.a * 255.0 + 0.5);

  vec2 nrm = (vec2(float(ccol), float(crow)) + 0.5) / uGrid * 2.0 - 1.0;
  float rad = clamp((nrm.x * nrm.x + nrm.y * nrm.y) * 0.5, 0.0, 2.0);
  float vig = 1.0 - 0.3 * pow(rad, 1.5);
  float shim = 1.0 + 0.05 * sin(hash(cellF * 7.13 + 0.5) * 6.2831853 + ct * 1.58);
  vec3 eyeCol = es.rgb * vig * shim * 1.12;

  vec3 cam = camAt(ct);
  vec2 eyePosCam = eyeCentre + (eyePos - eyeCentre) * cam.x + cam.yz;
  vec2 cellSizeCam = cellSize * cam.x;

  float h1 = hash(seed * 97.3 + 1.7), h2 = hash(seed * 53.1 + 9.2);
  float h3 = hash(seed * 31.7 + 4.4), h4 = hash(seed * 17.9 + 8.1);

  vec2 P = vec2(0.0), stage = vec2(0.0, 0.0);
  float qW = 16.0, qH = 16.0, rot = 0.0, alphaMul = 1.0, dot = 0.0;
  float wF = 0.0, wY = 0.0, wC = 0.0, wP = 0.0, fBoost = 1.0;
  vec3 cF = aColF, cY = aColF, cC = eyeCol, cP = aColP;
  bool vis = false;

  if (role < 0.5) {
    if (uT < uFE) {
      // lily phase is drawn by the dedicated float pass (lilyProg)
    } else if (uT < uEyeEnd) {
      float u = (uT - relFE) / 2.8;
      if (u < 1.0) {
        u = max(u, 0.0);
        float e = smoo(u);
        vec2 p0 = aPosF;
        vec2 d = eyePos - p0;
        vec2 perp = vec2(-d.y, d.x) / max(length(d), 1.0);
        P = mix(p0, eyePos, e) + perp * (h3 - 0.5) * 300.0 * sin(PI * u);
        wC = ss(0.62, 0.92, u);
        wY = ss(0.03, 0.22, u) * (1.0 - wC);
        wF = 1.0 - ss(0.03, 0.22, u);
        fBoost = mix(1.1, 1.0, ss(0.0, 0.22, u));
        if (tileF >= 200.0) dot = 1.0 - ss(0.02, 0.18, u);
        float sY = mix(aExtra.y, 1.0, e) + 1.55 * sin(PI * u);
        rot = aExtra.x * (1.0 - ss(0.0, 0.5, u)) + (h4 - 0.5) * 0.9 * sin(PI * u);
        cY = mix(aColF, eyeCol, ss(0.15, 0.85, e));
        vec2 st = mix(vec2(1.4, 1.5), vec2(1.0), ss(0.0, 0.5, u));
        qW = mix(64.0 * sY * st.x, cellSize.x, wC); qH = mix(16.0 * sY * st.y, cellSize.y, wC);
        P -= tileInfo(tileY).xy * sY * (1.0 - wC);
        vis = true;
      } else {
        P = eyePosCam; qW = cellSizeCam.x; qH = cellSizeCam.y;
        wC = 1.0; cC = eyeCol; vis = true;
      }
    } else if (uT < relEP) {
      P = eyePosCam; qW = cellSizeCam.x; qH = cellSizeCam.y;
      wC = 1.0; cC = eyeCol; vis = true;
    } else if (uT < relEP + 2.9) {
      float u = (uT - relEP) / 2.9;
      float e = smoo(u);
      vec2 p0 = eyePosCam;
      vec2 p1 = aPosP;
      vec2 d = p1 - p0;
      vec2 perp = vec2(-d.y, d.x) / max(length(d), 1.0);
      P = mix(p0, p1, e) + perp * (h3 - 0.5) * 260.0 * sin(PI * u);
      wP = ss(0.22, 0.58, u); wC = 1.0 - wP;
      float sc = uScaleP * (1.0 + 2.0 * sin(PI * u));
      qW = mix(cellSize.x, 64.0 * sc, wP); qH = mix(cellSize.y, 16.0 * sc, wP);
      rot = (h4 - 0.5) * 0.6 * sin(PI * u);
      cP = mix(eyeCol, aColP, ss(0.25, 0.8, u));
      P -= tileInfo(tileP).xy * sc * wP;
      vis = true;
    } else {
      float live = ss(0.0, 1.0, (uT - relEP - 2.9) * 0.7);
      vec2 sw = vec2(sin(uT * 0.75 + seed * 37.0) * 1.6, cos(uT * 0.62 + seed * 23.0) * 1.2) * live;
      P = aPosP + sw;
      float sc = uScaleP * (1.0 + 0.014 * sin(uT * 0.8 + seed * 41.0));
      qW = 64.0 * sc; qH = 16.0 * sc;
      rot = 0.02 * sin(uT * 0.6 + seed * 53.0);
      P -= tileInfo(tileP).xy * sc;
      wP = 1.0; vis = true;
    }
  } else {
    if (uT >= relEP && uT < relEP + 3.2) {
      float u = (uT - relEP) / 3.2;
      float e = smoo(u);
      vec2 p0 = eyePosCam;
      vec2 p1 = aPosP;
      vec2 d = p1 - p0;
      vec2 perp = vec2(-d.y, d.x) / max(length(d), 1.0);
      P = mix(p0, p1, e) + perp * (h3 - 0.5) * 300.0 * sin(PI * u);
      float k0 = 0.15 + 0.85 * ss(0.0, 0.18, u);
      float sc = uScaleP * k0 * (1.0 + 2.2 * sin(PI * u));
      qW = 64.0 * sc; qH = 16.0 * sc;
      P -= tileInfo(tileP).xy * sc;
      rot = (h4 - 0.5) * 0.7 * sin(PI * u);
      float lift = sin(PI * u);
      cP = min(vec3(1.0), aColP * (1.0 + 0.45 * lift) + 0.06 * lift);
      alphaMul = ss(0.0, 0.12, u);
      wP = 1.0; vis = true;
    } else if (uT >= relEP + 3.2) {
      float live = ss(0.0, 1.0, (uT - relEP - 3.2) * 0.7);
      vec2 sw = vec2(sin(uT * 0.75 + seed * 37.0) * 1.6, cos(uT * 0.62 + seed * 23.0) * 1.2) * live;
      P = aPosP + sw;
      float sc = uScaleP * (1.0 + 0.014 * sin(uT * 0.8 + seed * 41.0));
      qW = 64.0 * sc; qH = 16.0 * sc;
      rot = 0.02 * sin(uT * 0.6 + seed * 53.0);
      P -= tileInfo(tileP).xy * sc;
      wP = 1.0; vis = true;
    }
  }

  if (!vis || alphaMul <= 0.0005) {
    gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
    vUv = corner; vDot = 0.0;
    vRectF = vRectY = vRectC = vRectP = vec4(0.0);
    vTintF = vTintY = vTintC = vTintP = vec4(0.0);
    return;
  }

  vec2 local = (corner - 0.5) * vec2(qW, qH);
  float cr = cos(rot), sr = sin(rot);
  local = vec2(cr * local.x - sr * local.y, sr * local.x + cr * local.y);
  vec2 sp = P + aOffset + local;
  gl_Position = vec4(sp.x / uRes.x * 2.0 - 1.0, 1.0 - sp.y / uRes.y * 2.0, 0.0, 1.0);
  vUv = corner; vDot = dot;
  vRectF = tileUV(tileF);
  vRectY = tileUV(tileY);
  vRectP = tileUV(tileP);
  vRectC = uAsciiUV[int(clamp(eyeK, 0.0, 16.0) + 0.5)];
  float gin = uInstIn;
  vTintF = vec4(cF * fBoost, 1.0) * wF * alphaMul * gin;
  vTintY = vec4(cY, 1.0) * wY * alphaMul * gin;
  vTintC = vec4(cC, 1.0) * wC * alphaMul * gin;
  vTintP = vec4(cP, 1.0) * wP * alphaMul * gin;
}
`;

const FS = `#version 300 es
precision highp float;
in vec2 vUv;
in float vDot;
in vec4 vRectF, vRectY, vRectC, vRectP;
in vec4 vTintF, vTintY, vTintC, vTintP;
uniform sampler2D uPhrases, uAscii;
out vec4 o;
vec4 maskFrom(vec4 rect, vec4 tint, float gain) {
  float a = clamp(texture(uPhrases, mix(rect.xy, rect.zw, vUv)).a * gain, 0.0, 1.0);
  return vec4(tint.rgb * a * tint.a, tint.a * a);
}
vec4 maskF(vec4 rect, vec4 tint) {
  vec2 uv = mix(rect.xy, rect.zw, vUv);
  float aPh = clamp(texture(uPhrases, uv).a, 0.0, 1.0);
  float r = length(vUv * 2.0 - 1.0);
  float aDot = 1.0 - smoothstep(0.12, 1.0, r);
  float a = mix(aPh, aDot * aDot, clamp(vDot, 0.0, 1.0));
  if (vDot < 0.5) {
    float halo = clamp(textureLod(uPhrases, uv, 2.4).a, 0.0, 1.0);
    a = a + 0.42 * halo * (1.0 - a);
  }
  return vec4(tint.rgb * a * tint.a, tint.a * a);
}
void main() {
  vec4 outC = maskF(vRectF, vTintF);
  outC += maskFrom(vRectY, vTintY, 1.0) + maskFrom(vRectP, vTintP, 1.6);
  vec4 mc = texture(uAscii, mix(vRectC.xy, vRectC.zw, vUv));
  float ac = clamp(mc.a * 1.3, 0.0, 1.0);
  float aC = ac + 0.25 * vTintC.a * (1.0 - ac);
  outC += vec4(vTintC.rgb * aC, vTintC.a * aC);
  o = outC;
}
`;

const VS_BASE = `#version 300 es
in vec2 aCorner;
uniform vec2 uRes, uShift, uView;   // uView = stage-space rect origin (x,y) for UV mapping
out vec2 vUv;
void main() {
  vec2 uv = aCorner;
  vec2 sp = uRes * 0.5 + (uv - 0.5) * uRes + uShift;
  gl_Position = vec4(sp.x / uRes.x * 2.0 - 1.0, 1.0 - sp.y / uRes.y * 2.0, 0.0, 1.0);
  vUv = uv;
}
`;
const FS_BASE = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform float uAlpha;
out vec4 o;
void main() {
  vec4 c = texture(uTex, vUv);
  float a = c.a * uAlpha;
  o = vec4(c.rgb * a, a);
}
`;

const VS_LILY = `#version 300 es
precision highp float;
layout(location=0) in vec2 aPosF;
layout(location=2) in vec3 aColF;
layout(location=4) in vec4 aMeta;    // tileF, tileY, tileP, seed
layout(location=7) in vec4 aExtra;   // rotF, scaleF, headline, part
layout(location=6) in float aFade;   // faded under a headline
uniform float uT, uScaleF, uNoHead, uCellW;
uniform vec2 uRes;
uniform vec3 uFlowers[3];          // bloom centre xy, radius (flower px)
uniform vec4 uTileUV[48];
uniform vec4 uTileInfo[48];
out vec2 vUv, vFlowerUv;
out vec4 vTile, vTint;
out float vCopy, vHead, vWave, vAMul, vFade;
const float PI = 3.14159265359;
const vec2 CORN[6] = vec2[6](vec2(0.,0.), vec2(1.,0.), vec2(0.,1.), vec2(1.,0.), vec2(1.,1.), vec2(0.,1.));
float ss(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0.0, 1.0); return t*t*(3.0-2.0*t); }
float smoo(float t) { t = clamp(t, 0.0, 1.0); return t*t*t*(t*(t*6.0-15.0)+10.0); }
float hash(float n) { return fract(sin(n) * 43758.5453123); }
vec4 tileInfo(float idx) { return uTileInfo[int(clamp(idx, 0.0, 47.0) + 0.5)]; }
vec4 tileUV(float idx) { return uTileUV[int(clamp(idx, 0.0, 47.0) + 0.5)]; }
void main() {
  int q = gl_VertexID / 6;
  vec2 corner = CORN[gl_VertexID - q * 6];
  float seed = aMeta.w, tileF = aMeta.x;
  bool head = aExtra.z > 0.5;
  bool hide = tileF >= 200.0 || (head && uNoHead > 0.5) || (!head && q > 0);
  float part = aExtra.w;
  vec2 L = aPosF * (1024.0 / 1080.0);                 // flower space (1024x1536)
  vec2 db = L - uFlowers[0].xy;                       // nearest peony bloom (centre xy, radius)
  float rN = length(db) / uFlowers[0].z;
  for (int i = 1; i < 3; i++) {
    vec2 d = L - uFlowers[i].xy;
    float r = length(d) / uFlowers[i].z;
    if (r < rN) { rN = r; db = d; }
  }
  vec2 hp = db / 1536.0;
  float inStart;
  if (head) inStart = 6.3 + seed * 1.3;
  else if (part > 2.5) inStart = 8.3 + seed * 0.5;                                    // sparkles last
  else if (part > 1.5) inStart = 7.0 + rN * 0.8 + seed * 0.15;                        // threads, outward
  else if (part > 0.5) inStart = 6.5 + rN * 1.3 + seed * 0.12;                        // petals from each core out
  else inStart = 6.0 + (1.0 - clamp((L.y - 736.0) / 800.0, 0.0, 1.0)) * 0.9 + seed * 0.1;  // stems bottom-up
  float e = smoo((uT - inStart) / 1.6);
  float live = ss(0.0, 1.0, (uT - inStart - 1.2) * 0.6);
  float h1 = hash(seed * 97.3 + 1.7), h3 = hash(seed * 31.7 + 4.4);
  float ca = seed * 6.2831853 + uT * 0.55 + 0.35 * sin(uT * 0.8 + seed * 17.0);
  vec2 s0 = vec2(540.0, 696.0) + vec2(cos(ca), sin(ca) * 0.85) * (70.0 + 330.0 * h1);
  vec2 p = vec2((L.x - 512.0) / 1536.0, (L.y - 768.0) / 1536.0);
  vec2 sw = vec2(0.0065 * sin(uT * 1.37), 0.0018 * cos(uT * 1.71)) * smoothstep(0.0, 0.51, 0.5 - p.y);
  float wave = 1.0;
  if (part > 0.5 && part < 1.5) sw += hp * 0.030 * sin(uT * 1.96 + 9.0 * hp.x + 7.0 * hp.y);
  else if (part > 1.5 && part < 2.5) {
    sw += vec2(0.0025 * sin(15.0 * p.y + uT * 2.1), 0.002 * cos(13.0 * p.x + uT * 1.75));
    wave = 1.0 + 0.32 * sin(15.0 * p.y + uT * 2.1 - 8.0 * p.x) * live;
  } else if (part > 2.5) {
    float pa = seed * 6.2831853;
    sw += vec2(0.006 * sin(uT * 1.19 + pa), 0.006 * cos(uT * 1.36 + pa));
  } else {
    sw += vec2(0.003 * sin(uT * 1.25 + L.y * 0.0035), 0.002 * cos(uT * 1.1 + L.x * 0.003));
  }
  sw *= 1620.0 * live;
  vec2 P = mix(s0, aPosF + sw, e);
  float sc = mix(0.40, 1.0, e) * uScaleF * aExtra.y;
  float rot = aExtra.x + (1.0 - e) * (h3 - 0.5) * 0.9 + 0.03 * sin(uT * 0.8 + seed * 50.0) * live;
  float scF = uScaleF * aExtra.y;                     // settled scale
  vec4 ti = tileInfo(tileF);                           // off.xy, inkW, inkH
  // small words: 1.4x the cell width and 1.5x its height, whatever the phrase length
  vec2 st = head ? vec2(1.0) : vec2(uCellW * 1.4 / max(ti.z * scF, 1.0), 1.5);
  P -= ti.xy * st * sc;
  vec2 local = (corner - 0.5) * vec2(64.0, 16.0) * st * sc;
  float c0 = cos(aExtra.x), s0r = sin(aExtra.x);
  vec2 base = (corner - 0.5) * vec2(64.0, 16.0) * st * scF;
  vec2 home = aPosF - ti.xy * st * scF + vec2(c0 * base.x - s0r * base.y, s0r * base.x + c0 * base.y);
  float cr = cos(rot), sr = sin(rot);
  local = vec2(cr * local.x - sr * local.y, sr * local.x + cr * local.y);
  vec3 c = aColF;
  float inkMul = 1.0, copy = 2.0;
  if (head) {
    copy = float(q);
    if (q == 0) { P += vec2(2.6, 3.4); c *= 0.05; inkMul = 1.0; }
    else if (q == 1) { P += vec2(1.3, 1.8); c *= 0.34; }
  }
  vec2 sp = P + local;
  if (hide) { gl_Position = vec4(2.0, 2.0, 0.0, 1.0); vTint = vec4(0.0); vAMul = 0.0; }
  else {
    gl_Position = vec4(sp.x / uRes.x * 2.0 - 1.0, 1.0 - sp.y / uRes.y * 2.0, 0.0, 1.0);
    vTint = vec4(c, inkMul);
    vAMul = ss(0.0, 0.25, e);
  }
  vUv = corner;
  vTile = tileUV(tileF);
  vFlowerUv = home / uRes;                              // home position of this corner: fixed during swirl-in and breathing
  vCopy = copy; vHead = head ? 1.0 : 0.0; vWave = wave;
  vFade = mix(aFade, 1.0, uNoHead);
}
`;

const FS_LILY = `#version 300 es
precision highp float;
in vec2 vUv, vFlowerUv;
in vec4 vTile, vTint;
in float vCopy, vHead, vWave, vAMul, vFade;
uniform sampler2D uFlower, uPhrases;
out vec4 o;
void main() {
  vec2 uv = mix(vTile.xy, vTile.zw, vUv);
  float ink = clamp(textureLod(uPhrases, uv, 0.0).a, 0.0, 1.0);
  vec3 c = vTint.rgb;
  float k = ink;
  if (vCopy < 0.5) {                                   // headline soft shadow
    k = clamp(textureLod(uPhrases, uv, 3.0).a, 0.0, 1.0) * vTint.a;
  } else if (vCopy < 1.5) {                            // headline bevel copy
  } else if (vHead > 0.5) {                            // headline main + glow halo
    float halo = clamp(textureLod(uPhrases, uv, 1.8).a, 0.0, 1.0);
    k = ink + 0.30 * halo * (1.0 - ink);
  } else {                                             // small word: per-pixel colour from flower.png
    c = texture(uFlower, vFlowerUv).rgb * vWave;
  }
  k *= vAMul * vFade;
  float gain = mix(0.62, 1.25, vHead);       // small words: linear-ish averaging (overlaps -> colour); headlines: full brightness
  o = vec4(c * k * gain, 0.12 * k);
}
`;

const FS_RES = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uAccum;
uniform float uLilyOut;
out vec4 o;
void main() {
  vec3 rgb = max(texture(uAccum, vec2(vUv.x, 1.0 - vUv.y)).rgb * uLilyOut, vec3(0.0));
  float peak = max(rgb.r, max(rgb.g, rgb.b));
  if (peak > 0.8) rgb *= (0.8 + 0.2 * (1.0 - exp(-5.0 * (peak - 0.8)))) / peak;
  o = vec4(rgb, 1.0);
}
`;

const FS_PEONY = `#version 300 es
precision highp float;
in vec2 vUv;
uniform vec2 uRes;
uniform float uT;
uniform vec3 uFlowers[3];          // bloom centre xy, radius (flower px)
uniform sampler2D uFlower, uKind;
out vec4 o;
float ss(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0.0, 1.0); return t*t*(3.0-2.0*t); }
float smoo(float t) { t = clamp(t, 0.0, 1.0); return t*t*t*(t*(t*6.0-15.0)+10.0); }
float h21(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec2 S = vUv * uRes;                              // stage px, 1:1 with flower.png
  vec2 L = S * (1024.0 / 1080.0);                   // peony space (1024x1536)
  float kc = floor(textureLod(uKind, vUv, 0.0).r * 255.0 / 50.0 + 0.5);  // 0 smoke, 1 stem, 2 petal, 3 thread, 4 spark
  vec2 db = L - uFlowers[0].xy, cen = uFlowers[0].xy;
  float rN = length(db) / uFlowers[0].z;
  for (int i = 1; i < 3; i++) {
    vec2 d = L - uFlowers[i].xy;
    float r = length(d) / uFlowers[i].z;
    if (r < rN) { rN = r; db = d; cen = uFlowers[i].xy; }
  }
  vec2 hp = db / 1536.0;
  vec2 p = vec2((L.x - 512.0) / 1536.0, (L.y - 768.0) / 1536.0);
  vec2 sw = vec2(0.0065 * sin(uT * 1.37), 0.0018 * cos(uT * 1.71)) * smoothstep(0.0, 0.51, 0.5 - p.y);
  float t0, wave = 1.0, zoom = 1.0;
  if (kc < 0.5) {
    t0 = 7.0 + rN * 1.0;
  } else if (kc < 1.5) {
    t0 = 6.0 + (1.0 - clamp((S.y - 920.0) / 1000.0, 0.0, 1.0)) * 0.9;
    sw += vec2(0.003 * sin(uT * 1.25 + L.y * 0.0035), 0.002 * cos(uT * 1.1 + L.x * 0.003));
  } else if (kc < 2.5) {
    t0 = 6.5 + rN * 1.3;
    sw += hp * 0.030 * sin(uT * 1.96 + 9.0 * hp.x + 7.0 * hp.y);
    zoom = 0.45;
  } else if (kc < 3.5) {
    t0 = 7.0 + rN * 0.8;
    sw += vec2(0.0025 * sin(15.0 * p.y + uT * 2.1), 0.002 * cos(13.0 * p.x + uT * 1.75));
  } else {
    vec2 cell = floor(S / 6.0);
    t0 = 8.3 + 0.25 * h21(cell);
    float pa = 6.2831853 * h21(cell + 7.0);
    sw += vec2(0.006 * sin(uT * 1.19 + pa), 0.006 * cos(uT * 1.36 + pa));
  }
  float e = smoo((uT - t0) / 1.6);
  if (e <= 0.0) discard;
  float live = ss(0.0, 1.0, (uT - t0 - 1.2) * 0.6);
  if (kc > 2.5 && kc < 3.5) wave = 1.0 + 0.32 * sin(15.0 * p.y + uT * 2.1 - 8.0 * p.x) * live;
  else if (kc > 3.5) { float pa = 6.2831853 * h21(floor(S / 6.0) + 7.0); wave = 0.75 + 0.55 * sin(uT * 2.4 + pa) * live; }
  vec2 Ss = S - sw * 1620.0;
  if (zoom < 1.0) {
    vec2 cb = cen * (1080.0 / 1024.0);              // bloom centre, stage px
    Ss = cb + (Ss - cb) * mix(zoom, 1.0, e);
  }
  vec3 col = max(texture(uFlower, Ss / uRes).rgb, 0.0) * (wave * ss(0.0, 0.35, e));
  // fine film grain (24 fps) so the petals read textured instead of airbrushed
  float gr = h21(floor(S) + floor(uT * 24.0) * 17.3) - 0.5;
  float bri = max(col.r, max(col.g, col.b));
  col *= 1.0 + gr * 0.42 * (0.30 + 0.70 * sqrt(clamp(bri, 0.0, 1.0)));
  o = vec4(col, 1.0);
}
`;

const FS_BG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform vec2 uRes;
uniform float uBg;
out vec4 o;
void main() {
  vec2 p = (vUv - vec2(0.5, 0.52)) * uRes / 780.0;
  float g = exp(-dot(p, p) * 1.7);
  vec3 col = mix(vec3(0.016, 0.008, 0.007), vec3(0.085, 0.025, 0.016), g);
  o = vec4(col * uBg, uBg);
}
`;

function compile(type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('shader: ' + gl.getShaderInfoLog(s));
  return s;
}
function program(vs, fs) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('link: ' + gl.getProgramInfoLog(p));
  return p;
}
function texture(imgOrData, opts) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  if (opts && opts.raw) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, opts.w, opts.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, imgOrData);
  else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, imgOrData);
  const filter = opts && opts.nearest ? gl.NEAREST : gl.LINEAR;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, opts && opts.nearest ? gl.NEAREST : gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  if (!(opts && opts.nearest)) gl.generateMipmap(gl.TEXTURE_2D);
  return t;
}
function loadImg(src) {
  return new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => rej(new Error('image ' + src));
    im.src = src;
  });
}

// ---------------------------------------------------------------- state
let assetV = '', lilyCellW = 30;
let prog, baseProg, bgProg, lilyProg, resolveProg, peonyProg, U = {}, BU = {}, LU = {}, RU = {}, PU = {};
let quadVBO, layoutVBO, offsetVBO, offsets, vels, eyeFrameBytes = null;
let eyeTex, phrasesTex, asciiTex, flowerTex, kindTex;
let T = -1, playing = false, started = false, paused = DEBUG, muted = false;
const NOHEAD = params.has('nohead');
let lilyRT = null, lilyFloat = false;
let lastNow = 0, simActive = false, stageRect = null, eyeFrameLen = 0;
let asciiUV = new Float32Array(17 * 4), tileUV = new Float32Array(48 * 4), tileInfo = new Float32Array(48 * 4);

const K_SPRING = 24, C_SPRING = 6.0, SCATTER_R = 130;

// ---------------------------------------------------------------- load
async function load() {
  meta = await (await fetch('assets/meta.json', { cache: 'no-store' })).json();
  assetV = '?v=' + (meta.build || Date.now());
  L = new Float32Array(await (await fetch('assets/layout.bin' + assetV)).arrayBuffer());
  const eyeRaw = new Uint8Array(await (await fetch('assets/eye_data.bin' + assetV)).arrayBuffer());
  const [imPh, imAsc, imFlo, imKind] = await Promise.all([
    loadImg('assets/phrases.png' + assetV), loadImg('assets/ascii.png' + assetV), loadImg('assets/flower.png' + assetV),
    loadImg('assets/peony_kind.png' + assetV),
  ]);
  const [tit1, tit2, so] = await Promise.all([
    loadImg('assets/titles/title1.png' + assetV), loadImg('assets/titles/title2.png' + assetV), loadImg('assets/titles/so.png' + assetV),
  ]);
  titleEls.title1.src = tit1.src; titleEls.title2.src = tit2.src; titleEls.so.src = so.src;

  M = meta.counts.m;
  stageW = meta.stage.w; stageH = meta.stage.h;
  offsets = new Float32Array(M * 2);
  // same grid as layout.py, so word width follows the real cell width
  let small = meta.counts.flower;
  for (let i = 0; i < M; i++) if (L[i * 24 + 20] > 0.5) small--;
  lilyCellW = stageW / Math.round(Math.max(48, Math.round(3.15 * Math.sqrt(small))) / 6.4);
  vels = new Float32Array(M * 2);

  // tiles
  for (const t of meta.atlas.tiles) {
    const s = t.slot;
    tileUV.set([t.uv[0] / meta.atlas.w, t.uv[1] / meta.atlas.h, t.uv[2] / meta.atlas.w, t.uv[3] / meta.atlas.h], s * 4);
    tileInfo.set([t.off[0], t.off[1], t.inkW, t.inkH], s * 4);
  }
  for (const c of meta.ascii.chars) {
    const r = c.rect, sz = meta.ascii.size;
    asciiUV.set([r[0] / sz, r[1] / sz, r[2] / sz, r[3] / sz], c.k * 4);
  }

  // titles layout (top offset in % of stage height so ink centre lands on target row)
  const tpos = { title1: 749, title2: 852, so: 810 };
  for (const k of ['title1', 'title2', 'so']) {
    const tm = meta.titles[k];
    titleEls[k].style.top = ((tpos[k] - tm.inkC[1]) / stageH * 100).toFixed(3) + '%';
  }

  gl = canvas.getContext('webgl2', { antialias: true, alpha: false, premultipliedAlpha: true, preserveDrawingBuffer: true });
  if (!gl) { nomemEl.style.display = 'flex'; throw new Error('no webgl2'); }

  prog = program(VS, FS);
  baseProg = program(VS_BASE, FS_BASE);
  bgProg = program(VS_BASE, FS_BG);
  lilyProg = program(VS_LILY, FS_LILY);
  resolveProg = program(VS_BASE, FS_RES);
  peonyProg = program(VS_BASE, FS_PEONY);
  const names = ['uT', 'uRes', 'uEye', 'uGrid', 'uEyeTex', 'uEyeData', 'uTileUV', 'uTileInfo', 'uAsciiUV',
    'uEyeFrames', 'uEyeFps', 'uScaleF', 'uScaleP', 'uInstIn', 'uFE', 'uEyeT', 'uEyeEnd', 'uPhrases', 'uAscii'];
  for (const n of names) U[n] = gl.getUniformLocation(prog, n);
  for (const n of ['uRes', 'uShift', 'uTex', 'uAlpha']) BU[n] = gl.getUniformLocation(baseProg, n);
  for (const n of ['uRes', 'uShift', 'uBg']) BU['bg_' + n] = gl.getUniformLocation(bgProg, n);
  for (const n of ['uT', 'uRes', 'uScaleF', 'uNoHead', 'uCellW', 'uFlowers', 'uTileUV', 'uTileInfo', 'uPhrases', 'uFlower']) LU[n] = gl.getUniformLocation(lilyProg, n);
  for (const n of ['uRes', 'uShift', 'uAccum', 'uLilyOut']) RU[n] = gl.getUniformLocation(resolveProg, n);
  for (const n of ['uT', 'uRes', 'uFlowers', 'uFlower', 'uKind']) PU[n] = gl.getUniformLocation(peonyProg, n);

  // attributes
  quadVBO = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quadVBO);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.vertexAttribDivisor(0, 0);

  layoutVBO = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, layoutVBO);
  gl.bufferData(gl.ARRAY_BUFFER, L, gl.STATIC_DRAW);
  const stride = 24 * 4;
  const attr = (loc, size, off) => {
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, off);
    gl.vertexAttribDivisor(loc, 1);
  };
  attr(1, 2, 8); attr(2, 3, 16); attr(3, 3, 28); attr(4, 4, 40); attr(5, 4, 56); attr(7, 4, 72);

  offsetVBO = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, offsetVBO);
  gl.bufferData(gl.ARRAY_BUFFER, offsets, gl.DYNAMIC_DRAW);
  gl.enableVertexAttribArray(6);
  gl.vertexAttribPointer(6, 2, gl.FLOAT, false, 0, 0);
  gl.vertexAttribDivisor(6, 1);

  // textures
  phrasesTex = texture(imPh);
  asciiTex = texture(imAsc);
  flowerTex = texture(imFlo);
  kindTex = texture(imKind, { nearest: true });
  eyeTex = texture(eyeRaw, { nearest: true, raw: true, w: meta.eye.texW, h: meta.eye.texH });

  gl.disable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0.02, 0.016, 0.016, 1.0);

  layoutStage();
  makeLilyTarget(canvas.width, canvas.height);
  window.addEventListener('resize', layoutStage);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', layoutStage);
}

function layoutStage() {
  const vw = window.innerWidth, vh = window.innerHeight;
  let h = vh, w = h * 2 / 3;
  if (w > vw) { w = vw; h = w * 3 / 2; }
  stage.style.width = Math.round(w) + 'px';
  stage.style.height = Math.round(h) + 'px';
  if (!gl) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cw = Math.round(w * dpr), ch = Math.round(h * dpr);
  if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
  stageScale = w / stageW;
  gl.viewport(0, 0, canvas.width, canvas.height);
  if (lilyRT && (lilyRT.w !== canvas.width || lilyRT.h !== canvas.height)) makeLilyTarget(canvas.width, canvas.height);
  stageRect = null;
}

// float accumulation target for the lily phase (RGBA16F, falls back to RGBA8)
function makeLilyTarget(w, h) {
  if (lilyRT) { gl.deleteFramebuffer(lilyRT.fbo); gl.deleteTexture(lilyRT.tex); lilyRT = null; }
  const ext = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float');
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  let ok = false;
  if (ext) {
    while (gl.getError() !== gl.NO_ERROR) {}
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    ok = gl.getError() === gl.NO_ERROR;
  }
  if (!ok) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  lilyFloat = ok;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  const st = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  if (st !== gl.FRAMEBUFFER_COMPLETE) log('lily target incomplete', st);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  lilyRT = { tex, fbo, w, h };
  log('lily target', w + 'x' + h, lilyFloat ? 'RGBA16F' : 'RGBA8 fallback');
}

// ---------------------------------------------------------------- audio
const EYE_T = 20.5;
let actx = null, aMaster = null, aBuffers = null, aSources = [];
function ensureCtx() {
  if (actx) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    actx = new Ctx();
    aMaster = actx.createGain();
    aMaster.gain.value = muted ? 0 : 0.9;
    aMaster.connect(actx.destination);
    actx.resume();
  } catch (e) { log('audio ctx fail', e.message || e); actx = null; }
}
async function initAudio() {
  if (!actx || aBuffers) return;
  aBuffers = { pad: null, eye: null };
  const dec = async (u) => {
    try {
      const ab = await (await fetch(u + assetV)).arrayBuffer();
      return await actx.decodeAudioData(ab);
    } catch (e) { log('audio miss', u, e.message || e); return null; }
  };
  const [pad, eye] = await Promise.all([dec('assets/audio_pad.m4a'), dec('assets/audio_eye.m4a')]);
  aBuffers = { pad, eye };
}
function stopAudioSources() {
  for (const s of aSources) { try { s.stop(); } catch (e) {} try { s.disconnect(); } catch (e) {} }
  aSources = [];
}
function scheduleAudio() {
  if (!actx || !aBuffers) return;
  stopAudioSources();
  const t0 = actx.currentTime + 0.05;
  const lead = Math.max(0, T + 0.05);
  const playAt = (buf, visTime) => {
    if (!buf) return;
    const ctxAt = t0 + (visTime - lead);
    const now = actx.currentTime;
    let at = ctxAt, skip = 0;
    if (ctxAt < now) { skip = now - ctxAt; at = now; }
    if (skip >= buf.duration) return;
    const s = actx.createBufferSource();
    s.buffer = buf; s.connect(aMaster); s.start(at, skip);
    aSources.push(s);
  };
  playAt(aBuffers.pad, 0);
  playAt(aBuffers.eye, EYE_T);
}

function begin() {
  if (started) return;
  started = true;
  beginEl.style.opacity = '0';
  setTimeout(() => { beginEl.style.display = 'none'; }, 650);
  if (paused) return;
  ensureCtx();
  T = -0.05;
  playing = true;
  initAudio().then(scheduleAudio);
}
function replay() {
  if (!started) return;
  T = -0.05;
  playing = true;
  clearSim();
  scheduleAudio();
}

// ---------------------------------------------------------------- pointer scatter
const ptr = { down: false, x: 0, y: 0, px: 0, py: 0, t: 0 };
function toStage(e) {
  if (!stageRect) stageRect = stage.getBoundingClientRect();
  return { x: (e.clientX - stageRect.left) / stageScale, y: (e.clientY - stageRect.top) / stageScale };
}
function scatterAt(x, y, pen, dtHit) {
  const R2 = SCATTER_R * SCATTER_R;
  for (let i = 0; i < M; i++) {
    const bx = L[i * 24 + 2] + offsets[i * 2], by = L[i * 24 + 3] + offsets[i * 2 + 1];
    const dx = bx - x, dy = by - y;
    const d2 = dx * dx + dy * dy;
    if (d2 > R2) continue;
    const d = Math.sqrt(d2) + 0.001;
    const fall = 1 - d / SCATTER_R;
    const imp = fall * fall * pen * Math.min(dtHit, 0.05) / d;
    vels[i * 2] += dx * imp;
    vels[i * 2 + 1] += dy * imp;
  }
  simActive = true;
}
stage.addEventListener('pointerdown', (e) => {
  if (!started || e.target.closest('button')) return;
  if (T < 36.5) return;
  ptr.down = true;
  const p = toStage(e);
  ptr.x = ptr.px = p.x; ptr.y = ptr.py = p.y; ptr.t = performance.now();
  try { stage.setPointerCapture(e.pointerId); } catch (err) {}
  scatterAt(p.x, p.y, 6000, 0.016);
  e.preventDefault();
});
stage.addEventListener('pointermove', (e) => {
  if (!ptr.down) return;
  const p = toStage(e);
  const now = performance.now();
  const dt = Math.max((now - ptr.t) / 1000, 0.001);
  const speed = Math.hypot(p.x - ptr.px, p.y - ptr.py) / dt;
  scatterAt(p.x, p.y, Math.min(speed, 2400) * 3.4 + 5000, dt);
  ptr.x = ptr.px = p.x; ptr.y = ptr.py = p.y; ptr.t = now;
  e.preventDefault();
});
const endPtr = () => { ptr.down = false; };
stage.addEventListener('pointerup', endPtr);
stage.addEventListener('pointercancel', endPtr);
stage.addEventListener('lostpointercapture', endPtr);
stage.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });

function stepSim(dt) {
  const K = K_SPRING, C = C_SPRING;
  let any = false;
  for (let i = 0; i < M; i++) {
    let ox = offsets[i * 2], oy = offsets[i * 2 + 1], vx = vels[i * 2], vy = vels[i * 2 + 1];
    if (ox === 0 && oy === 0 && vx === 0 && vy === 0) continue;
    vx += (-K * ox - C * vx) * dt;
    vy += (-K * oy - C * vy) * dt;
    ox += vx * dt; oy += vy * dt;
    const m2 = ox * ox + oy * oy;
    if (m2 > 90000) { const s = 300 / Math.sqrt(m2); ox *= s; oy *= s; }
    if (Math.abs(ox) < 0.03 && Math.abs(oy) < 0.03 && Math.abs(vx) < 0.3 && Math.abs(vy) < 0.3) {
      ox = oy = vx = vy = 0;
    } else any = true;
    offsets[i * 2] = ox; offsets[i * 2 + 1] = oy;
    vels[i * 2] = vx; vels[i * 2 + 1] = vy;
  }
  simActive = any;
  if (any) gl.bindBuffer(gl.ARRAY_BUFFER, offsetVBO), gl.bufferSubData(gl.ARRAY_BUFFER, 0, offsets);
}
function clearSim() {
  ptr.down = false;
  offsets.fill(0); vels.fill(0);
  if (gl) { gl.bindBuffer(gl.ARRAY_BUFFER, offsetVBO); gl.bufferSubData(gl.ARRAY_BUFFER, 0, offsets); }
  simActive = false;
}

// ---------------------------------------------------------------- DOM overlays
function setTitle(el, o, dy, blur) {
  el.style.opacity = o.toFixed(3);
  el.style.transform = 'translate3d(0,' + (dy * stageScale).toFixed(2) + 'px,0)';
  el.style.filter = blur > 0.05 ? 'blur(' + (blur * stageScale).toFixed(2) + 'px)' : 'none';
}
function updateDOM() {
  const t = T;
  // title 1
  {
    const inn = ss(0.45, 1.3, t), out = ss(4.10, 4.65, t);
    setTitle(titleEls.title1, inn * (1 - out), (1 - ss(0.45, 1.7, t)) * 26 - out * 10, (1 - inn) * 10 + out * 8);
  }
  // title 2
  {
    const inn = ss(1.95, 2.85, t), out = ss(4.00, 4.55, t);
    setTitle(titleEls.title2, inn * (1 - out), (1 - ss(1.95, 3.3, t)) * 34 + Math.sin(t * 1.3) * 1.6 - out * 12, (1 - inn) * 12 + out * 8);
  }
  // "so"
  {
    const inn = ss(4.45, 5.25, t), out = ss(6.65, 7.5, t);
    setTitle(titleEls.so, inn * (1 - out), (1 - ss(4.45, 5.8, t)) * 26 - out * 16, (1 - inn) * 9 + out * 8);
  }
  const fo = started ? ss(36.9, 37.9, t) : 0;
  finaleEl.style.opacity = fo.toFixed(3);
  finaleEl.style.pointerEvents = fo > 0.5 ? 'auto' : 'none';
  const mo = started ? ss(0.9, 1.7, t) * 0.9 : 0;
  muteEl.style.opacity = started && !DEBUG ? mo.toFixed(3) : (started ? '0' : '0');
  muteEl.style.pointerEvents = started && !DEBUG && mo > 0.3 ? 'auto' : 'none';
}

// ---------------------------------------------------------------- render
function draw() {
  if (!gl) return;
  gl.clearColor(0.02, 0.016, 0.016, 1.0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  const tl = meta.timeline;
  // warm ambience so the stage is never a dead black rectangle; darkened during the lily
  const lilyDim = 1 - 0.55 * ss(5.8, 7.0, T) * (1 - ss(14.5, 16.5, T));
  const bg = (0.40 + 0.60 * ss(6.0, 8.6, T) * (1 - 0.58 * ss(14.8, 17.4, T)) + 0.12 * ss(35.5, 37.5, T)) * lilyDim;
  gl.useProgram(bgProg);
  gl.bindBuffer(gl.ARRAY_BUFFER, quadVBO);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  for (let k = 1; k <= 6; k++) gl.disableVertexAttribArray(k);
  gl.vertexAttribDivisor(0, 0);
  gl.uniform2f(BU.bg_uRes, stageW, stageH);
  gl.uniform1f(BU.bg_uBg, bg);
  gl.drawArrays(gl.TRIANGLES, 0, 6);
  // lily phase: accumulate per-pixel-coloured words into a float target, resolve onto the canvas
  if (lilyRT && T > 5.7 && T < 16.0) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, lilyRT.fbo);
    gl.viewport(0, 0, lilyRT.w, lilyRT.h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(peonyProg);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadVBO);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(0, 0);
    for (let k = 1; k <= 7; k++) gl.disableVertexAttribArray(k);
    gl.uniform1f(PU.uT, T);
    gl.uniform2f(PU.uRes, stageW, stageH);
    if (PU.uFlowers) gl.uniform3fv(PU.uFlowers, new Float32Array((meta.flowers || [[688.8, 418.2, 272.7], [290.6, 798.9, 250.4], [738.8, 1118.4, 286.6]]).flat()));
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, flowerTex); gl.uniform1i(PU.uFlower, 4);
    gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, kindTex); gl.uniform1i(PU.uKind, 5);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    // resolve (additive over the warm gradient), fades out 14.5..16 s
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(resolveProg);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadVBO);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(0, 0);
    for (let k = 1; k <= 7; k++) gl.disableVertexAttribArray(k);
    gl.uniform2f(RU.uRes, stageW, stageH);
    gl.uniform2f(RU.uShift, 0, 0);
    gl.uniform1f(RU.uLilyOut, 1 - ss(14.5, 16.0, T));
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, lilyRT.tex); gl.uniform1i(RU.uAccum, 4);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }
  // instances (flight/eye/portrait); the flower-phase words live in the lily pass
  if (T >= tl.flowerEnd - 0.02) {
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, layoutVBO);
  const stride = 24 * 4;
  const attr = (loc, size, off) => {
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, off);
    gl.vertexAttribDivisor(loc, 1);
  };
  attr(0, 2, 0); attr(1, 2, 8); attr(2, 3, 16); attr(3, 3, 28); attr(4, 4, 40); attr(5, 4, 56); attr(7, 4, 72);
  gl.bindBuffer(gl.ARRAY_BUFFER, offsetVBO);
  gl.enableVertexAttribArray(6);
  gl.vertexAttribPointer(6, 2, gl.FLOAT, false, 0, 0);
  gl.vertexAttribDivisor(6, 1);

  const e = meta.eye;
  gl.uniform1f(U.uT, T);
  gl.uniform2f(U.uRes, stageW, stageH);
  gl.uniform4f(U.uEye, e.x, e.y, e.w, e.h);
  gl.uniform2f(U.uGrid, e.cols, e.rows);
  gl.uniform2f(U.uEyeTex, e.texW, e.texH);
  gl.uniform1f(U.uEyeFrames, e.frames);
  gl.uniform1f(U.uEyeFps, e.fps);
  gl.uniform1f(U.uScaleF, meta.scales.flower);
  gl.uniform1f(U.uScaleP, meta.scales.portrait);
  gl.uniform1f(U.uFE, tl.flowerEnd);
  gl.uniform1f(U.uEyeT, tl.eyeStart);
  gl.uniform1f(U.uEyeEnd, tl.eyeEnd);
  gl.uniform4fv(U.uTileUV, tileUV);
  gl.uniform4fv(U.uTileInfo, tileInfo);
  gl.uniform4fv(U.uAsciiUV, asciiUV);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, phrasesTex); gl.uniform1i(U.uPhrases, 0);
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, asciiTex); gl.uniform1i(U.uAscii, 1);
  gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, eyeTex); gl.uniform1i(U.uEyeData, 2);
  gl.uniform1f(U.uInstIn, ss(14.5, 16.0, T));
  gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, M);
  }
}

let frames = 0;
const dbgState = { T: -1, frames: 0, started: false, playing: false };
window.__dbg = dbgState;
function frame(now) {
  const dt = lastNow ? Math.min((now - lastNow) / 1000, 0.05) : 0.016;
  lastNow = now;
  if (playing && !paused) T += dt;
  dbgState.T = T; dbgState.frames = frames; dbgState.started = started; dbgState.playing = playing;
  if (started && simActive) stepSim(dt);
  draw();
  updateDOM();
  frames++;
  if (frames === 2 || (DEBUG && frames % 20 === 0)) {
    document.title = 'ready';
    log('ok t=' + T.toFixed(2) + ' frames=' + frames + ' canvas=' + canvas.width + 'x' + canvas.height + ' inner=' + window.innerWidth + 'x' + window.innerHeight);
  }
  if (paused && frames >= 4) return;
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------- wiring
beginEl.addEventListener('click', begin);
$('#replay').addEventListener('click', replay);
$('#save').addEventListener('click', () => {
  draw();
  canvas.toBlob((b) => {
    if (!b) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(b);
    a.download = 'for-fatima.png';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }, 'image/png');
});
muteEl.addEventListener('click', (e) => {
  e.stopPropagation();
  muted = !muted;
  muteEl.textContent = muted ? 'sound off' : 'sound on';
  if (actx) aMaster.gain.setTargetAtTime(muted ? 0 : 0.9, actx.currentTime, 0.05);
});
document.addEventListener('visibilitychange', () => {
  if (!actx) return;
  if (document.hidden) { if (actx.state === 'running') actx.suspend(); }
  else if (started && !paused) actx.resume();
});
window.addEventListener('keydown', (e) => {
  if (e.key === ' ' || e.key === 'Enter') {
    if (!started) begin();
    else if (T > 36) replay();
  } else if (e.key === 'm') muteEl.click();
});

if (params.has('t')) {
  T = parseFloat(params.get('t')) || 0;
  started = true;
  playing = false;
  paused = true;
  beginEl.style.display = 'none';
}

load().then(() => {
  if (params.has('t')) { T = parseFloat(params.get('t')) || 0; }
  if (params.has('autostart')) begin();
  lastNow = 0;
  requestAnimationFrame(frame);
}).catch((e) => {
  log('LOAD FAIL', e.stack || e);
  if (nomemEl.style.display !== 'flex') nomemEl.style.display = 'flex';
  document.title = 'error';
});
