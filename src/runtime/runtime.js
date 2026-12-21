/**
 * HyperFramed Browser Runtime (injected into composition HTML).
 * Exposes window.__hyperframed for deterministic seeking, frame sources, and Studio sync.
 */
export const RUNTIME_SCRIPT = `
(function () {
  if (window.__hyperframed) return;

  const frameSources = new Set();

  function parseExpr(expr, byId, visiting = new Set()) {
    const raw = String(expr ?? "0").trim();
    if (/^-?\\d+(\\.\\d+)?$/.test(raw)) return parseFloat(raw);
    const m = raw.match(/^([a-zA-Z_][\\w-]*)\\s*([+-])\\s*(\\d+(?:\\.\\d+)?)$/);
    if (m) {
      const [, refId, op, numStr] = m;
      if (visiting.has(refId)) return 0;
      const refEl = byId.get(refId);
      if (!refEl) return 0;
      visiting.add(refId);
      const baseEnd = parseExpr(refEl.getAttribute("data-start"), byId, visiting) + parseFloat(refEl.getAttribute("data-duration") || "3");
      const delta = parseFloat(numStr);
      return Math.max(0, op === "+" ? baseEnd + delta : baseEnd - delta);
    }
    const n = parseFloat(raw);
    return Number.isFinite(n) ? Math.max(0, n) : 0;
  }

  function getClips() {
    const els = Array.from(document.querySelectorAll("[data-start]")).filter((el) => !el.hasAttribute("data-composition-id"));
    const byId = new Map(els.filter((el) => el.id).map((el) => [el.id, el]));
    return els.map((el, idx) => {
      const start = parseExpr(el.getAttribute("data-start"), byId);
      const duration = parseFloat(el.getAttribute("data-duration") || "3");
      return {
        index: idx,
        id: el.id || "clip_" + (idx + 1),
        el,
        start,
        duration,
        end: start + duration,
        transition: el.getAttribute("data-transition") || "none",
      };
    });
  }

  function applyTransition(el, localT, duration, transition) {
    if (!el.dataset.hfBaseOpacity) {
      el.dataset.hfBaseOpacity = el.style.opacity || "1";
    }
    if (!el.dataset.hfBaseTransform) {
      el.dataset.hfBaseTransform = el.style.transform || "";
    }
    const baseOp = parseFloat(el.dataset.hfBaseOpacity);
    const fadeDur = Math.min(0.4, duration * 0.25);

    if (transition === "fade" && fadeDur > 0) {
      const inFactor = Math.min(1, localT / fadeDur);
      const outFactor = Math.min(1, (duration - localT) / fadeDur);
      el.style.opacity = String((baseOp * Math.min(inFactor, outFactor)).toFixed(3));
      return;
    }
    if (transition === "slide-up" && fadeDur > 0) {
      const p = Math.min(1, localT / fadeDur);
      const ease = 1 - Math.pow(1 - p, 3);
      const dy = (1 - ease) * 36;
      el.style.opacity = String((baseOp * ease).toFixed(3));
      el.style.transform = (el.dataset.hfBaseTransform ? el.dataset.hfBaseTransform + " " : "") + "translateY(" + dy.toFixed(1) + "px)";
      return;
    }
    el.style.opacity = String(baseOp);
    el.style.transform = el.dataset.hfBaseTransform;
  }

  async function seek(timeSec) {
    const t = Math.max(0, Number(timeSec) || 0);
    const clips = getClips();

    for (const c of clips) {
      const active = t >= c.start && t < c.end;
      c.el.style.visibility = active ? "visible" : "hidden";
      c.el.style.pointerEvents = active ? "auto" : "none";
      if (active) {
        const localT = t - c.start;
        applyTransition(c.el, localT, c.duration, c.transition);
        if (c.el.tagName === "VIDEO") {
          try {
            c.el.pause();
            if (Math.abs(c.el.currentTime - localT) > 0.015) {
              c.el.currentTime = localT;
            }
          } catch {}
        }
      }
    }

    // Deterministically seek CSS Web Animations
    if (document.getAnimations) {
      for (const anim of document.getAnimations()) {
        try {
          anim.pause();
          anim.currentTime = t * 1000;
        } catch {}
      }
    }

    // Render custom frame sources (Canvas / WebGL)
    for (const src of frameSources) {
      if (src.ready) await src.ready;
      const host = src.element;
      let localT = t;
      if (host && host.hasAttribute("data-start")) {
        const clip = clips.find((c) => c.el === host);
        if (clip) localT = Math.max(0, t - clip.start);
      }
      if (src.render) await src.render(localT);
    }

    return { time: t, clips: clips.length };
  }

  window.__hyperframed = {
    registerFrameSource(source) {
      frameSources.add(source);
      return () => {
        if (source.dispose) source.dispose();
        frameSources.delete(source);
      };
    },
    seek,
    getState() {
      const root = document.querySelector("[data-composition-id]");
      return {
        compositionId: root?.getAttribute("data-composition-id") || "main",
        width: parseInt(root?.getAttribute("data-width") || "1920", 10),
        height: parseInt(root?.getAttribute("data-height") || "1080", 10),
        fps: parseInt(root?.getAttribute("data-fps") || "30", 10),
        clips: getClips().map(({ id, start, duration, end }) => ({ id, start, duration, end })),
      };
    },
  };
})();
`;
