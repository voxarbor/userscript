// A video that is ready in other voices: what to offer the viewer before it is voiced anew in their own.
import type { ServerApi } from '../api/client';
import type { Settings } from '../settings/store';
import { readyVoices } from './scheduler';

/** A voice the video is ready in: its name, the share of the video voiced in it and the path of its sample. */
export interface ReadyVoice {
  voice: string;
  label: string;
  share: number;
  sample: string;
}

/** What to ask the viewer: the voices the video is ready in, and the name of the viewer's own voice. */
export interface ReadyOffer {
  ready: ReadyVoice[];
  own: string;
}

const NOTHING: ReadyOffer = { ready: [], own: '' };
const BUDGET_MS = 3000; // the longest the switching on waits to learn what is ready: the question is optional

/** The offer for the video at url. Nothing to ask when the viewer answered for this video before (kept: the voice
 *  taken then, '' for their own), when they want the speakers told apart (a ready voice is one voice for all),
 *  when they chose no voice of their own, when their own voice is ready too, or when the server cannot be asked or is slow to say (BUDGET_MS): the
 *  voice-over does not wait for this. */
export function readyOffer(
  api: Pick<ServerApi, 'voiced' | 'voices'>,
  url: string,
  S: Pick<Settings, 'voice' | 'mode'>,
  kept: string | undefined,
): Promise<ReadyOffer> {
  const late = new Promise<ReadyOffer>((done) => setTimeout(done, BUDGET_MS, NOTHING));
  return Promise.race([asked(api, url, S, kept), late]);
}

async function asked(
  api: Pick<ServerApi, 'voiced' | 'voices'>,
  url: string,
  S: Pick<Settings, 'voice' | 'mode'>,
  kept: string | undefined,
): Promise<ReadyOffer> {
  // no voice of their own: nothing to voice it anew in, the server gives the video as it has it
  if (kept !== undefined || !S.voice || S.mode === 'two' || S.mode === 'each') return NOTHING;
  try {
    const at = await api.voiced(url);
    // whole: told to a viewer without a node, with names and samples; a dub among them is not in the voice list
    const whole = at.ready ?? [];
    const shared = whole.length ? [] : readyVoices(at.voices, S.voice);
    if (whole.length ? whole.some((v) => v.id === S.voice) : !shared.length) return NOTHING;
    const voices = new Map((await api.voices()).map((v) => [v.id, v]));
    const ready = whole.length
      ? whole.map(({ id, label, sample }) => ({ voice: id, share: 1, label, sample }))
      : shared.flatMap(({ voice, share }) => {
        const v = voices.get(voice);
        return v ? [{ voice, share, label: v.label, sample: v.sample }] : []; // a voice the server no longer has
      });
    return { ready, own: voices.get(S.voice)?.label ?? 'мій голос' };
  } catch {
    return NOTHING;
  }
}
