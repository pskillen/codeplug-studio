/**
 * Saving what a KT-WP12 MM9PDY holds before it is replaced, and the user's two answers about it. They are kept in the
 * radio's own `SafetyBackup`, which the function that sends checks again: nothing here can let anything through.
 */
import type { KtWp12Mm9pdyProtocol } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/protocol.ts';
import type { SafetyBackup } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/safetyBackup.ts';
import type { MemoryMap, RadioSession } from '@integrations/radio-io/types.ts';
import {
  downloadRadioBackupZip,
  openRadioBackupZip,
  packLiveRadioBackup,
  radioBackupFileName,
} from '../../../services/radioBackupRead.ts';
import { capturedViaForPipe } from '../../../services/radioIoSession.ts';

export interface BackupGateState {
  /** The last backup file saved, or `null`. A save that failed or never ended leaves it as it was. */
  fileName: string | null;
  /** A save was started and nothing has come of it yet. */
  saving: boolean;
  saveError: string | null;
  saved: boolean;
  replace: boolean;
}

export abstract class KtWp12Mm9pdyBackupGate {
  private state: BackupGateState = {
    fileName: null,
    saving: false,
    saveError: null,
    saved: false,
    replace: false,
  };
  private saves = 0;
  private readonly listeners = new Set<() => void>();

  protected constructor(
    protected readonly session: RadioSession,
    protected readonly radio: KtWp12Mm9pdyProtocol,
  ) {}

  /** Where the answers go. `null` when nothing has to be saved first. */
  protected abstract backup(): SafetyBackup | null;
  /** The memory as read from the radio, or `null` once that is gone. */
  protected abstract image(): MemoryMap | null;

  getState = (): BackupGateState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /**
   * Save the memory as read as a file. It counts once the save has ended well, and for what the file holds when it is
   * opened again. Pressed again before that, only the last one counts.
   */
  async saveBackup(): Promise<void> {
    const save = ++this.saves;
    const backup = this.backup();
    this.set({ saving: true, saveError: null });
    try {
      const image = this.image();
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
    this.backup()?.confirmSaved(saved);
    this.set({ saved });
  }

  setReplace(replace: boolean): void {
    this.backup()?.confirmLoad(replace);
    this.set({ replace });
  }

  private set(next: Partial<BackupGateState>): void {
    this.state = { ...this.state, ...next };
    for (const listener of this.listeners) listener();
  }
}
