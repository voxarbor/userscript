// The talk with the server: the video is opened (and its voice settings sent) with a POST, then the phrases of
// the window ahead are fetched again and again, as often as the video's state asks for.
import type { SegmentsOut, VideoIn, VideoOut } from '../api/client';
import type { Settings } from '../settings/store';
import type { Loader } from './loader';
import type { Playback } from './playback';
import { plainError, WINDOW_S } from '../api/client';
import { bufferedAhead, needFetch, outOfReach, preparedPercent, quietOutage, quietRetry, voiceMode, windowIncomplete } from './scheduler';
import { capital, said } from './said';
import type { Run, SessionHost } from './session';

const POLL_MS = 3000; // while the video is not ready
const IDLE_MS = 1000; // when ready: only check the window edge
const HEARTBEAT_MS = 60000; // a segments GET at least once a minute (owner): the server's idle cut is longer than that
const RETRY_MS = 10000; // server unreachable
const HELD_POLL_MS = 1000; // while the video waits for the voice-over: release it as soon as enough is voiced
const HELD_OUTAGE_MS = 30000; // a held video stays held this long without the server: a restart takes about 20 s

/** Who voices a video: the voice, how the speakers are voiced and the lead voices. */
type Voices = Pick<Settings, 'voice' | 'mode' | 'leadMale' | 'leadFemale'>;

/** Who voices the run: the voice taken for this video alone, by itself, else the settings. */
export const voicesOf = (s: Pick<Run, 'only'>, S: Settings): Voices =>
  (s.only ? { voice: s.only, mode: 'one', leadMale: '', leadFemale: '' } : S);

/** The voices as the audio depends on them (voiceMode). */
export const modeOf = (v: Voices): string => voiceMode(v.voice, v.mode, v.leadMale, v.leadFemale);

/** Where the video is, as the server is told: seconds, to a hundredth. */
const place = (video: HTMLVideoElement): number => Math.round(Math.max(0, video.currentTime) * 100) / 100;

/** The server gave the video up: asking again would not help. message: its words (safe text, said()). */
const fatal = (message: string | null): Error => Object.assign(new Error(said(message) || 'помилка обробки'), { fatal: true });

/** A lead voice as the server is told it. Chosen: sent. None chosen: left out, so a new video gets the server's
 *  default lead and a video's own stays (null on the server). Taken back during this run (the POST before sent
 *  one): '', which clears it there. */
const lead = (field: 'lead_male' | 'lead_female', chosen: string, had: string | undefined): Partial<VideoIn> =>
  (chosen || had ? { [field]: chosen } : {});

export class Poller {
  /** stop(): switches the voice-over off (a refused token, a video the server gave up). */
  constructor(
    private readonly host: SessionHost,
    private readonly loader: Loader,
    private readonly playback: Playback,
    private readonly stop: (keep?: boolean) => void,
  ) {}

  /** The next poll in delay ms, in place of the one that waits; during a poll: right after it. */
  kick(s: Run, delay: number): void {
    if (s.stopped) return;
    clearTimeout(s.timer);
    if (s.busy) s.again = true;
    else s.timer = setTimeout(() => this.poll(s), delay);
  }

  /** Opens the video on the server for this viewer, at the place the video is at; change: the voices are switched
   *  for everybody. held: the viewer waits to watch, though the video is paused. -> the place asked for and the
   *  answer, which carries the phrases from that place when the server knows how (window). told: the voices the
   *  server has from this run ('' before its first POST). */
  private open(url: string, video: HTMLVideoElement, voices: Voices, change: boolean, held: boolean, told: string): { from: number; answer: Promise<VideoOut> } {
    const from = place(video);
    const [hadMale, hadFemale] = told.split('|').slice(-2); // the lead voices of the POST before (voiceMode)
    const body: VideoIn = { url, ...(voices.voice ? { voice: voices.voice } : {}), ...(voices.mode ? { mode: voices.mode } : {}),
      ...lead('lead_male', voices.leadMale, hadMale), ...lead('lead_female', voices.leadFemale, hadFemale), page_support: true, switch: change, from,
      ...(video.paused && !held ? { paused: true } : {}) };
    return { from, answer: this.host.api.video(body) };
  }

  private async poll(s: Run): Promise<void> {
    if (s.stopped) return;
    const { settings: S, api } = this.host;
    // an ad plays in an opened video's place: the time is the ad's own, the server is not told it. A long ad still
    // has a heartbeat at the video's place, or the server takes the viewer for gone and stops the run
    if (this.host.site.inAd(s.video)) {
      if (s.key && s.at !== null && Date.now() - s.lastGet >= HEARTBEAT_MS) {
        s.lastGet = Date.now();
        api.segments(s.key, s.at, s.video.paused && !s.held).catch(() => {}); // the next poll after the ad tells of a server that is away
      }
      return this.kick(s, IDLE_MS);
    }
    s.at = place(s.video);
    s.busy = true;
    let delay = s.held ? HELD_POLL_MS : POLL_MS; // paused there is no frame loop, poll() releases the hold
    try {
      // Voice settings go to the server only in a POST when they change (not with every segments GET), so two
      // devices on one video don't keep switching it back and forth. Opening a video switches nothing (switch:
      // false): a video already voiced keeps its voice for everybody, and the person is offered to voice it in
      // theirs; a change in the settings during the run, a voice taken for this video, or that offer switch it.
      const voices = voicesOf(s, S);
      const mode = modeOf(voices);
      const previousText = s.statusText;
      let openingText: string | null = null;
      let got = false; // the phrases came with the opening
      if (!s.key || s.mode !== mode || s.wantSwitch) {
        const change = !!s.key || s.wantSwitch;
        if (change) s.skipUntil = null;
        const gen = s.gen;
        const round = s.voices;
        s.toldPaused = s.video.paused && !s.held;
        // A speaker or mode change must not switch the viewer back to a stored Holos voice.
        const requested = change && !s.wantSwitch ? { ...voices, voice: '' } : voices;
        const { from, answer } = this.open(s.url, s.video, requested, change, s.held, s.mode);
        const r = await answer;
        if (s.stopped) return; // switched off meanwhile: nothing more is asked or collected for it
        if (this.host.site.getVideoUrl() !== s.url) return this.stop();
        s.mode = mode;
        s.key = r.video_key;
        if (round !== s.voices || mode !== modeOf(voicesOf(s, S))) {
          s.busy = s.again = false;
          return this.kick(s, 0);
        }
        s.wantSwitch = false;
        if (r.page_needed) this.sendPage(s);
        openingText = said(r.status_text);
        s.status = r.status;
        s.refused = said(r.refused);
        this.host.note(`opened: ${r.status ?? 'nothing to read'}, voice ${r.voice ?? '—'}` + (r.refused ? `, refused: ${r.refused}` : ''));
        // the voices asked for were not taken: the server says why (a voice no more, a client's mode, a video kept)
        const kept = [r.voice_refused, r.mode_refused, r.voice_kept].map(said).filter((x) => x).join(' ');
        if (kept && !s.keptTold) this.host.toast(kept);
        s.keptTold ||= !!kept;
        s.keep = !!r.voice_kept;
        if (r.status === 'error') throw fatal(r.error);
        if (r.status === null && s.refused) throw fatal(s.refused); // nothing to read, and nothing is made for them
        this.offer(s, r.voice);
        if (r.window) {
          s.lastGet = Date.now();
          this.take(s, r.window, from, gen); // the opening's window is as long as a segments one (the server's OPEN_WINDOW)
          got = true;
        }
      }
      const t = s.video.currentTime;
      if (got) delay = s.status === 'ready' || s.held ? IDLE_MS : POLL_MS;
      else if (this.host.site.inAd(s.video)) delay = IDLE_MS;
      else if (s.status !== 'ready' || needFetch(t, s.windowEnd) || windowIncomplete(s.list, t, s.windowEnd || 0) ||
        Date.now() - s.lastGet >= HEARTBEAT_MS) await this.fetchWindow(s, s.key);
      else delay = IDLE_MS;
      if (s.status === 'error') throw fatal(s.error);
      if (s.downSince !== null) this.host.note(`the server answers again after ${Date.now() - s.downSince} ms`);
      s.offline = false;
      s.downSince = null;
      s.downTries = 0;
      s.statusText ??= openingText;
      if (!s.stopped && s.held && !s.prep && previousText !== s.statusText) this.host.setState('busy', s.waitText);
      if (!s.stopped && !s.held) {
        // owner: the tooltip shows just how much of the video is prepared
        const pct = preparedPercent(s.status, s.progress);
        this.host.setState(s.status === 'ready' ? 'on' : 'busy', s.error || s.refused || s.statusText || pct + '%');
      }
    } catch (thrown) {
      // the person reads the server's own words for a refusal when it gives them (ApiError.said), else a few here
      const e = thrown as Error & { status?: number; fatal?: boolean; said?: string | null };
      s.busy = false;
      if (s.stopped) return;
      if (e.status === 401) {
        this.stop(false);
        if (await this.host.tokenRefused(s.token)) return;
        this.host.toast(e.said || 'Скрипт не підключено: натисніть «Підключити»');
        return this.host.openSettings();
      }
      const wait = e.status === 429 || e.status === 408; // the server (or a proxy before it) asks to come later
      if (e.fatal || (!wait && e.status !== undefined && e.status >= 400 && e.status < 500)) {
        this.stop(false); // a refused run's key is of no use to the next switching on
        const words = e.fatal ? e.message : capital(plainError(thrown));
        this.host.setState('error', words);
        return this.host.toast(words);
      }
      s.downSince ??= Date.now();
      const ahead = this.ahead(s);
      // a held video stays so through a restart (it would play on unvoiced), but no longer, whatever is here ahead
      const down = Date.now() - s.downSince;
      if (!s.offline && (s.held ? !!s.key && down < HELD_OUTAGE_MS : quietOutage(ahead, down))) {
        // a restart of the server: the audio here plays on, the person is told nothing (owner 2026-11-19)
        this.host.note(`the server did not answer (${e.message}): asked again quietly, ${ahead.toFixed(0)} s voiced ahead`);
        delay = quietRetry(s.downTries++, RETRY_MS);
        s.busy = false;
        return this.next(s, delay);
      }
      s.offline = true;
      this.playback.release(s);
      this.host.setState('offline', e.said || `Сервер озвучення ${wait ? 'зайнятий' : 'недоступний'}, повторю за 10 с`);
      delay = RETRY_MS;
    }
    s.busy = false;
    this.next(s, delay);
  }

  /** Seconds of audio here (downloaded) ahead of the playback, without a gap. */
  private ahead(s: Run): number {
    const here = s.list.map((x) => (s.bufs.get(x.i)?.buffer ? x : { ...x, audio: null }));
    return bufferedAhead(here, s.video.currentTime, null);
  }

  /** After a poll: the audio of the window goes on loading and the next poll is set. */
  private next(s: Run, delay: number): void {
    if (s.stopped) return;
    this.loader.pump(s);
    if (s.video.paused) this.playback.tick(s); // no frame loop while paused: keep the volume and the waitForVoice release current
    this.kick(s, s.again ? 0 : delay);
    s.again = false;
  }

  private async fetchWindow(s: Run, key: string): Promise<void> {
    const from = place(s.video);
    const gen = s.gen;
    const voices = s.voices;
    const mode = s.mode;
    s.lastGet = Date.now();
    // paused: the server keeps preparing ahead but gives the video no viewer priority (held = a viewer who wants to start)
    const paused = (s.toldPaused = s.video.paused && !s.held);
    const r = await this.host.api.segments(key, from, paused);
    // the voices changed meanwhile (the settings, or one speaker's voice on the server): the next poll refetches
    if (s.stopped || voices !== s.voices || mode !== modeOf(voicesOf(s, this.host.settings))) return;
    if (this.host.site.getVideoUrl() !== s.url) return this.stop();
    this.take(s, r, from, gen);
  }

  /** The phrases of the window asked for at `from`, in the seek generation `gen`, become the run's. */
  private take(s: Run, r: SegmentsOut, from: number, gen: number): void {
    const before = `${s.status}/${s.list.length}/${s.list.filter((x) => x.audio).length}`;
    s.status = r.status;
    s.progress = r.progress;
    s.error = said(r.error); // with a non-error status: a transient local-ai problem, shown but not fatal
    s.refused = said(r.refused);
    s.statusText = said(r.status_text);
    this.offer(s, r.voice);
    s.voicedUntil = r.voiced_until;
    if (r.page_needed) this.sendPage(s);
    for (const seg of r.segments || []) {
      const had = s.segs.get(seg.i);
      s.voiced ||= !!seg.audio;
      if (had && !had.audio && seg.audio) s.heldAt = Date.now(); // a phrase got its audio: the video is not stuck
      // voiced anew (an edited text, another voice): the audio fetched before is not this phrase's any more
      if (had && seg.audio && had.audio !== seg.audio) {
        s.bufs.delete(seg.i);
        s.failed.delete(seg.i);
      }
      // while the new audio is being made the phrase keeps the one it had: better than silence
      s.segs.set(seg.i, seg.audio || !had ? seg : { ...seg, audio: had.audio });
    }
    // only by where the viewer is now: an answer asked for before a seek would drop what is kept at the new place
    for (const [i, seg] of gen === s.gen ? s.segs : []) {
      if (outOfReach(seg, from)) {
        s.segs.delete(i);
        s.bufs.delete(i);
        s.failed.delete(i);
      }
    }
    s.list = [...s.segs.values()].sort((a, b) => a.start - b.start);
    if (gen === s.gen) s.windowEnd = from + WINDOW_S;
    if (s.downSince !== null) { // the server was away: it had no time for what is lacking
      s.passed.clear();
      s.heldAt = Date.now();
    }
    s.list.forEach((x, n) => {
      if (x.audio || !s.list[n + 1]?.audio) s.passed.delete(x.i);
      else if (!s.passed.has(x.i)) s.passed.set(x.i, Date.now());
    });
    const now = `${s.status}/${s.list.length}/${s.list.filter((x) => x.audio).length}`;
    if (now !== before) { // a poll that brings nothing new is not written down
      const at = s.list.find((x) => x.end > s.video.currentTime);
      this.host.note(`phrases from ${from.toFixed(2)}: ${s.status}, ${s.list.length} known, ${s.list.filter((x) => x.audio).length} voiced, ` +
        `voiced until ${r.voiced_until}` + (at ? `; at the video's place: phrase ${at.i} [${at.start.toFixed(2)}–${at.end.toFixed(2)}]${at.audio ? '' : ' (not voiced)'}` : ''));
    }
    this.loader.pump(s);
    this.playback.prepare(s);
  }

  /** The video is voiced in another voice than the person's (someone chose it, for everybody): they hear it as
   *  it is and are offered, once a run, to voice it in theirs (a switch, for everybody). */
  private offer(s: Run, voice?: string | null): void {
    if (voice && voice !== s.videoVoice) {
      s.skipUntil = null;
      s.videoVoice = voice;
      this.host.refreshVoice();
    }
    const want = voicesOf(s, this.host.settings).voice;
    const now = s.videoVoice;
    if (s.offered || !now || !want || now === want || s.refused || s.keep || s.stopped) return;
    s.offered = true;
    void this.host.voiceName(now).then((name) => {
      if (s.stopped) return;
      this.host.toast(name ? `відео озвучено голосом «${name}»` : 'відео озвучено іншим голосом', {
        label: 'Озвучити моїм голосом',
        run: () => {
          s.wantSwitch = true;
          s.offered = false;
          this.kick(s, 0);
        },
      });
    });
  }

  /** The server asks for page data (page_needed) when it hasn't the video's subtitles yet: collected from the
   *  YouTube page once a run and posted, with or without captions (then it is told why: it stops waiting and
   *  fetches YouTube itself; it waits ~20 s for a page that does not come). */
  private async sendPage(s: Run): Promise<void> {
    if (s.pageSent || s.stopped) return;
    s.pageSent = true;
    const began = Date.now();
    try {
      const { page, via } = await this.host.site.collectPage();
      const took = `${Date.now() - began} ms`;
      this.host.note(page.subs ? `page: ${page.subs} captions (${page.subs_lang}) via ${via}, ${(page.tracks || []).length} more tracks, ${took}`
        : `page: no captions (${page.subs_missing}), ${took}`);
      if (!s.stopped) await this.host.api.video({ url: s.url, page_support: true, page });
    } catch (e) {
      const words = (e as { said?: string | null }).said; // the server's own words for its refusal (too large, invalid)
      this.host.note(`page: not sent (${(e as Error).message}${words ? ': ' + words : ''})`);
      if (words && !s.stopped) this.host.toast(words);
    }
  }
}
