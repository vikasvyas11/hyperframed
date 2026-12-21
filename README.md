# HyperFramed

**HyperFramed** is an open-source, editable HTML/CSS/JS-to-video engine and visual NLE Studio.
Every composition is plain HTML annotated with `data-start` and `data-duration` attributes — so both AI agents and humans can inspect, edit on a timeline, and deterministically render frame-accurate MP4 videos.

## Features
- **HTML-Driven Timeline**: `data-composition-id`, `data-width`, `data-height`, `data-fps`, `data-duration`, `data-start` (absolute seconds or relative expressions like `"intro + 0.5"`), `data-duration`, `data-track`, `data-transition`.
- **Deterministic Frame Engine**: `window.__hyperframed.registerFrameSource(...)` + `seek(t)` captures exact frames via headless Chromium CDP and pipes into `ffmpeg` with timed `<audio>`/`<video>` mixing.
- **Visual NLE Studio (`hyperframed studio`)**:
  - Live stage preview with Play/Pause (`Space`), Frame Step (`←`/`→`), and Timeline Scrubbing
  - Drag clips on multi-track timeline to move `data-start` or trim `data-duration`
  - Live Properties Inspector (Label, Start, Duration, Track, Transition, Text/HTML, Position, Font Size, Color, Background, Opacity)
  - Toggleable raw `index.html` code editor
  - Save directly back to `index.html` (`Ctrl+S`) and Render MP4 from the UI

## Requirements
- **Node.js >= 22** (uses native `WebSocket` and `fetch`)
- **FFmpeg** on `PATH`
- **Google Chrome** or **Microsoft Edge** (or set `HYPERFRAMED_BROWSER`)

## Quickstart
```bash
# Link globally (from repo root)
npm link

# Scaffold a new project
hyperframed init my-video --preset landscape

# Open visual Studio editor to edit clips manually
hyperframed studio my-video --port 4321

# Inspect or lint timeline
hyperframed inspect my-video
hyperframed lint my-video

# Render deterministic MP4
hyperframed render my-video --out my-video/out.mp4
```
