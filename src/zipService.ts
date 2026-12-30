import JSZip from "jszip";
import {
  normalizeAnimations,
  normalizeInteractionTriggers,
  type Buddy,
  type AnimationCategories,
  type BehaviorMode,
  type InteractionTriggers,
} from "./types";

type BuddyArchive = {
  id: string;
  name: string;
  fps: number;
  behaviorMode?: BehaviorMode;
  interactionTriggers?: InteractionTriggers;
  animations: AnimationCategories | Record<string, { frames: string[] }>;
};

function safePart(value: string): string {
  return value.replace(/[^a-z0-9._-]/gi, "_").slice(0, 80) || "frame";
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [header, encoded] = dataUrl.split(",");
  const binary = atob(encoded);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new Blob([bytes], {
    type: header.match(/data:(.*?);/)?.[1] ?? "image/png",
  });
}

export async function exportBuddy(buddy: Buddy): Promise<Blob> {
  const zip = new JSZip();
  const archive: BuddyArchive = {
    id: buddy.id,
    name: buddy.name,
    fps: buddy.fps,
    behaviorMode: buddy.behaviorMode,
    interactionTriggers: buddy.interactionTriggers,
    animations: {},
  };
  archive.animations = { standby: {}, move: {}, interact: {} };
  for (const [category, actions] of Object.entries(buddy.animations))
    for (const [action, animation] of Object.entries(actions)) {
      const paths = animation.frames.map(
        (_, index) =>
          `animations/${safePart(category)}/${safePart(action)}/frame_${index + 1}.png`,
      );
      (archive.animations as AnimationCategories)[
        category as keyof AnimationCategories
      ][action] = { frames: paths };
      animation.frames.forEach((frame, index) =>
        zip.file(paths[index], dataUrlToBlob(frame)),
      );
    }
  zip.file("buddy.json", JSON.stringify(archive, null, 2));
  return zip.generateAsync({ type: "blob", compression: "DEFLATE" });
}

function isArchive(value: unknown): value is BuddyArchive {
  if (!value || typeof value !== "object") return false;
  const item = value as BuddyArchive;
  return (
    typeof item.id === "string" &&
    typeof item.name === "string" &&
    Number.isFinite(item.fps) &&
    item.fps > 0 &&
    !!item.animations &&
    typeof item.animations === "object"
  );
}

export async function importBuddy(file: File): Promise<Buddy> {
  const zip = await JSZip.loadAsync(file, { checkCRC32: true });
  const metadata = zip.file("buddy.json");
  if (!metadata) throw new Error("buddy.json tidak ditemukan.");
  let archive: unknown;
  try {
    archive = JSON.parse(await metadata.async("string"));
  } catch {
    throw new Error("buddy.json tidak valid.");
  }
  if (!isArchive(archive))
    throw new Error("Metadata Buddy tidak lengkap atau rusak.");
  const normalized = normalizeAnimations(archive.animations);
  const animations: Buddy["animations"] = {
    standby: {},
    move: {},
    interact: {},
  };
  for (const [category, actions] of Object.entries(normalized))
    for (const [action, details] of Object.entries(actions)) {
      if (!details || !Array.isArray(details.frames))
        throw new Error(`Animasi “${action}” tidak valid.`);
      const frames: string[] = [];
      for (const path of details.frames) {
        if (
          typeof path !== "string" ||
          path.includes("..") ||
          path.startsWith("/")
        )
          throw new Error("Path frame tidak aman.");
        const entry = zip.file(path);
        if (!entry) throw new Error(`Frame tidak ditemukan: ${path}`);
        const blob = await entry.async("blob");
        frames.push(
          await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(blob);
          }),
        );
      }
      animations[category as keyof Buddy["animations"]][action] = { frames };
    }
  if (!animations.standby.idling?.frames.length)
    throw new Error(
      "Animasi standby.idling wajib memiliki minimal satu frame.",
    );
  return {
    id: `${archive.id}-${Date.now()}`,
    name: archive.name,
    fps: Math.min(60, Math.max(1, archive.fps)),
    behaviorMode: archive.behaviorMode ?? "balanced",
    interactionTriggers: normalizeInteractionTriggers(
      archive.interactionTriggers,
      animations,
    ),
    isVisibleOnScreen: true,
    animations,
  };
}
