import { useEffect, useRef, useState, type FormEvent } from "react";
import { loadBuddies, saveBuddies } from "./storage";
import {
  animationActions,
  emptyAnimations,
  starterBuddies,
  type AnimationCategory,
  type Buddy,
  type BehaviorMode,
} from "./types";
import { exportBuddy, importBuddy } from "./zipService";
import { invoke } from "@tauri-apps/api/core";

type Draft = { frames: string[]; names: string[] };
const blank = (): Draft => ({ frames: [], names: [] });
const countFrames = (b: Buddy) =>
  Object.values(b.animations)
    .flatMap((g) => Object.values(g))
    .reduce((n, a) => n + a.frames.length, 0);
const naturalSort = (a: string, b: string) =>
  a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
const draftFrom = (b?: Buddy) =>
  Object.fromEntries(
    Object.entries(b?.animations ?? emptyAnimations()).flatMap(
      ([category, actions]) =>
        Object.entries(actions).map(([action, data]) => [
          `${category}.${action}`,
          {
            frames: data.frames,
            names: data.frames.map((_, i) => `frame_${i + 1}.png`),
          },
        ]),
    ),
  );

export default function App() {
  const [buddies, setBuddies] = useState<Buddy[]>(() =>
    loadBuddies(starterBuddies),
  );
  const [editing, setEditing] = useState<Buddy | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => saveBuddies(buddies), [buddies]);
  const empty: Buddy = {
    id: "",
    name: "",
    fps: 8,
    behaviorMode: "balanced",
    isVisibleOnScreen: true,
    animations: emptyAnimations(),
  };
  const save = (buddy: Buddy) => {
    setBuddies((list) =>
      list.some((b) => b.id === buddy.id)
        ? list.map((b) => (b.id === buddy.id ? buddy : b))
        : [...list, buddy],
    );
    setEditing(null);
  };
  const upload = async (file: File) => {
    try {
      const buddy = await importBuddy(file);
      setBuddies((list) => [...list, buddy]);
      setNotice("Buddy berhasil diimpor.");
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "ZIP tidak valid.");
    }
  };
  const download = async (buddy: Buddy) => {
    const blob = await exportBuddy(buddy);
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${buddy.name}.zip`;
    link.click();
    URL.revokeObjectURL(url);
  };
  return (
    <main
      className="app-shell"
      onClickCapture={(e) => {
        if ((e.target as HTMLElement).closest(".icon-button")) {
          e.stopPropagation();
          setSettingsOpen(true);
        }
      }}
    >
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">✦</span>
          <div>
            <h1>PixBob</h1>
            <p>DeskBuddy</p>
          </div>
        </div>
        <div className="actions">
          <button className="primary" onClick={() => setEditing(empty)}>
            ＋ New Buddy
          </button>
          <button onClick={() => fileInput.current?.click()}>
            ⇩ Import ZIP
          </button>
          <input
            ref={fileInput}
            hidden
            type="file"
            accept=".zip"
            onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
          />
          <button className="icon-button" aria-label="Settings">
            G
          </button>
        </div>
      </header>
      <section className="content">
        <div className="section-heading">
          <h2>
            Buddy List <span>{buddies.length}</span>
          </h2>
        </div>
        <div className="buddy-list">
          {buddies.map((b) => (
            <BuddyCard
              key={b.id}
              buddy={b}
              onEdit={() => setEditing(b)}
              onDelete={() => {
                if (confirm(`Hapus Buddy ${b.name}?`))
                  setBuddies((list) => list.filter((x) => x.id !== b.id));
              }}
              onExport={() => download(b)}
              onToggle={() =>
                setBuddies((list) =>
                  list.map((x) =>
                    x.id === b.id
                      ? { ...x, isVisibleOnScreen: !x.isVisibleOnScreen }
                      : x,
                  ),
                )
              }
            />
          ))}
        </div>
        <div className="hint">
          <span>✦</span>
          <p>
            <strong>Tip</strong>
            <br />
            Klik card Buddy untuk mengedit.
          </p>
        </div>
      </section>
      {notice && <div className="notice">{notice}</div>}
      {editing && (
        <BuddyModal
          initial={editing.id ? editing : undefined}
          onClose={() => setEditing(null)}
          onSave={save}
        />
      )}
      {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} />}
    </main>
  );
}

function BuddyCard({
  buddy,
  onEdit,
  onDelete,
  onExport,
  onToggle,
}: {
  buddy: Buddy;
  onEdit: () => void;
  onDelete: () => void;
  onExport: () => void;
  onToggle: () => void;
}) {
  const [open, setOpen] = useState(false);
  const preview = buddy.animations.standby.idling?.frames[0];
  return (
    <article className={`buddy-card ${open ? "actions-open" : ""}`} onClick={onEdit}>
      <div className="avatar">
        {preview ? (
          <img src={preview} alt={`${buddy.name} preview`} />
        ) : (
          <span>🤖</span>
        )}
      </div>
      <div className="buddy-info">
        <h3>{buddy.name}</h3>
        <p>
          {countFrames(buddy)} frames · {buddy.fps} FPS ·{" "}
          {buddy.behaviorMode ?? "balanced"}
        </p>
      </div>
      {open && (
        <>
          <button
            className="export-button"
            onClick={(e) => {
              e.stopPropagation();
              onExport();
            }}
          >
            X
          </button>
          <button
            className="card-action danger"
            onClick={(e) => {
              e.stopPropagation();
              onDelete();
            }}
          >
            T
          </button>
          <button
            className={`visibility ${buddy.isVisibleOnScreen ? "visible" : ""}`}
            onClick={(e) => {
              e.stopPropagation();
              onToggle();
            }}
          >
            {buddy.isVisibleOnScreen ? "◉ Shown" : "⊘ Hidden"}
          </button>
        </>
      )}
      <button className={`visibility default-visibility ${buddy.isVisibleOnScreen ? "visible" : ""}`} onClick={(e) => { e.stopPropagation(); onToggle(); }}>
        {buddy.isVisibleOnScreen ? "Shown" : "Hidden"}
      </button>
      <button
        className="card-action card-menu-toggle"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        J
      </button>
    </article>
  );
}

function BuddyModal({
  initial,
  onClose,
  onSave,
}: {
  initial?: Buddy;
  onClose: () => void;
  onSave: (b: Buddy) => void;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [frameDuration, setFrameDuration] = useState<number | "">(Math.round(1000 / (initial?.fps ?? 8)));
  const safeDuration = Math.max(16, Number(frameDuration) || 125);
  const fps = Math.max(1, Math.round(1000 / safeDuration));
  const [mode, setMode] = useState<BehaviorMode>(
    initial?.behaviorMode ?? "balanced",
  );
  const [category, setCategory] = useState<AnimationCategory>("standby");
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<Record<string, Draft>>(() =>
    draftFrom(initial),
  );
  const addFiles = async (key: string, list: FileList | File[]) => {
    const files = [...list]
      .filter((f) => f.type === "image/png" || f.name.endsWith(".png"))
      .sort((a, b) => naturalSort(a.name, b.name));
    if (!files.length) return;
    const frames = await Promise.all(
      files.map(
        (f) =>
          new Promise<string>((resolve, reject) => {
            const r = new FileReader();
            r.onload = () => resolve(String(r.result));
            r.onerror = () => reject(r.error);
            r.readAsDataURL(f);
          }),
      ),
    );
    setDraft((d) => ({
      ...d,
      [key]: { frames, names: files.map((f) => f.name) },
    }));
  };
  const clearAnimation = (key: string) => setDraft((current) => ({ ...current, [key]: blank() }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setError("Nama Buddy wajib diisi.");
    if (!draft["standby.idling"]?.frames.length)
      return setError("Animasi idling wajib memiliki minimal satu frame.");
    const animations = emptyAnimations();
    Object.entries(draft).forEach(([key, value]) => {
      const [group, action] = key.split(".");
      if (group in animations && action)
        animations[group as AnimationCategory][action] = {
          frames: value.frames,
          frameDurations: value.frames.map(() => safeDuration),
        };
    });
    onSave({
      id: initial?.id || `${Date.now()}`,
      name: name.trim(),
      fps,
      behaviorMode: mode,
      isVisibleOnScreen: initial?.isVisibleOnScreen ?? true,
      animations,
    });
  };
  return (
    <div className="modal-backdrop">
      <form className="modal" onSubmit={submit}>
        <div className="modal-header">
          <h2>{initial ? "Edit Buddy" : "New Buddy"}</h2>
          <button type="button" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="form-row">
          <label>
            Buddy name
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label>
            Frame duration (ms)
            <input
              type="number"
              min="16"
              max="2000"
              value={frameDuration}
              onChange={(e) => setFrameDuration(e.target.value === "" ? "" : Math.min(2000, Math.max(0, Number(e.target.value))))}
            />
            <select aria-label="Recommended frame duration" value={frameDuration === "" ? "" : frameDuration} onChange={(e) => setFrameDuration(e.target.value === "" ? "" : Number(e.target.value))}>
              <option value="">Recommended durations</option>
              <option value="33">33 ms · 30 FPS</option>
              <option value="50">50 ms · 20 FPS</option>
              <option value="100">100 ms · 10 FPS</option>
              <option value="125">125 ms · 8 FPS</option>
              <option value="167">167 ms · 6 FPS</option>
              <option value="250">250 ms · 4 FPS</option>
              <option value="500">500 ms · 2 FPS</option>
            </select>
          </label>
          <label>
            Behavior
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as BehaviorMode)}
            >
              <option value="calm">Calm</option>
              <option value="balanced">Balanced</option>
              <option value="hyperactive">Hyperactive</option>
            </select>
          </label>
        </div>
        <p className="field-label">
          Animation frames <small>idling is required</small>
        </p>
        <div className="animation-tabs">
          {(Object.keys(animationActions) as AnimationCategory[]).map((key) => (
            <button
              type="button"
              className={category === key ? "active" : ""}
              onClick={() => setCategory(key)}
              key={key}
            >
              {key}
            </button>
          ))}
        </div>
        <div className="animation-slots">
          {animationActions[category].map((action) => (
            <AnimationSlot
              key={action}
              action={`${category}.${action}`}
              animation={draft[`${category}.${action}`] ?? blank()}
              fps={fps}
              onFiles={addFiles}
              onClear={() => clearAnimation(`${category}.${action}`)}
            />
          ))}
        </div>
        {error && <p className="form-error">{error}</p>}
        <div className="modal-actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary">
            {initial ? "Save Changes" : "Create Buddy"}
          </button>
        </div>
      </form>
    </div>
  );
}

function AnimationSlot({
  action,
  animation,
  fps,
  onFiles,
  onClear,
}: {
  action: string;
  animation: Draft;
  fps: number;
  onFiles: (key: string, files: FileList | File[]) => void;
  onClear: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [frame, setFrame] = useState(0);
  const frameRef = useRef(0);
  const label = action.split(".").pop() ?? action;
  useEffect(() => {
    if (!animation.frames.length) return;
    frameRef.current = 0;
    setFrame(0);
    animation.frames.forEach((source) => { const image = new Image(); image.src = source; });
    let previous = performance.now(); let elapsed = 0; let raf = 0;
    const tick = (time: number) => { const delta = Math.min(100, time - previous); previous = time; elapsed += delta; const duration = animation.frameDurations?.[frameRef.current] ?? 1000 / Math.max(1, fps); if (elapsed >= duration) { elapsed -= duration; frameRef.current = (frameRef.current + 1) % animation.frames.length; setFrame(frameRef.current); } raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [animation.frames, animation.frameDurations, fps]);
  return (
    <div
      className="animation-slot"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        onFiles(action, e.dataTransfer.files);
      }}
    >
      <div className="slot-preview">
        {animation.frames.length ? (
          <img src={animation.frames[frame]} alt={`${label} frame`} />
        ) : (
          <span>PNG</span>
        )}
      </div>
      <div className="slot-info">
        <div className="slot-title">
          <strong>{label}</strong>
          <span>{animation.frames.length} frames</span>
        </div>
        <p>
          {animation.names.length
            ? animation.names.join(" · ")
            : "Drop PNG frames here"}
        </p>
        <button type="button" onClick={() => input.current?.click()}>
          Choose PNGs
        </button>
        {animation.frames.length > 0 && (
          <button type="button" className="clear-animation" onClick={onClear}>
            Clear
          </button>
        )}
        <input
          ref={input}
          hidden
          type="file"
          accept="image/png,.png"
          multiple
          onChange={(e) => e.target.files && onFiles(action, e.target.files)}
        />
      </div>
    </div>
  );
}

function SettingsModal({ onClose }: { onClose: () => void }) {
  const [gap, setGap] = useState(
    Number(localStorage.getItem("pixbob-overlay-gap") ?? 48),
  );
  const save = async (e: FormEvent) => {
    e.preventDefault();
    localStorage.setItem("pixbob-overlay-gap", String(gap));
    try {
      await invoke("set_overlay_gap", { gap });
    } catch {
      // Browser preview does not expose the native Tauri command.
    }
    onClose();
  };
  return (
    <div className="modal-backdrop">
      <form className="modal" onSubmit={save}>
        <div className="modal-header">
          <h2>Overlay Settings</h2>
          <button type="button" onClick={onClose}>
            ×
          </button>
        </div>
        <label>
          Taskbar gap (px)
          <input
            type="number"
            min="0"
            max="300"
            value={gap}
            onChange={(e) => setGap(Number(e.target.value))}
          />
        </label>
        <div className="modal-actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary">Save Settings</button>
        </div>
      </form>
    </div>
  );
}
