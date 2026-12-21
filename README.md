# Ember Player

A sleek, dark-orange Windows desktop media player built for **Anime & TV Series** with **AI Watermark Removal** and **Automatic Cross-Episode Intro Skipping**.

## Features

- **Anime & Series Library**: Organize your shows in a clean dark-orange library. Add new series by selecting video files from your PC — files are linked in place with zero extra disk space used.
- **AI Watermark Detection & Live Removal**:
  - Automatic computer-vision detection of static logos/watermarks across frames.
  - Manual drag-to-draw, move, and resize watermark boxes directly over the video if fine-tuning is needed.
  - Real-time 60 FPS WebGL removal (`Smart Inpaint`, `Soft Blur`, or `Edge Patch`) during playback.
  - Optional one-click **Export Watermark-Free Video** via bundled FFmpeg `delogo`.
- **Automatic Cross-Episode Intro Detection & Skip**:
  - Scans audio fingerprints across episodes in a series to find repeated opening sequences — even when episodes have different cold-open lengths.
  - Auto-skips intros with an instant **Undo** toast, or switch to a manual **Skip Intro** button in Settings.
- **Full Media Player Support**:
  - Plays **MKV, MP4, HEVC, WebM, AVI, MOV** with embedded multi-audio tracks and subtitles (ASS/SRT/VTT) plus external subtitle loading.
  - Play/Pause, configurable forward/backward skip (default 10s), Previous/Next episode, playback speed, volume, fullscreen, and keyboard shortcuts.

## Installation

Download `EmberPlayer-setup.exe` from the [GitHub Releases](../../releases) page and run the installer.

## Development

```bash
npm install
npm run dev
```

Build the Windows installer locally:

```bash
npm run package
```
