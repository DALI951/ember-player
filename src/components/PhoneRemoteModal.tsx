import React, { useEffect, useState } from 'react';
import { Smartphone, Wifi, WifiOff, Copy, Check, X, Tv, Radio } from 'lucide-react';
import { RemoteServerStatus } from '../types';

interface PhoneRemoteModalProps {
  onClose: () => void;
  onNotify?: (msg: string) => void;
}

export const PhoneRemoteModal: React.FC<PhoneRemoteModalProps> = ({ onClose, onNotify }) => {
  const [status, setStatus] = useState<RemoteServerStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const loadStatus = async () => {
    try {
      const st = await window.emberAPI.getPhoneRemoteStatus();
      setStatus(st);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadStatus();
    const id = window.setInterval(loadStatus, 3000);
    return () => window.clearInterval(id);
  }, []);

  const handleToggle = async () => {
    if (busy || !status) return;
    setBusy(true);
    try {
      const next = await window.emberAPI.setPhoneRemoteEnabled(!status.enabled);
      setStatus(next);
      onNotify?.(
        next.enabled
          ? `Phone Remote active on Wi-Fi (PIN ${next.pin})`
          : 'Phone Remote server stopped'
      );
    } finally {
      setBusy(false);
    }
  };

  const primaryUrl = status?.urls?.[0] || '';

  const handleCopy = async () => {
    if (!primaryUrl) return;
    try {
      await navigator.clipboard.writeText(primaryUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="cinema-glass-strong animate-modal-in w-full max-w-lg rounded-3xl overflow-hidden flex flex-col"
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-ember-500/20 border border-ember-500/35 flex items-center justify-center">
              <Smartphone className="w-4 h-4 text-ember-400" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold text-white">
                Phone Couch Remote &amp; Wi-Fi Stream
              </h2>
              <p className="text-[11px] text-zinc-400">
                Zero app install &mdash; scan from any phone on the same Wi-Fi
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="tactile p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5">
          {/* Enable Switch Card */}
          <div className="p-4 rounded-2xl bg-surface-850/90 border border-white/[0.08] flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              {status?.enabled ? (
                <Wifi className="w-5 h-5 text-emerald-400" />
              ) : (
                <WifiOff className="w-5 h-5 text-zinc-500" />
              )}
              <div>
                <div className="text-sm font-semibold text-white">
                  {status?.enabled ? 'LAN Companion Server Active' : 'LAN Server Off'}
                </div>
                <div className="text-[11px] text-zinc-400">
                  {status?.enabled
                    ? `${status.connectedClients} device${status.connectedClients === 1 ? '' : 's'} connected • Protected by PIN ${status.pin}`
                    : 'Turn on to control playback from bed or stream episodes to your phone'}
                </div>
              </div>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={handleToggle}
              className={`tactile px-4 py-2 rounded-xl text-xs font-semibold ${
                status?.enabled
                  ? 'bg-red-500/20 hover:bg-red-500/35 border border-red-500/40 text-red-200'
                  : 'cinema-btn-primary text-white'
              }`}
            >
              {status?.enabled ? 'Turn Off' : 'Enable Wi-Fi Remote'}
            </button>
          </div>

          {status?.enabled && primaryUrl && (
            <div className="grid grid-cols-1 sm:grid-cols-[172px_1fr] gap-5 items-center">
              {/* Scannable Inline SVG QR Code */}
              <div className="p-3 rounded-2xl bg-white shadow-xl mx-auto w-[172px] h-[172px] flex items-center justify-center">
                {status.qrSvg && (
                  <div
                    className="w-full h-full"
                    dangerouslySetInnerHTML={{ __html: status.qrSvg }}
                  />
                )}
              </div>

              <div className="space-y-3 min-w-0">
                <div>
                  <div className="text-[10.5px] font-semibold uppercase tracking-wider text-zinc-400 mb-1">
                    1. Scan QR with Phone Camera
                  </div>
                  <p className="text-xs text-zinc-300 leading-relaxed">
                    Opens the dark mobile companion web app directly in Safari or Chrome on your
                    local Wi-Fi (never leaves your network).
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <div className="flex-1 px-3 py-2 rounded-xl bg-surface-950 border border-white/10 font-mono text-[11px] text-ember-300 truncate">
                    {primaryUrl}
                  </div>
                  <button
                    type="button"
                    onClick={handleCopy}
                    className="tactile p-2 rounded-xl bg-surface-850 hover:bg-surface-800 border border-white/10 text-zinc-200"
                    title="Copy URL"
                  >
                    {copied ? (
                      <Check className="w-4 h-4 text-emerald-400" />
                    ) : (
                      <Copy className="w-4 h-4" />
                    )}
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <div className="p-2.5 rounded-xl bg-white/[0.04] border border-white/[0.06] flex items-center gap-2 text-zinc-300">
                    <Radio className="w-3.5 h-3.5 text-ember-400 shrink-0" />
                    <span>Couch Remote</span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-white/[0.04] border border-white/[0.06] flex items-center gap-2 text-zinc-300">
                    <Tv className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                    <span>Stream to Phone</span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
