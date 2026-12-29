import React, { useEffect, useRef } from 'react';
import JASSUB from 'jassub';
import { getAssSubtitleUrl, getMkvFontsUrl } from '../utils/format';

interface AssSubtitleLayerProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  serverPort: number;
  videoFilePath: string;
  trackIndex?: number;
  externalSubPath?: string | null;
  timeOffsetSeconds: number;
  enabled: boolean;
  onStatusChange?: (active: boolean, fontCount: number) => void;
  onFallbackToVtt?: () => void;
}

/**
 * True Native .ASS / .SSA Typesetting Renderer (#02) powered by WebAssembly `libass` (JASSUB).
 * Renders exact fansub fonts (auto-extracted from MKV attachments + local Windows fonts),
 * perspective street signs, karaoke OP/ED lyrics, and complex layered dialogue.
 */
export const AssSubtitleLayer: React.FC<AssSubtitleLayerProps> = ({
  videoRef,
  serverPort,
  videoFilePath,
  trackIndex,
  externalSubPath,
  timeOffsetSeconds,
  enabled,
  onStatusChange,
  onFallbackToVtt,
}) => {
  const instanceRef = useRef<JASSUB | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Sync live timing delay (Z / X) or stream offset without recreating WASM worker!
  useEffect(() => {
    if (instanceRef.current) {
      instanceRef.current.timeOffset = timeOffsetSeconds;
    }
  }, [timeOffsetSeconds]);

  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!enabled || !video || !canvas || !serverPort) {
      onStatusChange?.(false, 0);
      return;
    }

    let cancelled = false;
    let localInstance: JASSUB | null = null;

    const boot = async () => {
      try {
        const subUrl = getAssSubtitleUrl(serverPort, {
          videoFilePath,
          trackIndex,
          externalSubPath,
        });

        // Fetch embedded MKV font attachments (.ttf / .otf / .woff) in parallel
        let fonts: string[] = [];
        if (videoFilePath && /\.mkv$/i.test(videoFilePath)) {
          try {
            const resp = await fetch(getMkvFontsUrl(serverPort, videoFilePath));
            if (resp.ok) {
              const json = await resp.json();
              if (Array.isArray(json?.fonts)) fonts = json.fonts;
            }
          } catch {
            // proceed with Windows local fonts + fallback Liberation Sans
          }
        }
        if (cancelled) return;

        // Fresh canvas element ensures OffscreenCanvas transferControlToOffscreen never collides
        const subCanvas = document.createElement('canvas');
        subCanvas.className = 'w-full h-full pointer-events-none';
        subCanvas.style.position = 'absolute';
        subCanvas.style.inset = '0';
        subCanvas.style.width = '100%';
        subCanvas.style.height = '100%';
        canvas.replaceWith(subCanvas);
        canvasRef.current = subCanvas;

        const inst = new JASSUB({
          video,
          canvas: subCanvas,
          subUrl,
          fonts,
          timeOffset: timeOffsetSeconds,
          prescaleFactor: 1.0,
          prescaleHeightLimit: 1080,
          maxRenderHeight: 2160,
          queryFonts: 'local',
        });
        localInstance = inst;
        instanceRef.current = inst;

        await inst.ready;
        if (cancelled) {
          inst.destroy().catch(() => {});
          return;
        }
        inst.resize(true).catch(() => {});
        onStatusChange?.(true, fonts.length);
      } catch (err) {
        console.warn('[AssSubtitleLayer] Native libass init failed, falling back to VTT:', err);
        if (!cancelled) {
          onStatusChange?.(false, 0);
          onFallbackToVtt?.();
        }
      }
    };

    boot();

    return () => {
      cancelled = true;
      const toDestroy = localInstance || instanceRef.current;
      if (instanceRef.current === toDestroy) {
        instanceRef.current = null;
      }
      if (toDestroy) {
        toDestroy.destroy().catch(() => {});
      }
      onStatusChange?.(false, 0);
    };
  }, [videoRef, serverPort, videoFilePath, trackIndex, externalSubPath, enabled]);

  if (!enabled) return null;

  return (
    <div className="absolute inset-0 z-[5] pointer-events-none overflow-hidden">
      <canvas ref={canvasRef} className="w-full h-full pointer-events-none" />
    </div>
  );
};
