import { Alert, Stack, Table, Text } from '@mantine/core';
import { useMemo } from 'react';
import { identityLabel } from '@app/components/debug/index.ts';
import type { RadioChannelDto, RadioTone } from '@integrations/radio-io/radioChannelDto.ts';
import { decodeBtechChannels } from '@integrations/radio-io/radios/btech-family/channelCodec.ts';
import { btechImageFromArchiveRegions } from '@integrations/radio-io/radios/btech-family/debugIdentity.ts';
import { KT_WP12_LAYOUT } from '@integrations/radio-io/radios/btech-family/layout.ts';
import type { DebugArchive } from './captureArchive.ts';

const mhz = (hz: number) => (hz / 1e6).toFixed(5);

function formatTone(tone: RadioTone | undefined): string {
  if (!tone || tone.kind === 'none') return 'None';
  if (tone.kind === 'ctcss') return `${tone.hz} Hz`;
  return `D${String(tone.code).padStart(3, '0')}${tone.polarity ?? 'N'}`;
}

/** The channels of a captured KT-WP12 clone image: slot, name, frequencies, tones, power. Read-only. */
export function KtWp12Memory({ archive }: { archive?: DebugArchive }) {
  const channels = useMemo<RadioChannelDto[] | null>(() => {
    const image = archive ? btechImageFromArchiveRegions(KT_WP12_LAYOUT, archive.regions) : null;
    return image ? decodeBtechChannels(KT_WP12_LAYOUT, image).filter((c) => !c.empty) : null;
  }, [archive]);
  if (!archive) return <Alert>Read the radio or open a backup file to see its memory.</Alert>;
  if (!channels) return <Alert>This archive has no complete clone image to decode.</Alert>;
  return (
    <Stack gap="xs">
      <Text size="sm">
        {channels.length} occupied channels of {KT_WP12_LAYOUT.channelCount}. The radio stores one
        name field per channel, so the identity is that name.
      </Text>
      <Table withTableBorder aria-label="KT-WP12 channels">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Slot</Table.Th>
            <Table.Th>Name</Table.Th>
            <Table.Th>RX MHz</Table.Th>
            <Table.Th>TX MHz</Table.Th>
            <Table.Th>RX tone</Table.Th>
            <Table.Th>TX tone</Table.Th>
            <Table.Th>Power</Table.Th>
            <Table.Th>Width</Table.Th>
            <Table.Th>Scan</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {channels.map((c) => (
            <Table.Tr key={c.slotIndex}>
              <Table.Td>{c.slotIndex}</Table.Td>
              <Table.Td>{identityLabel(undefined, c.wireName) || '(unnamed)'}</Table.Td>
              <Table.Td>{mhz(c.rxHz)}</Table.Td>
              <Table.Td>{c.rxOnly ? 'RX only' : mhz(c.txHz)}</Table.Td>
              <Table.Td>{formatTone(c.rxTone)}</Table.Td>
              <Table.Td>{formatTone(c.txTone)}</Table.Td>
              <Table.Td>{c.powerPercent === 100 ? 'High' : 'Low'}</Table.Td>
              <Table.Td>{c.bandwidth}</Table.Td>
              <Table.Td>{c.scanAdd ? 'Yes' : 'No'}</Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Stack>
  );
}
