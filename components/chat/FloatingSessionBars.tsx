'use client';

import { useEffect, useRef, useState } from 'react';
import MeetingRecorderBar from './MeetingRecorderBar';
import VoiceCallBar from './VoiceCallBar';

const DEFAULT_BOTTOM = 96;
const GAP = 8;

/**
 * One floating column for everything that keeps running while the person works elsewhere: the voice call
 * and the meeting recording. Stacked, so they never overlap, and placed above the composer of the open
 * conversation, whatever its height.
 */
export default function FloatingSessionBars() {
  const boxRef = useRef<HTMLDivElement>(null);
  const [bottom, setBottom] = useState(DEFAULT_BOTTOM);
  useEffect(() => {
    const place = () => {
      if (!boxRef.current?.childElementCount) return;
      let next = DEFAULT_BOTTOM;
      for (const composer of document.querySelectorAll('.chat-thread__composer')) {
        const rect = composer.getBoundingClientRect();
        if (rect.height > 0 && rect.top < window.innerHeight) next = Math.max(next, window.innerHeight - rect.top + GAP);
      }
      setBottom(Math.min(next, Math.round(window.innerHeight * 0.6)));
    };
    const id = window.setInterval(place, 400);
    window.addEventListener('resize', place);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('resize', place);
    };
  }, []);
  return (
    <div ref={boxRef} className='floating-session-bars' style={{ bottom: `max(${bottom}px, calc(var(--phone-tab-bar-h, 0px) + 12px))` }}>
      <MeetingRecorderBar />
      <VoiceCallBar />
    </div>
  );
}
