import { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { PhysicalPosition } from "@tauri-apps/api/dpi";
import { listen } from "@tauri-apps/api/event";
import { BuddyOverlay } from "./components/BuddyOverlay";
import { loadBuddies } from "./storage";
import { starterBuddies, type Buddy } from "./types";

export default function OverlayApp() {
  const [buddies, setBuddies] = useState<Buddy[]>(() =>
    loadBuddies(starterBuddies),
  );
  const buddiesSnapshot = useRef("");
  useEffect(() => {
    document.body.classList.add("overlay-window");
    const positionOverlay = async () => {
      const window = getCurrentWindow();
      const monitor = await window.currentMonitor();
      if (!monitor) return;
      const height = 120;
      const gap = Math.max(
        0,
        Number(localStorage.getItem("pixbob-overlay-gap") ?? 48),
      );
      const x = monitor.position.x;
      const y = monitor.position.y + monitor.size.height - height - gap;
      await window.setPosition(new PhysicalPosition(x, y));
    };
    void positionOverlay();
    return () => document.body.classList.remove("overlay-window");
  }, []);
  useEffect(() => {
    const sync = () => { const raw = localStorage.getItem("pixbob-deskbuddy-buddies") ?? "[]"; if (raw === buddiesSnapshot.current) return; buddiesSnapshot.current = raw; setBuddies(loadBuddies(starterBuddies)); };
    const move = async (requestedGap?: number) => {
      const window = getCurrentWindow();
      const monitor = await window.currentMonitor();
      if (!monitor) return;
      const gap = Math.max(
        0,
        Number(
          requestedGap ?? localStorage.getItem("pixbob-overlay-gap") ?? 48,
        ),
      );
      await window.setPosition(
        new PhysicalPosition(
          monitor.position.x,
          monitor.position.y + monitor.size.height - 120 - gap,
        ),
      );
    };
    const setup = async () => {
      const unlisten = await listen<number>(
        "overlay-gap-changed",
        (event) => void move(event.payload),
      );
      return unlisten;
    };
    let unlisten: (() => void) | undefined;
    void setup().then((cleanup) => {
      unlisten = cleanup;
    });
    sync();
    const timer = window.setInterval(sync, 500);
    return () => {
      unlisten?.();
      window.clearInterval(timer);
    };
  }, []);
  return (
    <div className="overlay-root">
      <BuddyOverlay buddies={buddies} />
    </div>
  );
}
