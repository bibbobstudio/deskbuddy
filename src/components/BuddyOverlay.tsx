import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { Buddy } from "../types";

type BuddyActorProps = {
  buddy: Buddy;
  shadowEnabled: boolean;
  shadowOpacity: number;
};

export function BuddyOverlay({
  buddies,
  shadowEnabled = true,
  shadowOpacity = 60,
}: {
  buddies: Buddy[];
  shadowEnabled?: boolean;
  shadowOpacity?: number;
}) {
  const visibleBuddies = buddies.filter((buddy) => buddy.isVisibleOnScreen);
  return (
    <div className="buddy-overlay" aria-hidden="true">
      {visibleBuddies.map((buddy, index) => (
        <BuddyActor
          key={buddy.id}
          buddy={buddy}
          shadowEnabled={shadowEnabled}
          shadowOpacity={shadowOpacity}
        />
      ))}
      {!visibleBuddies.length && (
        <span className="overlay-empty">No buddies shown</span>
      )}
    </div>
  );
}

function BuddyActor({ buddy, shadowEnabled, shadowOpacity }: BuddyActorProps) {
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
  const draggingRef = useRef(false);
  const draggedRef = useRef(false);
  const [isDragging, setIsDragging] = useState(false);
  const [dragTop, setDragTop] = useState<number | null>(null);
  const activeAnimation = buddy.animations[category]?.[action]?.frames?.length
    ? buddy.animations[category][action]
    : buddy.animations.standby.idling;
  const animation = activeAnimation?.frames?.length
    ? activeAnimation
    : buddy.animations.standby.idling;
  const frames = animation?.frames ?? [];
  const isMovingAnimation =
    category === "move" &&
    Boolean(buddy.animations.move[action]?.frames.length);

  useEffect(() => {
    setFrame(0);
    frameRef.current = 0;
    if (!frames.length) return;
    frames.forEach((source) => {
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
        animation.frameDurations?.[frameRef.current] ??
        1000 / Math.max(1, buddy.fps);
      if (elapsed >= duration) {
        elapsed -= duration;
        frameRef.current = (frameRef.current + 1) % frames.length;
        setFrame(frameRef.current);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [buddy.id, buddy.fps, frames, animation.frameDurations]);

  useEffect(() => {
    const available = (group: "standby" | "move") =>
      Object.entries(buddy.animations[group])
        .filter(([, data]) => data.frames.length)
        .map(([name]) => name);
    const pattern: ("standby" | "move")[] =
      buddy.behaviorMode === "calm"
        ? ["standby", "standby", "move"]
        : buddy.behaviorMode === "hyperactive"
          ? ["move", "move", "standby"]
          : ["standby", "move"];
    const timer = window.setInterval(() => {
      if (draggingRef.current) return;
      const preferred = pattern[behaviorStep.current % pattern.length];
      behaviorStep.current += 1;
      let selectedCategory: "standby" | "move" = preferred;
      let choices = available(selectedCategory);
      if (!choices.length) {
        selectedCategory = preferred === "move" ? "standby" : "move";
        choices = available(selectedCategory);
      }
      const selectedAction = choices.length
        ? choices[Math.floor(Math.random() * choices.length)]
        : "idling";
      setCategory(selectedCategory);
      setAction(selectedAction);
    }, 4500);
    return () => window.clearInterval(timer);
  }, [buddy.id, buddy.behaviorMode]);

  useEffect(() => {
    const movementDuration =
      animation.frameDurations?.[frameRef.current] ??
      1000 / Math.max(1, buddy.fps);
    const timer = window.setInterval(() => {
      if (draggingRef.current) return;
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
      onPointerDown={(event) => {
        draggingRef.current = true;
        draggedRef.current = false;
        setIsDragging(true);
        setCategory("interact");
        setAction(
          buddy.animations.interact.drag?.frames.length ? "drag" : "click",
        );
        void invoke("set_overlay_dragging", {
          dragging: true,
          gap: Number(localStorage.getItem("pixbob-overlay-gap") ?? 48),
        }).catch(() => undefined);
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (!draggingRef.current) return;
        draggedRef.current = true;
        const overlay =
          event.currentTarget.parentElement?.getBoundingClientRect();
        const next = Math.max(
          4,
          Math.min(96, (event.clientX / Math.max(1, window.innerWidth)) * 100),
        );
        positionRef.current = next;
        setPosition(next);
        if (overlay) {
          setDragTop(
            Math.max(
              0,
              Math.min(overlay.height - 72, event.clientY - overlay.top - 36),
            ),
          );
        }
      }}
      onPointerUp={(event) => {
        if (!draggingRef.current) return;
        draggingRef.current = false;
        setIsDragging(false);
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
        if (!draggedRef.current) {
          void invoke("set_overlay_dragging", {
            dragging: false,
            gap: Number(localStorage.getItem("pixbob-overlay-gap") ?? 48),
          }).catch(() => undefined);
          return;
        }
        setCategory("interact");
        setAction(
          buddy.animations.interact.fall?.frames.length ? "fall" : "idling",
        );
        const start = dragTop ?? 0;
        const target = Math.max(0, window.innerHeight - 72);
        const startedAt = performance.now();
        const fall = (time: number) => {
          const progress = Math.min(1, (time - startedAt) / 850);
          const eased = progress * progress * (3 - 2 * progress);
          setDragTop(start + (target - start) * eased);
          if (progress < 1) {
            requestAnimationFrame(fall);
            return;
          }
          setDragTop(null);
          setCategory("standby");
          setAction("idling");
          void invoke("set_overlay_dragging", {
            dragging: false,
            gap: Number(localStorage.getItem("pixbob-overlay-gap") ?? 48),
          }).catch(() => undefined);
        };
        requestAnimationFrame(fall);
      }}
      onPointerCancel={(event) => {
        draggingRef.current = false;
        setIsDragging(false);
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
        void invoke("set_overlay_dragging", {
          dragging: false,
          gap: Number(localStorage.getItem("pixbob-overlay-gap") ?? 48),
        }).catch(() => undefined);
        setDragTop(null);
        setCategory("standby");
        setAction("idling");
      }}
      onClick={() => {
        if (!draggedRef.current) celebrate();
        draggedRef.current = false;
      }}
      onDoubleClick={() => {
        setCategory("interact");
        setAction(
          buddy.animations.interact.double_click?.frames.length
            ? "double_click"
            : "click",
        );
      }}
      title={`${buddy.name} — click to interact`}
      style={{
        left: `${position}%`,
        top: dragTop === null ? undefined : `${dragTop}px`,
        bottom: dragTop === null ? "7px" : "auto",
        transform: `translateX(-50%) scaleX(${direction})`,
        transition: isDragging ? "none" : undefined,
        filter: shadowEnabled
          ? `drop-shadow(3px 3px 0 rgb(13 11 24 / ${shadowOpacity}%))`
          : "none",
      }}
    >
      <img
        src={frames[frame]}
        alt=""
        draggable={false}
        onDragStart={(event) => event.preventDefault()}
      />
    </div>
  );
}
