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
    let workerBlobUrl: string | null = null;

    const boot = async () => {
      try {
        const subUrl = getAssSubtitleUrl(serverPort, {
          videoFilePath,
          trackIndex,
          externalSubPath,
        });

        // Fetch embedded MKV font attachments (.ttf / .otf / .woff) + HTTP JASSUB asset manifest on file://
        let fonts: string[] = [];
        let fileModeOpts: {
          workerUrl?: string;
          wasmUrl?: string;
          modernWasmUrl?: string;
          wasmWorkerUrl?: string;
          modernWasmWorkerUrl?: string;
          availableFonts?: Record<string, string>;
        } = {};

        const tasks: Array<Promise<void>> = [];
        if (videoFilePath && /\.mkv$/i.test(videoFilePath)) {
          tasks.push(
            fetch(getMkvFontsUrl(serverPort, videoFilePath))
              .then((r) => (r.ok ? r.json() : null))
              .then((json) => {
                if (Array.isArray(json?.fonts)) fonts = json.fonts;
              })
              .catch(() => {})
          );
        }

        if (window.location.protocol === 'file:') {
          tasks.push(
            fetch(`http://127.0.0.1:${serverPort}/jassub-assets`)
              .then((r) => (r.ok ? r.json() : null))
              .then((manifest) => {
                if (manifest?.workerUrl) {
                  workerBlobUrl = URL.createObjectURL(
                    new Blob([`import ${JSON.stringify(manifest.workerUrl)};`], {
                      type: 'text/javascript',
                    })
                  );
                  fileModeOpts = {
                    workerUrl: workerBlobUrl,
                    modernWasmUrl: manifest.modernWasmUrl,
                    wasmUrl: manifest.wasmUrl,
                    modernWasmWorkerUrl: manifest.modernWasmWorkerUrl,
                    wasmWorkerUrl: manifest.wasmWorkerUrl,
                    availableFonts: manifest.defaultFontUrl
                      ? { 'liberation sans': manifest.defaultFontUrl }
                      : undefined,
                  };
                }
              })
              .catch(() => {})
          );
        }

        await Promise.all(tasks);
        if (cancelled) return;

        // Fresh canvas element ensures OffscreenCanvas transferControlToOffscreen never collides
        const subCanvas = document.createElement('canvas');
        subCanvas.className = 'pointer-events-none';
        subCanvas.style.position = 'absolute';
        subCanvas.style.pointerEvents = 'none';
        canvas.replaceWith(subCanvas);
        canvasRef.current = subCanvas;

        const inst = new JASSUB({
          video,
          canvas: subCanvas,
          subUrl,
          fonts,
          ...fileModeOpts,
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
      if (workerBlobUrl) {
        URL.revokeObjectURL(workerBlobUrl);
        workerBlobUrl = null;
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
