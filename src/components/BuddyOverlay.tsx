import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { Buddy } from "../types";

type BuddyActorProps = {
  buddy: Buddy;
  shadowEnabled: boolean;
  shadowOpacity: number;
  taskbarGap: number;
};

export function BuddyOverlay({
  buddies,
  shadowEnabled = true,
  shadowOpacity = 60,
  taskbarGap = 48,
}: {
  buddies: Buddy[];
  shadowEnabled?: boolean;
  shadowOpacity?: number;
  taskbarGap?: number;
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
          taskbarGap={taskbarGap}
        />
      ))}
      {!visibleBuddies.length && (
        <span className="overlay-empty">No buddies shown</span>
      )}
    </div>
  );
}

function BuddyActor({ buddy, shadowEnabled, shadowOpacity, taskbarGap }: BuddyActorProps) {
  const actorRef = useRef<HTMLDivElement>(null);
  const hitRectSequenceRef = useRef(0);
  const [frame, setFrame] = useState(0);
  const [displayedSource, setDisplayedSource] = useState<string | null>(null);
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
  const sleepingRef = useRef(false);
  const lastInteractionRef = useRef(performance.now());
  const sleepStartedRef = useRef(0);
  const fallOrLandingRef = useRef(false);
  const draggedRef = useRef(false);
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const latestPointerRef = useRef<{
    x: number;
    y: number;
    screenY: number;
  } | null>(null);
  const pointerSamplesRef = useRef<{ x: number; y: number; time: number }[]>([]);
  const clickTimerRef = useRef<number | null>(null);
  const interactionTimersRef = useRef<number[]>([]);
  const dragWindowExpandedRef = useRef(false);
  const dragExpandPromiseRef = useRef<Promise<void> | null>(null);
  const scaleFactorRef = useRef(1);
  const [isDragging, setIsDragging] = useState(false);
  const [dragWindowReady, setDragWindowReady] = useState(true);
  const [dragTop, setDragTopState] = useState<number | null>(null);
  const dragTopRef = useRef<number | null>(null);
  const setDragTop = (value: number | null) => {
    dragTopRef.current = value;
    setDragTopState(value);
  };
  const syncNativeHitRect = async () => {
    const actor = actorRef.current;
    if (!actor) return;
    const rect = actor.getBoundingClientRect();
    const currentWindow = getCurrentWindow();
    const [scaleFactor, outerPosition] = await Promise.all([
      currentWindow.scaleFactor().catch(() => 1),
      currentWindow.outerPosition().catch(() => null),
    ]);
    const padding = 4 * scaleFactor;
    await invoke("set_overlay_buddy_hit_rect", {
      buddyId: buddy.id,
      x: Math.round((outerPosition?.x ?? 0) + rect.left * scaleFactor - padding),
      y: Math.round((outerPosition?.y ?? 0) + rect.top * scaleFactor - padding),
      width: Math.round(rect.width * scaleFactor + padding * 2),
      height: Math.round(rect.height * scaleFactor + padding * 2),
    });
  };
  const activeAnimation = buddy.animations[category]?.[action]?.frames?.length
    ? buddy.animations[category][action]
    : buddy.animations.standby.idling;
  const animation = activeAnimation?.frames?.length
    ? activeAnimation
    : buddy.animations.standby.idling;
  const frames = animation?.frames ?? [];
  const visibleFrame = frames.length ? frame % frames.length : 0;
  const currentSource = frames[visibleFrame];
  const isMovingAnimation =
    category === "move" &&
    Boolean(buddy.animations.move[action]?.frames.length);

  useEffect(() => {
    const actor = actorRef.current;
    if (!actor || isDragging || dragWindowExpandedRef.current) return;
    const sequence = ++hitRectSequenceRef.current;
    const rect = actor.getBoundingClientRect();
    void (async () => {
      const currentWindow = getCurrentWindow();
      const [scaleFactor, outerPosition] = await Promise.all([
        currentWindow.scaleFactor().catch(() => 1),
        currentWindow.outerPosition().catch(() => null),
      ]);
      if (
        !actor.isConnected ||
        sequence !== hitRectSequenceRef.current
      ) return;
      const originX = outerPosition?.x ?? 0;
      const originY = outerPosition?.y ?? 0;
      const padding = 4 * scaleFactor;
      await invoke("set_overlay_buddy_hit_rect", {
        buddyId: buddy.id,
        x: Math.round(originX + rect.left * scaleFactor - padding),
        y: Math.round(originY + rect.top * scaleFactor - padding),
        width: Math.round(rect.width * scaleFactor + padding * 2),
        height: Math.round(rect.height * scaleFactor + padding * 2),
      });
    })().catch(() => undefined);
  }, [buddy.id, position, dragTop, dragWindowReady, isDragging, taskbarGap]);

  useEffect(() => () => {
    hitRectSequenceRef.current += 1;
    void invoke("set_overlay_buddy_hit_rect", {
      buddyId: buddy.id,
      x: null,
      y: null,
      width: null,
      height: null,
    }).catch(() => undefined);
  }, [buddy.id]);

  useEffect(() => {
    if (!currentSource) return;
    let active = true;
    const image = new Image();
    image.onload = () => {
      if (active) setDisplayedSource(currentSource);
    };
    image.src = currentSource;
    if (image.complete && image.naturalWidth > 0) {
      setDisplayedSource(currentSource);
    }
    return () => {
      active = false;
    };
  }, [currentSource]);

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
        .filter(([name, data]) =>
          data.frames.length && !(group === "standby" && name === "sleep"),
        )
        .map(([name]) => name);
    const pattern: ("standby" | "move")[] =
      buddy.behaviorMode === "calm"
        ? ["standby", "standby", "move"]
        : buddy.behaviorMode === "hyperactive"
          ? ["move", "move", "standby"]
          : ["standby", "move"];
    const timer = window.setInterval(() => {
      if (draggingRef.current || fallOrLandingRef.current || sleepingRef.current) return;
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
    const sleepDuration =
      buddy.behaviorMode === "calm"
        ? 10 * 60 * 1000
        : buddy.behaviorMode === "hyperactive"
          ? 3 * 60 * 1000
          : 5 * 60 * 1000;
    const timer = window.setInterval(() => {
      const now = performance.now();
      if (sleepingRef.current) {
        if (now - sleepStartedRef.current >= sleepDuration) {
          sleepingRef.current = false;
          lastInteractionRef.current = now;
          setCategory("standby");
          setAction("idling");
        }
        return;
      }
      if (
        !buddy.animations.standby.sleep?.frames.length ||
        draggingRef.current ||
        fallOrLandingRef.current ||
        now - lastInteractionRef.current < 5 * 60 * 1000
      ) {
        return;
      }
      sleepingRef.current = true;
      sleepStartedRef.current = now;
      setCategory("standby");
      setAction("sleep");
    }, 1000);
    return () => window.clearInterval(timer);
  }, [buddy.id, buddy.behaviorMode, buddy.animations.standby.sleep?.frames.length]);

  useEffect(() => {
    const movementDuration =
      animation.frameDurations?.[frameRef.current] ??
      1000 / Math.max(1, buddy.fps);
    const timer = window.setInterval(() => {
      if (draggingRef.current) return;
      if (!isMovingAnimation) return;
      let next = positionRef.current + directionRef.current * 0.8;
      if (next >= 96) {
        next = 96;
        directionRef.current = -1;
        setDirection(-1);
      } else if (next <= 4) {
        next = 4;
        directionRef.current = 1;
        setDirection(directionRef.current);
      }
      positionRef.current = next;
      setPosition(next);
    }, movementDuration);
    return () => window.clearInterval(timer);
  }, [action, category, isMovingAnimation]);

  if (!frames.length) return null;
  const clearInteractionTimers = () => {
    interactionTimersRef.current.forEach((timer) => window.clearTimeout(timer));
    interactionTimersRef.current = [];
  };
  const finishLanding = () => {
    clearInteractionTimers();
    const landing = buddy.animations.interact.landing;
    if (!landing?.frames.length) {
      fallOrLandingRef.current = false;
      setCategory("standby");
      setAction("idling");
      return;
    }
    fallOrLandingRef.current = true;
    setCategory("interact");
    setAction("landing");
    const duration = landing.frames.reduce(
      (total, _, index) =>
        total + (landing.frameDurations?.[index] ?? 1000 / Math.max(1, buddy.fps)),
      0,
    );
    interactionTimersRef.current.push(
      window.setTimeout(() => {
        fallOrLandingRef.current = false;
        setCategory("standby");
        setAction("idling");
        interactionTimersRef.current = [];
      }, duration),
    );
  };
  const celebrate = () => {
    clearInteractionTimers();
    fallOrLandingRef.current = false;
    setCategory("standby");
    setAction("happy");
    interactionTimersRef.current.push(window.setTimeout(() => {
      setCategory("interact");
      setAction("click");
    }, 700));
    interactionTimersRef.current.push(window.setTimeout(() => {
      setCategory("standby");
      setAction("idling");
      interactionTimersRef.current = [];
    }, 1300));
  };
  const updateDragTop = (clientY: number, overlay: DOMRect) => {
    const gap = Math.max(0, Math.min(300, taskbarGap));
    const floor = Math.max(0, overlay.height - gap / scaleFactorRef.current - 71);
    setDragTop(Math.max(0, Math.min(floor, clientY - overlay.top - 14)));
  };
  const noteInteraction = () => {
    lastInteractionRef.current = performance.now();
    if (sleepingRef.current) {
      sleepingRef.current = false;
      setCategory("standby");
      setAction("idling");
    }
  };
  const recordPointerSample = (x: number, y: number) => {
    const time = performance.now();
    const samples = pointerSamplesRef.current;
    samples.push({ x, y, time });
    while (samples.length > 2 && time - samples[0].time > 180) samples.shift();
  };
  const estimateThrowVelocity = () => {
    const samples = pointerSamplesRef.current;
    if (samples.length < 2) return null;
    const last = samples[samples.length - 1];
    const first = samples.find((sample) => last.time - sample.time >= 45) ?? samples[0];
    const elapsed = (last.time - first.time) / 1000;
    if (elapsed <= 0) return null;
    const velocityX = (last.x - first.x) / elapsed;
    const velocityY = (last.y - first.y) / elapsed;
    if (Math.hypot(velocityX, velocityY) < 700) return null;
    return {
      x: Math.max(-1200, Math.min(1200, velocityX)),
      y: Math.max(-1050, Math.min(650, velocityY)),
    };
  };
  return (
    <div
      ref={actorRef}
      className="buddy-actor"
      onPointerDown={(event) => {
        noteInteraction();
        draggingRef.current = true;
        draggedRef.current = false;
        pointerStartRef.current = { x: event.clientX, y: event.clientY };
        latestPointerRef.current = {
          x: event.clientX,
          y: event.clientY,
          screenY: event.screenY,
        };
        pointerSamplesRef.current = [];
        recordPointerSample(event.clientX, event.clientY);
        setDragWindowReady(true);
        dragWindowExpandedRef.current = false;
        dragExpandPromiseRef.current = null;
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (!draggingRef.current) return;
        latestPointerRef.current = {
          x: event.clientX,
          y: event.clientY,
          screenY: event.screenY,
        };
        recordPointerSample(event.clientX, event.clientY);
        const overlayElement = event.currentTarget.parentElement;
        if (!draggedRef.current) {
          const start = pointerStartRef.current;
          if (
            !start ||
            Math.hypot(event.clientX - start.x, event.clientY - start.y) < 6
          ) {
            return;
          }
          draggedRef.current = true;
          clearInteractionTimers();
          fallOrLandingRef.current = false;
          setIsDragging(true);
          setDragWindowReady(false);
          setCategory("interact");
          setAction(
            buddy.animations.interact.drag?.frames.length ? "drag" : "click",
          );
          if (clickTimerRef.current !== null) {
            window.clearTimeout(clickTimerRef.current);
            clickTimerRef.current = null;
          }
          const gap = Math.max(0, Math.min(300, taskbarGap));
          dragExpandPromiseRef.current = new Promise<void>((resolve) => {
            requestAnimationFrame(() => {
              void invoke("set_overlay_dragging", { dragging: true, gap })
                .then(async () => {
                  const currentWindow = getCurrentWindow();
                  const [scaleFactor, outerPosition] = await Promise.all([
                    currentWindow.scaleFactor().catch(() => 1),
                    currentWindow.outerPosition().catch(() => null),
                  ]);
                  scaleFactorRef.current = scaleFactor;
                  requestAnimationFrame(() => {
                    dragWindowExpandedRef.current = true;
                    const latest = latestPointerRef.current;
                    const bounds = overlayElement?.getBoundingClientRect();
                    if (latest && bounds) {
                      const windowTop = outerPosition
                        ? outerPosition.y / scaleFactor
                        : window.screenY;
                      updateDragTop(latest.screenY - windowTop, bounds);
                    }
                    setDragWindowReady(true);
                    resolve();
                  });
                })
                .catch(() => {
                  dragWindowExpandedRef.current = true;
                  setDragWindowReady(true);
                  resolve();
                });
            });
          });
        }
        const next = Math.max(
          4,
          Math.min(96, (event.clientX / Math.max(1, window.innerWidth)) * 100),
        );
        positionRef.current = next;
        setPosition(next);
        const overlay = overlayElement?.getBoundingClientRect();
        if (dragWindowExpandedRef.current && overlay) {
          updateDragTop(event.clientY, overlay);
        }
      }}
      onPointerUp={async (event) => {
        if (!draggingRef.current) return;
        draggingRef.current = false;
        setIsDragging(false);
        latestPointerRef.current = {
          x: event.clientX,
          y: event.clientY,
          screenY: event.screenY,
        };
        recordPointerSample(event.clientX, event.clientY);
        const throwVelocity = draggedRef.current ? estimateThrowVelocity() : null;
        pointerSamplesRef.current = [];
        const overlayElement = event.currentTarget.parentElement;
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
        pointerStartRef.current = null;
        if (!draggedRef.current) return;
        fallOrLandingRef.current = true;
        if (dragExpandPromiseRef.current) await dragExpandPromiseRef.current;
        const overlay = overlayElement?.getBoundingClientRect();
        if (overlay && latestPointerRef.current) {
          const currentWindow = getCurrentWindow();
          const [scaleFactor, outerPosition] = await Promise.all([
            currentWindow.scaleFactor().catch(() => scaleFactorRef.current),
            currentWindow.outerPosition().catch(() => null),
          ]);
          scaleFactorRef.current = scaleFactor;
          const windowTop = outerPosition
            ? outerPosition.y / scaleFactor
            : window.screenY;
          updateDragTop(latestPointerRef.current.screenY - windowTop, overlay);
        }
        const throwAnimation = buddy.animations.interact.throw;
        const isThrow = Boolean(throwVelocity);
        const canPlayThrow = Boolean(isThrow && throwAnimation?.frames.length);
        setCategory("interact");
        setAction(canPlayThrow ? "throw" : "fall");
        const gap = Math.max(0, Math.min(300, taskbarGap));
        const target = Math.max(
          0,
          window.innerHeight - 71 - gap / scaleFactorRef.current,
        );
        const start = Math.min(target, dragTopRef.current ?? 0);
        let previousTime = performance.now();
        let positionY = start;
        let velocityY = isThrow && throwVelocity ? throwVelocity.y : 0;
        let velocityX = isThrow && throwVelocity ? throwVelocity.x : 0;
        if (
          isThrow &&
          Math.abs(velocityX) > Math.abs(velocityY) &&
          velocityY > -180
        ) {
          velocityY = -520;
        }
        const gravity = 1200;
        const maxFallSpeed = 520;
        const landingEaseDistance = 36;
        const fall = (time: number) => {
          const delta = Math.min(0.03, Math.max(0, (time - previousTime) / 1000));
          previousTime = time;
          if (isThrow) {
            velocityY = Math.min(maxFallSpeed, velocityY + gravity * delta);
            positionY += velocityY * delta;
            if (positionY < 0) {
              positionY = 0;
              velocityY = Math.max(0, velocityY);
            }
            if (canPlayThrow && velocityY >= 0) setAction("fall");
            velocityX *= Math.exp(-1.35 * delta);
            let nextX = positionRef.current + velocityX * delta / Math.max(1, window.innerWidth) * 100;
            if (nextX <= 4 || nextX >= 96) {
              nextX = Math.max(4, Math.min(96, nextX));
              velocityX = 0;
            }
            positionRef.current = nextX;
            setPosition(nextX);
            if (Math.abs(velocityX) > 20) {
              const nextDirection = velocityX < 0 ? -1 : 1;
              directionRef.current = nextDirection;
              setDirection(nextDirection);
            }
            const remaining = Math.max(0, target - positionY);
            if (velocityY >= 0 && remaining <= landingEaseDistance) {
              velocityY = 0;
              positionY += remaining * Math.min(1, delta * 12);
              if (target - positionY < 0.5) positionY = target;
            }
            if (positionY >= target) positionY = target;
          } else {
            const remaining = Math.max(0, target - positionY);
            if (remaining <= landingEaseDistance) {
              velocityY = 0;
              positionY += remaining * Math.min(1, delta * 12);
              if (target - positionY < 0.5) positionY = target;
            } else {
              velocityY = Math.min(maxFallSpeed, velocityY + gravity * delta);
              positionY = Math.min(
                target - landingEaseDistance,
                positionY + velocityY * delta,
              );
            }
          }
          setDragTop(positionY);
          if (positionY < target) {
            requestAnimationFrame(fall);
            return;
          }
          setDragTop(null);
          finishLanding();
          requestAnimationFrame(() => {
            void syncNativeHitRect()
              .then(() => invoke("set_overlay_dragging", { dragging: false, gap }))
              .catch(() => undefined)
              .finally(() => {
                dragWindowExpandedRef.current = false;
                dragExpandPromiseRef.current = null;
                setDragWindowReady(true);
              });
          });
        };
        requestAnimationFrame(fall);
      }}
      onPointerCancel={(event) => {
        draggingRef.current = false;
        fallOrLandingRef.current = false;
        pointerStartRef.current = null;
        pointerSamplesRef.current = [];
        setIsDragging(false);
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
        if (draggedRef.current) {
          setDragTop(null);
          void (dragExpandPromiseRef.current ?? Promise.resolve())
            .then(
              () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
            )
            .then(() => syncNativeHitRect())
            .then(() =>
              invoke("set_overlay_dragging", {
                dragging: false,
                gap: taskbarGap,
              }),
            )
            .catch(() => undefined)
            .finally(() => {
              dragWindowExpandedRef.current = false;
              dragExpandPromiseRef.current = null;
              setDragWindowReady(true);
            });
        } else {
          dragWindowExpandedRef.current = false;
          dragExpandPromiseRef.current = null;
          setDragWindowReady(true);
          setDragTop(null);
        }
        setCategory("standby");
        setAction("idling");
      }}
      onClick={() => {
        if (draggedRef.current) {
          draggedRef.current = false;
          return;
        }
        if (clickTimerRef.current !== null) return;
        clickTimerRef.current = window.setTimeout(() => {
          clickTimerRef.current = null;
          celebrate();
        }, 240);
      }}
      onDoubleClick={() => {
        fallOrLandingRef.current = false;
        if (clickTimerRef.current !== null) {
          window.clearTimeout(clickTimerRef.current);
          clickTimerRef.current = null;
        }
        clearInteractionTimers();
        setCategory("interact");
        setAction(
          buddy.animations.interact.double_click?.frames.length
            ? "double_click"
            : "click",
        );
      }}
      style={{
        left: `${position}%`,
        top: dragTop === null ? undefined : `${dragTop}px`,
        bottom:
          dragTop === null
            ? `${taskbarGap / Math.max(1, window.devicePixelRatio) + 7}px`
            : "auto",
        transform: `translateX(-50%) scaleX(${direction})`,
        transition: isDragging ? "none" : undefined,
        visibility: dragWindowReady ? undefined : "hidden",
        filter: shadowEnabled
          ? `drop-shadow(3px 3px 0 rgb(13 11 24 / ${shadowOpacity}%))`
          : "none",
      }}
    >
      <img
        src={displayedSource ?? currentSource}
        alt=""
        draggable={false}
        onDragStart={(event) => event.preventDefault()}
      />
    </div>
  );
}
