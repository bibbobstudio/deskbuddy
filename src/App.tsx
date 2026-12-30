import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { loadBuddies, saveBuddies } from "./storage";
import {
  animationActionLabel,
  animationActions,
  emptyAnimations,
  defaultInteractionTriggers,
  normalizeInteractionTriggers,
  starterBuddies,
  type AnimationCategory,
  type Buddy,
  type BehaviorMode,
  type InteractionTriggers,
} from "./types";
import { exportBuddy, importBuddy } from "./zipService";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { save as saveFile } from "@tauri-apps/plugin-dialog";
import {
  disable as disableAutostart,
  enable as enableAutostart,
  isEnabled as isAutostartEnabled,
} from "@tauri-apps/plugin-autostart";
import { openUrl } from "@tauri-apps/plugin-opener";
import deskbuddyWordmark from "./assets/deskbuddy-wordmark.png";

type Draft = { frames: string[]; names: string[]; frameDurations?: number[] };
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
  const [deleting, setDeleting] = useState<Buddy | null>(null);
  const [openBuddyActions, setOpenBuddyActions] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    saveBuddies(buddies);
    const taskbarGap = Number(localStorage.getItem("pixbob-overlay-gap") ?? 0);
    const gravity = Number(localStorage.getItem("pixbob-overlay-gravity") ?? 550);
    const buddySize = Number(localStorage.getItem("pixbob-overlay-buddy-size") ?? 64);
    const limitThrowHeight = localStorage.getItem("pixbob-overlay-limit-throw-height") !== "false";
    const landOnWindows = localStorage.getItem("pixbob-overlay-land-on-windows") === "true";
    const shadowEnabled = localStorage.getItem("pixbob-overlay-shadow") !== "false";
    const shadowOpacity = Number(localStorage.getItem("pixbob-overlay-shadow-opacity") ?? 60);
    void invoke("sync_native_buddies", {
      buddies,
      taskbarGap: Number.isFinite(taskbarGap) ? Math.max(0, Math.min(300, taskbarGap)) : 0,
      gravity: Number.isFinite(gravity) ? Math.max(150, Math.min(1200, gravity)) : 550,
      buddySize: Number.isFinite(buddySize) ? Math.max(32, Math.min(128, buddySize)) : 64,
      limitThrowHeight,
      landOnWindows,
      shadowEnabled,
      shadowOpacity: Number.isFinite(shadowOpacity) ? Math.max(0, Math.min(100, shadowOpacity)) : 60,
    }).catch(() => undefined);
  }, [buddies]);
  useEffect(() => {
    const configuredKey = "pixbob-autostart-configured";
    if (!isTauri() || localStorage.getItem(configuredKey) === "true") return;
    let active = true;
    void (async () => {
      try {
        if (!(await isAutostartEnabled())) await enableAutostart();
        if (active) localStorage.setItem(configuredKey, "true");
      } catch (error) {
        console.error("Could not enable launch at startup", error);
      }
    })();
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => setNotice(""), 3000);
    return () => window.clearTimeout(timeout);
  }, [notice]);
  useEffect(() => {
    const storedGap = Number(localStorage.getItem("pixbob-overlay-gap") ?? 0);
    const gravity = Number(localStorage.getItem("pixbob-overlay-gravity") ?? 550);
    const buddySize = Number(localStorage.getItem("pixbob-overlay-buddy-size") ?? 64);
    const limitThrowHeight = localStorage.getItem("pixbob-overlay-limit-throw-height") !== "false";
    const landOnWindows = localStorage.getItem("pixbob-overlay-land-on-windows") === "true";
    const shadowEnabled = localStorage.getItem("pixbob-overlay-shadow") !== "false";
    const storedOpacity = Number(localStorage.getItem("pixbob-overlay-shadow-opacity") ?? 60);
    void invoke("set_native_overlay_settings", {
      taskbarGap: Number.isFinite(storedGap) ? Math.max(0, Math.min(300, storedGap)) : 0,
      gravity: Number.isFinite(gravity) ? Math.max(150, Math.min(1200, gravity)) : 550,
      buddySize: Number.isFinite(buddySize) ? Math.max(32, Math.min(128, buddySize)) : 64,
      limitThrowHeight,
      landOnWindows,
      shadowEnabled,
      shadowOpacity: Number.isFinite(storedOpacity) ? Math.max(0, Math.min(100, storedOpacity)) : 60,
    }).catch(() => {
      // Browser preview does not expose the native Tauri command.
    });
  }, []);
  const empty: Buddy = {
    id: "",
    name: "",
    fps: 8,
    behaviorMode: "balanced",
    isVisibleOnScreen: true,
    animations: emptyAnimations(),
    interactionTriggers: defaultInteractionTriggers(),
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
    try {
      const blob = await exportBuddy(buddy);
      const filename = `${buddy.name}.zip`;
      if (isTauri()) {
        const path = await saveFile({
          defaultPath: filename,
          filters: [{ name: "ZIP archive", extensions: ["zip"] }],
        });
        if (!path) return;
        const contents = Array.from(new Uint8Array(await blob.arrayBuffer()));
        await invoke("write_export_file", { path, contents });
        setNotice("Buddy exported successfully.");
        return;
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Buddy export failed.");
    }
  };
  return (
    <main
      className="app-shell"
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) event.preventDefault();
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        const target = event.target as HTMLElement;
        if (target.closest(".animation-slot, .frame-editor-modal")) return;
        const archive = Array.from(event.dataTransfer.files).find((file) =>
          file.name.toLowerCase().endsWith(".zip"),
        );
        if (archive) void upload(archive);
        else setNotice("Drop PNG files onto an animation slot, or drop a Buddy ZIP to import it.");
      }}
      onClickCapture={(e) => {
        if ((e.target as HTMLElement).closest(".icon-button")) {
          e.stopPropagation();
          setSettingsOpen(true);
        }
      }}
    >
      <header className="topbar">
        <div className="brand">
          <img
            className="brand-wordmark"
            src={deskbuddyWordmark}
            alt="Desk Buddy"
          />
        </div>
        <div className="actions">
          <button className="primary" onClick={() => setEditing(empty)}>
            New Buddy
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
          <button
            type="button"
            className="shop-link-button"
            aria-label="Buddy Shop"
            title="Buddy Shop"
            onClick={() => {
              if (isTauri()) void openUrl("https://pixbob.itch.io").catch(console.error);
              else window.open("https://pixbob.itch.io", "_blank", "noopener,noreferrer");
            }}
          >
            J
          </button>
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
              actionsOpen={openBuddyActions === b.id}
              onToggleActions={() =>
                setOpenBuddyActions((current) => current === b.id ? null : b.id)
              }
              onEdit={() => setEditing(b)}
              onDelete={() => setDeleting(b)}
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
      </section>
      <footer className="app-footer">
        <a
          className="footer-cta footer-cta-custom"
          href="https://vgen.co/bibbob"
          target="_blank"
          rel="noreferrer"
          onClick={(event) => {
            if (!isTauri()) return;
            event.preventDefault();
            void openUrl("https://vgen.co/bibbob").catch(console.error);
          }}
        >
          Custom Buddy
        </a>
      </footer>
      {notice && <div className="notice">{notice}</div>}
      {editing && (
        <BuddyModal
          initial={editing.id ? editing : undefined}
          onClose={() => setEditing(null)}
          onSave={save}
        />
      )}
      {deleting && (
        <DeleteBuddyDialog
          buddyName={deleting.name}
          onCancel={() => setDeleting(null)}
          onConfirm={() => {
            setBuddies((list) => list.filter((buddy) => buddy.id !== deleting.id));
            setDeleting(null);
          }}
        />
      )}
      {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} />}
    </main>
  );
}

function DeleteBuddyDialog({
  buddyName,
  onCancel,
  onConfirm,
}: {
  buddyName: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div
      className="modal-backdrop delete-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
    >
      <section
        className="modal delete-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-describedby="delete-buddy-message"
      >
        <p id="delete-buddy-message">
          Are you sure you want to delete <strong>{buddyName}</strong>?
        </p>
        <div className="modal-actions">
          <button type="button" onClick={onCancel} autoFocus>
            Cancel
          </button>
          <button type="button" className="delete-confirm-button" onClick={onConfirm}>
            Delete Buddy
          </button>
        </div>
      </section>
    </div>
  );
}

function BuddyCard({
  buddy,
  actionsOpen,
  onToggleActions,
  onEdit,
  onDelete,
  onExport,
  onToggle,
}: {
  buddy: Buddy;
  actionsOpen: boolean;
  onToggleActions: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onExport: () => void;
  onToggle: () => void;
}) {
  const preview = buddy.animations.standby.idling?.frames[0];
  return (
    <article
      className={`buddy-card ${actionsOpen ? "actions-open" : ""}`}
      onClick={onEdit}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onToggleActions();
      }}
    >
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
      {actionsOpen && (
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
      <button
        className={`visibility default-visibility ${buddy.isVisibleOnScreen ? "visible" : ""}`}
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
      >
        {buddy.isVisibleOnScreen ? "Shown" : "Hidden"}
      </button>
      <button
        className="card-action card-menu-toggle"
        onClick={(e) => {
          e.stopPropagation();
          onToggleActions();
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
  const [frameDuration, setFrameDuration] = useState<number | "">(
    Math.round(1000 / (initial?.fps ?? 8)),
  );
  const safeDuration = Math.max(16, Number(frameDuration) || 125);
  const fps = Math.max(1, Math.round(1000 / safeDuration));
  const [mode, setMode] = useState<BehaviorMode>(
    initial?.behaviorMode ?? "balanced",
  );
  const [category, setCategory] = useState<AnimationCategory | "triggers">("standby");
  const [interactionTriggers, setInteractionTriggers] = useState<InteractionTriggers>(
    () => normalizeInteractionTriggers(
      initial?.interactionTriggers,
      initial?.animations,
    ),
  );
  const [editingAction, setEditingAction] = useState<string | null>(null);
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
  const clearAnimation = (key: string) =>
    setDraft((current) => ({ ...current, [key]: blank() }));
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
      interactionTriggers,
    });
  };
  return (
    <div className="modal-backdrop">
      <form className="modal buddy-modal" onSubmit={submit}>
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
            <select
              value={frameDuration === "" ? "" : frameDuration}
              onChange={(e) => setFrameDuration(Number(e.target.value))}
            >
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
          {category === "triggers" ? "Buddy Triggers" : "Animation frames"}
          {category !== "triggers" && <small>idling is required</small>}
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
          <button
            type="button"
            className={category === "triggers" ? "active" : ""}
            onClick={() => setCategory("triggers")}
          >
            Triggers
          </button>
          <button
            type="button"
            className="add-frame-tile"
          >
            <span>＋</span>
            <strong>Add Frame</strong>
          </button>
        </div>
        <div className="animation-slots">
          {category === "triggers" ? (
            <InteractionTriggerEditor
              draft={draft}
              triggers={interactionTriggers}
              onChange={setInteractionTriggers}
            />
          ) : (
            animationActions[category].map((action) => (
              <AnimationSlot
                key={action}
                action={`${category}.${action}`}
                animation={draft[`${category}.${action}`] ?? blank()}
                fps={fps}
                onFiles={addFiles}
                onEdit={() => setEditingAction(`${category}.${action}`)}
                onClear={() => clearAnimation(`${category}.${action}`)}
              />
            ))
          )}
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
      {editingAction && (
        <FrameEditorModal
          action={editingAction}
          draft={draft[editingAction] ?? blank()}
          onClose={() => setEditingAction(null)}
          onSave={(value) => {
            setDraft((current) => ({ ...current, [editingAction]: value }));
            setEditingAction(null);
          }}
        />
      )}
    </div>
  );
}

function InteractionTriggerEditor({
  draft,
  triggers,
  onChange,
}: {
  draft: Record<string, Draft>;
  triggers: InteractionTriggers;
  onChange: (value: InteractionTriggers) => void;
}) {
  const configured = new Set(Object.values(triggers));
  const animationKeys = (Object.keys(animationActions) as AnimationCategory[])
    .flatMap((group) =>
      animationActions[group]
        .map((action) => `${group}.${action}`)
        .filter((key) => (draft[key]?.frames.length ?? 0) > 0 || configured.has(key)),
    );
  const update = (key: keyof InteractionTriggers, value: string) =>
    onChange({ ...triggers, [key]: value });
  const label = (key: string) => {
    if (key === "none") return "No animation";
    if (key === "random:standby") return "Random Standby animation";
    if (key === "random:move") return "Random Move animation";
    const [group, action] = key.split(".");
    return `${group[0]?.toUpperCase()}${group.slice(1)} · ${animationActionLabel(action ?? "")}`;
  };
  const options = [
    { value: "random:standby", label: "Random Standby animation", group: "Trigger behavior" },
    { value: "random:move", label: "Random Move animation", group: "Trigger behavior" },
    { value: "none", label: "No animation", group: "Trigger behavior" },
    ...animationKeys.map((key) => ({
      value: key,
      label: `${label(key)}${(draft[key]?.frames.length ?? 0) === 0 ? " · no frames" : ""}`,
      group: "Buddy animations",
    })),
  ];
  const selector = (key: keyof InteractionTriggers, title: string) => (
    <div className="interaction-trigger-row" key={key}>
      <span>{title}</span>
      <TriggerDropdown
        value={triggers[key]}
        options={options}
        onChange={(value) => update(key, value)}
      />
    </div>
  );
  return (
    <div className="interaction-trigger-editor">
      {selector("click", "Click Buddy")}
      {selector("doubleClick", "Double-click Buddy")}
      {selector("scroll", "Scroll over Buddy")}
    </div>
  );
}

type TriggerOption = { value: string; label: string; group: string };

function TriggerDropdown({
  value,
  options,
  onChange,
}: {
  value: string;
  options: TriggerOption[];
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{
    left: number;
    top: number;
    width: number;
    maxHeight: number;
  } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const selected = options.find((option) => option.value === value)?.label ?? value;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!buttonRef.current?.contains(target) && !menuRef.current?.contains(target))
        setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const toggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const margin = 12;
    const desiredHeight = Math.min(340, window.innerHeight - margin * 2);
    const below = window.innerHeight - rect.bottom - margin;
    const above = rect.top - margin;
    const showBelow = below >= Math.min(180, desiredHeight);
    const maxHeight = Math.max(120, Math.min(desiredHeight, showBelow ? below : above));
    const top = showBelow ? rect.bottom + 4 : Math.max(margin, rect.top - maxHeight - 4);
    setPosition({
      left: Math.min(rect.left, window.innerWidth - rect.width - margin),
      top,
      width: rect.width,
      maxHeight,
    });
    setOpen(true);
  };

  let previousGroup = "";
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={`trigger-dropdown-button${open ? " open" : ""}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={toggle}
      >
        <span>{selected}</span>
        <span className="trigger-dropdown-caret" aria-hidden="true" />
      </button>
      {open && position && (
        <div
          ref={menuRef}
          className="trigger-dropdown-menu"
          role="listbox"
          style={position}
        >
          {options.map((option) => {
            const showGroup = option.group !== previousGroup;
            previousGroup = option.group;
            return (
              <div key={option.value}>
                {showGroup && <div className="trigger-dropdown-group">{option.group}</div>}
                <button
                  type="button"
                  role="option"
                  aria-selected={option.value === value}
                  className={`trigger-dropdown-option${option.value === value ? " selected" : ""}`}
                  onClick={() => {
                    onChange(option.value);
                    setOpen(false);
                    buttonRef.current?.focus();
                  }}
                >
                  {option.label}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

function AnimationSlot({
  action,
  animation,
  fps,
  onFiles,
  onClear,
  onEdit,
}: {
  action: string;
  animation: Draft;
  fps: number;
  onFiles: (key: string, files: FileList | File[]) => void;
  onClear: () => void;
  onEdit: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [frame, setFrame] = useState(0);
  const frameRef = useRef(0);
  const label = animationActionLabel(action.split(".").pop() ?? action);
  useEffect(() => {
    if (!animation.frames.length) return;
    frameRef.current = 0;
    setFrame(0);
    animation.frames.forEach((source) => {
      const image = new Image();
      image.src = source;
    });
    let previous = performance.now();
    let elapsed = 0;
    let raf = 0;
    const tick = (time: number) => {
      const delta = Math.min(100, time - previous);
      previous = time;
      elapsed += delta;
      const duration =
        animation.frameDurations?.[frameRef.current] ?? 1000 / Math.max(1, fps);
      if (elapsed >= duration) {
        elapsed -= duration;
        frameRef.current = (frameRef.current + 1) % animation.frames.length;
        setFrame(frameRef.current);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [animation.frames, animation.frameDurations, fps]);
  return (
    <div
      className="animation-slot"
      onClick={(event) => {
        const target = event.target as HTMLElement;
        if (target.closest("button, input")) return;
        onEdit();
      }}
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
        <button
          type="button"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            input.current?.click();
          }}
        >
          Choose PNGs
        </button>
        {animation.frames.length > 0 && (
          <button
            type="button"
            className="clear-animation"
            onClick={(event) => {
              event.stopPropagation();
              onClear();
            }}
          >
            Clear
          </button>
        )}
        <input
          ref={input}
          hidden
          type="file"
          accept="image/png,.png"
          multiple
          onPointerDown={(event) => event.stopPropagation()}
          onChange={(event) => {
            event.stopPropagation();
            if (event.target.files) onFiles(action, event.target.files);
          }}
        />
      </div>
    </div>
  );
}

function FrameEditorModal({
  action,
  draft,
  onClose,
  onSave,
}: {
  action: string;
  draft: Draft;
  onClose: () => void;
  onSave: (draft: Draft) => void;
}) {
  const [frames, setFrames] = useState(draft.frames);
  const [names, setNames] = useState(draft.names);
  const [durations, setDurations] = useState(
    draft.frameDurations ?? draft.frames.map(() => 125),
  );
  const [previewFrame, setPreviewFrame] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const label = animationActionLabel(action.split(".").pop() ?? action);
  const add = async (files: FileList) => {
    const selected = [...files].filter(
      (file) => file.type === "image/png" || file.name.endsWith(".png"),
    );
    const images = await Promise.all(
      selected.map(
        (file) =>
          new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(file);
          }),
      ),
    );
    setFrames((current) => [...current, ...images]);
    setNames((current) => [...current, ...selected.map((file) => file.name)]);
    setDurations((current) => [...current, ...images.map(() => 125)]);
  };
  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= frames.length) return;
    const swap = <T,>(items: T[]) => {
      const next = [...items];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    };
    setFrames(swap(frames));
    setNames(swap(names));
    setDurations(swap(durations));
  };
  useEffect(() => {
    if (!frames.length) return;
    const timer = window.setTimeout(
      () => setPreviewFrame((current) => (current + 1) % frames.length),
      durations[previewFrame] ?? 125,
    );
    return () => window.clearTimeout(timer);
  }, [frames, durations, previewFrame]);
  return (
    <div className="modal-backdrop frame-editor-backdrop">
      <form
        className="modal frame-editor-modal"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          void add(event.dataTransfer.files);
        }}
        onSubmit={(event) => {
          event.preventDefault();
          onSave({ frames, names, frameDurations: durations });
        }}
      >
        <div className="modal-header">
          <div>
            <p className="eyebrow">ANIMATION EDITOR</p>
            <h2>{label}</h2>
          </div>
          <button type="button" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="animation-preview-fixed">
          <div className="animation-preview-tile">
            {frames[previewFrame] ? (
              <img src={frames[previewFrame]} alt="Animation preview" />
            ) : (
              <span>Preview</span>
            )}
            <small>Preview</small>
          </div>
        </div>
        <div className="frame-editor-list">
          {frames.map((frame, index) => (
            <div className="frame-editor-item" key={`${names[index]}-${index}`}>
              <img src={frame} alt={`${label} frame ${index + 1}`} />
              <button
                type="button"
                className="frame-delete"
                onClick={() => {
                  setFrames((current) => current.filter((_, i) => i !== index));
                  setNames((current) => current.filter((_, i) => i !== index));
                  setDurations((current) =>
                    current.filter((_, i) => i !== index),
                  );
                }}
              >
                ×
              </button>
              <select
                value={durations[index] ?? 125}
                onChange={(event) =>
                  setDurations((current) =>
                    current.map((duration, i) =>
                      i === index ? Number(event.target.value) : duration,
                    ),
                  )
                }
              >
                <option value="33">33ms</option>
                <option value="50">50ms</option>
                <option value="100">100ms</option>
                <option value="125">125ms</option>
                <option value="167">167ms</option>
                <option value="250">250ms</option>
                <option value="500">500ms</option>
              </select>
              <button
                type="button"
                className="frame-move-left"
                disabled={index === 0}
                onClick={() => move(index, -1)}
              >
                ↑
              </button>
              <button
                type="button"
                className="frame-move-right"
                disabled={index === frames.length - 1}
                onClick={() => move(index, 1)}
              >
                ↓
              </button>
              <button
                type="button"
                className="clear-animation"
                onClick={() => {
                  setFrames((current) => current.filter((_, i) => i !== index));
                  setNames((current) => current.filter((_, i) => i !== index));
                  setDurations((current) =>
                    current.filter((_, i) => i !== index),
                  );
                }}
              >
                ×
              </button>
            </div>
          ))}
          <button
            type="button"
            className="add-frame-tile"
            onClick={() => input.current?.click()}
          >
            <span>＋</span>
            <strong>Add Frame</strong>
          </button>
        </div>
        <button
          className="legacy-add-frames"
          type="button"
          onClick={() => input.current?.click()}
        >
          ＋ Add PNG frames
        </button>
        <input
          ref={input}
          hidden
          type="file"
          accept="image/png,.png"
          multiple
          onChange={(event) => event.target.files && add(event.target.files)}
        />
        <div className="modal-actions">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary">Save Animation</button>
        </div>
      </form>
    </div>
  );
}

function SettingsModal({ onClose }: { onClose: () => void }) {
  const [activeRange, setActiveRange] = useState<"buddy-size" | "gravity" | "shadow-opacity" | null>(null);
  const rangeValueTimeout = useRef<number | undefined>(undefined);
  const [gap, setGap] = useState(
    Number(localStorage.getItem("pixbob-overlay-gap") ?? 0),
  );
  const [gravity, setGravity] = useState(() => {
    const stored = Number(localStorage.getItem("pixbob-overlay-gravity") ?? 550);
    return Number.isFinite(stored) ? Math.max(150, Math.min(1200, stored)) : 550;
  });
  const [buddySize, setBuddySize] = useState(() => {
    const stored = Number(localStorage.getItem("pixbob-overlay-buddy-size") ?? 64);
    return Number.isFinite(stored) ? Math.max(32, Math.min(128, stored)) : 64;
  });
  const [limitThrowHeight, setLimitThrowHeight] = useState(
    () => localStorage.getItem("pixbob-overlay-limit-throw-height") !== "false",
  );
  const [landOnWindows, setLandOnWindows] = useState(
    () => localStorage.getItem("pixbob-overlay-land-on-windows") === "true",
  );
  const [shadowEnabled, setShadowEnabled] = useState(
    () => localStorage.getItem("pixbob-overlay-shadow") !== "false",
  );
  const [shadowOpacity, setShadowOpacity] = useState(() => {
    const stored = Number(localStorage.getItem("pixbob-overlay-shadow-opacity") ?? 60);
    return Number.isFinite(stored) ? Math.max(0, Math.min(100, stored)) : 60;
  });
  const [launchAtStartup, setLaunchAtStartup] = useState(true);
  const initialOverlaySettings = useRef({
    taskbarGap: gap,
    gravity,
    buddySize,
    limitThrowHeight,
    landOnWindows,
    shadowEnabled,
    shadowOpacity,
  });
  const showRangeValue = (range: "buddy-size" | "gravity" | "shadow-opacity") => {
    if (rangeValueTimeout.current !== undefined) {
      window.clearTimeout(rangeValueTimeout.current);
    }
    setActiveRange(range);
  };
  const hideRangeValueSoon = () => {
    if (rangeValueTimeout.current !== undefined) {
      window.clearTimeout(rangeValueTimeout.current);
    }
    rangeValueTimeout.current = window.setTimeout(() => {
      setActiveRange(null);
      rangeValueTimeout.current = undefined;
    }, 850);
  };
  useEffect(() => () => {
    if (rangeValueTimeout.current !== undefined) {
      window.clearTimeout(rangeValueTimeout.current);
    }
  }, []);
  useEffect(() => {
    if (!isTauri()) return;
    void isAutostartEnabled()
      .then(setLaunchAtStartup)
      .catch((error) => console.error("Could not read launch at startup setting", error));
  }, []);
  useEffect(() => {
    void invoke("set_native_overlay_settings", {
      taskbarGap: gap,
      gravity,
      buddySize,
      limitThrowHeight,
      landOnWindows,
      shadowEnabled,
      shadowOpacity,
    }).catch(() => {
      // Browser preview does not expose the native Tauri command.
    });
  }, [gap, gravity, buddySize, limitThrowHeight, landOnWindows, shadowEnabled, shadowOpacity]);
  const cancel = async () => {
    try {
      await invoke("set_native_overlay_settings", initialOverlaySettings.current);
    } catch {
      // Browser preview does not expose the native Tauri command.
    }
    onClose();
  };
  const save = async (e: FormEvent) => {
    e.preventDefault();
    localStorage.setItem("pixbob-overlay-gap", String(gap));
    localStorage.setItem("pixbob-overlay-gravity", String(gravity));
    localStorage.setItem("pixbob-overlay-buddy-size", String(buddySize));
    localStorage.setItem("pixbob-overlay-limit-throw-height", String(limitThrowHeight));
    localStorage.setItem("pixbob-overlay-land-on-windows", String(landOnWindows));
    localStorage.setItem("pixbob-overlay-shadow", String(shadowEnabled));
    localStorage.setItem("pixbob-overlay-shadow-opacity", String(shadowOpacity));
    if (isTauri()) {
      try {
        if (launchAtStartup) await enableAutostart();
        else await disableAutostart();
        localStorage.setItem("pixbob-autostart-configured", "true");
      } catch (error) {
        console.error("Could not update launch at startup setting", error);
      }
    }
    try {
      await invoke("set_native_overlay_settings", {
        taskbarGap: gap,
        gravity,
        buddySize,
        limitThrowHeight,
        landOnWindows,
        shadowEnabled,
        shadowOpacity,
      });
    } catch {
      // Browser preview does not expose the native Tauri command.
    }
    onClose();
  };
  return (
    <div className="modal-backdrop">
      <form className="modal settings-modal" onSubmit={save}>
        <div className="modal-header">
          <h2>Overlay Settings</h2>
          <button type="button" onClick={() => void cancel()}>
            ×
          </button>
        </div>
        <div className="settings-modal-body">
        <section className="settings-group">
          <h3>Display &amp; Position</h3>
          <label className="settings-row">
            <span>Taskbar gap (px)</span>
            <input
              type="number"
              min="0"
              max="300"
              value={gap}
              onChange={(e) => setGap(Number(e.target.value))}
            />
          </label>
          <label className="shadow-opacity-setting">
            <span>Buddy size</span>
            <div className="settings-range-wrap">
              <input
                type="range"
                style={{ "--range-progress": `${((buddySize - 32) / 96) * 100}%` } as CSSProperties}
                min="32"
                max="128"
                step="4"
                value={buddySize}
                onPointerDown={() => showRangeValue("buddy-size")}
                onPointerUp={hideRangeValueSoon}
                onPointerCancel={hideRangeValueSoon}
                onKeyDown={() => showRangeValue("buddy-size")}
                onKeyUp={hideRangeValueSoon}
                onBlur={hideRangeValueSoon}
                onChange={(event) => setBuddySize(Number(event.target.value))}
              />
              {activeRange === "buddy-size" && (
                <output
                  className="range-value-bubble"
                  style={{ left: `${((buddySize - 32) / 96) * 100}%` }}
                >
                  {buddySize} px
                </output>
              )}
            </div>
          </label>
          <label className="settings-row buddy-shadow-row">
            <span>Buddy Shadow</span>
            <span className="switch-control">
              <input
                type="checkbox"
                checked={shadowEnabled}
                onChange={(e) => setShadowEnabled(e.target.checked)}
              />
              <span className="switch-track" aria-hidden="true" />
              <span className="switch-state">{shadowEnabled ? "On" : "Off"}</span>
            </span>
          </label>
          {shadowEnabled && (
            <label className="shadow-opacity-setting">
              <span>Shadow opacity</span>
              <div className="settings-range-wrap">
                <input
                  type="range"
                  style={{ "--range-progress": `${shadowOpacity}%` } as CSSProperties}
                  min="0"
                  max="100"
                  step="5"
                  value={shadowOpacity}
                  onPointerDown={() => showRangeValue("shadow-opacity")}
                  onPointerUp={hideRangeValueSoon}
                  onPointerCancel={hideRangeValueSoon}
                  onKeyDown={() => showRangeValue("shadow-opacity")}
                  onKeyUp={hideRangeValueSoon}
                  onBlur={hideRangeValueSoon}
                  onChange={(event) => setShadowOpacity(Number(event.target.value))}
                />
                {activeRange === "shadow-opacity" && (
                  <output
                    className="range-value-bubble"
                    style={{ left: `${shadowOpacity}%` }}
                  >
                    {shadowOpacity}%
                  </output>
                )}
              </div>
            </label>
          )}
        </section>
        <section className="settings-group">
          <h3>Movement</h3>
          <label className="shadow-opacity-setting">
            <span>Fall gravity</span>
            <div className="settings-range-wrap">
              <input
                type="range"
                style={{ "--range-progress": `${((gravity - 150) / 1050) * 100}%` } as CSSProperties}
                min="150"
                max="1200"
                step="25"
                value={gravity}
                onPointerDown={() => showRangeValue("gravity")}
                onPointerUp={hideRangeValueSoon}
                onPointerCancel={hideRangeValueSoon}
                onKeyDown={() => showRangeValue("gravity")}
                onKeyUp={hideRangeValueSoon}
                onBlur={hideRangeValueSoon}
                onChange={(event) => setGravity(Number(event.target.value))}
              />
              {activeRange === "gravity" && (
                <output
                  className="range-value-bubble"
                  style={{ left: `${((gravity - 150) / 1050) * 100}%` }}
                >
                  {gravity}
                </output>
              )}
            </div>
          </label>
          <label className="settings-row buddy-shadow-row">
            <span>Top screen limit</span>
            <span className="switch-control">
              <input
                type="checkbox"
                checked={limitThrowHeight}
                onChange={(event) => setLimitThrowHeight(event.target.checked)}
              />
              <span className="switch-track" aria-hidden="true" />
              <span className="switch-state">{limitThrowHeight ? "On" : "Off"}</span>
            </span>
          </label>
          <label className="settings-row buddy-shadow-row">
            <span>Land on active window</span>
            <span className="switch-control">
              <input
                type="checkbox"
                checked={landOnWindows}
                onChange={(event) => setLandOnWindows(event.target.checked)}
              />
              <span className="switch-track" aria-hidden="true" />
              <span className="switch-state">{landOnWindows ? "On" : "Off"}</span>
            </span>
          </label>
        </section>
        <section className="settings-group">
          <h3>Application</h3>
          <label className="settings-row">
            <span>Launch at startup</span>
            <span className="switch-control">
              <input
                type="checkbox"
                checked={launchAtStartup}
                onChange={(event) => setLaunchAtStartup(event.target.checked)}
              />
              <span className="switch-track" aria-hidden="true" />
              <span className="switch-state">{launchAtStartup ? "On" : "Off"}</span>
            </span>
          </label>
        </section>
        </div>
        <div className="modal-actions">
          <button type="button" onClick={() => void cancel()}>
            Cancel
          </button>
          <button className="primary">Save Settings</button>
        </div>
      </form>
    </div>
  );
}
