/** The KT-WP12 MM9PDY's part of Review: what is in the radio now, the backup, and what a load means for it. */
import { Alert, Stack, Text } from '@mantine/core';
import {
  OWN_BAND_LIMITS,
  type CalibrationCheck,
  type CalibrationCheckState,
} from '@integrations/radio-io/radios/kt-wp12-mm9pdy/calibrationCheck.ts';
import type { MemoryState } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/commands.ts';
import type { SettingsPlan } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/settingsPlan.ts';
import { rangesText } from '@core/radios/qyt/kt-wp12-mm9pdy/radioSettings.ts';
import { UNFINISHED_LOAD } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/protocol.ts';
import { calibrationCheckText } from '../../../../services/ktWp12Mm9pdyCalibrationText.ts';
import SafetyBackupSteps from '../../KtWp12Mm9pdyRestore/SafetyBackupSteps.tsx';
import { Section } from '../reviewSectionParts.tsx';
import type { KtWp12Mm9pdyLoadGate } from './ktWp12Mm9pdyLoadGate.ts';

const HOLDS: Partial<Record<MemoryState, string>> = {
  good: 'The radio holds a complete MM9PDY codeplug. This write replaces its channels and zones, and keeps its FM presets and DTMF memories. Its settings are below.',
  'half-loaded':
    'The radio holds a load that was never finished. This write overwrites what is left of it.',
  blank:
    'The radio’s codeplug memory is blank. Studio doesn’t know whether the radio holds a calibration.',
  unknown:
    'The radio’s memory doesn’t hold an MM9PDY codeplug. It may be the stock firmware’s codeplug, or something else.',
  'other-version':
    'The radio holds a codeplug of another version of the MM9PDY memory format, which Studio can’t read.',
};

export function KtWp12Mm9pdyMemorySection({ gate }: { gate: KtWp12Mm9pdyLoadGate }) {
  return (
    <Section title="Radio memory">
      <Stack gap="xs">
        <Text size="sm">{HOLDS[gate.memory]}</Text>
        {gate.needsBackup ? (
          <Alert color="red" title="This write replaces what is there">
            Save a backup first and keep it somewhere safe: it may be the only copy. It is also what
            Studio needs to put the old data back, or to allow transmitting.
          </Alert>
        ) : null}
        <SafetyBackupSteps
          gate={gate}
          required={gate.needsBackup}
          replaceLabel="Replace what is in this radio."
        />
      </Stack>
    </Section>
  );
}

const WHOSE: Record<SettingsPlan['source'], string> = {
  build: 'This write sends the build’s settings. They replace all of the radio’s.',
  radio: 'The build has no settings of its own, so the radio keeps the ones it has.',
  defaults:
    'The build has no settings of its own and the radio has none that are good, so it gets the defaults.',
};

/** The radio holds something Studio can't send back as it is, such as a value out of bounds. */
const RADIO_BUT =
  'The build has no settings of its own, so the radio keeps the ones it has, apart from the changes below.';

/** Whose settings are sent and every change they make, transmit ranges first. */
export function KtWp12Mm9pdySettingsSection({ plan }: { plan: SettingsPlan }) {
  const { source, settings, changes, wider } = plan;
  const ranges = settings.transmitRanges;
  return (
    <Section title="Radio settings">
      <Stack gap="xs">
        {source === 'defaults' ? (
          <Alert color="orange" title="The radio gets the default settings">
            {WHOSE.defaults} It may transmit on {rangesText(ranges)}. {OWN_BAND_LIMITS}
          </Alert>
        ) : (
          <Text size="sm">
            {source === 'radio' && changes.length > 0 ? RADIO_BUT : WHOSE[source]}
          </Text>
        )}
        {source === 'defaults' ? null : ranges.length === 0 ? (
          <Alert color="orange" title="The radio will never transmit">
            These settings have no transmit range.
          </Alert>
        ) : (
          <Text size="sm">
            Transmit ranges: {rangesText(ranges)}. {OWN_BAND_LIMITS}
          </Text>
        )}
        {wider.length > 0 ? (
          <Alert color="orange" title="Wider than Studio’s default ranges">
            {rangesText(wider)}. Check that you may transmit there.
          </Alert>
        ) : null}
        {changes.length > 0 ? (
          <ul aria-label="Changes to the radio’s settings" style={{ margin: 0, paddingLeft: 20 }}>
            {changes.map(({ what, from, to }) => (
              <Text component="li" size="sm" key={what} style={{ overflowWrap: 'anywhere' }}>
                {what}: {from === null ? to : `${from} → ${to}`}
              </Text>
            ))}
          </ul>
        ) : (
          <Text size="sm">Nothing in the radio’s settings changes.</Text>
        )}
      </Stack>
    </Section>
  );
}

const AFTER_LOAD: Record<CalibrationCheckState, string> = {
  good: 'A write doesn’t change that.',
  none: 'A write doesn’t change that, so the radio won’t transmit after it either.',
  differs:
    'A write doesn’t change that, so the radio won’t transmit after it either: its calibration isn’t the one that was checked.',
  blank: 'A write doesn’t change that, so the radio won’t transmit after it either.',
  'no-codeplug':
    'The radio says how the check stands when the write is done. Until it is good, the radio won’t transmit.',
};

export function KtWp12Mm9pdyLoadSection({ check }: { check: CalibrationCheck | null }) {
  return (
    <Section title="Before you write">
      <Stack gap="xs">
        <Text size="sm">
          Nobody has tried this on a real radio yet. Studio has only written to a simulated one.
        </Text>
        {check ? (
          <Text size="sm">
            Calibration check: {check.label}. {calibrationCheckText(check, AFTER_LOAD[check.state])}
          </Text>
        ) : null}
        <Text size="sm">
          Leave the cable in until Studio says it is done. If the write stops part-way, or you
          cancel it, the radio is left with an unfinished load. {UNFINISHED_LOAD}
        </Text>
      </Stack>
    </Section>
  );
}
