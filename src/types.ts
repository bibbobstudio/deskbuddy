export type AnimationName = 'idle' | 'run' | string;

export interface AnimationData {
  frames: string[];
}

export interface Buddy {
  id: string;
  name: string;
  fps: number;
  isVisibleOnScreen: boolean;
  animations: Record<AnimationName, AnimationData>;
}

export const starterBuddies: Buddy[] = [
  { id: 'pixel-cat', name: 'Pixel Cat', fps: 8, isVisibleOnScreen: true, animations: { idle: { frames: ['idle-01', 'idle-02'] }, run: { frames: ['run-01', 'run-02'] } } },
  { id: 'mochi-bot', name: 'Mochi Bot', fps: 8, isVisibleOnScreen: false, animations: { idle: { frames: ['idle-01'] }, run: { frames: ['run-01', 'run-02', 'run-03'] } } },
];
