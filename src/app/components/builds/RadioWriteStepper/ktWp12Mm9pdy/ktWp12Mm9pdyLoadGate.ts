/**
 * What the user has to do on Review before a KT-WP12 MM9PDY load. Over a memory that isn't ours that is a saved
 * backup and two answers, kept in the session's own `SafetyBackup`: the function that sends the load checks it again,
 * so nothing here can let a load through by itself.
 */
import type { MemoryState } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/commands.ts';
import type { SettingsPlan } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/settingsPlan.ts';
import { KtWp12Mm9pdyProtocol } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/protocol.ts';
import type { RadioSession } from '@integrations/radio-io/types.ts';
import type { RadioReviewGate } from '../../../../services/egress/radioSettingsParts.ts';
import {
  downloadRadioBackupZip,
  openRadioBackupZip,
  packLiveRadioBackup,
  radioBackupFileName,
} from '../../../../services/radioBackupRead.ts';
import { capturedViaForPipe } from '../../../../services/radioIoSession.ts';

export interface LoadGateState {
  /** The last backup file saved in this Review, or `null`. A save that failed or never ended leaves it as it was. */
  fileName: string | null;
  /** A save was started and nothing has come of it yet. */
  saving: boolean;
  saveError: string | null;
  saved: boolean;
  replace: boolean;
}

export class KtWp12Mm9pdyLoadGate implements RadioReviewGate {
  readonly identity: { firmware?: string };
  readonly memory: MemoryState;
  /** Whether a load needs a saved backup first. */
  readonly needsBackup: boolean;
  /** Whose settings this load sends, and what they change. */
  readonly settingsPlan: SettingsPlan | null;
  private state: LoadGateState = {
    fileName: null,
    saving: false,
    saveError: null,
    saved: false,
    replace: false,
  };
  private saves = 0;
  private readonly listeners = new Set<() => void>();

  private readonly session: RadioSession;
  private readonly radio: KtWp12Mm9pdyProtocol;

  /** `null` for any other radio, or before this one's memory has been read. */
  static for(session: RadioSession): KtWp12Mm9pdyLoadGate | null {
    const { radio } = session;
    if (!(radio instanceof KtWp12Mm9pdyProtocol) || !radio.identity) return null;
    return new KtWp12Mm9pdyLoadGate(session, radio, radio.identity.memory);
  }

  private constructor(session: RadioSession, radio: KtWp12Mm9pdyProtocol, memory: MemoryState) {
    this.session = session;
    this.radio = radio;
    this.memory = memory;
    this.needsBackup = radio.safetyBackup !== null;
    this.settingsPlan = radio.settingsPlan;
    this.identity = { firmware: radio.readFirmware() };
  }

  getState = (): LoadGateState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  canWrite(): boolean {
    return !this.needsBackup || this.radio.safetyBackup?.confirmed === true;
  }

  /**
   * Save the memory as read as a file. It counts once the save has ended well, and for what the file holds when it is
   * opened again. Pressed again before that, only the last one counts.
   */
  async saveBackup(): Promise<void> {
    const save = ++this.saves;
    const backup = this.radio.safetyBackup;
    this.set({ saving: true, saveError: null });
    try {
      const image = this.radio.radioImage;
      if (!image) throw new Error('The radio has to be read again first.');
      const { manifest, zipBytes } = packLiveRadioBackup({
        descriptor: this.session.descriptor,
        image,
        firmware: this.radio.readFirmware(),
        capturedVia: capturedViaForPipe(this.session.pipe),
      });
      const held = openRadioBackupZip(zipBytes).image;
      const fileName = radioBackupFileName(manifest);
      const outcome = await downloadRadioBackupZip(zipBytes, manifest);
      if (save !== this.saves) return;
      if (outcome.status === 'failed') throw new Error(outcome.message);
      backup?.fileSaved(fileName, held.get(0, held.size));
      this.set({ fileName, saving: false, saved: false });
    } catch (err) {
      if (save !== this.saves) return;
      this.set({ saving: false, saveError: err instanceof Error ? err.message : String(err) });
    }
  }

  setSaved(saved: boolean): void {
    this.radio.safetyBackup?.confirmSaved(saved);
    this.set({ saved });
  }

  setReplace(replace: boolean): void {
    this.radio.safetyBackup?.confirmLoad(replace);
    this.set({ replace });
  }

  private set(next: Partial<LoadGateState>): void {
    this.state = { ...this.state, ...next };
    for (const listener of this.listeners) listener();
  }
}
