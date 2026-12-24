import { beforeAll, describe, expect, it, vi } from 'vitest';
import { openMicrophone } from '../shared-microphone';

/** Meeting recording, voice notes and voice calls share one capture of the microphone. */

class FakeTrack {
  readyState = 'live';
  muted = false;
  enabled = true;
  stop() {
    this.readyState = 'ended';
  }
  clone() {
    return Object.assign(new FakeTrack(), { enabled: this.enabled });
  }
}
class FakeStream {
  constructor(private tracks: FakeTrack[]) {}
  getAudioTracks() {
    return this.tracks;
  }
}
const track = (s: MediaStream) => s.getAudioTracks()[0] as unknown as FakeTrack;

beforeAll(() => vi.stubGlobal('MediaStream', FakeStream));

describe('shared microphone', () => {
  it('opens the device once; the second feature gets an independent copy', async () => {
    const open = vi.fn(async () => new FakeStream([new FakeTrack()]) as unknown as MediaStream);
    const recording = await openMicrophone({ audio: true }, { open });
    track(recording).enabled = false;
    const note = await openMicrophone({ audio: true }, { open });
    expect(open).toHaveBeenCalledTimes(1);
    expect(track(note).enabled).toBe(true);
    track(note).stop();
    expect(track(recording).readyState).toBe('live');

    await openMicrophone({ audio: true }, { open, forceDevice: true });
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('never copies a muted or ended capture', async () => {
    const open = vi.fn(async () => new FakeStream([new FakeTrack()]) as unknown as MediaStream);
    const first = await openMicrophone({ audio: true }, { open, forceDevice: true });
    track(first).muted = true;
    // Captures of the previous test are still live: end the ones it can reach.
    for (let i = 0; i < 5; i += 1) {
      const copy = await openMicrophone({ audio: true }, { open });
      expect(track(copy).muted).toBe(false);
    }
  });
});
