import { useEffect, useRef, useState, type FormEvent } from 'react';
import { loadBuddies, saveBuddies } from './storage';
import { animationActions, emptyAnimations, starterBuddies, type AnimationCategory, type Buddy, type BehaviorMode } from './types';
import { exportBuddy, importBuddy } from './zipService';
import { emitTo } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';

type Draft = { frames: string[]; names: string[] };
const blank = (): Draft => ({ frames: [], names: [] });
const countFrames = (buddy: Buddy) => Object.values(buddy.animations).flatMap((group) => Object.values(group)).reduce((total, animation) => total + animation.frames.length, 0);
const naturalSort = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
const draftFromBuddy = (buddy?: Buddy) => Object.fromEntries((Object.entries(buddy?.animations ?? emptyAnimations()) as [string, Record<string, { frames: string[] }>][]).flatMap(([category, actions]) => Object.entries(actions).map(([action, data]) => [`${category}.${action}`, { frames: data.frames, names: data.frames.map((_, index) => `frame_${index + 1}.png`) }])));

export default function App() {
  const [buddies, setBuddies] = useState<Buddy[]>(() => loadBuddies(starterBuddies));
  const [editing, setEditing] = useState<Buddy | null>(null);
  const [notice, setNotice] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const importInput = useRef<HTMLInputElement>(null);
  useEffect(() => saveBuddies(buddies), [buddies]);
  useEffect(() => { const button = document.querySelector<HTMLButtonElement>('.icon-button'); if (!button) return; const openSettings = () => setSettingsOpen(true); button.addEventListener('click', openSettings); return () => button.removeEventListener('click', openSettings); }, []);

  const saveBuddy = (buddy: Buddy) => { setBuddies((list) => list.some((item) => item.id === buddy.id) ? list.map((item) => item.id === buddy.id ? buddy : item) : [...list, buddy]); setEditing(null); };
  const toggle = (id: string) => setBuddies((list) => list.map((buddy) => buddy.id === id ? { ...buddy, isVisibleOnScreen: !buddy.isVisibleOnScreen } : buddy));
  const remove = (buddy: Buddy) => { if (confirm(`Hapus Buddy “${buddy.name}”?`)) setBuddies((list) => list.filter((item) => item.id !== buddy.id)); };
  const download = async (buddy: Buddy) => { try { const blob = await exportBuddy(buddy); const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = `${buddy.name.replace(/[^a-z0-9]+/gi, '-')}.zip`; link.click(); URL.revokeObjectURL(url); setNotice('Buddy berhasil diekspor.'); } catch { setNotice('Export ZIP gagal.'); } };
  const upload = async (file: File) => { try { const buddy = await importBuddy(file); setBuddies((list) => [...list, buddy]); setNotice('Buddy berhasil diimpor.'); } catch (error) { setNotice(error instanceof Error ? error.message : 'ZIP tidak valid.'); } finally { if (importInput.current) importInput.current.value = ''; } };

  const newBuddy: Buddy = { id: '', name: '', fps: 8, behaviorMode: 'balanced', isVisibleOnScreen: true, animations: emptyAnimations() };
  return <main className="app-shell" onClickCapture={(event) => { if ((event.target as HTMLElement).closest('.icon-button')) { event.stopPropagation(); setSettingsOpen(true); } }}>
    <header className="topbar">
      <div className="brand"><span className="brand-mark">✦</span><div><h1>PixBob</h1><p>DeskBuddy</p></div></div>
      <div className="actions"><button className="primary" onClick={() => setEditing(newBuddy)}>＋ New Buddy</button><button onClick={() => importInput.current?.click()}>⇩ Import ZIP</button><input ref={importInput} hidden type="file" accept=".zip,application/zip" onChange={(event) => event.target.files?.[0] && upload(event.target.files[0])} /><button className="icon-button" onClick={() => alert('Settings — segera hadir')}>⚙</button></div>
    </header>
    <section className="content"><div className="section-heading"><div><p className="eyebrow">YOUR COLLECTION</p><h2>Buddy List <span>{buddies.length}</span></h2></div><p className="status-dot">● All synced</p></div>
      <div className="buddy-list">{buddies.map((buddy) => <BuddyCard key={buddy.id} buddy={buddy} onEdit={() => setEditing(buddy)} onDelete={() => remove(buddy)} onExport={() => download(buddy)} onToggle={() => toggle(buddy.id)} />)}</div>
      <div className="hint"><span>✦</span><p><strong>Tip</strong><br />Buddy aktif akan memilih perilaku sesuai mode dan animasi yang tersedia.</p></div>
    </section>
    <footer><span>PixBob DeskBuddy</span><span>Stage 4 · ZIP Library</span></footer>
    {notice && <div className="notice" role="status">{notice}<button onClick={() => setNotice('')}>×</button></div>}
    {editing && <BuddyModal initial={editing.id ? editing : undefined} onClose={() => setEditing(null)} onSave={saveBuddy} />}
    {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} />}
  </main>;
}

function BuddyCard({ buddy, onEdit, onDelete, onExport, onToggle }: { buddy: Buddy; onEdit: () => void; onDelete: () => void; onExport: () => void; onToggle: () => void }) {
  const preview = buddy.animations.standby.idling?.frames[0];
  return <article className="buddy-card">
    <div className="avatar">{preview ? <img src={preview} alt={`${buddy.name} preview`} /> : <span>🤖</span>}</div>
    <div className="buddy-info"><h3>{buddy.name}</h3><p>{countFrames(buddy)} frames · {buddy.fps} FPS · {buddy.behaviorMode ?? 'balanced'}</p></div>
    <button className="card-action" onClick={onEdit}>Edit</button><button className="export-button" onClick={onExport}>⇧ ZIP</button><button className="card-action danger" onClick={onDelete}>Delete</button><button className={`visibility ${buddy.isVisibleOnScreen ? 'visible' : ''}`} onClick={onToggle}>{buddy.isVisibleOnScreen ? '◉ Shown' : '⊘ Hidden'}</button>
  </article>;
}

function BuddyModal({ initial, onClose, onSave }: { initial?: Buddy; onClose: () => void; onSave: (buddy: Buddy) => void }) {
  const [name, setName] = useState(initial?.name ?? ''); const [fps, setFps] = useState(initial?.fps ?? 8); const [mode, setMode] = useState<BehaviorMode>(initial?.behaviorMode ?? 'balanced'); const [error, setError] = useState(''); const [draft, setDraft] = useState<Record<string, Draft>>(() => draftFromBuddy(initial));
  const addFiles = async (key: string, list: FileList | File[]) => { const files = [...list].filter((file) => file.type === 'image/png' || file.name.toLowerCase().endsWith('.png')).sort((a, b) => naturalSort(a.name, b.name)); if (!files.length) return; const frames = await Promise.all(files.map((file) => new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(reader.error); reader.readAsDataURL(file); }))); setDraft((current) => ({ ...current, [key]: { frames, names: files.map((file) => file.name) } })); };
  const submit = (event: FormEvent) => { event.preventDefault(); if (!name.trim()) return setError('Nama Buddy wajib diisi.'); if (!draft['standby.idling']?.frames.length) return setError('standby.idling wajib memiliki minimal satu frame.'); const animations = emptyAnimations(); Object.entries(draft).forEach(([key, value]) => { const [category, action] = key.split('.'); if (category in animations && action) animations[category as AnimationCategory][action] = { frames: value.frames }; }); onSave({ id: initial?.id || `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now()}`, name: name.trim(), fps, behaviorMode: mode, isVisibleOnScreen: initial?.isVisibleOnScreen ?? true, animations }); };
  return <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}><form className="modal" onSubmit={submit}><div className="modal-header"><div><p className="eyebrow">{initial ? 'EDIT BUDDY' : 'NEW CREATION'}</p><h2>{initial ? 'Edit Buddy' : 'New Buddy'}</h2></div><button type="button" className="close-button" onClick={onClose}>×</button></div><div className="form-row"><label>Buddy name<input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Pixel Fox" /></label><label className="fps-field">FPS<input type="number" min="1" max="60" value={fps} onChange={(event) => setFps(Math.min(60, Math.max(1, Number(event.target.value) || 1)))} /></label><label>Behavior<select value={mode} onChange={(event) => setMode(event.target.value as BehaviorMode)}><option value="calm">Calm</option><option value="balanced">Balanced</option><option value="hyperactive">Hyperactive</option></select></label></div><p className="field-label">Animation frames <small>standby.idling is required</small></p><div className="animation-slots">{(Object.entries(animationActions) as [AnimationCategory, string[]][]).map(([category, actions]) => <div className="category-group" key={category}><p className="category-title">{category}</p>{actions.map((action) => <AnimationSlot key={`${category}.${action}`} action={`${category}.${action}`} animation={draft[`${category}.${action}`] ?? blank()} fps={fps} onFiles={addFiles} />)}</div>)}</div>{error && <p className="form-error">{error}</p>}<div className="modal-actions"><button type="button" onClick={onClose}>Cancel</button><button className="primary" type="submit">{initial ? 'Save Changes' : 'Create Buddy'}</button></div></form></div>;
}

function AnimationSlot({ action, animation, fps, onFiles }: { action: string; animation: Draft; fps: number; onFiles: (key: string, files: FileList | File[]) => void }) { const input = useRef<HTMLInputElement>(null); const [frame, setFrame] = useState(0); const label = action.split('.').pop() ?? action; useEffect(() => { if (!animation.frames.length) return; const timer = window.setInterval(() => setFrame((current) => (current + 1) % animation.frames.length), 1000 / fps); return () => window.clearInterval(timer); }, [animation.frames, fps]); return <div className="animation-slot" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); onFiles(action, event.dataTransfer.files); }}><div className="slot-preview">{animation.frames.length ? <img src={animation.frames[frame]} alt={`${label} frame`} /> : <span>PNG</span>}</div><div className="slot-info"><div className="slot-title"><strong>{label}</strong><span>{animation.frames.length} frames</span></div><p>{animation.frames.length ? animation.names.join(' · ') : 'Drop PNG frames here'}</p><button type="button" onClick={() => input.current?.click()}>Choose PNGs</button><input ref={input} hidden type="file" accept="image/png,.png" multiple onChange={(event) => event.target.files && onFiles(action, event.target.files)} /></div></div>; }

function SettingsModal({ onClose }: { onClose: () => void }) {
  const [gap, setGap] = useState(() => Number(localStorage.getItem('pixbob-overlay-gap') ?? 48));
  const save = async (event: FormEvent) => { event.preventDefault(); localStorage.setItem('pixbob-overlay-gap', String(gap)); await invoke('set_overlay_gap', { gap }); await emitTo('overlay', 'overlay-gap-changed', gap); onClose(); };
  return <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}><form className="modal settings-modal" onSubmit={save}><div className="modal-header"><div><p className="eyebrow">SETTINGS</p><h2>Overlay Settings</h2></div><button type="button" className="close-button" onClick={onClose}>×</button></div><label>Taskbar gap (px)<input type="number" min="0" max="300" value={gap} onChange={(event) => setGap(Math.max(0, Math.min(300, Number(event.target.value) || 0)))} /></label><p className="field-label">Nilai lebih besar akan menaikkan Buddy dari taskbar.</p><div className="modal-actions"><button type="button" onClick={onClose}>Cancel</button><button className="primary" type="submit">Save Settings</button></div></form></div>;
}
