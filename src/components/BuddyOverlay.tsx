import { useEffect, useRef, useState } from "react";
import type { Buddy } from "../types";

type BuddyActorProps = { buddy: Buddy };

export function BuddyOverlay({ buddies }: { buddies: Buddy[] }) {
  const visibleBuddies = buddies.filter((buddy) => buddy.isVisibleOnScreen);
  return (
    <div className="buddy-overlay" aria-hidden="true">
      {visibleBuddies.map((buddy, index) => (
        <BuddyActor key={buddy.id} buddy={buddy} />
      ))}
      {!visibleBuddies.length && (
        <span className="overlay-empty">No buddies shown</span>
      )}
    </div>
  );
}

function BuddyActor({ buddy }: BuddyActorProps) {
  const [frame, setFrame] = useState(0);
  const frameRef = useRef(0);
  const [category, setCategory] = useState<"standby" | "move" | "interact">(
    "standby",
  );
  const [action, setAction] = useState("idling");
  const [direction, setDirection] = useState<1 | -1>(1);
  const [position, setPosition] = useState(() => 12 + Math.random() * 55);
  const positionRef = useRef(position);
  const directionRef = useRef<1 | -1>(1);
  const activeAnimation = buddy.animations[category]?.[action]?.frames?.length
    ? buddy.animations[category][action]
    : buddy.animations.standby.idling;
  const animation = activeAnimation?.frames?.length
    ? activeAnimation
    : buddy.animations.standby.idling;
  const frames = animation?.frames ?? [];

  useEffect(() => {
    setFrame(0);
    frameRef.current = 0;
    if (!frames.length) return;
    frames.forEach((source) => { const image = new Image(); image.src = source; });
    let previous = performance.now(); let elapsed = 0; let raf = 0;
    const tick = (time: number) => { const delta = Math.min(100, time - previous); previous = time; elapsed += delta; const duration = animation.frameDurations?.[frameRef.current] ?? 1000 / Math.max(1, buddy.fps); if (elapsed >= duration) { elapsed -= duration; frameRef.current = (frameRef.current + 1) % frames.length; setFrame(frameRef.current); } raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [buddy.id, buddy.fps, frames, animation.frameDurations]);

  useEffect(() => {
    const interval =
      buddy.behaviorMode === "calm"
        ? 6500
        : buddy.behaviorMode === "hyperactive"
          ? 2200
      : 4500;
    const timer = window.setInterval(() => {
      setCategory((current) => (current === "standby" ? "move" : "standby"));
      setAction((current) =>
        current === "idling"
          ? "walk"
          : current === "walk"
            ? "run"
            : current === "run"
              ? "sleep"
              : "idling",
      );
    }, interval);
    return () => window.clearInterval(timer);
  }, [buddy.id]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (category !== "move" || (action !== "walk" && action !== "run"))
        return;
      const speed =
        buddy.behaviorMode === "hyperactive"
          ? 1.4
          : buddy.behaviorMode === "calm"
            ? 0.45
            : 0.8;
      const next = positionRef.current + directionRef.current * speed;
      if (next >= 88 || next <= 4) {
        directionRef.current = directionRef.current === 1 ? -1 : 1;
        setDirection(directionRef.current);
      } else {
        positionRef.current = next;
        setPosition(next);
      }
    }, 80);
    return () => window.clearInterval(timer);
  }, [action, category]);

  if (!frames.length) return null;
  const celebrate = () => {
    setCategory("standby");
    setAction("happy");
    window.setTimeout(() => {
      setCategory("interact");
      setAction("click");
    }, 700);
    window.setTimeout(() => {
      setCategory("standby");
      setAction("idling");
    }, 1300);
  };
  return (
    <div
      className="buddy-actor"
      onClick={celebrate}
      title={`${buddy.name} — click to interact`}
      style={{
        left: `${position}%`,
        transform: `translateX(-50%) scaleX(${direction})`,
      }}
    >
      <img src={frames[frame]} alt="" />
    </div>
  );
}
