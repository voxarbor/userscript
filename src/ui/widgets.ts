// Small builders of the settings window: texts, the card grid, the ▶ button and the voice list.
import { plainError, type VideoVoices, type Voice, type Voiced } from '../api/client';
import { type Child, el } from './dom';
import { groupVoices, voicedMark } from './format';
import type { UiHost } from './host';
import { FIELD_CSS } from './styles';

export const note = (text: string): HTMLElement => el('div', { textContent: text, style: 'opacity:.7;font-size:13px;margin:6px 0' });
export const heading = (text: string): HTMLElement => el('div', { textContent: text, style: 'font-weight:600;margin:18px 0 8px' });
export const grid = (min: number, items: Child[]): HTMLElement =>
  el('div', { style: `display:grid;grid-template-columns:repeat(auto-fill,minmax(min(${min}px,100%),1fr));gap:8px` }, ...items);
export const card = (style: string, ...kids: Child[]): HTMLElement => el('div', { style: 'display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:8px;' +
  'background:rgba(255,255,255,.06);' + style }, ...kids);

type About = VideoVoices | Voiced;
type AboutHost = Pick<UiHost, 'api' | 'site' | 'store' | 'videoKey'>;

// per page: what was last told of a video, and the asking that is under way (one for all who ask meanwhile)
const told = new WeakMap<AboutHost, { of: string; answer: About }>();
const asking = new WeakMap<AboutHost, { of: string; answer: Promise<About | null> }>();
const videoOf = (host: AboutHost): string => `${host.store.current.token} ${host.site.getVideoUrl()}`;

/** What the server last said of the page's video, to this connection; null: nothing yet. */
export function knownAbout(host: AboutHost): About | null {
  const last = told.get(host);
  return last && last.of === videoOf(host) ? last.answer : null;
}

/** Asks what the server says of the page's video: by its key while it is voiced, else by its address (asking
 *  starts nothing there). null: no video, or it was not told. */
export function aboutVideo(host: AboutHost): Promise<About | null> {
  const video = videoOf(host);
  const key = host.videoKey();
  const url = host.site.getVideoUrl();
  const under = asking.get(host);
  if (under?.of === `${video} ${key}`) return under.answer;
  const asked = key ? host.api.videoVoices(key) : url ? host.api.voiced(url) : null;
  if (!asked) return Promise.resolve(null);
  const answer: Promise<About | null> = asked.then((a) => {
    told.set(host, { of: video, answer: a });
    return a;
  }, () => null).finally(() => {
    if (asking.get(host)?.answer === answer) asking.delete(host);
  });
  asking.set(host, { of: `${video} ${key}`, answer });
  return answer;
}

/** Takes a part of a window away for a viewer it is not offered to. late: it has been seen already, so its place
 *  is kept and nothing moves under a finger. */
export function withhold(node: HTMLElement, late: boolean): void {
  if (late) node.style.visibility = 'hidden';
  else node.style.display = 'none';
}

/** Round ▶ button; shows «!» with the reason instead of failing silently (a sample may take seconds the first time). */
export function playBtn(title: string, run: () => Promise<void>): HTMLButtonElement {
  const b = el('button', { type: 'button', textContent: '▶', title });
  b.style.cssText = 'flex:none;width:32px;height:32px;border:0;border-radius:16px;background:rgba(255,255,255,.12);' +
    'color:#fff;cursor:pointer;font-size:12px';
  b.addEventListener('click', async () => {
    b.textContent = '…';
    try {
      await run();
      b.textContent = '▶';
    } catch (e) {
      b.textContent = '!';
      b.title = title + ': ' + plainError(e);
    }
  });
  return b;
}

/** <select> of voices grouped by gender; the first option is «auto» ('' value) when auto is given.
 *  voiced: which voices already have audio for the video (marked in the list). current: the chosen voice's id. */
export function voiceSelect(list: Voice[], voiced: VideoVoices | null, current: string | null, auto: string,
  onChange: (id: string) => void): HTMLSelectElement {
  const sel = el('select');
  sel.style.cssText = FIELD_CSS;
  const opt = (v: Voice): HTMLOptionElement => new Option(v.label + voicedMark(voiced, v.id), v.id, false, v.id === current);
  const g = groupVoices(list);
  const kids: HTMLElement[] = auto ? [new Option(auto, '', false, !current)] : [];
  const groups: [string, Voice[]][] = [['Чоловічі', g.male], ['Жіночі', g.female], ['Інші', g.other]];
  for (const [label, items] of groups) {
    if (!items.length) continue;
    const og = el('optgroup', { label });
    og.append(...items.map(opt));
    kids.push(og);
  }
  if (current && !list.some((v) => v.id === current)) kids.push(new Option('Голос недоступний', current, false, true));
  sel.replaceChildren(...kids);
  sel.addEventListener('change', () => onChange(sel.value));
  return sel;
}
