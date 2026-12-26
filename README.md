# Ember Player v2.0

A cinema-grade Windows desktop media player engineered for **Anime & TV Series** — featuring a luxury multi-theme Obsidian UI, GPU-accelerated watermark removal, automatic cross-episode intro skipping, real-time Ambilight glow, a 6-band Web Audio equalizer, Subtitle Studio, Scene Bookmarks, Watch Analytics, and an instant Command Palette.

## Highlights

### Luxury Cinema Design & Atmosphere
- **5 OKLCH-Calibrated Cinema Themes**: Switch instantly between **Ember Obsidian**, **Cinema Gold**, **Sakura Crimson**, **Cyber Cyan**, and **Pure OLED**.
- **Apple TV+ / Infuse-Inspired Library Hub**: Full-bleed ambient blurred hero spotlight carousel, Continue Watching rail, Cinema/Compact/List view switcher, multi-criteria sorting, Favorites, 5-star ratings, custom tags, personal notes, and custom cover artwork (upload any image or grab any playing video frame).
- **Instant Command Palette (`Ctrl+K`)**: Jump straight to any series, episode, bookmarked moment, theme, or action from anywhere.
- **Drag & Drop Everywhere**: Drop folders to import seasons, drop single videos for instant Quick Play, drop `.srt`/`.ass`/`.vtt` subtitles onto the player, or drop cover artwork onto a series.

### Ultimate Cinema Video Player
- **Real-Time Ambilight Cinema Glow**: Live edge-sampled theater glow behind the frame.
- **Hover-Expandable Timeline Scrubber**: Live FFmpeg frame thumbnail previews on hover plus colored timeline markers for Opening Intro (amber), Ending Credits (violet), A–B Loop (emerald), and Scene Bookmarks.
- **GPU Watermark Studio & Cinema Clean**:
  - Clean full-screen drag-to-draw watermark box selection saved per anime (or session-only).
  - Real-time 60 FPS WebGL removal (`Cinema Inpaint`, `Soft Blur`, `Edge Patch`).
  - Permanent GPU-accelerated Cinema Clean (NVENC / AMF / QSV with CPU fallback) for single episodes or entire series, with single-job protection and instant **Stop/Cancel**.
- **Auto Intro & Outro Skipping**:
  - Cross-episode audio fingerprinting with strict no-intro protection, auto-skip with **Undo** toast, manual OP/ED markers, and a Netflix-style **Up-Next** countdown overlay.
- **6-Band Web Audio Equalizer & 200% Volume Boost**:
  - Presets (`Flat`, `Anime / Cinema`, `Vocal Clarity`, `Bass Punch`, `Night Mode` with dynamic range compression) + custom 6-band sliders and pre-amp boost up to 200%.
- **Picture & Aspect Studio**:
  - Real-time color presets (`Anime Vivid`, `Cinema Film`, `OLED Deep`, `Night Comfort`, `HDR Pop`), brightness/contrast/saturation/warmth/crispness sliders, aspect ratio modes (`Fit`, `Crop`, `16:9`, `21:9`, `Stretch`), zoom (100%–200%), flip, and rotate.
- **Subtitle Studio**:
  - Auto-detects embedded subtitles and sidecar `.srt`/`.ass`/`.vtt` files in the video folder.
  - Real-time millisecond delay shifting (`Z` / `X`) and customizable font size, color, typeface, and backdrop opacity.
- **Prosumer Power Ergonomics**:
  - Full-resolution PNG screenshots (`S`), frame-by-frame stepping (`,` / `.`), A–B scene looping (`L`), scene bookmarks with thumbnails (`B`), Sleep Timer, Always-on-Top (`T`), Picture-in-Picture (`I`), Technical Stats HUD (`Tab`), and Shortcuts Cheat Sheet (`?`).
- **Watch Statistics & Metadata Protection**:
  - 14-day watch activity chart, watch streaks, resolution breakdown, automatic dual-location library mirroring (`~/.ember-player/library.json`), manual backup export/restore, folder relocation for moved files, and in-app GitHub Releases auto-updater.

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
