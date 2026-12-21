/**
 * HTML Composition Parser & Serializer for HyperFramed.
 * Parses data-composition-id, data-width, data-height, data-fps, data-duration,
 * and all timed elements carrying data-start / data-duration.
 */
import fs from "node:fs";
import path from "node:path";

const ATTR_RE = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

export function parseAttrs(attrString) {
  const attrs = {};
  ATTR_RE.lastIndex = 0;
  let m;
  while ((m = ATTR_RE.exec(attrString)) !== null) {
    const key = m[1];
    const val = m[2] ?? m[3] ?? m[4] ?? "";
    attrs[key] = val;
  }
  return attrs;
}

export function parseStyle(styleStr = "") {
  const out = {};
  for (const part of styleStr.split(";")) {
    const idx = part.indexOf(":");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

export function serializeStyle(styleObj = {}) {
  return Object.entries(styleObj)
    .filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== "")
    .map(([k, v]) => `${k}: ${v}`)
    .join("; ");
}

/**
 * Resolve data-start expressions like "0", "2.5", "intro + 0.5", "clip1 - 0.3".
 */
export function resolveStartTimes(clips) {
  const resolved = new Map();
  const byId = new Map(clips.filter((c) => c.id).map((c) => [c.id, c]));

  function evalExpr(expr, visiting = new Set()) {
    const raw = String(expr ?? "0").trim();
    if (/^-?\d+(\.\d+)?$/.test(raw)) return parseFloat(raw);
    const m = raw.match(/^([a-zA-Z_][\w-]*)\s*([+-])\s*(\d+(?:\.\d+)?)$/);
    if (m) {
      const [, refId, op, numStr] = m;
      if (visiting.has(refId)) return 0;
      const refClip = byId.get(refId);
      if (!refClip) return 0;
      visiting.add(refId);
      const baseEnd = evalExpr(refClip.rawStart, visiting) + (refClip.duration || 0);
      const delta = parseFloat(numStr);
      return Math.max(0, op === "+" ? baseEnd + delta : baseEnd - delta);
    }
    const refOnly = byId.get(raw);
    if (refOnly && !visiting.has(raw)) {
      visiting.add(raw);
      return evalExpr(refOnly.rawStart, visiting) + (refOnly.duration || 0);
    }
    const num = parseFloat(raw);
    return Number.isFinite(num) ? Math.max(0, num) : 0;
  }

  for (const clip of clips) {
    const start = evalExpr(clip.rawStart);
    clip.start = Number(start.toFixed(4));
    clip.end = Number((clip.start + clip.duration).toFixed(4));
    if (clip.id) resolved.set(clip.id, clip.start);
  }
  return clips;
}

export function parseComposition(html) {
  const compMatch = html.match(/<([a-zA-Z0-9-]+)([^>]*\bdata-composition-id\b[^>]*)>/i);
  const compAttrs = compMatch ? parseAttrs(compMatch[2]) : {};

  const width = parseInt(compAttrs["data-width"] || "1920", 10);
  const height = parseInt(compAttrs["data-height"] || "1080", 10);
  const fps = parseInt(compAttrs["data-fps"] || "30", 10);
  const compositionId = compAttrs["data-composition-id"] || "main";
  const explicitDuration = compAttrs["data-duration"] ? parseFloat(compAttrs["data-duration"]) : null;

  // Match elements with data-start (both self-closing and standard tags)
  const clipRe = /<([a-zA-Z0-9-]+)([^>]*\bdata-start\b[^>]*)>(?:([\s\S]*?)<\/\1>)?/gi;
  const clips = [];
  let idx = 0;
  let m;
  while ((m = clipRe.exec(html)) !== null) {
    const tag = m[1].toLowerCase();
    const attrs = parseAttrs(m[2]);
    if (attrs["data-composition-id"]) continue; // skip root container if it has data-start

    const id = attrs.id || `clip_${idx + 1}`;
    const rawStart = attrs["data-start"] ?? "0";
    const duration = parseFloat(attrs["data-duration"] || "3");
    const track = parseInt(attrs["data-track"] || "1", 10);
    const label = attrs["data-label"] || id;
    const transition = attrs["data-transition"] || "none";
    const volume = attrs["data-volume"] !== undefined ? parseFloat(attrs["data-volume"]) : 1;
    const muted = "muted" in attrs;
    const src = attrs.src || "";
    const style = parseStyle(attrs.style || "");
    const innerHtml = (m[3] ?? "").trim();

    clips.push({
      index: idx,
      tag,
      id,
      label,
      rawStart,
      start: 0,
      duration: Number.isFinite(duration) ? duration : 3,
      end: 0,
      track: Number.isFinite(track) ? track : 1,
      transition,
      volume,
      muted,
      src,
      style,
      innerHtml,
      attrs,
      matchStart: m.index,
      matchEnd: m.index + m[0].length,
    });
    idx++;
  }

  resolveStartTimes(clips);
  const maxEnd = clips.reduce((acc, c) => Math.max(acc, c.end), 0);
  const duration = explicitDuration && explicitDuration > 0 ? explicitDuration : Math.max(1, Number(maxEnd.toFixed(3)));

  return {
    compositionId,
    width,
    height,
    fps,
    duration,
    clips,
  };
}

export function applyClipEditsToHtml(html, updatedClips, meta = {}) {
  const parsed = parseComposition(html);
  let out = html;

  // Update root composition duration/fps/dimensions if provided
  out = out.replace(/(<[^>]*\bdata-composition-id\b[^>]*>)/i, (full) => {
    let tag = full;
    if (meta.duration !== undefined) {
      if (/\bdata-duration\s*=/.test(tag)) {
        tag = tag.replace(/\bdata-duration\s*=\s*"[^"]*"/, `data-duration="${meta.duration}"`);
      } else {
        tag = tag.replace(/>$/, ` data-duration="${meta.duration}">`);
      }
    }
    return tag;
  });

  const byId = new Map(updatedClips.map((c) => [c.id, c]));
  // Replace existing clips from end to start so offsets stay valid
  const existingReversed = [...parsed.clips].reverse();
  const seenIds = new Set();

  for (const orig of existingReversed) {
    const edited = byId.get(orig.id);
    if (!edited) {
      // Clip was deleted
      out = out.slice(0, orig.matchStart) + out.slice(orig.matchEnd);
      continue;
    }
    seenIds.add(orig.id);
    const attrs = { ...orig.attrs };
    attrs.id = edited.id;
    attrs["data-start"] = String(edited.start ?? edited.rawStart ?? 0);
    attrs["data-duration"] = String(edited.duration ?? 3);
    attrs["data-track"] = String(edited.track ?? 1);
    attrs["data-label"] = String(edited.label ?? edited.id);
    if (edited.transition && edited.transition !== "none") {
      attrs["data-transition"] = edited.transition;
    } else {
      delete attrs["data-transition"];
    }
    if (edited.src) attrs.src = edited.src;
    const styleStr = serializeStyle(edited.style || orig.style);
    if (styleStr) attrs.style = styleStr;

    const attrText = Object.entries(attrs)
      .map(([k, v]) => (v === "" && k === "muted" ? "muted" : `${k}="${String(v).replace(/"/g, "&quot;")}"`))
      .join(" ");

    const tag = edited.tag || orig.tag;
    const selfClosing = tag === "img" || tag === "source";
    const replacement = selfClosing
      ? `<${tag} ${attrText}>`
      : `<${tag} ${attrText}>${edited.innerHtml ?? orig.innerHtml}</${tag}>`;

    out = out.slice(0, orig.matchStart) + replacement + out.slice(orig.matchEnd);
  }

  // Append newly added clips inside the composition container
  const newClips = updatedClips.filter((c) => !seenIds.has(c.id));
  if (newClips.length > 0) {
    const snippets = newClips.map((c) => {
      const tag = c.tag || "div";
      const styleStr = serializeStyle(c.style || {});
      const attrs = [
        `id="${c.id}"`,
        `data-start="${c.start ?? 0}"`,
        `data-duration="${c.duration ?? 3}"`,
        `data-track="${c.track ?? 1}"`,
        `data-label="${c.label || c.id}"`,
        c.transition && c.transition !== "none" ? `data-transition="${c.transition}"` : "",
        c.src ? `src="${c.src}"` : "",
        styleStr ? `style="${styleStr.replace(/"/g, "&quot;")}"` : "",
      ]
        .filter(Boolean)
        .join(" ");
      return tag === "img" ? `    <${tag} ${attrs}>` : `    <${tag} ${attrs}>${c.innerHtml || ""}</${tag}>`;
    });

    const closeIdx = out.lastIndexOf("</section>");
    const divCloseIdx = out.lastIndexOf("</div>");
    const insertAt = closeIdx !== -1 ? closeIdx : divCloseIdx;
    if (insertAt !== -1) {
      out = out.slice(0, insertAt) + "\n" + snippets.join("\n") + "\n  " + out.slice(insertAt);
    }
  }

  return out;
}

export function lintProject(projectDir) {
  const htmlPath = path.join(projectDir, "index.html");
  if (!fs.existsSync(htmlPath)) {
    return { ok: false, errors: [`Missing index.html in ${projectDir}`], warnings: [] };
  }
  const html = fs.readFileSync(htmlPath, "utf8");
  const comp = parseComposition(html);
  const errors = [];
  const warnings = [];

  if (comp.clips.length === 0) {
    warnings.push("No timed clips with data-start found.");
  }
  for (const c of comp.clips) {
    if (c.duration <= 0) errors.push(`Clip "${c.id}" has non-positive duration (${c.duration}s).`);
    if (c.src && !/^https?:\/\//i.test(c.src) && !c.src.startsWith("data:")) {
      const assetPath = path.resolve(projectDir, c.src);
      if (!fs.existsSync(assetPath)) {
        errors.push(`Clip "${c.id}" references missing asset: ${c.src}`);
      }
    }
  }
  return { ok: errors.length === 0, errors, warnings, composition: comp };
}
