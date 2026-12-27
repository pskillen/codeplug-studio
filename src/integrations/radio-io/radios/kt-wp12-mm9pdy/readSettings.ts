import type { RadioSettings } from '@core/radios/qyt/kt-wp12-mm9pdy/radioSettings.ts';
import { RadioProtocolError, adviseRadioError } from '../../kit/errors.ts';
import type { ProgressFn, RadioSession } from '../../types.ts';
import { decodeSettings } from './blocks.ts';
import type { CalibrationCheck } from './calibrationCheck.ts';
import { withJournalApplied } from './image.ts';
import { readMemory } from './readIntoLibrary.ts';
import { unknownSettingsText } from './settingsPlan.ts';

/** The settings the radio holds. Only good ones: a radio without them is an error the user can read. */
export async function readKtWp12Mm9pdySettings(
  session: RadioSession,
  opts: { onProgress?: ProgressFn; signal?: AbortSignal },
): Promise<{
  settings: RadioSettings;
  unknown: string[];
  firmware?: string;
  calibration: CalibrationCheck;
}> {
  const { radio, image, calibration } = await readMemory(session, opts);
  const held = decodeSettings(withJournalApplied(image));
  if (!held) {
    throw adviseRadioError(
      new RadioProtocolError(
        'This radio has no good settings of its own, so there is nothing to bring in. A write from a build without settings gives it the defaults.',
      ),
      { retry: 'none', sent: 'nothing-sent' },
    );
  }
  return {
    settings: held.settings,
    unknown: unknownSettingsText(held.unknown),
    firmware: radio.readFirmware() ?? undefined,
    calibration,
  };
}
