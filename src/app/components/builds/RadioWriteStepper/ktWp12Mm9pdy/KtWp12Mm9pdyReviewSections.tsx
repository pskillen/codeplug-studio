/** The KT-WP12 MM9PDY's part of Review: what is in the radio now, the backup, and what a load means for it. */
import { useSyncExternalStore } from 'react';
import { Alert, Checkbox, Stack, Text } from '@mantine/core';
import type { MemoryState } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/commands.ts';
import type { SettingsPlan } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/settingsPlan.ts';
import { rangesText } from '@core/radios/qyt/kt-wp12-mm9pdy/radioSettings.ts';
import { UNFINISHED_LOAD } from '@integrations/radio-io/radios/kt-wp12-mm9pdy/protocol.ts';
import { Button } from '../../../v2/index.ts';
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
  const state = useSyncExternalStore(gate.subscribe, gate.getState, gate.getState);
  return (
    <Section title="Radio memory">
      <Stack gap="xs">
        <Text size="sm">{HOLDS[gate.memory]}</Text>
        {gate.needsBackup ? (
          <Alert color="red" title="This write replaces what is there">
            Studio can’t put the old data back yet. Save a backup first and keep it somewhere safe:
            it may be the only copy.
          </Alert>
        ) : null}
        <div>
          <Button size="sm" variant="secondary" onClick={() => void gate.saveBackup()}>
            {state.fileName ? 'Save file again' : 'Save backup now'}
          </Button>
        </div>
        {state.saving ? (
          <Text size="sm" role="status">
            Saving the backup. It doesn’t count until that is done.
          </Text>
        ) : null}
        {state.saveError ? (
          <Text size="sm" c="red" role="alert">
            Studio couldn’t save the backup: {state.saveError}
          </Text>
        ) : null}
        {!gate.needsBackup ? (
          <Text size="xs" c="dimmed">
            {state.fileName
              ? `Saved as ${state.fileName}.`
              : 'Optional. All 16 KB, as read from this radio just now.'}
          </Text>
        ) : (
          <>
            <Checkbox
              label={
                state.fileName
                  ? `I’ve saved ${state.fileName}`
                  : 'I’ve saved the backup (save it first)'
              }
              disabled={!state.fileName}
              checked={state.saved}
              onChange={(e) => gate.setSaved(e.currentTarget.checked)}
            />
            <Checkbox
              label="Replace what is in this radio. I know Studio can’t put it back yet."
              checked={state.replace}
              onChange={(e) => gate.setReplace(e.currentTarget.checked)}
            />
          </>
        )}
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
            {WHOSE.defaults} It may transmit on {rangesText(ranges)}.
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
          <Text size="sm">Transmit ranges: {rangesText(ranges)}.</Text>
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

export function KtWp12Mm9pdyLoadSection() {
  return (
    <Section title="Before you write">
      <Stack gap="xs">
        <Text size="sm">
          Nobody has tried this on a real radio yet. Studio has only written to a simulated one.
        </Text>
        <Text size="sm">
          The radio won’t transmit after this write. It has to check its calibration first, and this
          firmware doesn’t have that check yet.
        </Text>
        <Text size="sm">
          Leave the cable in until Studio says it is done. If the write stops part-way, or you
          cancel it, the radio is left with an unfinished load. {UNFINISHED_LOAD}
        </Text>
      </Stack>
    </Section>
  );
}
