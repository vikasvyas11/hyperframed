/**
 * HyperFramed Studio HTTP Server:
 * Serves the NLE Studio UI, project files, and /api/project + /api/render endpoints.
 */
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { parseComposition, applyClipEditsToHtml } from "../core/parser.js";
import { RUNTIME_SCRIPT } from "../runtime/runtime.js";
import { renderProject } from "../engine/renderer.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UI_DIR = path.join(__dirname, "ui");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".mp4": "video/mp4",
  ".wav": "audio/wav",
  ".mp3": "audio/mpeg",
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

export function startStudioServer(projectDir, port = 4321) {
  const absDir = path.resolve(projectDir);
  let renderState = { status: "idle", frame: 0, total: 0, outPath: null, error: null };

  const server = http.createServer(async (req, res) => {
    const urlPath = (req.url || "/").split("?")[0];

    try {
      // API: GET project
      if (req.method === "GET" && urlPath === "/api/project") {
        const html = fs.readFileSync(path.join(absDir, "index.html"), "utf8");
        const comp = parseComposition(html);
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ projectDir: absDir, composition: comp, html }));
        return;
      }

      // API: POST project (save edited clips OR raw html)
      if (req.method === "POST" && urlPath === "/api/project") {
        const body = JSON.parse(await readBody(req));
        const htmlPath = path.join(absDir, "index.html");
        let nextHtml;
        if (typeof body.rawHtml === "string") {
          nextHtml = body.rawHtml;
        } else {
          const curHtml = fs.readFileSync(htmlPath, "utf8");
          nextHtml = applyClipEditsToHtml(curHtml, body.clips || [], body.meta || {});
        }
        fs.writeFileSync(htmlPath, nextHtml, "utf8");
        const comp = parseComposition(nextHtml);
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ ok: true, composition: comp, html: nextHtml }));
        return;
      }

      // API: POST render
      if (req.method === "POST" && urlPath === "/api/render") {
        if (renderState.status === "rendering") {
          res.writeHead(409, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Render already in progress" }));
          return;
        }
        const body = JSON.parse((await readBody(req)) || "{}");
        const outFile = body.out || path.join(absDir, "out.mp4");
        renderState = { status: "rendering", frame: 0, total: 1, outPath: outFile, error: null };
        res.writeHead(202, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, started: true }));

        renderProject(absDir, {
          out: outFile,
          onProgress: (frame, total) => {
            renderState = { status: "rendering", frame, total, outPath: outFile, error: null };
          },
        })
          .then((info) => {
            renderState = { status: "done", frame: info.totalFrames, total: info.totalFrames, outPath: info.outPath, error: null };
          })
          .catch((err) => {
            renderState = { status: "error", frame: 0, total: 0, outPath: outFile, error: err.message };
          });
        return;
      }

      // API: GET render status
      if (req.method === "GET" && urlPath === "/api/render/status") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(renderState));
        return;
      }

      // Project preview mount (/project/*)
      if (urlPath.startsWith("/project/")) {
        const sub = decodeURIComponent(urlPath.slice("/project/".length)) || "index.html";
        if (sub === "__hf_runtime.js") {
          res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
          res.end(RUNTIME_SCRIPT);
          return;
        }
        const fp = path.resolve(absDir, sub);
        if (!fp.startsWith(absDir) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
          res.writeHead(404);
          res.end("Not found");
          return;
        }
        const ext = path.extname(fp).toLowerCase();
        if (ext === ".html") {
          let html = fs.readFileSync(fp, "utf8");
          if (!html.includes("__hf_runtime.js")) {
            html = html.replace(/<\/body>/i, `<script src="/project/__hf_runtime.js"></script>\n</body>`);
          }
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end(html);
          return;
        }
        res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
        fs.createReadStream(fp).pipe(res);
        return;
      }

      // Studio UI static files
      const uiRel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
      const uiPath = path.resolve(UI_DIR, uiRel);
      if (!uiPath.startsWith(UI_DIR) || !fs.existsSync(uiPath)) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const ext = path.extname(uiPath).toLowerCase();
      res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
      fs.createReadStream(uiPath).pipe(res);
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: err.message }));
    }
  });

  return new Promise((resolve) => {
    server.listen(port, "127.0.0.1", () => {
      resolve({ server, port, url: `http://127.0.0.1:${port}` });
    });
  });
}
