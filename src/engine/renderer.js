/**
 * Deterministic Headless Chromium (CDP) + FFmpeg Frame-by-Frame Renderer.
 * Uses system Chrome or Edge via native Node WebSocket CDP (zero heavy deps).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import { parseComposition } from "../core/parser.js";
import { RUNTIME_SCRIPT } from "../runtime/runtime.js";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ttf": "font/ttf",
  ".woff2": "font/woff2",
};

export function findBrowserBinary() {
  const candidates = [
    process.env.HYPERFRAMED_BROWSER,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error("No Chrome/Edge browser found. Set HYPERFRAMED_BROWSER to your Chromium executable.");
}

function startStaticProjectServer(projectDir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || "/").split("?")[0];
      if (urlPath === "/__hf_runtime.js") {
        res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
        res.end(RUNTIME_SCRIPT);
        return;
      }
      let rel = decodeURIComponent(urlPath === "/" ? "/index.html" : urlPath).replace(/^\/+/, "");
      const filePath = path.resolve(projectDir, rel);
      if (!filePath.startsWith(path.resolve(projectDir)) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      if (ext === ".html") {
        let html = fs.readFileSync(filePath, "utf8");
        if (!html.includes("/__hf_runtime.js")) {
          html = html.replace(/<\/body>/i, `<script src="/__hf_runtime.js"></script>\n</body>`);
        }
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(html);
        return;
      }
      res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

class CDPClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.events = new Map();
  }
  async connect() {
    await new Promise((res, rej) => {
      this.ws.addEventListener("open", res, { once: true });
      this.ws.addEventListener("error", rej, { once: true });
    });
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method && this.events.has(msg.method)) {
        for (const fn of this.events.get(msg.method)) fn(msg.params);
      }
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  waitFor(method) {
    return new Promise((resolve) => {
      const arr = this.events.get(method) || [];
      const fn = (params) => {
        this.events.set(method, (this.events.get(method) || []).filter((x) => x !== fn));
        resolve(params);
      };
      arr.push(fn);
      this.events.set(method, arr);
    });
  }
  close() {
    try { this.ws.close(); } catch {}
  }
}

async function waitForCDP(port) {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = await res.json();
      const page = targets.find((t) => t.type === "page");
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("Timed out waiting for headless browser CDP.");
}

export async function renderProject(projectDir, options = {}) {
  const absDir = path.resolve(projectDir);
  const html = fs.readFileSync(path.join(absDir, "index.html"), "utf8");
  const comp = parseComposition(html);

  const width = options.width || comp.width;
  const height = options.height || comp.height;
  const fps = options.fps || comp.fps || 30;
  const crf = options.crf ?? 16;
  const duration = options.duration || comp.duration;
  const outPath = path.resolve(options.out || path.join(absDir, "out.mp4"));
  const totalFrames = Math.max(1, Math.ceil(duration * fps));
  const onProgress = options.onProgress || (() => {});

  const browserBin = findBrowserBinary();
  const { server, port } = await startStaticProjectServer(absDir);
  const cdpPort = 9333 + Math.floor(Math.random() * 500);
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "hf-profile-"));

  const chrome = spawn(
    browserBin,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--mute-audio",
      "--autoplay-policy=no-user-gesture-required",
      `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${userDataDir}`,
      `--window-size=${width},${height}`,
      "about:blank",
    ],
    { stdio: "ignore" }
  );

  // Collect audio tracks (<audio> or unmuted <video> with local src)
  const audioClips = comp.clips.filter(
    (c) =>
      (c.tag === "audio" || (c.tag === "video" && !c.muted)) &&
      c.src &&
      fs.existsSync(path.resolve(absDir, c.src))
  );

  const ffArgs = [
    "-y",
    "-f", "image2pipe",
    "-vcodec", "png",
    "-r", String(fps),
    "-i", "-",
  ];

  for (const ac of audioClips) {
    ffArgs.push("-i", path.resolve(absDir, ac.src));
  }

  if (audioClips.length > 0) {
    const parts = [];
    const labels = [];
    audioClips.forEach((ac, idx) => {
      const inIdx = idx + 1;
      const delayMs = Math.round(ac.start * 1000);
      const lbl = `[a${idx}]`;
      parts.push(`[${inIdx}:a]atrim=0:${ac.duration},asetpts=PTS-STARTPTS,adelay=${delayMs}|${delayMs},volume=${ac.volume}${lbl}`);
      labels.push(lbl);
    });
    parts.push(`${labels.join("")}amix=inputs=${labels.length}:duration=longest:normalize=0[aout]`);
    ffArgs.push("-filter_complex", parts.join(";"));
    ffArgs.push("-map", "0:v", "-map", "[aout]", "-c:a", "aac", "-b:a", "192k", "-shortest");
  } else {
    ffArgs.push("-an");
  }

  ffArgs.push(
    "-c:v", "libx264",
    "-preset", "fast",
    "-crf", String(crf),
    "-pix_fmt", "yuv420p",
    "-movflags", "+faststart",
    outPath
  );

  const ffmpeg = spawn("ffmpeg", ffArgs, { stdio: ["pipe", "ignore", "pipe"] });
  let ffStderr = "";
  ffmpeg.stderr.on("data", (d) => { ffStderr += d.toString(); });

  let cdp;
  try {
    const wsUrl = await waitForCDP(cdpPort);
    cdp = new CDPClient(wsUrl);
    await cdp.connect();
    await cdp.send("Page.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });

    const loadPromise = cdp.waitFor("Page.loadEventFired");
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${port}/index.html` });
    await loadPromise;
    await cdp.send("Runtime.evaluate", { expression: "document.fonts ? document.fonts.ready : Promise.resolve()", awaitPromise: true });

    for (let f = 0; f < totalFrames; f++) {
      const t = f / fps;
      await cdp.send("Runtime.evaluate", {
        expression: `window.__hyperframed.seek(${t.toFixed(6)})`,
        awaitPromise: true,
      });
      const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
      const buf = Buffer.from(shot.data, "base64");
      if (!ffmpeg.stdin.write(buf)) {
        await new Promise((r) => ffmpeg.stdin.once("drain", r));
      }
      onProgress(f + 1, totalFrames);
    }

    ffmpeg.stdin.end();
    const code = await new Promise((r) => ffmpeg.on("close", r));
    if (code !== 0) {
      throw new Error(`ffmpeg exited with code ${code}: ${ffStderr.slice(-500)}`);
    }
    return { outPath, width, height, fps, duration, totalFrames };
  } finally {
    if (cdp) cdp.close();
    try { chrome.kill(); } catch {}
    server.close();
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  }
}
