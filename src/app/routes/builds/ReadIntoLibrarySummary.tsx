import { WarningsList } from '../../components/egress/index.ts';
import ReadTransmitNotice from '../../components/builds/ReadTransmitNotice.tsx';
import { Group, Stack, Text, Title } from '@mantine/core';
import { Link } from 'react-router-dom';
import type { RadioReadSummary } from '../../services/radioReadIntoLibrary.ts';

export default function ReadIntoLibrarySummary({ summary }: { summary: RadioReadSummary }) {
  const { channels, zones, build, buildNote, droppedFields, notes, transmitNote } = summary;
  const readZones = zones.created + zones.updated + zones.unchanged > 0;
  const messages = [
    ...droppedFields.map((message) => ({ topic: 'Not carried over', message })),
    ...notes.map((message) => ({ topic: 'From the radio', message })),
    ...zones.warnings.map((message) => ({ topic: 'Zone membership', message })),
  ];
  const unchanged = !channels.created && !channels.updated && !zones.created && !zones.updated;

  return (
    <Stack gap="xs">
      <Title order={3}>Read complete</Title>
      <Text size="sm">
        {summary.modelLabel} · {summary.firmwareLabel}
      </Text>
      <Text size="sm">
        Channels: {channels.created} created, {channels.updated} updated, {channels.unchanged}{' '}
        unchanged
      </Text>
      {readZones ? (
        <Text size="sm">
          Zones: {zones.created} created, {zones.updated} updated, {zones.unchanged} unchanged
        </Text>
      ) : null}
      <Text size="sm">
        Build: <Link to={`/builds/${build.id}/export`}>{build.name}</Link> ({build.action})
      </Text>
      {build.channelsLeftOut > 0 || build.zonesLeftOut > 0 ? (
        <Text size="sm">
          Left out of the build (still in your library): {build.channelsLeftOut}{' '}
          {build.channelsLeftOut === 1 ? 'channel' : 'channels'}, {build.zonesLeftOut}{' '}
          {build.zonesLeftOut === 1 ? 'zone' : 'zones'}
        </Text>
      ) : null}
      {buildNote ? (
        <Text size="sm" c="dimmed">
          {buildNote}
        </Text>
      ) : null}
      {transmitNote && <ReadTransmitNotice note={transmitNote} buildName={build.name} />}
      <Group>
        <Link to="/library/channels">Open channels</Link>
        {readZones ? <Link to="/library/zones">Open zones</Link> : null}
      </Group>
      {unchanged && <Text size="sm">No channels or zones changed.</Text>}
      {(messages.length > 0 || !!summary.changes?.length) && (
        <WarningsList
          mode="full"
          warnings={messages.map((row) => ({ ...row, kind: 'general', severity: 'info' }))}
          channelSettings={{
            channelCount: 0,
            buildDefaults: 0,
            overrideChannels: 0,
            choices: summary.changes,
          }}
        />
      )}
    </Stack>
  );
}
