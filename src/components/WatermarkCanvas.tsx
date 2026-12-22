import React, { useEffect, useRef, useState } from 'react';
import { Trash2, Eye, EyeOff } from 'lucide-react';
import { WatermarkMode, WatermarkRegion } from '../types';

interface WatermarkCanvasProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  regions: WatermarkRegion[];
  enabled: boolean;
  mode: WatermarkMode;
  editMode: boolean;
  onChangeRegions: (next: WatermarkRegion[]) => void;
}

const VERT_SRC = `
  attribute vec2 a_pos;
  attribute vec2 a_uv;
  varying vec2 v_uv;
  void main() {
    v_uv = a_uv;
    gl_Position = vec4(a_pos, 0.0, 1.0);
  }
`;

// Real-time 60fps Crisp Watermark Removal Shader
// Mode 0 = Smart Inpaint (Directional Edge-Preserving Inpainting + Exemplar High-Frequency Texture Transfer)
//          Eliminates the "blurry smudge" look by continuing strong horizontal/vertical lines across the box
//          and restoring authentic local grain/texture from the cleanest adjacent background patch!
// Mode 1 = Soft Blur (multi-ring Gaussian blur)
// Mode 2 = Edge Patch (seamless nearby background clone)
const FRAG_SRC = `
  precision highp float;
  uniform sampler2D u_tex;
  uniform vec2 u_res;
  uniform int u_count;
  uniform int u_mode;
  uniform vec4 u_boxes[6];
  varying vec2 v_uv;

  vec4 sampleClamped(vec2 uv) {
    return texture2D(u_tex, clamp(uv, vec2(0.002), vec2(0.998)));
  }

  float luma(vec4 c) {
    return dot(c.rgb, vec3(0.299, 0.587, 0.114));
  }

  // Samples local high-frequency texture detail (pixel - local 5-tap mean) from clean nearby background
  vec3 sampleHighFreqDetail(vec2 refUv, vec2 px) {
    vec3 center = sampleClamped(refUv).rgb;
    vec3 mean = (
      sampleClamped(refUv + vec2(px.x * 2.0, 0.0)).rgb +
      sampleClamped(refUv - vec2(px.x * 2.0, 0.0)).rgb +
      sampleClamped(refUv + vec2(0.0, px.y * 2.0)).rgb +
      sampleClamped(refUv - vec2(0.0, px.y * 2.0)).rgb +
      center
    ) * 0.2;
    return center - mean;
  }

  vec4 smartCrispInpaint(vec2 uv, vec4 box) {
    float x0 = box.x;
    float y0 = box.y;
    float x1 = box.x + box.z;
    float y1 = box.y + box.w;
    vec2 px = 1.0 / max(u_res, vec2(1.0));
    float padX = px.x * 2.0;
    float padY = px.y * 2.0;

    float tx = clamp((uv.x - x0) / max(box.z, 0.0001), 0.0, 1.0);
    float ty = clamp((uv.y - y0) / max(box.w, 0.0001), 0.0, 1.0);

    // Clean border samples just outside the box
    vec4 leftC  = sampleClamped(vec2(x0 - padX, uv.y));
    vec4 rightC = sampleClamped(vec2(x1 + padX, uv.y));
    vec4 topC   = sampleClamped(vec2(uv.x, y0 - padY));
    vec4 botC   = sampleClamped(vec2(uv.x, y1 + padY));

    // Measure color continuity across horizontal vs vertical spans
    // If left & right match closely, a horizontal background band passes through -> favor horizontal fill!
    float horizDiff = length(leftC.rgb - rightC.rgb);
    float vertDiff  = length(topC.rgb - botC.rgb);

    // Directional edge-preserving fills
    vec4 horizFill = mix(leftC, rightC, smoothstep(0.0, 1.0, tx));
    vec4 vertFill  = mix(topC, botC, smoothstep(0.0, 1.0, ty));

    // Weight by both inverse-distance to nearest edge AND structural color continuity
    float wH = (1.0 / (horizDiff + 0.04)) * (1.0 / (min(tx, 1.0 - tx) + 0.12));
    float wV = (1.0 / (vertDiff  + 0.04)) * (1.0 / (min(ty, 1.0 - ty) + 0.12));

    // For corner-anchored boxes (e.g. near screen edges), down-weight any border that hits the screen rim
    if (x0 < 0.015) wH *= 0.65;
    if (x1 > 0.985) wH *= 0.65;
    if (y0 < 0.015) wV *= 0.65;
    if (y1 > 0.985) wV *= 0.65;

    vec3 baseCol = (horizFill.rgb * wH + vertFill.rgb * wV) / max(wH + wV, 0.0001);

    // Exemplar texture synthesis: steal crisp high-frequency grain/detail from the cleanest neighboring patch
    // Shift inward toward the center of the screen (away from corner edge) to guarantee clean background
    float shiftDirY = (y0 < 0.5) ? 1.0 : -1.0;
    float shiftDirX = (x0 < 0.5) ? 1.0 : -1.0;
    vec2 patchUvY = vec2(uv.x, uv.y + shiftDirY * (box.w + padY * 2.0));
    vec2 patchUvX = vec2(uv.x + shiftDirX * (box.z + padX * 2.0), uv.y);

    vec3 detailY = sampleHighFreqDetail(patchUvY, px);
    vec3 detailX = sampleHighFreqDetail(patchUvX, px);

    // Pick whichever reference patch is closer in color to the structural fill
    float dY = length(sampleClamped(patchUvY).rgb - baseCol);
    float dX = length(sampleClamped(patchUvX).rgb - baseCol);
    vec3 chosenDetail = (dY <= dX) ? detailY : detailX;

    // Combine structural continuation with crisp high-frequency texture detail
    vec3 finalRgb = clamp(baseCol + chosenDetail * 0.85, 0.0, 1.0);

    // Smooth feathering along the exact outer 10% rim so no rectangular seam is visible
    float edgeDist = min(min(tx, 1.0 - tx), min(ty, 1.0 - ty));
    float alpha = smoothstep(0.0, 0.10, edgeDist);
    vec4 orig = sampleClamped(uv);
    return vec4(mix(orig.rgb, finalRgb, alpha), 1.0);
  }

  vec4 blurBox(vec2 uv, vec4 box) {
    vec2 px = 1.0 / max(u_res, vec2(1.0));
    vec4 acc = vec4(0.0);
    float total = 0.0;
    for (int dx = -3; dx <= 3; dx++) {
      for (int dy = -3; dy <= 3; dy++) {
        vec2 off = vec2(float(dx), float(dy)) * px * 4.0;
        float w = exp(-float(dx * dx + dy * dy) / 8.0);
        acc += sampleClamped(uv + off) * w;
        total += w;
      }
    }
    vec4 blurred = acc / total;
    float tx = clamp((uv.x - box.x) / max(box.z, 0.0001), 0.0, 1.0);
    float ty = clamp((uv.y - box.y) / max(box.w, 0.0001), 0.0, 1.0);
    float edgeDist = min(min(tx, 1.0 - tx), min(ty, 1.0 - ty));
    float alpha = smoothstep(0.0, 0.15, edgeDist);
    return mix(sampleClamped(uv), blurred, alpha);
  }

  vec4 patchBox(vec2 uv, vec4 box) {
    float shiftY = (box.y < 0.5) ? (box.w + 0.015) : -(box.w + 0.015);
    vec4 patched = sampleClamped(vec2(uv.x, uv.y + shiftY));
    float tx = clamp((uv.x - box.x) / max(box.z, 0.0001), 0.0, 1.0);
    float ty = clamp((uv.y - box.y) / max(box.w, 0.0001), 0.0, 1.0);
    float edgeDist = min(min(tx, 1.0 - tx), min(ty, 1.0 - ty));
    float alpha = smoothstep(0.0, 0.18, edgeDist);
    return mix(sampleClamped(uv), patched, alpha);
  }

  void main() {
    vec4 color = texture2D(u_tex, v_uv);
    for (int i = 0; i < 6; i++) {
      if (i >= u_count) break;
      vec4 b = u_boxes[i];
      if (v_uv.x >= b.x && v_uv.x <= b.x + b.z && v_uv.y >= b.y && v_uv.y <= b.y + b.w) {
        if (u_mode == 0) {
          color = smartCrispInpaint(v_uv, b);
        } else if (u_mode == 1) {
          color = blurBox(v_uv, b);
        } else {
          color = patchBox(v_uv, b);
        }
      }
    }
    gl_FragColor = color;
  }
`;

export const WatermarkCanvas: React.FC<WatermarkCanvasProps> = ({
  videoRef,
  regions,
  enabled,
  mode,
  editMode,
  onChangeRegions,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);

  const regionsRef = useRef(regions);
  const enabledRef = useRef(enabled);
  const modeRef = useRef(mode);
  regionsRef.current = regions;
  enabledRef.current = enabled;
  modeRef.current = mode;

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
    const gl = canvas.getContext('webgl', { alpha: false, antialias: false });
    if (!gl) return;

    const compile = (type: number, src: string) => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      return sh;
    };

    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT_SRC));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG_SRC));
    gl.linkProgram(prog);
    gl.useProgram(prog);

    const posBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW
    );
    const aPos = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    const uvBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([0, 1, 1, 1, 0, 0, 1, 0]),
      gl.STATIC_DRAW
    );
    const aUv = gl.getAttribLocation(prog, 'a_uv');
    gl.enableVertexAttribArray(aUv);
    gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 0, 0);

    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    const uRes = gl.getUniformLocation(prog, 'u_res');
    const uCount = gl.getUniformLocation(prog, 'u_count');
    const uMode = gl.getUniformLocation(prog, 'u_mode');
    const uBoxes = gl.getUniformLocation(prog, 'u_boxes');

    let rafId = 0;

    const render = () => {
      rafId = requestAnimationFrame(render);
      const video = videoRef.current;
      const active = enabledRef.current
        ? regionsRef.current.filter((r) => r.enabled).slice(0, 6)
        : [];

      if (!video || video.readyState < 2 || active.length === 0) {
        return;
      }

      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (vw === 0 || vh === 0) return;

      if (canvas.width !== vw || canvas.height !== vh) {
        canvas.width = vw;
        canvas.height = vh;
        gl.viewport(0, 0, vw, vh);
      }

      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);

      gl.uniform2f(uRes, vw, vh);
      gl.uniform1i(uCount, active.length);
      const modeInt = modeRef.current === 'inpaint' ? 0 : modeRef.current === 'blur' ? 1 : 2;
      gl.uniform1i(uMode, modeInt);

      const boxArray = new Float32Array(24);
      active.forEach((b, i) => {
        boxArray[i * 4 + 0] = b.x;
        boxArray[i * 4 + 1] = b.y;
        boxArray[i * 4 + 2] = b.width;
        boxArray[i * 4 + 3] = b.height;
      });
      gl.uniform4fv(uBoxes, boxArray);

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
            ? { ...r, x: Number(nextX.toFixed(4)), y: Number(nextY.toFixed(4)) }
            : r
        )
      );
    } else if (st.kind === 'resize' && st.origBox && st.regionId) {
      const dx = nx - st.startNormX;
      const dy = ny - st.startNormY;
      const nextW = Math.max(0.025, Math.min(1 - st.origBox.x, st.origBox.width + dx));
      const nextH = Math.max(0.025, Math.min(1 - st.origBox.y, st.origBox.height + dy));
      onChangeRegions(
        regions.map((r) =>
          r.id === st.regionId
            ? { ...r, width: Number(nextW.toFixed(4)), height: Number(nextH.toFixed(4)) }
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
  };

  const hasActiveRegions = enabled && regions.some((r) => r.enabled);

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
      }}
      className={`absolute ${
        editMode ? 'cursor-crosshair z-20' : 'pointer-events-none z-10'
      }`}
    >
      <canvas
        ref={canvasRef}
        className={`w-full h-full pointer-events-none transition-opacity duration-100 ${
          hasActiveRegions ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {editMode && (
        <>
          <div className="absolute top-3 left-1/2 -translate-x-1/2 px-3.5 py-1.5 rounded-full bg-black/80 border border-ember-500/60 text-xs text-ember-200 pointer-events-none shadow-lg">
            Drag to draw a watermark box, or move/resize existing boxes
          </div>

          {regions.map((r, idx) => (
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
                  ? 'border-ember-400 bg-ember-500/15 shadow-[0_0_0_1px_rgba(0,0,0,0.7)]'
                  : 'border-zinc-500 border-dashed bg-zinc-500/10'
              }`}
            >
              <div
                data-wm-handle="toolbar"
                className="absolute -top-7 left-0 flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-black/85 border border-white/15 text-[10px] text-white whitespace-nowrap"
              >
                <span className="text-ember-300 font-semibold">
                  {r.source === 'ai' ? `AI #${idx + 1}` : `Box #${idx + 1}`}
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
          ))}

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
