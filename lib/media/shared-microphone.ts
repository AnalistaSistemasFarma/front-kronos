/**
 * One microphone for the whole page (2026-12-23). A meeting recording now lives in the background, so a
 * voice note or a voice call can start while it runs. Some browsers (Safari on iPhone) mute the first
 * capture when the page opens the microphone again; every feature opens it here instead: if a live
 * capture exists, the new one gets a CLONE of its track (stopping or muting one does not affect the
 * other), and only otherwise is the device opened.
 */
const captures = new Set<MediaStream>();

type OpenDevice = (constraints: MediaStreamConstraints) => Promise<MediaStream>;

const isUsable = (track: MediaStreamTrack) => track.readyState === 'live' && !track.muted;

function liveTrack(): MediaStreamTrack | null {
  for (const stream of captures) {
    const tracks = stream.getAudioTracks();
    if (tracks.every((t) => t.readyState === 'ended')) {
      captures.delete(stream);
      continue;
    }
    const usable = tracks.find(isUsable);
    if (usable) return usable;
  }
  return null;
}

/** `forceDevice`: open the device even if a capture is live (the person picked another microphone). */
export async function openMicrophone(
  constraints: MediaStreamConstraints,
  options: { forceDevice?: boolean; open?: OpenDevice } = {}
): Promise<MediaStream> {
  const open: OpenDevice = options.open ?? ((c) => navigator.mediaDevices.getUserMedia(c));
  const shared = options.forceDevice ? null : liveTrack();
  let stream: MediaStream;
  if (shared) {
    const clone = shared.clone();
    // A clone copies `enabled`: cloning the track of a muted call must not record silence.
    clone.enabled = true;
    stream = new MediaStream([clone]);
  } else {
    stream = await open(constraints);
  }
  captures.add(stream);
  return stream;
}
