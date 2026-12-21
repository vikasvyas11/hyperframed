---
name: hyperframed
description: >-
  Create, edit, inspect, and render editable HTML/CSS/JS video compositions with
  HyperFramed and its visual NLE Studio.
---

# HyperFramed Skill

Use `hyperframed` to create or edit HTML-driven videos where the user can manually adjust every clip in `hyperframed studio`.

## Commands
- `hyperframed init <dir> [--preset landscape|portrait]` — Create a starter project
- `hyperframed studio [dir] --port 4321` — Open the visual timeline & inspector Studio
- `hyperframed inspect [dir]` — View resolved clip timings
- `hyperframed lint [dir]` — Check for missing assets or invalid timings
- `hyperframed render [dir] --out out.mp4` — Render deterministic MP4 via headless Chromium + FFmpeg

## Markup Conventions
- Root: `<section data-composition-id="main" data-width="1920" data-height="1080" data-fps="30" data-duration="10">`
- Clips: `id="..." data-start="0" data-duration="3" data-track="1" data-label="..." data-transition="fade|slide-up|none"`
- Relative start: `data-start="intro + 0.5"`
- Custom canvas/WebGL: `window.__hyperframed.registerFrameSource({ element, render(localTime) { ... } })`
