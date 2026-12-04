import { useEffect, useRef, useState } from 'react';
import type { Buddy } from '../types';

type BuddyActorProps = { buddy: Buddy };

export function BuddyOverlay({ buddies }: { buddies: Buddy[] }) {
  const visibleBuddies = buddies.filter((buddy) => buddy.isVisibleOnScreen);
  return <div className="buddy-overlay" aria-hidden="true">
    {visibleBuddies.map((buddy, index) => <BuddyActor key={buddy.id} buddy={buddy} />)}
    {!visibleBuddies.length && <span className="overlay-empty">No buddies shown</span>}
  </div>;
}

function BuddyActor({ buddy }: BuddyActorProps) {
  const [frame, setFrame] = useState(0);
  const [action, setAction] = useState('idle');
  const [direction, setDirection] = useState<1 | -1>(1);
  const [position, setPosition] = useState(() => 12 + Math.random() * 55);
  const positionRef = useRef(position);
  const directionRef = useRef<1 | -1>(1);
  const activeAnimation = buddy.animations[action]?.frames?.length ? buddy.animations[action] : buddy.animations.idle;
  const animation = activeAnimation?.frames?.length ? activeAnimation : buddy.animations.idle;
  const frames = animation?.frames ?? [];

  useEffect(() => {
    setFrame(0);
    if (!frames.length) return;
    const timer = window.setInterval(() => setFrame((current) => (current + 1) % frames.length), 1000 / Math.max(1, buddy.fps));
    return () => window.clearInterval(timer);
  }, [buddy.id, buddy.fps, frames]);

  useEffect(() => {
    const timer = window.setInterval(() => setAction((current) => current === 'idle' ? 'walk' : current === 'walk' ? 'run' : current === 'run' ? 'idle' : current === 'sleep' ? 'idle' : 'sleep'), 4000);
    return () => window.clearInterval(timer);
  }, [buddy.id]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (action !== 'walk' && action !== 'run') return;
      const next = positionRef.current + directionRef.current * 0.8;
      if (next >= 88 || next <= 4) {
        directionRef.current = directionRef.current === 1 ? -1 : 1;
        setDirection(directionRef.current);
      } else { positionRef.current = next; setPosition(next); }
    }, 80);
    return () => window.clearInterval(timer);
  }, [action]);

  if (!frames.length) return null;
  const celebrate = () => { setAction('happy'); window.setTimeout(() => setAction('jump'), 700); window.setTimeout(() => setAction('idle'), 1300); };
  return <div className="buddy-actor" onClick={celebrate} title={`${buddy.name} — click to interact`} style={{ left: `${position}%`, transform: `translateX(-50%) scaleX(${direction})` }}>
    <img src={frames[frame]} alt="" />
    <span>{buddy.name}</span>
  </div>;
}
