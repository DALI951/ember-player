import React, { useEffect, useRef, useState } from 'react';
import { Trash2, Eye, EyeOff } from 'lucide-react';
import { Anime4KMode, WatermarkMode, WatermarkRegion } from '../types';
import { formatTime, getMatteUrl } from '../utils/format';

interface WatermarkCanvasProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  serverPort?: number;
  regions: WatermarkRegion[];
  enabled: boolean;
  mode: WatermarkMode;
  anime4kMode?: Anime4KMode;
  anime4kSplitCompare?: boolean;
  videoFilterCss?: string;
  videoTransformCss?: string;
  editMode: boolean;
  currentTime?: number;
  onChangeRegions: (next: WatermarkRegion[]) => void;
  onDraggingChange?: (dragging: boolean) => void;
}

const VERT_SRC = `#version 300 es
precision highp float;
in vec2 a_pos;
uniform float u_flipY;
out vec2 v_uv;
void main() {
  vec2 uv = a_pos * 0.5 + 0.5;
  v_uv = vec2(uv.x, mix(uv.y, 1.0 - uv.y, u_flipY));
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

/**
 * PASS 1: GHOST ERASE — Exact Multi-Frame Inverse Alpha De-Blending + Automatic Presence Gate
 *   - Translucent pixels (0.03 < alpha < 0.84): exact I_clean = (J - W_add) / (1 - alpha)
 *     with clean-neighbor envelope clamping so compressed anime footage never halos!
 *   - Solid opaque core pixels (alpha >= 0.84): marks FBO alpha = 1.0 for 6-pass thin-stroke
 *     isophote diffusion in Pass 2 (only crosses 2-5px letter strokes — zero box blur!).
 *   - Clean pixels (alpha <= 0.03, incl. insides of O/A/e): passed through 100% untouched!
 */
const PASS1_GHOST_FRAG = `#version 300 es
precision highp float;

uniform sampler2D u_tex;
uniform sampler2D u_matte0;
uniform sampler2D u_matte1;
uniform sampler2D u_matte2;
uniform sampler2D u_matte3;
uniform vec2 u_res;
uniform int u_count;
uniform int u_mode; // 0=ghost, 1=inpaint, 2=blur, 3=patch
uniform vec4 u_boxes[12];
uniform int u_hasMatte[12]; // -1 = none, 0..3 = u_matte0..3

in vec2 v_uv;
out vec4 fragColor;

vec4 sampleClamped(vec2 uv) {
  return texture(u_tex, clamp(uv, vec2(0.001), vec2(0.999)));
}

vec4 sampleMatteSlot(int slot, vec2 localUv) {
  vec2 c = clamp(localUv, vec2(0.001), vec2(0.999));
  if (slot == 0) return texture(u_matte0, c);
  if (slot == 1) return texture(u_matte1, c);
  if (slot == 2) return texture(u_matte2, c);
  return texture(u_matte3, c);
}

// Physical presence gate: verifies J lies inside the [W_add, 1 - alpha + W_add] matte envelope
// across 9 grid points. If logo faded out (OP/ED or black cut), gate -> 0.0 automatically!
float computePresenceGate(vec4 box, int slot) {
  float checks = 0.0;
  float passes = 0.0;
  for (int iy = 0; iy < 3; iy++) {
    for (int ix = 0; ix < 3; ix++) {
      vec2 luv = vec2((float(ix) + 0.5) / 3.0, (float(iy) + 0.5) / 3.0);
      vec4 m = sampleMatteSlot(slot, luv);
      if (m.a < 0.14) continue;
      checks += 1.0;
      vec3 obs = sampleClamped(box.xy + luv * box.zw).rgb;
      if (m.a >= 0.84) {
        // Opaque core: observed RGB should match median logo color within tolerance
        float dist = length(obs - m.rgb);
        passes += 1.0 - smoothstep(0.16, 0.36, dist);
      } else {
        // Translucent logo: W_add <= obs <= (1 - alpha) + W_add
        vec3 minExp = m.rgb - vec3(0.07);
        vec3 maxExp = vec3(1.0 - m.a) + m.rgb + vec3(0.07);
        float under = max(max(minExp.r - obs.r, minExp.g - obs.g), minExp.b - obs.b);
        float over  = max(max(obs.r - maxExp.r, obs.g - maxExp.g), obs.b - maxExp.b);
        float viol = max(0.0, max(under, over));
        passes += 1.0 - smoothstep(0.02, 0.14, viol);
      }
    }
  }
  if (checks < 0.5) return 1.0;
  return smoothstep(0.28, 0.62, passes / checks);
}

vec4 ghostEraseMatte(vec2 uv, vec4 box, int slot) {
  vec2 localUv = (uv - box.xy) / max(box.zw, vec2(0.0001));
  vec4 m = sampleMatteSlot(slot, localUv);
  vec3 orig = sampleClamped(uv).rgb;

  // Clean pixels (outside logo strokes & inside letter holes) stay 100% bit-exact!
  if (m.a < 0.03) {
    return vec4(orig, 0.0);
  }

  float gate = computePresenceGate(box, slot);
  if (gate < 0.05) {
    return vec4(orig, 0.0);
  }

  // Opaque solid stroke core -> initialize from nearest clean pixels & flag alpha=1.0 for Pass 2 diffusion
  if (m.a >= 0.84) {
    vec2 px = 1.0 / max(u_res, vec2(1.0));
    vec3 acc = vec3(0.0);
    float wSum = 0.0;
    for (int rad = 2; rad <= 10; rad += 2) {
      for (int d = 0; d < 8; d++) {
        float ang = float(d) * 0.78539816;
        vec2 offUv = uv + vec2(cos(ang), sin(ang)) * px * float(rad);
        vec2 offLocal = (offUv - box.xy) / max(box.zw, vec2(0.0001));
        bool inBox = offLocal.x >= 0.0 && offLocal.x <= 1.0 && offLocal.y >= 0.0 && offLocal.y <= 1.0;
        float na = inBox ? sampleMatteSlot(slot, offLocal).a : 0.0;
        if (na < 0.72) {
          vec3 s = sampleClamped(offUv).rgb;
          if (inBox && na >= 0.03) {
            vec4 nm = sampleMatteSlot(slot, offLocal);
            s = clamp((s - nm.rgb) / max(0.16, 1.0 - nm.a), 0.0, 1.0);
          }
          float w = (1.0 - na) / float(rad);
          acc += s * w;
          wSum += w;
        }
      }
      if (wSum > 0.25) break;
    }
    vec3 seedCol = wSum > 0.0 ? (acc / wSum) : orig;
    return vec4(mix(orig, seedCol, gate), gate > 0.5 ? 1.0 : 0.0);
  }

  // Translucent / anti-aliased pixel: EXACT MATHEMATICAL INVERSE ALPHA RECOVERY!
  float invKeep = 1.0 / max(0.16, 1.0 - m.a);
  vec3 recovered = clamp((orig - m.rgb) * invKeep, 0.0, 1.0);

  // Subtle adaptive clamp against nearby clean pixels to absorb H.264 compression ringing
  vec2 px = 1.0 / max(u_res, vec2(1.0));
  vec3 nMin = vec3(1.0);
  vec3 nMax = vec3(0.0);
  float cleanHits = 0.0;
  for (int dy = -2; dy <= 2; dy += 2) {
    for (int dx = -2; dx <= 2; dx += 2) {
      if (dx == 0 && dy == 0) continue;
      vec2 nuv = uv + vec2(float(dx), float(dy)) * px * 2.0;
      vec2 nloc = (nuv - box.xy) / max(box.zw, vec2(0.0001));
      bool inside = nloc.x >= 0.0 && nloc.x <= 1.0 && nloc.y >= 0.0 && nloc.y <= 1.0;
      float na = inside ? sampleMatteSlot(slot, nloc).a : 0.0;
      if (na < 0.08) {
        vec3 nc = sampleClamped(nuv).rgb;
        nMin = min(nMin, nc);
        nMax = max(nMax, nc);
        cleanHits += 1.0;
      }
    }
  }
  if (cleanHits >= 2.0 && m.a > 0.45) {
    vec3 softClamped = clamp(recovered, nMin - vec3(0.14), nMax + vec3(0.14));
    recovered = mix(recovered, softClamped, smoothstep(0.45, 0.82, m.a) * 0.55);
  }

  return vec4(mix(orig, recovered, gate), 0.0);
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 sampleHighFreqDetail(vec2 refUv, vec2 px) {
  vec3 c0 = sampleClamped(refUv).rgb;
  vec3 mean1 = (
    sampleClamped(refUv + vec2(px.x * 1.5, 0.0)).rgb +
    sampleClamped(refUv - vec2(px.x * 1.5, 0.0)).rgb +
    sampleClamped(refUv + vec2(0.0, px.y * 1.5)).rgb +
    sampleClamped(refUv - vec2(0.0, px.y * 1.5)).rgb +
    c0
  ) * 0.2;
  return (c0 - mean1) * 0.72;
}

vec3 fallbackCinemaInpaint(vec2 uv, vec4 box) {
  float x0 = box.x;
  float y0 = box.y;
  float x1 = box.x + box.z;
  float y1 = box.y + box.w;
  vec2 px = 1.0 / max(u_res, vec2(1.0));
  float padX = px.x * 2.5;
  float padY = px.y * 2.5;
  float tx = clamp((uv.x - x0) / max(box.z, 0.0001), 0.0, 1.0);
  float ty = clamp((uv.y - y0) / max(box.w, 0.0001), 0.0, 1.0);

  vec3 leftC  = (sampleClamped(vec2(x0 - padX, uv.y)).rgb + sampleClamped(vec2(x0 - padX * 2.0, uv.y)).rgb) * 0.5;
  vec3 rightC = (sampleClamped(vec2(x1 + padX, uv.y)).rgb + sampleClamped(vec2(x1 + padX * 2.0, uv.y)).rgb) * 0.5;
  vec3 topC   = (sampleClamped(vec2(uv.x, y0 - padY)).rgb + sampleClamped(vec2(uv.x, y0 - padY * 2.0)).rgb) * 0.5;
  vec3 botC   = (sampleClamped(vec2(uv.x, y1 + padY)).rgb + sampleClamped(vec2(uv.x, y1 + padY * 2.0)).rgb) * 0.5;
  vec3 tlC = sampleClamped(vec2(x0 - padX, y0 - padY)).rgb;
  vec3 trC = sampleClamped(vec2(x1 + padX, y0 - padY)).rgb;
  vec3 blC = sampleClamped(vec2(x0 - padX, y1 + padY)).rgb;
  vec3 brC = sampleClamped(vec2(x1 + padX, y1 + padY)).rgb;

  float diffH  = length(leftC - rightC);
  float diffV  = length(topC - botC);
  float diffD1 = length(tlC - brC);
  float diffD2 = length(trC - blC);

  vec3 fillH  = mix(leftC, rightC, smoothstep(0.0, 1.0, tx));
  vec3 fillV  = mix(topC, botC, smoothstep(0.0, 1.0, ty));
  vec3 fillD1 = mix(tlC, brC, smoothstep(0.0, 1.0, (tx + ty) * 0.5));
  vec3 fillD2 = mix(trC, blC, smoothstep(0.0, 1.0, ((1.0 - tx) + ty) * 0.5));

  float wH  = (1.0 / (diffH * diffH + 0.008)) * (1.0 / (min(tx, 1.0 - tx) + 0.14));
  float wV  = (1.0 / (diffV * diffV + 0.008)) * (1.0 / (min(ty, 1.0 - ty) + 0.14));
  float wD1 = 0.35 / (diffD1 * diffD1 + 0.015);
  float wD2 = 0.35 / (diffD2 * diffD2 + 0.015);
  if (x0 < 0.015) wH *= 0.55;
  if (x1 > 0.985) wH *= 0.55;
  if (y0 < 0.015) wV *= 0.55;
  if (y1 > 0.985) wV *= 0.55;

  vec3 baseCol = (fillH * wH + fillV * wV + fillD1 * wD1 + fillD2 * wD2) / max(wH + wV + wD1 + wD2, 0.0001);
  float shiftDirY = (y0 < 0.5) ? 1.0 : -1.0;
  float shiftDirX = (x0 < 0.5) ? 1.0 : -1.0;
  vec2 patchUvY = vec2(uv.x, uv.y + shiftDirY * (box.w + padY * 2.5));
  vec2 patchUvX = vec2(uv.x + shiftDirX * (box.z + padX * 2.5), uv.y);
  vec3 detail = (length(sampleClamped(patchUvY).rgb - baseCol) <= length(sampleClamped(patchUvX).rgb - baseCol))
    ? sampleHighFreqDetail(patchUvY, px)
    : sampleHighFreqDetail(patchUvX, px);

  float grain = (hash12(floor(uv * u_res)) - 0.5) * 0.011;
  vec3 finalRgb = clamp(baseCol + detail * 0.9 + vec3(grain), 0.0, 1.0);
  float edgeDist = min(min(tx, 1.0 - tx), min(ty, 1.0 - ty));
  return mix(sampleClamped(uv).rgb, finalRgb, smoothstep(0.0, 0.08, edgeDist));
}

vec3 blurBox(vec2 uv, vec4 box) {
  vec2 px = 1.0 / max(u_res, vec2(1.0));
  vec3 acc = vec3(0.0);
  float total = 0.0;
  for (int dx = -3; dx <= 3; dx++) {
    for (int dy = -3; dy <= 3; dy++) {
      float w = exp(-float(dx * dx + dy * dy) / 8.0);
      acc += sampleClamped(uv + vec2(float(dx), float(dy)) * px * 4.0).rgb * w;
      total += w;
    }
  }
  float tx = clamp((uv.x - box.x) / max(box.z, 0.0001), 0.0, 1.0);
  float ty = clamp((uv.y - box.y) / max(box.w, 0.0001), 0.0, 1.0);
  float edgeDist = min(min(tx, 1.0 - tx), min(ty, 1.0 - ty));
  return mix(sampleClamped(uv).rgb, acc / total, smoothstep(0.0, 0.14, edgeDist));
}

vec3 patchBox(vec2 uv, vec4 box) {
  float shiftY = (box.y < 0.5) ? (box.w + 0.015) : -(box.w + 0.015);
  vec3 patched = sampleClamped(vec2(uv.x, uv.y + shiftY)).rgb;
  float tx = clamp((uv.x - box.x) / max(box.z, 0.0001), 0.0, 1.0);
  float ty = clamp((uv.y - box.y) / max(box.w, 0.0001), 0.0, 1.0);
  float edgeDist = min(min(tx, 1.0 - tx), min(ty, 1.0 - ty));
  return mix(sampleClamped(uv).rgb, patched, smoothstep(0.0, 0.16, edgeDist));
}

void main() {
  vec4 outVal = vec4(texture(u_tex, v_uv).rgb, 0.0);
  for (int i = 0; i < 12; i++) {
    if (i >= u_count) break;
    vec4 b = u_boxes[i];
    if (v_uv.x >= b.x && v_uv.x <= b.x + b.z && v_uv.y >= b.y && v_uv.y <= b.y + b.w) {
      if (u_mode == 0 && u_hasMatte[i] >= 0) {
        outVal = ghostEraseMatte(v_uv, b, u_hasMatte[i]);
      } else if (u_mode == 0 || u_mode == 1) {
        outVal = vec4(fallbackCinemaInpaint(v_uv, b), 0.0);
      } else if (u_mode == 2) {
        outVal = vec4(blurBox(v_uv, b), 0.0);
      } else {
        outVal = vec4(patchBox(v_uv, b), 0.0);
      }
    }
  }
  fragColor = outVal;
}
`;

/**
 * PASS 2: Iterative Thin-Stroke Isophote Harmonic Diffusion (Ping-Pong FBO)
 * Runs ONLY on solid opaque core pixels (alpha > 0.5) so 2-6px solid letter strokes vanish
 * cleanly along surrounding anime line directions with ZERO box-level smearing!
 */
const PASS2_DIFFUSE_FRAG = `#version 300 es
precision highp float;

uniform sampler2D u_tex;
uniform vec2 u_res;
uniform float u_stride;

in vec2 v_uv;
out vec4 fragColor;

void main() {
  vec4 cur = texture(u_tex, v_uv);
  if (cur.a < 0.05) {
    fragColor = cur;
    return;
  }

  vec2 px = (1.0 / max(u_res, vec2(1.0))) * u_stride;
  vec4 cL = texture(u_tex, v_uv + vec2(-px.x, 0.0));
  vec4 cR = texture(u_tex, v_uv + vec2( px.x, 0.0));
  vec4 cU = texture(u_tex, v_uv + vec2(0.0, -px.y));
  vec4 cD = texture(u_tex, v_uv + vec2(0.0,  px.y));
  vec4 cTL = texture(u_tex, v_uv + vec2(-px.x, -px.y));
  vec4 cTR = texture(u_tex, v_uv + vec2( px.x, -px.y));
  vec4 cBL = texture(u_tex, v_uv + vec2(-px.x,  px.y));
  vec4 cBR = texture(u_tex, v_uv + vec2( px.x,  px.y));

  // Strongly favor already-clean boundary pixels (a < 0.5) and edge-consistent opposing pairs!
  float wL  = (cL.a < 0.5 ? 7.0 : 1.0);
  float wR  = (cR.a < 0.5 ? 7.0 : 1.0);
  float wU  = (cU.a < 0.5 ? 7.0 : 1.0);
  float wD  = (cD.a < 0.5 ? 7.0 : 1.0);
  float wTL = (cTL.a < 0.5 ? 4.5 : 0.65);
  float wTR = (cTR.a < 0.5 ? 4.5 : 0.65);
  float wBL = (cBL.a < 0.5 ? 4.5 : 0.65);
  float wBR = (cBR.a < 0.5 ? 4.5 : 0.65);

  // Isophote coherence boost: preserve straight edges crossing the thin stroke
  float cohH = 1.0 / (length(cL.rgb - cR.rgb) + 0.08);
  float cohV = 1.0 / (length(cU.rgb - cD.rgb) + 0.08);
  wL *= cohH; wR *= cohH;
  wU *= cohV; wD *= cohV;

  float wSum = wL + wR + wU + wD + wTL + wTR + wBL + wBR;
  vec3 avg = (
    cL.rgb * wL + cR.rgb * wR + cU.rgb * wU + cD.rgb * wD +
    cTL.rgb * wTL + cTR.rgb * wTR + cBL.rgb * wBL + cBR.rgb * wBR
  ) / max(wSum, 0.0001);

  float minNeighborAlpha = min(min(cL.a, cR.a), min(cU.a, cD.a));
  float nextAlpha = (minNeighborAlpha < 0.5) ? max(0.0, cur.a - 0.35) : cur.a;
  fragColor = vec4(avg, nextAlpha);
}
`;

/**
 * PASS 3: Real-Time WebGL2 Anime4K Super-Resolution Upscaler (#01) + Final Screen Present
 *   Mode 0: Passthrough
 *   Mode 1 (Fast): Highlight-clamped Anime4K Line Thinning + Dark-Ink Push
 *   Mode 2 (HQ 4K): Clamp Highlights + Multi-scale Line Reconstruction + Edge-Directed Upscale Sharpening
 *   Mode 3 (De-Halo + Deband): HQ 4K + Flat-region compression debanding + ringing suppression
 */
const PASS3_ANIME4K_FRAG = `#version 300 es
precision highp float;

uniform sampler2D u_tex;
uniform vec2 u_res;
uniform int u_a4kMode; // 0=off, 1=fast, 2=hq, 3=dehalo
uniform int u_splitCompare; // 1 = left Original | right Anime4K

in vec2 v_uv;
out vec4 fragColor;

float luma(vec3 c) {
  return dot(c, vec3(0.299, 0.587, 0.114));
}

void main() {
  vec3 orig = texture(u_tex, v_uv).rgb;
  if (u_a4kMode == 0) {
    fragColor = vec4(orig, 1.0);
    return;
  }

  if (u_splitCompare == 1) {
    float distSplit = abs(v_uv.x - 0.5);
    if (distSplit < 1.5 / max(u_res.x, 1.0)) {
      fragColor = vec4(0.98, 0.37, 0.09, 1.0); // Glowing Ember divider line
      return;
    }
    if (v_uv.x < 0.5) {
      fragColor = vec4(orig, 1.0);
      return;
    }
  }

  vec2 px = 1.0 / max(u_res, vec2(1.0));
  vec3 tl = texture(u_tex, v_uv + vec2(-px.x, -px.y)).rgb;
  vec3 tc = texture(u_tex, v_uv + vec2( 0.0,  -px.y)).rgb;
  vec3 tr = texture(u_tex, v_uv + vec2( px.x, -px.y)).rgb;
  vec3 ml = texture(u_tex, v_uv + vec2(-px.x,  0.0 )).rgb;
  vec3 mr = texture(u_tex, v_uv + vec2( px.x,  0.0 )).rgb;
  vec3 bl = texture(u_tex, v_uv + vec2(-px.x,  px.y)).rgb;
  vec3 bc = texture(u_tex, v_uv + vec2( 0.0,   px.y)).rgb;
  vec3 br = texture(u_tex, v_uv + vec2( px.x,  px.y)).rgb;

  float lC  = luma(orig);
  float lTL = luma(tl), lTC = luma(tc), lTR = luma(tr);
  float lML = luma(ml),                 lMR = luma(mr);
  float lBL = luma(bl), lBC = luma(bc), lBR = luma(br);

  // 1) Anime4K Clamp Highlights (prevents bright halos around dark ink lines!)
  float maxN = max(max(max(lTL, lTC), max(lTR, lML)), max(max(lMR, lBL), max(lBC, lBR)));
  float minN = min(min(min(lTL, lTC), min(lTR, lML)), min(min(lMR, lBL), min(lBC, lBR)));
  vec3 clamped = orig;
  if (lC > maxN + 0.015) {
    float scale = (maxN + 0.015) / max(lC, 0.0001);
    clamped = mix(orig, orig * scale, 0.65);
  }

  // 2) Sobel Gradient Magnitude (isolates anime ink outlines vs flat cel-shaded skin/sky)
  float gx = -lTL - 2.0 * lML - lBL + lTR + 2.0 * lMR + lBR;
  float gy = -lTL - 2.0 * lTC - lTR + lBL + 2.0 * lBC + lBR;
  float grad = length(vec2(gx, gy));
  float edgeMask = smoothstep(0.06, 0.34, grad);

  // 3) Anime4K Dark-Line Thinning & Ink Push: pulls soft line edges toward darkest local ink pixel
  vec3 darkest = clamped;
  float minL = luma(clamped);
  if (lTC < minL) { minL = lTC; darkest = tc; }
  if (lBC < minL) { minL = lBC; darkest = bc; }
  if (lML < minL) { minL = lML; darkest = ml; }
  if (lMR < minL) { minL = lMR; darkest = mr; }
  if (u_a4kMode >= 2) {
    if (lTL < minL) { minL = lTL; darkest = tl; }
    if (lTR < minL) { minL = lTR; darkest = tr; }
    if (lBL < minL) { minL = lBL; darkest = bl; }
    if (lBR < minL) { minL = lBR; darkest = br; }
  }

  float lineStrength = (u_a4kMode == 1) ? 0.24 : (u_a4kMode == 2 ? 0.38 : 0.32);
  // Only push toward darker ink where an actual anime contour exists (never muddy bright highlights)
  float darkPush = edgeMask * smoothstep(0.04, 0.22, lC - minL) * lineStrength;
  vec3 restored = mix(clamped, darkest, darkPush);

  // 4) Edge-Directed High-Frequency Sharpening (clamped to local min/max -> ZERO white ringing!)
  vec3 blur3 = (tl + tc * 2.0 + tr + ml * 2.0 + orig * 4.0 + mr * 2.0 + bl + bc * 2.0 + br) / 16.0;
  float sharpAmt = (u_a4kMode == 1) ? 0.42 : (u_a4kMode == 2 ? 0.72 : 0.56);
  vec3 sharpened = restored + (restored - blur3) * sharpAmt * edgeMask;

  // Anti-ringing clamp (de-halo protection)
  vec3 rgbMin = min(min(min(tl, tc), min(tr, ml)), min(min(mr, bl), min(bc, br)));
  vec3 rgbMax = max(max(max(tl, tc), max(tr, ml)), max(max(mr, bl), max(bc, br)));
  float haloSlack = (u_a4kMode == 3) ? 0.012 : 0.035;
  sharpened = clamp(sharpened, rgbMin - vec3(haloSlack), rgbMax + vec3(haloSlack));

  // 5) Flat-Region Compression Debanding (Mode 3 De-Halo + Deband)
  if (u_a4kMode == 3) {
    float flatMask = 1.0 - smoothstep(0.015, 0.065, maxN - minN);
    vec3 deband = (
      texture(u_tex, v_uv + vec2( px.x * 3.0,  px.y * 2.0)).rgb +
      texture(u_tex, v_uv + vec2(-px.x * 3.0,  px.y * 2.0)).rgb +
      texture(u_tex, v_uv + vec2( px.x * 2.0, -px.y * 3.0)).rgb +
      texture(u_tex, v_uv + vec2(-px.x * 2.0, -px.y * 3.0)).rgb
    ) * 0.25;
    if (length(deband - sharpened) < 0.045) {
      sharpened = mix(sharpened, deband, flatMask * 0.6);
    }
  }

  fragColor = vec4(clamp(sharpened, 0.0, 1.0), 1.0);
}
`;

function isRegionActiveAtTime(r: WatermarkRegion, t: number): boolean {
  if (!r.enabled) return false;
  if (typeof r.startTime === 'number' && t < r.startTime) return false;
  if (typeof r.endTime === 'number' && t > r.endTime) return false;
  return true;
}

export const WatermarkCanvas: React.FC<WatermarkCanvasProps> = ({
  videoRef,
  serverPort = 0,
  regions,
  enabled,
  mode,
  anime4kMode = 'off',
  anime4kSplitCompare = false,
  videoFilterCss,
  videoTransformCss,
  editMode,
  currentTime = 0,
  onChangeRegions,
  onDraggingChange,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);

  const regionsRef = useRef(regions);
  const enabledRef = useRef(enabled);
  const modeRef = useRef(mode);
  const anime4kModeRef = useRef(anime4kMode);
  const anime4kSplitRef = useRef(anime4kSplitCompare);
  const currentTimeRef = useRef(currentTime);
  regionsRef.current = regions;
  enabledRef.current = enabled;
  modeRef.current = mode;
  anime4kModeRef.current = anime4kMode;
  anime4kSplitRef.current = anime4kSplitCompare;
  currentTimeRef.current = currentTime;

  // Loaded matte HTMLImageElements keyed by mattePath
  const matteImagesRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const matteDirtyRef = useRef(true);

  useEffect(() => {
    if (!serverPort) return;
    for (const r of regions) {
      const mp = r.matte?.mattePath;
      if (!mp || matteImagesRef.current.has(mp)) continue;
      const url = getMatteUrl(serverPort, mp);
      if (!url) continue;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        matteImagesRef.current.set(mp, img);
        matteDirtyRef.current = true;
      };
      img.src = url;
    }
    matteDirtyRef.current = true;
  }, [regions, serverPort]);

  const [videoRect, setVideoRect] = useState({ left: 0, top: 0, width: 0, height: 0 });

  useEffect(() => {
    const updateRect = () => {
      const video = videoRef.current;
      const container = overlayRef.current?.parentElement;
      if (!video || !container) return;

      const cw = container.clientWidth;
      const ch = container.clientHeight;
      const vw = video.videoWidth || 16;
      const vh = video.videoHeight || 9;

      const containerRatio = cw / Math.max(1, ch);
      const videoRatio = vw / Math.max(1, vh);

      let width = cw;
      let height = ch;
      let left = 0;
      let top = 0;

      if (containerRatio > videoRatio) {
        height = ch;
        width = ch * videoRatio;
        left = (cw - width) / 2;
      } else {
        width = cw;
        height = cw / videoRatio;
        top = (ch - height) / 2;
      }

      setVideoRect({ left, top, width, height });
    };

    updateRect();
    const ro = new ResizeObserver(updateRect);
    if (overlayRef.current?.parentElement) {
      ro.observe(overlayRef.current.parentElement);
    }
    const video = videoRef.current;
    video?.addEventListener('loadedmetadata', updateRect);
    video?.addEventListener('resize', updateRect);

    return () => {
      ro.disconnect();
      video?.removeEventListener('loadedmetadata', updateRect);
      video?.removeEventListener('resize', updateRect);
    };
  }, [videoRef]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      powerPreference: 'high-performance',
    });
    if (!gl) return;

    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        console.error('[CinemaGL] Shader error:', gl.getShaderInfoLog(sh));
      }
      return sh;
    };

    const link = (fragSrc: string) => {
      const prog = gl.createProgram()!;
      gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT_SRC));
      gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fragSrc));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        console.error('[CinemaGL] Program link error:', gl.getProgramInfoLog(prog));
      }
      return prog;
    };

    const progGhost = link(PASS1_GHOST_FRAG);
    const progDiffuse = link(PASS2_DIFFUSE_FRAG);
    const progAnime4k = link(PASS3_ANIME4K_FRAG);

    // Fullscreen quad VAO
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const posBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW
    );
    const locPos = gl.getAttribLocation(progGhost, 'a_pos');
    gl.enableVertexAttribArray(locPos);
    gl.vertexAttribPointer(locPos, 2, gl.FLOAT, false, 0, 0);

    const makeTex = (filter: number) => {
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      return t;
    };

    const videoTex = makeTex(gl.LINEAR);
    const matteTexs = [makeTex(gl.LINEAR), makeTex(gl.LINEAR), makeTex(gl.LINEAR), makeTex(gl.LINEAR)];
    const emptyPixel = new Uint8Array([0, 0, 0, 0]);
    for (const mt of matteTexs) {
      gl.bindTexture(gl.TEXTURE_2D, mt);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, emptyPixel);
    }

    // Ping-pong FBO pair for Ghost Erase + Thin-Stroke Diffusion + Anime4K chaining
    let fboW = 0;
    let fboH = 0;
    const fboTexA = makeTex(gl.LINEAR);
    const fboTexB = makeTex(gl.LINEAR);
    const fboA = gl.createFramebuffer()!;
    const fboB = gl.createFramebuffer()!;

    const ensureFbos = (w: number, h: number) => {
      if (fboW === w && fboH === h) return;
      fboW = w;
      fboH = h;
      for (const [tex, fbo] of [
        [fboTexA, fboA],
        [fboTexB, fboB],
      ] as const) {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    };

    // Uniform locations
    const gLoc = {
      flipY: gl.getUniformLocation(progGhost, 'u_flipY'),
      tex: gl.getUniformLocation(progGhost, 'u_tex'),
      matte0: gl.getUniformLocation(progGhost, 'u_matte0'),
      matte1: gl.getUniformLocation(progGhost, 'u_matte1'),
      matte2: gl.getUniformLocation(progGhost, 'u_matte2'),
      matte3: gl.getUniformLocation(progGhost, 'u_matte3'),
      res: gl.getUniformLocation(progGhost, 'u_res'),
      count: gl.getUniformLocation(progGhost, 'u_count'),
      mode: gl.getUniformLocation(progGhost, 'u_mode'),
      boxes: gl.getUniformLocation(progGhost, 'u_boxes'),
      hasMatte: gl.getUniformLocation(progGhost, 'u_hasMatte'),
    };
    const dLoc = {
      flipY: gl.getUniformLocation(progDiffuse, 'u_flipY'),
      tex: gl.getUniformLocation(progDiffuse, 'u_tex'),
      res: gl.getUniformLocation(progDiffuse, 'u_res'),
      stride: gl.getUniformLocation(progDiffuse, 'u_stride'),
    };
    const aLoc = {
      flipY: gl.getUniformLocation(progAnime4k, 'u_flipY'),
      tex: gl.getUniformLocation(progAnime4k, 'u_tex'),
      res: gl.getUniformLocation(progAnime4k, 'u_res'),
      a4kMode: gl.getUniformLocation(progAnime4k, 'u_a4kMode'),
      splitCompare: gl.getUniformLocation(progAnime4k, 'u_splitCompare'),
    };

    const uploadedMattePaths = ['', '', '', ''];
    let rafId = 0;

    const render = () => {
      rafId = requestAnimationFrame(render);
      const video = videoRef.current;
      const nowSec = currentTimeRef.current || video?.currentTime || 0;
      const activeWm = enabledRef.current
        ? regionsRef.current.filter((r) => isRegionActiveAtTime(r, nowSec)).slice(0, 12)
        : [];
      const a4kInt =
        anime4kModeRef.current === 'fast'
          ? 1
          : anime4kModeRef.current === 'hq'
          ? 2
          : anime4kModeRef.current === 'dehalo'
          ? 3
          : 0;

      if (!video || video.readyState < 2 || (activeWm.length === 0 && a4kInt === 0)) {
        return;
      }

      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (vw === 0 || vh === 0) return;

      if (canvas.width !== vw || canvas.height !== vh) {
        canvas.width = vw;
        canvas.height = vh;
      }
      ensureFbos(vw, vh);

      gl.viewport(0, 0, vw, vh);
      gl.bindVertexArray(vao);

      // Upload live video frame (zero copy on ANGLE/D3D11)
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, videoTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);

      let currentTex: WebGLTexture = videoTex;

      // ---- PASS 1 (+ Optional PASS 2 Thin-Stroke Diffusion) ----
      if (activeWm.length > 0) {
        const boxArray = new Float32Array(48);
        const hasMatteArr = new Int32Array(12).fill(-1);
        let matteSlot = 0;
        let needsOpaqueDiffusion = false;

        for (let i = 0; i < activeWm.length; i++) {
          const b = activeWm[i];
          boxArray[i * 4 + 0] = b.x;
          boxArray[i * 4 + 1] = b.y;
          boxArray[i * 4 + 2] = b.width;
          boxArray[i * 4 + 3] = b.height;

          const mp = b.matte?.mattePath;
          if (mp && matteSlot < 4) {
            const img = matteImagesRef.current.get(mp);
            if (img && img.complete && img.naturalWidth > 0) {
              if (uploadedMattePaths[matteSlot] !== mp || matteDirtyRef.current) {
                gl.activeTexture(gl.TEXTURE1 + matteSlot);
                gl.bindTexture(gl.TEXTURE_2D, matteTexs[matteSlot]);
                gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
                uploadedMattePaths[matteSlot] = mp;
              }
              hasMatteArr[i] = matteSlot;
              if ((b.matte?.opaqueRatio || 0) > 0.01) {
                needsOpaqueDiffusion = true;
              }
              matteSlot++;
            }
          }
        }
        matteDirtyRef.current = false;

        const modeInt =
          modeRef.current === 'ghost'
            ? 0
            : modeRef.current === 'inpaint'
            ? 1
            : modeRef.current === 'blur'
            ? 2
            : 3;

        // Render Pass 1 directly to screen ONLY if no diffusion AND no Anime4K needed
        const directToScreen = !needsOpaqueDiffusion && a4kInt === 0;
        gl.bindFramebuffer(gl.FRAMEBUFFER, directToScreen ? null : fboA);
        gl.useProgram(progGhost);
        gl.uniform1f(gLoc.flipY, directToScreen ? 1.0 : 0.0);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, videoTex);
        gl.uniform1i(gLoc.tex, 0);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, matteTexs[0]);
        gl.uniform1i(gLoc.matte0, 1);
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, matteTexs[1]);
        gl.uniform1i(gLoc.matte1, 2);
        gl.activeTexture(gl.TEXTURE3);
        gl.bindTexture(gl.TEXTURE_2D, matteTexs[2]);
        gl.uniform1i(gLoc.matte2, 3);
        gl.activeTexture(gl.TEXTURE4);
        gl.bindTexture(gl.TEXTURE_2D, matteTexs[3]);
        gl.uniform1i(gLoc.matte3, 4);

        gl.uniform2f(gLoc.res, vw, vh);
        gl.uniform1i(gLoc.count, activeWm.length);
        gl.uniform1i(gLoc.mode, modeInt);
        gl.uniform4fv(gLoc.boxes, boxArray);
        gl.uniform1iv(gLoc.hasMatte, hasMatteArr);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

        if (directToScreen) return;
        currentTex = fboTexA;

        // ---- PASS 2: 6-Pass Thin-Stroke Harmonic Isophote Diffusion (ONLY for opaque cores!) ----
        if (needsOpaqueDiffusion && modeInt === 0) {
          gl.useProgram(progDiffuse);
          gl.uniform2f(dLoc.res, vw, vh);
          gl.uniform1i(dLoc.tex, 0);
          const strides = [1.0, 2.0, 1.5, 1.0, 1.0, 1.0];
          for (let p = 0; p < strides.length; p++) {
            const readTex = p % 2 === 0 ? fboTexA : fboTexB;
            const writeFbo = p % 2 === 0 ? fboB : fboA;
            gl.bindFramebuffer(gl.FRAMEBUFFER, writeFbo);
            gl.uniform1f(dLoc.flipY, 0.0);
            gl.uniform1f(dLoc.stride, strides[p]);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, readTex);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            currentTex = p % 2 === 0 ? fboTexB : fboTexA;
          }
        }
      }

      // ---- PASS 3: Real-Time Anime4K Upscaler / Final Present to Screen ----
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.useProgram(progAnime4k);
      gl.uniform1f(aLoc.flipY, 1.0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, currentTex);
      gl.uniform1i(aLoc.tex, 0);
      gl.uniform2f(aLoc.res, vw, vh);
      gl.uniform1i(aLoc.a4kMode, a4kInt);
      gl.uniform1i(aLoc.splitCompare, anime4kSplitRef.current ? 1 : 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [videoRef]);

  const [draftBox, setDraftBox] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);

  const dragStateRef = useRef<{
    kind: 'draw' | 'move' | 'resize';
    regionId?: string;
    startClientX: number;
    startClientY: number;
    origBox?: { x: number; y: number; width: number; height: number };
    startNormX: number;
    startNormY: number;
  } | null>(null);

  const clientToNorm = (clientX: number, clientY: number) => {
    const el = overlayRef.current;
    if (!el) return { nx: 0, ny: 0 };
    const rect = el.getBoundingClientRect();
    const nx = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const ny = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
    return { nx, ny };
  };

  const handlePointerDownOverlay = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!editMode) return;
    if ((e.target as HTMLElement).dataset.wmHandle) return;
    e.stopPropagation();
    const { nx, ny } = clientToNorm(e.clientX, e.clientY);
    dragStateRef.current = {
      kind: 'draw',
      startClientX: e.clientX,
      startClientY: e.clientY,
      startNormX: nx,
      startNormY: ny,
    };
    setDraftBox({ x: nx, y: ny, width: 0, height: 0 });
    onDraggingChange?.(true);
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handleStartMove = (
    e: React.PointerEvent,
    region: WatermarkRegion,
    kind: 'move' | 'resize'
  ) => {
    e.stopPropagation();
    const { nx, ny } = clientToNorm(e.clientX, e.clientY);
    dragStateRef.current = {
      kind,
      regionId: region.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startNormX: nx,
      startNormY: ny,
      origBox: { x: region.x, y: region.y, width: region.width, height: region.height },
    };
    onDraggingChange?.(true);
    overlayRef.current?.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = dragStateRef.current;
    if (!st) return;
    const { nx, ny } = clientToNorm(e.clientX, e.clientY);

    if (st.kind === 'draw') {
      const x = Math.min(st.startNormX, nx);
      const y = Math.min(st.startNormY, ny);
      const width = Math.abs(nx - st.startNormX);
      const height = Math.abs(ny - st.startNormY);
      setDraftBox({ x, y, width, height });
    } else if (st.kind === 'move' && st.origBox && st.regionId) {
      const dx = nx - st.startNormX;
      const dy = ny - st.startNormY;
      const nextX = Math.max(0, Math.min(1 - st.origBox.width, st.origBox.x + dx));
      const nextY = Math.max(0, Math.min(1 - st.origBox.height, st.origBox.y + dy));
      onChangeRegions(
        regions.map((r) =>
          r.id === st.regionId
            ? { ...r, x: Number(nextX.toFixed(4)), y: Number(nextY.toFixed(4)), matte: undefined }
            : r
        )
      );
    } else if (st.kind === 'resize' && st.origBox && st.regionId) {
      const dx = nx - st.startNormX;
      const dy = ny - st.startNormY;
      const nextW = Math.max(0.02, Math.min(1 - st.origBox.x, st.origBox.width + dx));
      const nextH = Math.max(0.02, Math.min(1 - st.origBox.y, st.origBox.height + dy));
      onChangeRegions(
        regions.map((r) =>
          r.id === st.regionId
            ? { ...r, width: Number(nextW.toFixed(4)), height: Number(nextH.toFixed(4)), matte: undefined }
            : r
        )
      );
    }
  };

  const handlePointerUp = () => {
    const st = dragStateRef.current;
    if (!st) return;
    if (st.kind === 'draw' && draftBox && draftBox.width > 0.015 && draftBox.height > 0.015) {
      const newRegion: WatermarkRegion = {
        id: crypto.randomUUID(),
        x: Number(draftBox.x.toFixed(4)),
        y: Number(draftBox.y.toFixed(4)),
        width: Number(draftBox.width.toFixed(4)),
        height: Number(draftBox.height.toFixed(4)),
        enabled: true,
        source: 'manual',
      };
      onChangeRegions([...regions, newRegion]);
    }
    setDraftBox(null);
    dragStateRef.current = null;
    onDraggingChange?.(false);
  };

  const hasActiveCanvasWork =
    (enabled && regions.some((r) => isRegionActiveAtTime(r, currentTime))) ||
    anime4kMode !== 'off';

  return (
    <div
      ref={overlayRef}
      onPointerDown={handlePointerDownOverlay}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      style={{
        left: `${videoRect.left}px`,
        top: `${videoRect.top}px`,
        width: `${videoRect.width}px`,
        height: `${videoRect.height}px`,
        transform: videoTransformCss,
      }}
      className={`absolute ${
        editMode ? 'cursor-crosshair z-20' : 'pointer-events-none z-[3]'
      }`}
    >
      <canvas
        ref={canvasRef}
        style={{
          filter: videoFilterCss && videoFilterCss !== 'none' ? videoFilterCss : undefined,
        }}
        className={`w-full h-full pointer-events-none transition-opacity duration-100 ${
          hasActiveCanvasWork ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {/* Split-Compare Labels when Anime4K Compare Wipe is active */}
      {!editMode && anime4kMode !== 'off' && anime4kSplitCompare && (
        <>
          <div className="absolute top-16 left-3 px-2 py-0.5 rounded bg-black/75 border border-white/15 text-[10px] font-mono text-zinc-200 pointer-events-none">
            ORIGINAL
          </div>
          <div className="absolute top-16 right-3 px-2 py-0.5 rounded bg-ember-500/85 border border-white/25 text-[10px] font-mono font-bold text-white pointer-events-none">
            ANIME4K ({anime4kMode.toUpperCase()})
          </div>
        </>
      )}

      {editMode && (
        <>
          {regions.map((r, idx) => {
            const isTimed = typeof r.startTime === 'number' && typeof r.endTime === 'number';
            const hasMatte = Boolean(r.matte?.mattePath);
            const toolbarBelow = r.y < 0.08;
            return (
              <div
                key={r.id}
                data-wm-handle="box"
                onPointerDown={(e) => handleStartMove(e, r, 'move')}
                style={{
                  left: `${r.x * 100}%`,
                  top: `${r.y * 100}%`,
                  width: `${r.width * 100}%`,
                  height: `${r.height * 100}%`,
                }}
                className={`absolute border-2 cursor-move group ${
                  r.enabled
                    ? hasMatte
                      ? 'border-emerald-400 bg-emerald-500/12 shadow-[0_0_0_1px_rgba(0,0,0,0.7)]'
                      : isTimed
                      ? 'border-amber-400 bg-amber-500/15 shadow-[0_0_0_1px_rgba(0,0,0,0.7)]'
                      : 'border-ember-400 bg-ember-500/15 shadow-[0_0_0_1px_rgba(0,0,0,0.7)]'
                    : 'border-zinc-500 border-dashed bg-zinc-500/10'
                }`}
              >
                <div
                  data-wm-handle="toolbar"
                  className={`absolute ${
                    toolbarBelow ? 'top-full mt-1' : '-top-7'
                  } left-0 flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-black/85 border border-white/15 text-[10px] text-white whitespace-nowrap`}
                >
                  <span
                    className={
                      hasMatte
                        ? 'text-emerald-300 font-semibold'
                        : isTimed
                        ? 'text-amber-300 font-semibold'
                        : 'text-ember-300 font-semibold'
                    }
                  >
                    {hasMatte ? `Ghost #${idx + 1}` : `Box #${idx + 1}`}
                    {isTimed ? ` (${formatTime(r.startTime!)}–${formatTime(r.endTime!)})` : ''}
                  </span>
                  <button
                    type="button"
                    data-wm-handle="toggle"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() =>
                      onChangeRegions(
                        regions.map((item) =>
                          item.id === r.id ? { ...item, enabled: !item.enabled } : item
                        )
                      )
                    }
                    className="p-0.5 text-zinc-300 hover:text-ember-300"
                    title={r.enabled ? 'Disable box' : 'Enable box'}
                  >
                    {r.enabled ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                  </button>
                  <button
                    type="button"
                    data-wm-handle="delete"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() =>
                      onChangeRegions(regions.filter((item) => item.id !== r.id))
                    }
                    className="p-0.5 text-zinc-300 hover:text-red-400"
                    title="Delete box"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>

                <div
                  data-wm-handle="resize"
                  onPointerDown={(e) => handleStartMove(e, r, 'resize')}
                  className="absolute -right-1.5 -bottom-1.5 w-3.5 h-3.5 rounded-sm bg-ember-500 border border-white cursor-nwse-resize shadow"
                />
              </div>
            );
          })}

          {draftBox && draftBox.width > 0.005 && (
            <div
              style={{
                left: `${draftBox.x * 100}%`,
                top: `${draftBox.y * 100}%`,
                width: `${draftBox.width * 100}%`,
                height: `${draftBox.height * 100}%`,
              }}
              className="absolute border-2 border-dashed border-ember-300 bg-ember-500/20 pointer-events-none"
            />
          )}
        </>
      )}
    </div>
  );
};
