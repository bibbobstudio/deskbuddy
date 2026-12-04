import type { Buddy } from './types';

const KEY = 'pixbob-deskbuddy-buddies';

export function loadBuddies(fallback: Buddy[]): Buddy[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return fallback;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed as Buddy[] : fallback;
  } catch { return fallback; }
}

export function saveBuddies(buddies: Buddy[]): void {
  localStorage.setItem(KEY, JSON.stringify(buddies));
}
