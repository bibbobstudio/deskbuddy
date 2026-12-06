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
  const behaviorStep = useRef(0);
  const activeAnimation = buddy.animations[category]?.[action]?.frames?.length
    ? buddy.animations[category][action]
    : buddy.animations.standby.idling;
  const animation = activeAnimation?.frames?.length
    ? activeAnimation
    : buddy.animations.standby.idling;
  const frames = animation?.frames ?? [];
  const isMovingAnimation = category === "move" && Boolean(buddy.animations.move[action]?.frames.length);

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
    const available = (group: "standby" | "move") => Object.entries(buddy.animations[group]).filter(([, data]) => data.frames.length).map(([name]) => name);
    const pattern: ("standby" | "move")[] = buddy.behaviorMode === "calm" ? ["standby", "standby", "move"] : buddy.behaviorMode === "hyperactive" ? ["move", "move", "standby"] : ["standby", "move"];
    const timer = window.setInterval(() => {
      const preferred = pattern[behaviorStep.current % pattern.length]; behaviorStep.current += 1;
      let selectedCategory: "standby" | "move" = preferred;
      let choices = available(selectedCategory);
      if (!choices.length) { selectedCategory = preferred === "move" ? "standby" : "move"; choices = available(selectedCategory); }
      const selectedAction = choices.length ? choices[Math.floor(Math.random() * choices.length)] : "idling";
      setCategory(selectedCategory); setAction(selectedAction);
    }, 4500);
    return () => window.clearInterval(timer);
  }, [buddy.id, buddy.behaviorMode]);

  useEffect(() => {
    const movementDuration = animation.frameDurations?.[frameRef.current] ?? 1000 / Math.max(1, buddy.fps);
    const timer = window.setInterval(() => {
      if (!isMovingAnimation) return;
      const next = positionRef.current + directionRef.current * 0.8;
      if (next >= 88 || next <= 4) {
        directionRef.current = directionRef.current === 1 ? -1 : 1;
        setDirection(directionRef.current);
      } else {
        positionRef.current = next;
        setPosition(next);
      }
    }, movementDuration);
    return () => window.clearInterval(timer);
  }, [action, category, isMovingAnimation]);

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
