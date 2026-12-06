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
    if (!frames.length) return;
    const timer = window.setInterval(
      () => setFrame((current) => (current + 1) % frames.length),
      1000 / Math.max(1, buddy.fps),
    );
    return () => window.clearInterval(timer);
  }, [buddy.id, buddy.fps, frames]);

  useEffect(() => {
    const interval =
      buddy.behaviorMode === "calm"
        ? 6500
        : buddy.behaviorMode === "hyperactive"
          ? 2200
          : 4000;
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
