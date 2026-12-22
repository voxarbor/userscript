// The userscript's UI as the core uses it: the two buttons in the player, the quick settings over the player and
// the settings window.
import type { Voice } from '../api/client';
import type { SessionState } from '../core/types';
import { isDub } from '../settings/store';
import { el } from './dom';
import { mainButton, showState, tuneButton } from './buttons';
import { videoControls } from './controls';
import type { UiHost } from './host';
import { Previews } from './preview';
import { QuickPanel } from './quick';
import { SettingsWindow } from './settings';

export class Ui {
  private made: { main: HTMLButtonElement; tune: HTMLButtonElement } | null = null;
  private readonly quick: QuickPanel;
  private readonly settings: SettingsWindow;
  /** Samples and a speaker's own words: one player for the whole page (a new ▶ stops the one before). */
  readonly previews: Previews;
  // The voices: asked for once for a connection (they are the server's answer to that token: another account may
  // have other voices), anew when the settings window opens or an id is not among them; retried after a failure.
  private missing = new Set<string>(); // ids already asked anew for: once each
  private chip: HTMLElement | null = null;
  private voicesReq: { token: string; list: Promise<Voice[]> } | null = null;

  constructor(private readonly host: UiHost) {
    const voices = (has?: string): Promise<Voice[]> => this.voices(has);
    const controls = (panel: QuickPanel | SettingsWindow): HTMLElement[] => videoControls(host, voices, () => {
      this.quick.close();
      this.settings.open('voices');
    }, panel);
    this.quick = new QuickPanel(host.site, controls, () => this.buttons()[1]);
    this.previews = new Previews(host);
    this.settings = new SettingsWindow(host, voices, controls, this.previews, () => {
      this.voicesReq = null;
      this.missing.clear();
    });
  }

  /** The buttons for the player, made when first asked for: the voice-over switch (idle), then «tune». */
  buttons(): [HTMLButtonElement, HTMLButtonElement] {
    if (!this.made) {
      this.made = {
        main: mainButton(() => this.host.onToggle(), () => this.openSettings()),
        tune: tuneButton(() => this.quick.toggle()),
      };
      this.setState('idle');
    }
    return [this.made.main, this.made.tune];
  }

  /** Takes the buttons out of the page. -> there were buttons to take out */
  removeButtons(): boolean {
    if (!this.made) return false;
    this.made.main.remove();
    this.made.tune.remove();
    return true;
  }

  /** What the voice-over does now, on the switch: its colour, and text as its tooltip. */
  setState(state: SessionState, text?: string): void {
    if (this.made) showState(this.made.main, state, text);
  }

  /** The held video's note next to the buttons; null takes it away. Its own element in the player, not in the
   *  buttons' row: a phone's row hides with YouTube's controls. It takes no presses and keeps its width. */
  waiting(text: string | null): void {
    if (!text || !this.made) return void this.chip?.remove();
    const chip = (this.chip ??= el('div', { role: 'status' }));
    const group = this.made.main.parentElement;
    const mode = group?.dataset.vot;
    const player = mode === 'float' ? null : this.host.site.getPlayer();
    // a phone's low player: the reason would lie over the Play button in its middle (a toast told it at the opening)
    if (player && player.clientHeight < 320) text = text.split('\n')[0]!;
    // above the desktop player's bar, else under the controls at the player's top; without a player, by the capsule
    const at = mode === 'bar' ? 'bottom:72px;right:12px' : player ? 'top:56px;right:8px'
      : group?.style.left ? 'top:calc(104px + env(safe-area-inset-top,0px));left:12px'
        : 'bottom:calc(112px + env(safe-area-inset-bottom,0px));right:12px';
    chip.style.cssText = `position:${player ? 'absolute' : 'fixed'};${at};z-index:60;width:230px;max-width:calc(100% - 16px);` +
      'box-sizing:border-box;padding:6px 10px;border-radius:8px;background:rgba(0,0,0,.75);color:#fff;pointer-events:none;' +
      'font:13px/1.35 Roboto,Arial,sans-serif;text-align:center;font-variant-numeric:tabular-nums;white-space:pre-line';
    if (chip.textContent !== text) chip.textContent = text;
    const into = player ?? document.body;
    if (chip.parentNode !== into) into.append(chip);
  }

  refreshVoice(): void {
    this.quick.refreshVoice?.();
    this.settings.refreshVoice?.();
  }

  openSettings(): void {
    this.settings.open('main');
  }

  closeSettings(): void {
    this.settings.close();
  }

  closeQuick(): void {
    this.quick.close();
  }

  /** Every voice of the server. has: a voice that should be among them (a model added since the list was had). */
  voices(has?: string): Promise<Voice[]> {
    const list = this.list();
    if (!has) return list;
    return list.then((voices) => {
      if (voices.some((v) => v.id === has)) return voices;
      if (!this.missing.has(has)) {
        this.missing.add(has);
        this.voicesReq = null;
      }
      return this.list();
    });
  }

  private list(): Promise<Voice[]> {
    const { token } = this.host.store.current;
    if (this.voicesReq && this.voicesReq.token === token) return this.voicesReq.list;
    const asked = { token, list: this.host.api.voices() };
    asked.list.then((list) => this.dropLeads(list), () => {
      if (this.voicesReq === asked) this.voicesReq = null;
    });
    this.voicesReq = asked;
    return asked.list;
  }

  /** A stored lead voice that is a model's or a dub (chosen before they were left out of the lists) goes. */
  private dropLeads(list: Voice[]): void {
    const settings = this.host.store.current;
    for (const key of ['leadMale', 'leadFemale'] as const) {
      const id = settings[key];
      if (!id || !(isDub(id) || list.find((v) => v.id === id)?.model)) continue;
      settings[key] = '';
      this.host.store.save();
    }
  }
}
