import { Accordion, Stack, Text } from '@mantine/core';
import {
  buildDefaultChangedText,
  buildDefaultKeptText,
  type BuildDefaultExportWarning,
} from '@core/import-export/exportWarning.ts';

/** Up to this many channels are named in line; more are folded behind a count. */
const INLINE_CHANNELS = 5;

export interface BuildDefaultNoteProps {
  warning: BuildDefaultExportWarning;
}

/** What one build default changes, and which channels keep their own setting. */
export default function BuildDefaultNote({ warning }: BuildDefaultNoteProps) {
  const changed = buildDefaultChangedText(warning);
  const kept = buildDefaultKeptText(warning);
  const names = warning.kept.map((row) => row.label);
  return (
    <Stack gap={4} mt={4} data-testid={`build-default-${warning.field}`}>
      {changed ? <Text size="sm">{changed}</Text> : null}
      {kept ? (
        <Text size="sm" c={warning.severity === 'problem' ? 'orange' : undefined}>
          {kept}
        </Text>
      ) : null}
      {names.length > INLINE_CHANNELS ? (
        <Accordion variant="separated">
          <Accordion.Item value="channels">
            <Accordion.Control>Channels ({names.length})</Accordion.Control>
            <Accordion.Panel>
              {warning.kept.map((row) => (
                <Text key={row.channelId} size="sm">
                  {row.label}
                </Text>
              ))}
            </Accordion.Panel>
          </Accordion.Item>
        </Accordion>
      ) : names.length > 0 ? (
        <Text size="sm" fw={500}>
          {names.join(', ')}
        </Text>
      ) : null}
    </Stack>
  );
}
