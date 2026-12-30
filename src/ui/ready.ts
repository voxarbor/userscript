// The question before voicing a video anew in the viewer's voice when it is ready in other voices already.
import type { ReadyOffer } from '../core/ready';
import { choice, openDialog } from './dialog';
import { el } from './dom';
import { heading, note, playBtn } from './widgets';

export class ReadyQuestion {
  private dialog: (() => void) | null = null;

  /** play(path): plays a voice's sample; stop(): silences it (the question is gone). */
  constructor(
    private readonly play: (path: string) => Promise<void>,
    private readonly stop: () => void = () => {},
  ) {}

  /** The question is on the screen, not answered yet. */
  get asked(): boolean {
    return !!this.dialog;
  }

  /** Shows the voices the video is ready in, and those it can be voiced anew in. onAnswer(voice): the voice taken
   *  for this video, or '' for «voice it anew in my own»; called after the dialog is gone, and not at all when the
   *  viewer leaves the question (Escape, «Скасувати»): then nothing starts. gender: the one last chosen to voice
   *  anew with, suggested. */
  ask({ ready, own, anew = [], refused }: ReadyOffer, onAnswer: (voice: string) => void, gender = ''): void {
    const done = (voice: string): void => {
      this.drop();
      onAnswer(voice);
    };
    const row = (text: string, voice: string, title: string, sample: string, primary: boolean): HTMLElement => {
      const take = choice(text, () => done(voice), primary);
      take.style.cssText += ';flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left';
      take.title = title;
      return el('div', { style: 'display:flex;align-items:center;gap:8px;margin-top:8px' }, take,
        playBtn('Зразок голосу', () => this.play(sample)));
    };
    const rows = ready.map((v) => row(`${v.label} · ${Math.round(v.share * 100)} %`, v.voice, v.label, v.sample, true));
    const fresh = anew.map((v) => row(v.label, v.id, v.label, v.sample, v.gender === gender));
    const buttons = [choice('Скасувати', () => this.drop())];
    if (own) {
      const mine = choice('Озвучити новим: ' + own, () => done(''));
      mine.style.cssText += ';max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
      mine.title = own;
      buttons.push(mine);
    }
    this.dialog = openDialog('Уже озвучено цими голосами:', [
      ...rows,
      ...(fresh.length ? [heading('Озвучити'), ...fresh] : []),
      ...(refused ? [note(refused)] : []),
      el('div', { style: 'display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;margin-top:14px' }, ...buttons)],
    () => this.drop());
    const suggested = fresh[anew.findIndex((v) => v.gender === gender)];
    ((suggested ?? rows[0]!).firstChild as HTMLElement).focus();
  }

  /** Takes the question away unanswered; a sample that sounds for it stops. */
  drop(): void {
    if (this.dialog) {
      this.dialog();
      this.stop();
    }
    this.dialog = null;
  }
}
