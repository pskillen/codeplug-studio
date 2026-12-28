/**
 * What the user has to do on Review before a KT-WP12 MM9PDY load. Over a memory that isn't ours that is a saved
 * backup and two answers, kept in the session's own `SafetyBackup`: the function that sends the load checks it again,
 * so nothing here can let a load through by itself.
 */
import {
  calibrationCheck,
  type CalibrationCheck,
} from '@integrations/radio-io/radios/kt-wp12-mm9pdy/calibrationCheck.ts';
import type {
  MemoryState,
  RadioHello,
} from '@integrations/radio-io/radios/kt-wp12-mm9pdy/commands.ts';
import type { SafetyBackup } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/safetyBackup.ts';
import type { SettingsPlan } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/settingsPlan.ts';
import { KtWp12Mm9pdyProtocol } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/protocol.ts';
import type { MemoryMap, RadioSession } from '@integrations/radio-io/types.ts';
import { calibrationCheckText } from '../../../../services/ktWp12Mm9pdyCalibrationText.ts';
import type { RadioReviewGate } from '../../../../services/egress/radioSettingsParts.ts';
import { KtWp12Mm9pdyBackupGate } from '../../KtWp12Mm9pdyRestore/ktWp12Mm9pdyBackupGate.ts';

export class KtWp12Mm9pdyLoadGate extends KtWp12Mm9pdyBackupGate implements RadioReviewGate {
  readonly identity: { firmware?: string };
  readonly memory: MemoryState;
  /** How the calibration check stands before the load. */
  readonly check: CalibrationCheck;
  /** Whether a load needs a saved backup first. */
  readonly needsBackup: boolean;
  /** Whose settings this load sends, and what they change. */
  readonly settingsPlan: SettingsPlan | null;

  /** `null` for any other radio, or before this one's memory has been read. */
  static for(session: RadioSession): KtWp12Mm9pdyLoadGate | null {
    const { radio } = session;
    if (!(radio instanceof KtWp12Mm9pdyProtocol) || !radio.identity) return null;
    return new KtWp12Mm9pdyLoadGate(session, radio, radio.identity);
  }

  private constructor(session: RadioSession, radio: KtWp12Mm9pdyProtocol, hello: RadioHello) {
    super(session, radio);
    this.memory = hello.memory;
    this.check = calibrationCheck(hello);
    this.needsBackup = radio.safetyBackup !== null;
    this.settingsPlan = radio.settingsPlan;
    this.identity = { firmware: radio.readFirmware() };
  }

  protected backup(): SafetyBackup | null {
    return this.radio.safetyBackup;
  }

  protected image(): MemoryMap | null {
    return this.radio.radioImage;
  }

  canWrite(): boolean {
    return !this.needsBackup || this.radio.safetyBackup?.confirmed === true;
  }

  /** What the radio said about its calibration check after the load. */
  doneNote(): string | null {
    const { identity } = this.radio;
    if (!identity) return null;
    const check = calibrationCheck(identity);
    return `Calibration check: ${check.label}. ${calibrationCheckText(check)}`;
  }
}
