const PX_PER_SEC = 90;
const TRACK_COLORS = ["#2563eb", "#9333ea", "#ea580c", "#059669", "#db2777"];

let state = {
  composition: { width: 1920, height: 1080, fps: 30, duration: 6, clips: [] },
  html: "",
  currentTime: 0,
  playing: false,
  selectedId: null,
  dirty: false,
};

const $ = (id) => document.getElementById(id);
const frame = $("previewFrame");

function fmtTime(sec) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const cs = Math.floor((sec % 1) * 100);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

function fitStage() {
  const wrap = $("stageWrap");
  const { width, height } = state.composition;
  const availW = wrap.clientWidth - 32;
  const availH = wrap.clientHeight - 32;
  const scale = Math.min(availW / width, availH / height, 1);
  const box = $("stageBox");
  box.style.width = `${Math.round(width * scale)}px`;
  box.style.height = `${Math.round(height * scale)}px`;
  frame.style.width = `${width}px`;
  frame.style.height = `${height}px`;
  frame.style.transform = `scale(${scale})`;
}

async function seekStage(t) {
  const dur = state.composition.duration || 6;
  state.currentTime = Math.max(0, Math.min(dur, t));
  $("timecode").textContent = `${fmtTime(state.currentTime)} / ${fmtTime(dur)}`;
  $("playhead").style.left = `${state.currentTime * PX_PER_SEC}px`;
  try {
    const hf = frame.contentWindow?.__hyperframed;
    if (hf) await hf.seek(state.currentTime);
  } catch {}
}

function renderTimeline() {
  const comp = state.composition;
  const totalW = Math.max(900, Math.ceil((comp.duration + 2) * PX_PER_SEC));
  const ruler = $("ruler");
  ruler.style.width = `${totalW}px`;
  ruler.innerHTML = "";
  for (let s = 0; s <= Math.ceil(comp.duration + 1); s++) {
    const tick = document.createElement("div");
    tick.className = "ruler-tick";
    tick.style.left = `${s * PX_PER_SEC}px`;
    tick.textContent = `${s}s`;
    ruler.appendChild(tick);
  }

  const maxTrack = Math.max(3, ...comp.clips.map((c) => c.track || 1));
  const tracksEl = $("tracks");
  tracksEl.style.width = `${totalW}px`;
  tracksEl.innerHTML = "";

  for (let t = 1; t <= maxTrack; t++) {
    const row = document.createElement("div");
    row.className = "track-row";
    for (const clip of comp.clips.filter((c) => (c.track || 1) === t)) {
      const bar = document.createElement("div");
      bar.className = "clip-bar" + (clip.id === state.selectedId ? " selected" : "");
      bar.style.left = `${clip.start * PX_PER_SEC}px`;
      bar.style.width = `${Math.max(24, clip.duration * PX_PER_SEC)}px`;
      bar.style.background = TRACK_COLORS[(t - 1) % TRACK_COLORS.length];
      bar.textContent = clip.label || clip.id;

      const lh = document.createElement("div");
      lh.className = "clip-handle left";
      const rh = document.createElement("div");
      rh.className = "clip-handle right";
      bar.appendChild(lh);
      bar.appendChild(rh);

      bar.addEventListener("mousedown", (ev) => {
        ev.stopPropagation();
        selectClip(clip.id);
        const startX = ev.clientX;
        const origStart = clip.start;
        const origDur = clip.duration;
        const mode = ev.target === lh ? "left" : ev.target === rh ? "right" : "move";

        const onMove = (me) => {
          const dt = (me.clientX - startX) / PX_PER_SEC;
          if (mode === "move") {
            clip.start = Math.max(0, Number((origStart + dt).toFixed(2)));
          } else if (mode === "right") {
            clip.duration = Math.max(0.2, Number((origDur + dt).toFixed(2)));
          } else {
            const ns = Math.max(0, Math.min(origStart + origDur - 0.2, origStart + dt));
            clip.duration = Number((origDur - (ns - origStart)).toFixed(2));
            clip.start = Number(ns.toFixed(2));
          }
          clip.end = Number((clip.start + clip.duration).toFixed(2));
          state.dirty = true;
          recomputeDuration();
          renderTimeline();
          populateInspector();
          syncStageClipAttr(clip);
        };
        const onUp = () => {
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mouseup", onUp);
        };
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
      });

      row.appendChild(bar);
    }
    tracksEl.appendChild(row);
  }
}

function recomputeDuration() {
  const maxEnd = state.composition.clips.reduce((m, c) => Math.max(m, c.start + c.duration), 1);
  state.composition.duration = Number(maxEnd.toFixed(2));
}

function syncStageClipAttr(clip) {
  try {
    const doc = frame.contentDocument;
    const el = doc?.getElementById(clip.id);
    if (!el) return;
    el.setAttribute("data-start", String(clip.start));
    el.setAttribute("data-duration", String(clip.duration));
    el.setAttribute("data-transition", clip.transition || "none");
    if (clip.tag !== "img" && clip.tag !== "video") el.innerHTML = clip.innerHtml;
    Object.assign(el.style, clip.style || {});
    seekStage(state.currentTime);
  } catch {}
}

function selectClip(id) {
  state.selectedId = id;
  renderTimeline();
  populateInspector();
}

function populateInspector() {
  const clip = state.composition.clips.find((c) => c.id === state.selectedId);
  if (!clip) {
    $("noSelection").classList.remove("hidden");
    $("propForm").classList.add("hidden");
    return;
  }
  $("noSelection").classList.add("hidden");
  $("propForm").classList.remove("hidden");
  $("propId").value = clip.id;
  $("propLabel").value = clip.label || "";
  $("propStart").value = clip.start;
  $("propDuration").value = clip.duration;
  $("propTrack").value = clip.track || 1;
  $("propTransition").value = clip.transition || "none";
  $("propHtml").value = clip.innerHtml || "";
  $("propLeft").value = clip.style?.left || "";
  $("propTop").value = clip.style?.top || "";
  $("propFontSize").value = clip.style?.["font-size"] || "";
  $("propColor").value = clip.style?.color || "";
  $("propBg").value = clip.style?.background || clip.style?.["background-color"] || "";
  $("propOpacity").value = clip.style?.opacity ?? "1";
}

function bindInspectorInputs() {
  const update = () => {
    const clip = state.composition.clips.find((c) => c.id === state.selectedId);
    if (!clip) return;
    clip.label = $("propLabel").value;
    clip.start = Math.max(0, parseFloat($("propStart").value) || 0);
    clip.duration = Math.max(0.1, parseFloat($("propDuration").value) || 1);
    clip.end = clip.start + clip.duration;
    clip.track = Math.max(1, parseInt($("propTrack").value, 10) || 1);
    clip.transition = $("propTransition").value;
    clip.innerHtml = $("propHtml").value;
    clip.style = clip.style || {};
    clip.style.left = $("propLeft").value;
    clip.style.top = $("propTop").value;
    clip.style["font-size"] = $("propFontSize").value;
    clip.style.color = $("propColor").value;
    clip.style.background = $("propBg").value;
    clip.style.opacity = $("propOpacity").value;
    state.dirty = true;
    recomputeDuration();
    renderTimeline();
    syncStageClipAttr(clip);
  };
  for (const id of ["propLabel", "propStart", "propDuration", "propTrack", "propTransition", "propHtml", "propLeft", "propTop", "propFontSize", "propColor", "propBg", "propOpacity"]) {
    $(id).addEventListener("input", update);
  }
}

async function saveProject() {
  $("statusBar").textContent = "Saving to index.html...";
  const res = await fetch("/api/project", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ clips: state.composition.clips, meta: { duration: state.composition.duration } }),
  });
  const data = await res.json();
  state.composition = data.composition;
  state.html = data.html;
  $("rawHtmlEditor").value = data.html;
  state.dirty = false;
  frame.contentWindow.location.reload();
  $("statusBar").textContent = "Saved index.html";
}

async function loadProject() {
  const res = await fetch("/api/project");
  const data = await res.json();
  state.composition = data.composition;
  state.html = data.html;
  $("rawHtmlEditor").value = data.html;
  $("compBadge").textContent = `${data.composition.width}×${data.composition.height} · ${data.composition.fps}fps`;
  fitStage();
  renderTimeline();
  seekStage(0);
}

$("ruler").addEventListener("mousedown", (ev) => {
  const rect = $("ruler").getBoundingClientRect();
  const seekFromEv = (e) => seekStage(Math.max(0, (e.clientX - rect.left) / PX_PER_SEC));
  seekFromEv(ev);
  const onMove = (e) => seekFromEv(e);
  const onUp = () => {
    window.removeEventListener("mousemove", onMove);
    window.removeEventListener("mouseup", onUp);
  };
  window.addEventListener("mousemove", onMove);
  window.addEventListener("mouseup", onUp);
});

let lastTick = 0;
function playLoop(now) {
  if (!state.playing) return;
  if (lastTick) {
    const dt = (now - lastTick) / 1000;
    let next = state.currentTime + dt;
    if (next >= state.composition.duration) next = 0;
    seekStage(next);
  }
  lastTick = now;
  requestAnimationFrame(playLoop);
}

function togglePlay() {
  state.playing = !state.playing;
  $("btnPlay").textContent = state.playing ? "⏸ Pause" : "▶ Play";
  lastTick = 0;
  if (state.playing) requestAnimationFrame(playLoop);
}

$("btnPlay").onclick = togglePlay;
$("btnStart").onclick = () => seekStage(0);
$("btnPrevFrame").onclick = () => seekStage(state.currentTime - 1 / (state.composition.fps || 30));
$("btnNextFrame").onclick = () => seekStage(state.currentTime + 1 / (state.composition.fps || 30));
$("btnSave").onclick = saveProject;
$("btnToggleCode").onclick = () => $("codeDrawer").classList.toggle("hidden");

$("btnApplyCode").onclick = async () => {
  const res = await fetch("/api/project", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ rawHtml: $("rawHtmlEditor").value }),
  });
  const data = await res.json();
  state.composition = data.composition;
  state.html = data.html;
  frame.contentWindow.location.reload();
  renderTimeline();
  $("statusBar").textContent = "Applied raw HTML changes";
};

$("btnAddText").onclick = () => {
  const id = `text_${Date.now().toString(36).slice(-4)}`;
  state.composition.clips.push({
    tag: "div",
    id,
    label: "New Text",
    start: Number(state.currentTime.toFixed(2)),
    duration: 2.5,
    end: Number((state.currentTime + 2.5).toFixed(2)),
    track: 2,
    transition: "fade",
    innerHtml: "Editable Headline",
    style: { position: "absolute", left: "160px", top: "420px", "font-size": "72px", "font-weight": "800", color: "#ffffff", opacity: "1" },
  });
  recomputeDuration();
  saveProject().then(() => selectClip(id));
};

$("btnAddBox").onclick = () => {
  const id = `box_${Date.now().toString(36).slice(-4)}`;
  state.composition.clips.push({
    tag: "div",
    id,
    label: "Card Box",
    start: Number(state.currentTime.toFixed(2)),
    duration: 2.5,
    end: Number((state.currentTime + 2.5).toFixed(2)),
    track: 1,
    transition: "slide-up",
    innerHtml: "Callout Card",
    style: { position: "absolute", left: "180px", top: "200px", padding: "24px 36px", background: "#ff6b2c", color: "#ffffff", "font-size": "42px", "font-weight": "700", "border-radius": "16px", opacity: "1" },
  });
  recomputeDuration();
  saveProject().then(() => selectClip(id));
};

$("btnDuplicate").onclick = () => {
  const orig = state.composition.clips.find((c) => c.id === state.selectedId);
  if (!orig) return;
  const copy = JSON.parse(JSON.stringify(orig));
  copy.id = `${orig.id}_copy`;
  copy.label = `${orig.label} Copy`;
  copy.start = Number((orig.start + 0.5).toFixed(2));
  copy.end = copy.start + copy.duration;
  state.composition.clips.push(copy);
  recomputeDuration();
  saveProject().then(() => selectClip(copy.id));
};

$("btnDelete").onclick = () => {
  state.composition.clips = state.composition.clips.filter((c) => c.id !== state.selectedId);
  state.selectedId = null;
  recomputeDuration();
  saveProject().then(() => populateInspector());
};

$("btnRender").onclick = async () => {
  if (state.dirty) await saveProject();
  $("statusBar").textContent = "Starting MP4 render...";
  await fetch("/api/render", { method: "POST", body: "{}" });
  const timer = setInterval(async () => {
    const st = await (await fetch("/api/render/status")).json();
    if (st.status === "rendering") {
      $("statusBar").textContent = `Rendering frame ${st.frame}/${st.total}...`;
    } else if (st.status === "done") {
      clearInterval(timer);
      $("statusBar").textContent = `Rendered MP4: ${st.outPath}`;
    } else if (st.status === "error") {
      clearInterval(timer);
      $("statusBar").textContent = `Render error: ${st.error}`;
    }
  }, 500);
};

window.addEventListener("keydown", (e) => {
  if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) return;
  if (e.code === "Space") { e.preventDefault(); togglePlay(); }
  if (e.code === "ArrowLeft") { e.preventDefault(); seekStage(state.currentTime - 1 / (state.composition.fps || 30)); }
  if (e.code === "ArrowRight") { e.preventDefault(); seekStage(state.currentTime + 1 / (state.composition.fps || 30)); }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); saveProject(); }
});

window.addEventListener("resize", fitStage);
frame.addEventListener("load", () => seekStage(state.currentTime));
bindInspectorInputs();
loadProject();
