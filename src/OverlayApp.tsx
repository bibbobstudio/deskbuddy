import { useEffect, useRef, useState } from "react";
import { currentMonitor, getCurrentWindow } from "@tauri-apps/api/window";
import { PhysicalPosition, PhysicalSize } from "@tauri-apps/api/dpi";
import { BuddyOverlay } from "./components/BuddyOverlay";
import { loadBuddies } from "./storage";
import { starterBuddies, type Buddy } from "./types";

export default function OverlayApp() {
  const [buddies, setBuddies] = useState<Buddy[]>(() =>
    loadBuddies(starterBuddies),
  );
  const [shadowEnabled, setShadowEnabled] = useState(
    () => localStorage.getItem("pixbob-overlay-shadow") !== "false",
  );
  const [shadowOpacity, setShadowOpacity] = useState(() => {
    const stored = Number(localStorage.getItem("pixbob-overlay-shadow-opacity") ?? 60);
    return Number.isFinite(stored) ? Math.max(0, Math.min(100, stored)) : 60;
  });
  const [taskbarGap, setTaskbarGap] = useState(() => {
    const stored = Number(localStorage.getItem("pixbob-overlay-gap") ?? 48);
    return Number.isFinite(stored) ? Math.max(0, Math.min(300, stored)) : 48;
  });
  const buddiesSnapshot = useRef("");
  useEffect(() => {
    document.body.classList.add("overlay-window");
    const positionOverlay = async () => {
      const window = getCurrentWindow();
      const monitor = await currentMonitor();
      if (!monitor) return;
      await window.setSize(
        new PhysicalSize(monitor.size.width, monitor.size.height),
      );
      await window.setPosition(
        new PhysicalPosition(monitor.position.x, monitor.position.y),
      );
    };
    void positionOverlay();
    return () => document.body.classList.remove("overlay-window");
  }, []);
  useEffect(() => {
    const sync = () => {
      const raw = localStorage.getItem("pixbob-deskbuddy-buddies") ?? "[]";
      if (raw !== buddiesSnapshot.current) {
        buddiesSnapshot.current = raw;
        setBuddies(loadBuddies(starterBuddies));
      }
      setShadowEnabled(
        localStorage.getItem("pixbob-overlay-shadow") !== "false",
      );
      const storedOpacity = Number(
        localStorage.getItem("pixbob-overlay-shadow-opacity") ?? 60,
      );
      setShadowOpacity(
        Number.isFinite(storedOpacity)
          ? Math.max(0, Math.min(100, storedOpacity))
          : 60,
      );
      const storedGap = Number(localStorage.getItem("pixbob-overlay-gap") ?? 48);
      setTaskbarGap(
        Number.isFinite(storedGap) ? Math.max(0, Math.min(300, storedGap)) : 48,
      );
    };
    sync();
    const timer = window.setInterval(sync, 500);
    return () => {
      window.clearInterval(timer);
    };
  }, []);
  return (
    <div className="overlay-root">
      <BuddyOverlay
        buddies={buddies}
        shadowEnabled={shadowEnabled}
        shadowOpacity={shadowOpacity}
        taskbarGap={taskbarGap}
      />
    </div>
  );
}
