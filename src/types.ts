export type BehaviorMode = 'calm' | 'balanced' | 'hyperactive';
export type AnimationCategory = 'standby' | 'move' | 'interact';
export type AnimationData = { frames: string[] };
export type AnimationCategories = Record<AnimationCategory, Record<string, AnimationData>> & { [key: string]: any };
export interface Buddy { id: string; name: string; fps: number; behaviorMode?: BehaviorMode; isVisibleOnScreen: boolean; animations: AnimationCategories; }
export const animationActions: Record<AnimationCategory, string[]> = { standby: ['idling','waiting','rest','playing','sleep','happy','waving'], move: ['walk','run','jump','climb','playing'], interact: ['pinch','click','double_click','throw','fall','eat','dizzy'] };
export const emptyAnimations = (): AnimationCategories => ({ standby: Object.fromEntries(animationActions.standby.map((a) => [a, { frames: [] }])) as Record<string, AnimationData>, move: Object.fromEntries(animationActions.move.map((a) => [a, { frames: [] }])) as Record<string, AnimationData>, interact: Object.fromEntries(animationActions.interact.map((a) => [a, { frames: [] }])) as Record<string, AnimationData> });
const withFrames = (category: AnimationCategory, action: string, frames: string[]) => ({ ...emptyAnimations(), [category]: { ...emptyAnimations()[category], [action]: { frames } } });
export const starterBuddies: Buddy[] = [
  { id: 'pixel-cat', name: 'Pixel Cat', fps: 8, behaviorMode: 'balanced', isVisibleOnScreen: true, animations: { ...withFrames('standby','idling',['idle-01','idle-02']), move: { ...emptyAnimations().move, walk: { frames: ['run-01','run-02'] }, run: { frames: ['run-01','run-02'] } } } },
  { id: 'mochi-bot', name: 'Mochi Bot', fps: 8, behaviorMode: 'calm', isVisibleOnScreen: false, animations: { ...withFrames('standby','idling',['idle-01']), move: { ...emptyAnimations().move, walk: { frames: ['run-01','run-02'] } } } },
];
export function normalizeAnimations(raw: unknown): AnimationCategories { const result = emptyAnimations(); const value = raw as Record<string, unknown> | undefined; if (value?.standby && value?.move && value?.interact) return { ...result, ...value } as AnimationCategories; for (const [action, data] of Object.entries(value ?? {})) { if (data && typeof data === 'object' && Array.isArray((data as AnimationData).frames)) { const category: AnimationCategory = ['walk','run','jump','climb','playing'].includes(action) ? 'move' : 'standby'; result[category][action === 'idle' ? 'idling' : action] = { frames: (data as AnimationData).frames }; } } return result; }
