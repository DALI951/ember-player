/**
 * Phone Couch Remote & Wi-Fi Companion Stream Server (#14)
 *
 * - Runs an optional LAN HTTP companion server (off by default, protected by 4-digit PIN)
 * - Generates a real scannable QR Code SVG (pure zero-dependency ISO-18004 QR encoder)
 * - Serves a dark obsidian Mobile Web App at `/` with:
 *     1. Couch Remote (Play/Pause, Seek, Skip OP/ED, Volume, Next/Prev, Fullscreen, Sleep)
 *     2. Stream to Phone (browse local library & watch any episode directly on phone/tablet!)
 */

import http from 'http';
import os from 'os';
import { LibraryStore } from './store';
import { RemoteServerStatus } from './types';

/* ============================================================================
   Zero-Dependency Minimal QR Code Generator (Byte Mode, Version 1..6, ECC L)
   Produces a real, crisp, phone-camera-scannable SVG for any LAN URL <= 106 chars.
   ============================================================================ */
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly: Uint8Array = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ res[0];
    res.copyWithin(0, 1);
    res[ecCount - 1] = 0;
    for (let j = 0; j < ecCount; j++) {
      res[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return res;
}

// Single-block ECC-L table for Versions 1..5 (covers up to 106 UTF-8 bytes)
const QR_VERSIONS = [
  { ver: 1, size: 21, dataCw: 19, ecCw: 7, align: [] as number[] },
  { ver: 2, size: 25, dataCw: 34, ecCw: 10, align: [6, 18] },
  { ver: 3, size: 29, dataCw: 55, ecCw: 15, align: [6, 22] },
  { ver: 4, size: 33, dataCw: 80, ecCw: 20, align: [6, 26] },
  { ver: 5, size: 37, dataCw: 108, ecCw: 26, align: [6, 30] },
];

export function generateQrCodeSvg(text: string): string {
  const bytes = Buffer.from(text, 'utf8');
  const spec = QR_VERSIONS.find((v) => bytes.length + 2 <= v.dataCw) || QR_VERSIONS[QR_VERSIONS.length - 1];
  const size = spec.size;

  // Encode byte-mode bit stream
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  pushBits(0b0100, 4); // Byte mode
  pushBits(Math.min(bytes.length, spec.dataCw - 2), 8);
  for (let i = 0; i < Math.min(bytes.length, spec.dataCw - 2); i++) {
    pushBits(bytes[i], 8);
  }
  pushBits(0, Math.min(4, spec.dataCw * 8 - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const data = new Uint8Array(spec.dataCw);
  for (let i = 0; i < bits.length / 8; i++) {
    let b = 0;
    for (let k = 0; k < 8; k++) b = (b << 1) | bits[i * 8 + k];
    data[i] = b;
  }
  const padBytes = [0xec, 0x11];
  for (let i = bits.length / 8, p = 0; i < spec.dataCw; i++, p ^= 1) {
    data[i] = padBytes[p];
  }

  const ec = rsRemainder(data, spec.ecCw);
  const codewords = new Uint8Array(data.length + ec.length);
  codewords.set(data, 0);
  codewords.set(ec, data.length);

  // Build matrix (0 = white, 1 = black, -1 = unset)
  const mat = new Int8Array(size * size).fill(-1);
  const isFunc = new Uint8Array(size * size);
  const setFunc = (x: number, y: number, v: number) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    mat[y * size + x] = v;
    isFunc[y * size + x] = 1;
  };

  // Finder patterns + separators
  const drawFinder = (ox: number, oy: number) => {
    for (let dy = -1; dy <= 7; dy++) {
      for (let dx = -1; dx <= 7; dx++) {
        const x = ox + dx;
        const y = oy + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const inBorder = dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6;
        const dark =
          inBorder &&
          (dx === 0 || dx === 6 || dy === 0 || dy === 6 || (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4));
        setFunc(x, y, dark ? 1 : 0);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(size - 7, 0);
  drawFinder(0, size - 7);

  // Alignment pattern (Version >= 2)
  if (spec.align.length === 2) {
    const c = spec.align[1];
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const dark = Math.max(Math.abs(dx), Math.abs(dy)) !== 1;
        setFunc(c + dx, c + dy, dark ? 1 : 0);
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setFunc(i, 6, i % 2 === 0 ? 1 : 0);
    setFunc(6, i, i % 2 === 0 ? 1 : 0);
  }
  // Dark module & reserve format info
  setFunc(8, size - 8, 1);
  for (let i = 0; i < 9; i++) {
    if (!isFunc[8 * size + i]) setFunc(i, 8, 0);
    if (!isFunc[i * size + 8]) setFunc(8, i, 0);
  }
  for (let i = 0; i < 8; i++) {
    setFunc(size - 1 - i, 8, 0);
    setFunc(8, size - 1 - i, 0);
  }

  // Place data bits in zigzag columns with Mask 0: (x + y) % 2 === 0
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((size - 1 - right) >> 1) % 2 === 0;
    for (let step = 0; step < size; step++) {
      const y = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const x = right - dx;
        if (isFunc[y * size + x]) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          bit = (codewords[bitIdx >> 3] >>> (7 - (bitIdx & 7))) & 1;
          bitIdx++;
        }
        const masked = (x + y) % 2 === 0 ? bit ^ 1 : bit;
        mat[y * size + x] = masked;
      }
    }
  }

  // Format bits for ECC Level L (01) + Mask 0 (000) -> BCH(15,5) ^ 0x5412 = 0x77C4
  const fmtBits = 0x77c4;
  for (let i = 0; i <= 5; i++) mat[8 * size + i] = (fmtBits >>> (14 - i)) & 1;
  mat[8 * size + 7] = (fmtBits >>> 8) & 1;
  mat[8 * size + 8] = (fmtBits >>> 7) & 1;
  mat[7 * size + 8] = (fmtBits >>> 6) & 1;
  for (let i = 9; i < 15; i++) mat[(14 - i) * size + 8] = (fmtBits >>> (14 - i)) & 1;
  for (let i = 0; i < 8; i++) mat[8 * size + (size - 1 - i)] = (fmtBits >>> i) & 1;
  for (let i = 0; i < 7; i++) mat[(size - 7 + i) * size + 8] = (fmtBits >>> (14 - i)) & 1;

  // Render crisp SVG with 3-module quiet zone
  const quiet = 3;
  const vb = size + quiet * 2;
  const rects: string[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (mat[y * size + x] === 1) {
        rects.push(`<rect x="${x + quiet}" y="${y + quiet}" width="1" height="1"/>`);
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vb} ${vb}" shape-rendering="crispEdges"><rect width="${vb}" height="${vb}" fill="#ffffff" rx="2"/><g fill="#09080a">${rects.join('')}</g></svg>`;
}

function getLanIpv4Addresses(): string[] {
  const ifaces = os.networkInterfaces();
  const out: string[] = [];
  for (const entries of Object.values(ifaces)) {
    for (const e of entries || []) {
      if (e.family === 'IPv4' && !e.internal && !e.address.startsWith('169.254.')) {
        out.push(e.address);
      }
    }
  }
  return out;
}

export interface RemoteServerDeps {
  store: LibraryStore;
  getMediaPort: () => number;
  getLiveState: () => { view: any; playback?: any };
  executePlayerAction: (
    action: string,
    payload: Record<string, unknown>
  ) => Promise<{ ok: boolean; message?: string; error?: string }>;
}

export class PhoneRemoteServer {
  private server: http.Server | null = null;
  private port = 0;
  private pin = '';
  private activeClientIps = new Map<string, number>();

  constructor(private deps: RemoteServerDeps) {
    this.pin = String(Math.floor(1000 + Math.random() * 9000));
  }

  public isRunning(): boolean {
    return this.server !== null && this.port > 0;
  }

  public getStatus(): RemoteServerStatus {
    const ips = getLanIpv4Addresses();
    const urls =
      this.port > 0
        ? (ips.length > 0 ? ips : ['127.0.0.1']).map(
            (ip) => `http://${ip}:${this.port}/?pin=${this.pin}`
          )
        : [];
    const now = Date.now();
    for (const [ip, ts] of this.activeClientIps.entries()) {
      if (now - ts > 60000) this.activeClientIps.delete(ip);
    }
    return {
      enabled: this.isRunning(),
      port: this.port,
      pin: this.pin,
      urls,
      qrSvg: urls[0] ? generateQrCodeSvg(urls[0]) : undefined,
      connectedClients: this.activeClientIps.size,
    };
  }

  public start(): Promise<RemoteServerStatus> {
    if (this.server) return Promise.resolve(this.getStatus());
    this.pin = String(Math.floor(1000 + Math.random() * 9000));
    return new Promise((resolve, reject) => {
      const srv = http.createServer((req, res) => this.handleRequest(req, res));
      srv.on('error', reject);
      srv.listen(0, '0.0.0.0', () => {
        const addr = srv.address();
        if (addr && typeof addr === 'object') {
          this.server = srv;
          this.port = addr.port;
          resolve(this.getStatus());
        } else {
          reject(new Error('Could not start Phone Remote server'));
        }
      });
    });
  }

  public stop(): void {
    if (this.server) {
      try {
        this.server.close();
      } catch {
        // ignore
      }
      this.server = null;
      this.port = 0;
      this.activeClientIps.clear();
    }
  }

  private checkPin(req: http.IncomingMessage, urlObj: URL): boolean {
    const supplied =
      urlObj.searchParams.get('pin') || String(req.headers['x-ember-pin'] || '');
    return supplied === this.pin;
  }

  private proxyToMediaServer(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    targetPathAndQuery: string
  ): void {
    const mediaPort = this.deps.getMediaPort();
    if (!mediaPort) {
      res.writeHead(503);
      res.end('Media server unavailable');
      return;
    }
    const proxyReq = http.request(
      {
        hostname: '127.0.0.1',
        port: mediaPort,
        path: targetPathAndQuery,
        method: req.method || 'GET',
        headers: {
          ...(req.headers.range ? { range: req.headers.range } : {}),
        },
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode || 200, proxyRes.headers);
        proxyRes.pipe(res);
      }
    );
    proxyReq.on('error', () => {
      if (!res.writableEnded) {
        res.writeHead(502);
        res.end();
      }
    });
    req.on('close', () => proxyReq.destroy());
    proxyReq.end();
  }

  private handleRequest(req: http.IncomingMessage, res: http.ServerResponse): void {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Ember-Pin');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const urlObj = new URL(req.url || '/', `http://127.0.0.1:${this.port}`);
    const pathname = urlObj.pathname;

    // Serve Mobile Companion Web App HTML
    if (pathname === '/' || pathname === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(buildMobileWebAppHtml());
      return;
    }

    // All API & Media routes require the 4-digit PIN
    if (!this.checkPin(req, urlObj)) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Invalid PIN' }));
      return;
    }

    const clientIp = req.socket.remoteAddress || 'phone';
    this.activeClientIps.set(clientIp, Date.now());

    // Live Playback & Library State
    if (pathname === '/api/state' && req.method === 'GET') {
      const live = this.deps.getLiveState();
      const lib = this.deps.store.getAll();
      const series = lib.series.map((s) => ({
        id: s.id,
        title: s.title,
        type: s.type,
        coverPath: s.customCoverPath || s.coverPath || s.episodes[0]?.thumbnailPath,
        episodes: s.episodes.map((e) => ({
          id: e.id,
          episodeNumber: e.episodeNumber,
          title: e.officialTitle || e.title,
          season: e.season,
          duration: e.duration,
          watched: e.watched,
          filePath: e.filePath,
          canonStatus: e.canonStatus,
        })),
      }));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, live, series }));
      return;
    }

    // Dispatch Playback Control to Desktop Ember Player
    if (pathname === '/api/control' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => (body += c.toString('utf8')));
      req.on('end', async () => {
        try {
          const parsed = JSON.parse(body || '{}');
          const result = await this.deps.executePlayerAction(
            String(parsed.command || 'playback_control'),
            parsed.payload || {}
          );
          res.writeHead(result.ok ? 200 : 400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(result));
        } catch (err: any) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: err?.message || 'Bad request' }));
        }
      });
      return;
    }

    // Proxy LAN media streaming straight from local MediaServer for "Stream to Phone"!
    if (pathname === '/media/video') {
      const p = urlObj.searchParams.get('path') || '';
      this.proxyToMediaServer(req, res, `/video?path=${encodeURIComponent(p)}`);
      return;
    }
    if (pathname === '/media/stream') {
      const p = urlObj.searchParams.get('path') || '';
      const start = urlObj.searchParams.get('start') || '0';
      this.proxyToMediaServer(
        req,
        res,
        `/stream?path=${encodeURIComponent(p)}&start=${encodeURIComponent(start)}`
      );
      return;
    }
    if (pathname === '/media/thumb') {
      const p = urlObj.searchParams.get('path') || '';
      this.proxyToMediaServer(req, res, `/thumb?path=${encodeURIComponent(p)}`);
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  }
}

function buildMobileWebAppHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"/>
<meta name="theme-color" content="#09080a"/>
<title>Ember Player — Phone Remote</title>
<style>
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body{margin:0;background:#09080a;color:#f4f2f0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;min-height:100dvh;display:flex;flex-direction:column}
header{padding:14px 16px;background:rgba(17,15,19,.92);border-bottom:1px solid rgba(255,255,255,.08);display:flex;align-items:center;justify-content:space-between;position:sticky;top:0;z-index:20;backdrop-filter:blur(16px)}
.logo{font-weight:800;font-size:15px;display:flex;align-items:center;gap:8px}
.dot{width:10px;height:10px;border-radius:50%;background:#f95d16;box-shadow:0 0 12px #f95d16}
.tabs{display:flex;gap:6px;padding:10px 14px;background:#110f13;border-bottom:1px solid rgba(255,255,255,.06)}
.tab{flex:1;padding:10px;border-radius:12px;border:1px solid rgba(255,255,255,.08);background:#18151b;color:#a8a2b0;font-weight:700;font-size:13px}
.tab.active{background:rgba(249,93,22,.22);border-color:#f95d16;color:#fed7aa}
main{flex:1;padding:16px;max-width:520px;width:100%;margin:0 auto}
.card{background:#141118;border:1px solid rgba(255,255,255,.08);border-radius:18px;padding:16px;margin-bottom:14px}
.title{font-size:17px;font-weight:800;margin:0 0 4px}
.sub{font-size:12px;color:#a8a2b0;margin:0}
.bar{height:6px;border-radius:99px;background:rgba(255,255,255,.15);overflow:hidden;margin:14px 0 6px}
.bar-in{height:100%;background:linear-gradient(90deg,#e5420c,#fb803c);width:0%}
.row{display:flex;gap:10px;margin-top:10px}
.btn{flex:1;padding:14px 10px;border-radius:14px;border:1px solid rgba(255,255,255,.1);background:#1e1a24;color:#fff;font-weight:700;font-size:13px;cursor:pointer}
.btn:active{transform:scale(.96)}
.btn.primary{background:linear-gradient(180deg,#f95d16,#e5420c);border-color:#fb803c}
.btn.amber{background:rgba(251,191,36,.16);border-color:rgba(251,191,36,.4);color:#fde68a}
input[type=range]{width:100%;accent-color:#f95d16;height:28px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.s-card{background:#18151b;border:1px solid rgba(255,255,255,.08);border-radius:14px;overflow:hidden;cursor:pointer}
.s-card img{width:100%;aspect-ratio:16/10;object-fit:cover;display:block;background:#0e0c12}
.s-card .info{padding:8px 10px;font-size:12px;font-weight:700}
.ep-row{display:flex;justify-content:space-between;align-items:center;padding:11px 12px;border-radius:12px;background:#18151b;border:1px solid rgba(255,255,255,.07);margin-bottom:8px;gap:8px}
video{width:100%;border-radius:14px;background:#000;max-height:42dvh}
.toast{position:fixed;bottom:18px;left:50%;transform:translateX(-50%);background:#1f1a24;border:1px solid #f95d16;color:#fed7aa;padding:8px 14px;border-radius:10px;font-size:12px;font-weight:700;display:none;z-index:50}
</style>
</head>
<body>
<header>
  <div class="logo"><span class="dot"></span>Ember Remote</div>
  <span id="connStatus" style="font-size:11px;color:#34d399;font-family:monospace">Connected</span>
</header>
<div class="tabs">
  <button class="tab active" id="tabRemote" onclick="setTab('remote')">Couch Remote</button>
  <button class="tab" id="tabStream" onclick="setTab('stream')">Stream to Phone</button>
</div>
<main id="remotePane">
  <div class="card">
    <p class="sub" id="npSeries">Now Playing on PC</p>
    <h2 class="title" id="npEp">Waiting for playback...</h2>
    <div class="bar"><div class="bar-in" id="npBar"></div></div>
    <div style="display:flex;justify-content:space-between;font-family:monospace;font-size:11px;color:#a8a2b0">
      <span id="npCur">0:00</span><span id="npDur">0:00</span>
    </div>
    <div class="row">
      <button class="btn" onclick="cmd('seek_relative',{seconds:-10})">-10s</button>
      <button class="btn primary" id="playBtn" onclick="cmd('toggle')">Play / Pause</button>
      <button class="btn" onclick="cmd('seek_relative',{seconds:10})">+10s</button>
    </div>
    <div class="row">
      <button class="btn" onclick="cmd('prev_episode')">Prev Ep</button>
      <button class="btn amber" onclick="cmd('skip_intro')">Skip OP</button>
      <button class="btn" onclick="cmd('next_episode')">Next Ep</button>
    </div>
  </div>
  <div class="card">
    <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;color:#a8a2b0">
      <span>PC Volume</span><span id="volTxt" style="font-family:monospace;color:#fdab74">100%</span>
    </div>
    <input type="range" min="0" max="200" step="5" value="100" id="volRange" onchange="cmd('set_volume',{volume:Number(this.value)})"/>
    <div class="row">
      <button class="btn" onclick="cmd('toggle_mute')">Mute</button>
      <button class="btn" onclick="cmd('toggle_fullscreen')">Fullscreen</button>
      <button class="btn" onclick="cmd('set_sleep_timer',{onEpisodeEnd:true})">Sleep Ep End</button>
    </div>
  </div>
</main>
<main id="streamPane" style="display:none">
  <div id="phonePlayerBox" style="display:none" class="card">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
      <strong id="phoneTitle" style="font-size:13px"></strong>
      <button class="btn" style="flex:0;padding:6px 10px;font-size:11px" onclick="closePhoneVideo()">Close</button>
    </div>
    <video id="phoneVid" controls playsinline></video>
  </div>
  <div id="libContainer"></div>
</main>
<div class="toast" id="toast"></div>
<script>
const params = new URLSearchParams(location.search);
let PIN = params.get('pin') || localStorage.getItem('ember_pin') || '';
if (!PIN) { PIN = prompt('Enter 4-digit Ember Player PIN:') || ''; }
localStorage.setItem('ember_pin', PIN);
let cachedSeries = [], openSeriesId = null;

function fmt(s){s=Math.max(0,Math.floor(s||0));const m=Math.floor(s/60),sec=s%60;return m+':'+String(sec).padStart(2,'0')}
function toast(m){const t=document.getElementById('toast');t.textContent=m;t.style.display='block';clearTimeout(window._tt);window._tt=setTimeout(()=>t.style.display='none',1800)}
function setTab(t){
  document.getElementById('remotePane').style.display=t==='remote'?'block':'none';
  document.getElementById('streamPane').style.display=t==='stream'?'block':'none';
  document.getElementById('tabRemote').classList.toggle('active',t==='remote');
  document.getElementById('tabStream').classList.toggle('active',t==='stream');
  if(t==='stream') renderLib();
}
async function cmd(action, payload={}){
  try{
    const r = await fetch('/api/control?pin='+encodeURIComponent(PIN),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({command:'playback_control',payload:{action,...payload}})});
    const j = await r.json();
    toast(j.message || j.error || 'Sent');
    setTimeout(poll, 250);
  }catch(e){ toast('Connection lost'); }
}
async function playOnPc(seriesId, episodeId){
  await fetch('/api/control?pin='+encodeURIComponent(PIN),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({command:'play_series',payload:{seriesId,episodeId}})});
  toast('Started on PC!');
  setTab('remote');
}
function streamOnPhone(filePath, title){
  const box = document.getElementById('phonePlayerBox');
  const vid = document.getElementById('phoneVid');
  document.getElementById('phoneTitle').textContent = title;
  const isMp4 = /\\.(mp4|m4v|webm)$/i.test(filePath);
  vid.src = (isMp4 ? '/media/video' : '/media/stream') + '?pin=' + encodeURIComponent(PIN) + '&path=' + encodeURIComponent(filePath);
  box.style.display = 'block';
  vid.play().catch(()=>{});
  window.scrollTo({top:0,behavior:'smooth'});
}
function closePhoneVideo(){
  const vid = document.getElementById('phoneVid');
  vid.pause(); vid.src='';
  document.getElementById('phonePlayerBox').style.display='none';
}
function renderLib(){
  const el = document.getElementById('libContainer');
  if (openSeriesId) {
    const s = cachedSeries.find(x=>x.id===openSeriesId);
    if (!s) { openSeriesId = null; return renderLib(); }
    el.innerHTML = '<button class="btn" style="margin-bottom:12px;width:auto;padding:8px 14px" onclick="openSeriesId=null;renderLib()">← Back to Library</button><h3 style="margin:0 0 10px">'+s.title+'</h3>' +
      s.episodes.map(e => '<div class="ep-row"><div><div style="font-weight:700;font-size:13px">Ep '+e.episodeNumber+' • '+e.title.replace(/</g,'&lt;')+'</div></div><div style="display:flex;gap:6px"><button class="btn" style="padding:7px 10px;font-size:11px" onclick="playOnPc(\\''+s.id+'\\',\\''+e.id+'\\')">PC</button><button class="btn primary" style="padding:7px 10px;font-size:11px" onclick="streamOnPhone('+JSON.stringify(e.filePath).replace(/"/g,'&quot;')+','+JSON.stringify(s.title+' Ep '+e.episodeNumber).replace(/"/g,'&quot;')+')">Phone</button></div></div>').join('');
    return;
  }
  el.innerHTML = '<div class="grid">' + cachedSeries.map(s => '<div class="s-card" onclick="openSeriesId=\\''+s.id+'\\';renderLib()">'+(s.coverPath?'<img src="/media/thumb?pin='+encodeURIComponent(PIN)+'&path='+encodeURIComponent(s.coverPath)+'" loading="lazy"/>':'')+'<div class="info">'+s.title.replace(/</g,'&lt;')+'<div style="font-size:10px;color:#a8a2b0;font-weight:500">'+s.episodes.length+' eps</div></div></div>').join('') + '</div>';
}
async function poll(){
  try{
    const r = await fetch('/api/state?pin='+encodeURIComponent(PIN));
    if (r.status === 401) { document.getElementById('connStatus').textContent='Invalid PIN'; return; }
    const j = await r.json();
    cachedSeries = j.series || [];
    const v = j.live?.view || {};
    const pb = j.live?.playback;
    document.getElementById('npSeries').textContent = v.seriesTitle || 'Ember Player Idle';
    document.getElementById('npEp').textContent = v.episodeTitle ? ('Ep '+(v.episodeNumber||'')+' • '+v.episodeTitle) : 'Pick an episode in Stream tab';
    if (pb) {
      const pct = pb.duration > 0 ? Math.min(100,(pb.currentTime/pb.duration)*100) : 0;
      document.getElementById('npBar').style.width = pct + '%';
      document.getElementById('npCur').textContent = fmt(pb.currentTime);
      document.getElementById('npDur').textContent = fmt(pb.duration);
      document.getElementById('playBtn').textContent = pb.playing ? 'Pause' : 'Play';
      const vol = Math.round((pb.volume||1)*100);
      document.getElementById('volTxt').textContent = vol + '%';
      document.getElementById('volRange').value = vol;
    }
    document.getElementById('connStatus').textContent = 'Connected';
  }catch{ document.getElementById('connStatus').textContent = 'Offline'; }
}
poll();
setInterval(poll, 2200);
</script>
</body>
</html>`;
}
