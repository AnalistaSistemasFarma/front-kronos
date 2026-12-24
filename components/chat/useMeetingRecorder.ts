'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { getMeetingRecorderSession } from '../../lib/meeting-recorder/recorder-browser';
import { IDLE_SNAPSHOT } from '../../lib/meeting-recorder/recorder-session';

const noop = () => () => {};

/** App-level meeting recorder: survives navigation; components only observe and control it. */
export function useMeetingRecorder() {
  const session = getMeetingRecorderSession();
  const snapshot = useSyncExternalStore(session?.subscribe ?? noop, session?.getSnapshot ?? (() => IDLE_SNAPSHOT), () => IDLE_SNAPSHOT);
  return { ...snapshot, session };
}

/** Clock and level, read apart so that only the small piece that shows them renders again. */
export function useMeetingRecorderMeter() {
  const session = getMeetingRecorderSession();
  const [meter, setMeter] = useState(() => ({ elapsedMs: session?.elapsedMs() ?? 0, level: 0 }));
  useEffect(() => {
    if (!session) return;
    const read = () => setMeter({ elapsedMs: session.elapsedMs(), level: session.level() });
    read();
    const id = window.setInterval(read, 150);
    return () => window.clearInterval(id);
  }, [session]);
  return meter;
}
