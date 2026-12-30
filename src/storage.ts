import {
  normalizeAnimations,
  normalizeInteractionTriggers,
  type Buddy,
  type BehaviorMode,
} from "./types";

const KEY = "pixbob-deskbuddy-buddies";

export function loadBuddies(fallback: Buddy[]): Buddy[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return fallback;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed
          .filter(
            (item) => !["pixel-cat", "mochi-bot"].includes((item as Buddy).id),
          )
          .map((item) => {
            const buddy = item as Buddy;
            const animations = normalizeAnimations(buddy.animations);
            return {
              ...buddy,
              behaviorMode: (buddy.behaviorMode ?? "balanced") as BehaviorMode,
              animations,
              interactionTriggers: normalizeInteractionTriggers(
                buddy.interactionTriggers,
                animations,
              ),
            };
          })
      : fallback;
  } catch {
    return fallback;
  }
}

export function saveBuddies(buddies: Buddy[]): void {
  localStorage.setItem(KEY, JSON.stringify(buddies));
}
