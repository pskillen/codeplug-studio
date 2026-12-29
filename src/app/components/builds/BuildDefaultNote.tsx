import { useState } from 'react';
import { Anchor, Button, Group, Stack, Text, TextInput } from '@mantine/core';
import { Link } from 'react-router-dom';
import type {
  BehaviourChannel,
  BuildDefaultExportWarning,
} from '@core/import-export/exportWarning.ts';
import { channelViewPath } from '../../lib/channelPaths.ts';
import { behaviourCopy, quantity } from './buildDefaultCopy.ts';

const PAGE_SIZE = 25;

function Identity({ row, links }: { row: BehaviourChannel; links?: boolean }) {
  const name =
    row.callsign && row.name ? (
      <>
        <b>{row.callsign}</b> · {row.name}
      </>
    ) : (
      row.label
    );
  return (
    <Text size="sm" style={{ overflowWrap: 'anywhere' }}>
      {links ? (
        <Anchor component={Link} to={channelViewPath(row.channelId)} size="sm">
          {name}
        </Anchor>
      ) : (
        name
      )}
    </Text>
  );
}

/** Mount the searchable pages only when requested. */
function ChannelPages({ rows, links }: { rows: BehaviourChannel[]; links?: boolean }) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const needle = query.trim().toLowerCase();
  const matches = needle ? rows.filter((row) => row.label.toLowerCase().includes(needle)) : rows;
  const start = Math.max(0, Math.min(page, Math.ceil(matches.length / PAGE_SIZE) - 1)) * PAGE_SIZE;
  return (
    <Stack gap="xs">
      {rows.length > PAGE_SIZE && (
        <TextInput
          label="Find by callsign or name"
          value={query}
          onChange={(e) => {
            setQuery(e.currentTarget.value);
            setPage(0);
          }}
        />
      )}
      {matches.slice(start, start + PAGE_SIZE).map((row) => (
        <Identity key={row.channelId} row={row} links={links} />
      ))}
      {rows.length > PAGE_SIZE && (
        <Group gap="xs">
          <Text role="status" size="sm">
            {matches.length
              ? start +
                1 +
                '–' +
                Math.min(start + PAGE_SIZE, matches.length) +
                ' of ' +
                matches.length
              : 'No matching channels'}
          </Text>
          <Button
            size="xs"
            variant="default"
            disabled={page === 0}
            onClick={() => setPage(page - 1)}
          >
            Previous
          </Button>
          <Button
            size="xs"
            variant="default"
            disabled={start + PAGE_SIZE >= matches.length}
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </Group>
      )}
    </Stack>
  );
}

export function ChannelBreakdown({
  rows,
  links,
  description,
  exceptions = false,
}: {
  rows: BehaviourChannel[];
  links?: boolean;
  description: string;
  exceptions?: boolean;
}) {
  const [open, setOpen] = useState(false);
  if (!rows.length) return null;
  const inline = exceptions && rows.length <= 5;
  return (
    <Stack gap={4}>
      {exceptions &&
        (inline || !open) &&
        rows
          .slice(0, inline ? 5 : 2)
          .map((row) => <Identity key={row.channelId} row={row} links={links} />)}
      {!inline && (
        <details onToggle={(e) => setOpen(e.currentTarget.open)}>
          <summary
            style={{ cursor: 'pointer', paddingBlock: 8, fontSize: 'var(--mantine-font-size-sm)' }}
          >
            {description}
          </summary>
          {open && <ChannelPages rows={rows} links={links} />}
        </details>
      )}
    </Stack>
  );
}

export interface BuildDefaultNoteProps {
  warning: BuildDefaultExportWarning;
  links?: boolean;
  review?: boolean;
}

export default function BuildDefaultNote({ warning, links, review }: BuildDefaultNoteProps) {
  const { kept, changed, field } = warning;
  const { title, reason, change } = behaviourCopy(warning);
  const problem = warning.severity === 'problem';
  const n = kept.length;
  return (
    <Stack gap={4} data-testid={'build-default-' + field}>
      <Text size="sm" fw={700}>
        {title}
      </Text>
      {reason && <Text size="sm">{reason}</Text>}
      {!problem && n > 0 && (
        <Text size="sm">
          {quantity(n, 'channel')} {n === 1 ? 'keeps its' : 'keep their'} own setting of{' '}
          {kept[0]!.value}.
        </Text>
      )}
      <ChannelBreakdown
        rows={kept}
        links={links}
        exceptions
        description={'Show all ' + quantity(n, 'channel') + ' with their own setting'}
      />
      {problem && (
        <Text size="sm">
          {review ? 'Cancel before editing. ' : ''}To follow this build, set Transmit permission to
          Default on {n === 1 ? 'this channel' : 'each channel'} in the library. This affects other
          builds too.
        </Text>
      )}
      {!review && change && <Text size="sm">{change}</Text>}
      {!review && (
        <ChannelBreakdown
          rows={changed}
          links={links}
          description={'Show ' + quantity(changed.length, 'channel') + ' on Default'}
        />
      )}
    </Stack>
  );
}
