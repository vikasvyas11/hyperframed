#!/usr/bin/env node
/**
 * HyperFramed CLI
 * Commands: init, studio, render, inspect, lint
 */
import fs from "node:fs";
import path from "node:path";
import { parseComposition, lintProject } from "../src/core/parser.js";
import { renderProject } from "../src/engine/renderer.js";
import { startStudioServer } from "../src/studio/server.js";

function parseArgs(argv) {
  const args = argv.slice(2);
  const cmd = args[0] || "help";
  const pos = [];
  const flags = {};
  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = args[i + 1];
      if (next && !next.startsWith("--")) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      pos.push(a);
    }
  }
  return { cmd, pos, flags };
}

function scaffoldProject(dir, preset = "landscape") {
  const abs = path.resolve(dir);
  fs.mkdirSync(abs, { recursive: true });
  const isPortrait = preset === "portrait";
  const w = isPortrait ? 1080 : 1920;
  const h = isPortrait ? 1920 : 1080;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>HyperFramed Project</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { background: #090d16; overflow: hidden; font-family: Inter, system-ui, sans-serif; }
    .stage {
      position: relative; width: ${w}px; height: ${h}px; overflow: hidden;
      background: radial-gradient(circle at 30% 25%, #1d2b4f, #090d16 70%);
    }
  </style>
</head>
<body>
  <section class="stage" data-composition-id="main" data-width="${w}" data-height="${h}" data-fps="30" data-duration="5">
    <div id="title" data-start="0" data-duration="2.5" data-track="1" data-label="Title" data-transition="slide-up"
         style="position: absolute; left: ${isPortrait ? 80 : 160}px; top: ${isPortrait ? 520 : 380}px; font-size: ${isPortrait ? 84 : 112}px; font-weight: 900; color: #ffffff;">
      HyperFramed
    </div>
    <div id="subtitle" data-start="0.4" data-duration="2.1" data-track="2" data-label="Subtitle" data-transition="fade"
         style="position: absolute; left: ${isPortrait ? 80 : 160}px; top: ${isPortrait ? 640 : 520}px; font-size: ${isPortrait ? 40 : 48}px; font-weight: 600; color: #ff6b2c;">
      Edit every frame visually or in code.
    </div>
    <div id="cta" data-start="title + 0.1" data-duration="2.4" data-track="1" data-label="CTA Pill" data-transition="slide-up"
         style="position: absolute; left: ${isPortrait ? 80 : 160}px; top: ${isPortrait ? 760 : 440}px; padding: 26px 46px; border-radius: 16px; background: #ff6b2c; color: #ffffff; font-size: 52px; font-weight: 800;">
      Ready to Render
    </div>
  </section>
</body>
</html>
`;
  fs.writeFileSync(path.join(abs, "index.html"), html, "utf8");
  console.log(`Initialized HyperFramed project (${preset} ${w}x${h}) at ${abs}`);
}

const { cmd, pos, flags } = parseArgs(process.argv);
const targetDir = pos[0] || ".";

if (cmd === "init") {
  scaffoldProject(targetDir, flags.preset || "landscape");
} else if (cmd === "inspect") {
  const html = fs.readFileSync(path.join(path.resolve(targetDir), "index.html"), "utf8");
  const comp = parseComposition(html);
  console.log(JSON.stringify(comp, null, 2));
} else if (cmd === "lint") {
  const res = lintProject(path.resolve(targetDir));
  console.log(JSON.stringify({ ok: res.ok, errors: res.errors, warnings: res.warnings }, null, 2));
  if (!res.ok) process.exit(1);
} else if (cmd === "render") {
  const out = flags.out || path.join(path.resolve(targetDir), "out.mp4");
  const fps = flags.fps ? parseInt(flags.fps, 10) : undefined;
  const crf = flags.crf ? parseInt(flags.crf, 10) : 16;
  const info = await renderProject(targetDir, {
    out,
    fps,
    crf,
    onProgress: (f, total) => {
      if (f === 1 || f % 15 === 0 || f === total) {
        process.stdout.write(`\rRendering frame ${f}/${total}`);
      }
    },
  });
  console.log(`\nRendered: ${info.outPath} (${info.width}x${info.height} @ ${info.fps}fps, ${info.totalFrames} frames)`);
} else if (cmd === "studio") {
  const port = parseInt(flags.port || "4321", 10);
  const { url } = await startStudioServer(targetDir, port);
  console.log(`HyperFramed Studio running at ${url}`);
  console.log(`Project: ${path.resolve(targetDir)}`);
} else {
  console.log(`HyperFramed CLI
Usage:
  hyperframed init <dir> [--preset landscape|portrait]
  hyperframed studio [dir] [--port 4321]
  hyperframed render [dir] [--out out.mp4] [--fps 30] [--crf 16]
  hyperframed inspect [dir]
  hyperframed lint [dir]`);
}
