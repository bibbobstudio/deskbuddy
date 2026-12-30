export type BehaviorMode = "calm" | "balanced" | "hyperactive";
export type AnimationCategory = "standby" | "move" | "interact";
export type AnimationData = { frames: string[]; frameDurations?: number[] };
export type InteractionTriggers = {
  click: string;
  doubleClick: string;
  scroll: string;
};
export type AnimationCategories = Record<
  AnimationCategory,
  Record<string, AnimationData>
>;
export interface Buddy {
  id: string;
  name: string;
  fps: number;
  behaviorMode?: BehaviorMode;
  isVisibleOnScreen: boolean;
  animations: AnimationCategories;
  interactionTriggers: InteractionTriggers;
}
export const animationActions: Record<AnimationCategory, string[]> = {
  standby: ["idling", "waving", "sleep", "optional_1", "optional_2", "optional_3"],
  move: ["walk", "run", "jump", "optional_1", "optional_2", "optional_3"],
  interact: ["drag", "fall", "landing", "throw", "dizzy", "reaction_1", "reaction_2", "reaction_3"],
};
export const emptyAnimations = (): AnimationCategories => ({
  standby: Object.fromEntries(
    animationActions.standby.map((a) => [a, { frames: [] }]),
  ) as Record<string, AnimationData>,
  move: Object.fromEntries(
    animationActions.move.map((a) => [a, { frames: [] }]),
  ) as Record<string, AnimationData>,
  interact: Object.fromEntries(
    animationActions.interact.map((a) => [a, { frames: [] }]),
  ) as Record<string, AnimationData>,
});
export const starterBuddies: Buddy[] = [];

export const defaultInteractionTriggers = (): InteractionTriggers => ({
  click: "random:standby",
  doubleClick: "interact.dizzy",
  scroll: "standby.sleep",
});

function hasAnimation(value: unknown, key: string): boolean {
  if (!value || typeof value !== "object") return false;
  const source = value as Record<string, unknown>;
  const [group, action] = key.split(".");
  const nested = action ? source[group] : undefined;
  const data = action && nested && typeof nested === "object"
    ? (nested as Record<string, unknown>)[action]
    : source[key];
  return !!asAnimationData(data)?.frames.length;
}

export function normalizeInteractionTriggers(
  value: unknown,
  animations?: unknown,
): InteractionTriggers {
  const defaults = defaultInteractionTriggers();
  const legacyClick = hasAnimation(animations, "interact.reaction_1") ||
    hasAnimation(animations, "interact.click") || hasAnimation(animations, "click");
  const legacyDoubleClick = hasAnimation(animations, "interact.reaction_2") ||
    hasAnimation(animations, "interact.double_click") || hasAnimation(animations, "double_click");
  const triggers = value && typeof value === "object"
    ? value as Partial<InteractionTriggers>
    : {};
  const valid = (candidate: unknown, fallback: string) =>
    typeof candidate === "string" &&
    (candidate === "none" ||
      candidate === "random:standby" ||
      candidate === "random:move" ||
      /^(standby|move|interact)\.[a-z0-9_]+$/.test(candidate))
      ? candidate === "interact.click"
        ? "interact.reaction_1"
        : candidate === "interact.double_click"
          ? "interact.reaction_2"
          : candidate
      : fallback;
  return {
    click: valid(triggers.click, legacyClick ? "interact.reaction_1" : defaults.click),
    doubleClick: valid(
      triggers.doubleClick,
      legacyDoubleClick ? "interact.reaction_2" : defaults.doubleClick,
    ),
    scroll: valid(triggers.scroll, defaults.scroll),
  };
}

const legacyActionTargets: Partial<Record<AnimationCategory, Record<string, string>>> = {
  standby: { waiting: "optional_1", rest: "optional_2", happy: "optional_3" },
  move: { climb: "optional_1", playing: "optional_2" },
  interact: { click: "reaction_1", double_click: "reaction_2" },
};

function asAnimationData(value: unknown): AnimationData | null {
  if (!value || typeof value !== "object") return null;
  const data = value as AnimationData;
  return Array.isArray(data.frames) ? data : null;
}

function copyCategory(
  target: Record<string, AnimationData>,
  source: unknown,
  category: AnimationCategory,
) {
  if (!source || typeof source !== "object") return;
  const entries = source as Record<string, unknown>;
  for (const action of animationActions[category]) {
    const data = asAnimationData(entries[action]);
    if (data) target[action] = data;
  }
  for (const [legacyAction, targetAction] of Object.entries(
    legacyActionTargets[category] ?? {},
  )) {
    const data = asAnimationData(entries[legacyAction]);
    if (data && !target[targetAction].frames.length) target[targetAction] = data;
  }
}

export function normalizeAnimations(raw: unknown): AnimationCategories {
  const result = emptyAnimations();
  const value = raw as Record<string, unknown> | undefined;
  if (!value || typeof value !== "object") return result;
  if (value.standby || value.move || value.interact) {
    copyCategory(result.standby, value.standby, "standby");
    copyCategory(result.move, value.move, "move");
    copyCategory(result.interact, value.interact, "interact");
    return result;
  }
  for (const [action, data] of Object.entries(value ?? {})) {
    const animation = asAnimationData(data);
    if (!animation) continue;
    if (action === "idle") result.standby.idling = animation;
    else if (animationActions.interact.includes(action))
      result.interact[action] = animation;
    else if (action in (legacyActionTargets.interact ?? {})) {
      const target = legacyActionTargets.interact?.[action];
      if (target && target in result.interact) result.interact[target] = animation;
    } else if (["walk", "run", "jump", "climb", "playing"].includes(action)) {
      const target = legacyActionTargets.move?.[action] ?? action;
      if (target in result.move) result.move[target] = animation;
    } else {
      const target = legacyActionTargets.standby?.[action] ?? action;
      if (target in result.standby) result.standby[target] = animation;
    }
  }
  return result;
}

export function animationActionLabel(action: string): string {
  return action
    .replace(/^optional_(\d+)$/, "Optional $1")
    .replace(/^reaction_(\d+)$/, "Reaction $1");
}
