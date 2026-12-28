import type {
  BuildDefaultExportWarning,
  ExportWarning,
} from '@core/import-export/exportWarning.ts';
import type { ChannelBehaviourSummary } from '@core/import-export/channelBehaviourDefaults/buildDefaultNotes.ts';
import { Link, useInRouterContext } from 'react-router-dom';
import { quantity, settingsSummary, transmitException } from '../../builds/buildDefaultCopy.ts';
import { Accordion, Alert, List, Stack, Text } from '@mantine/core';
import BuildDefaultNote from '../../builds/BuildDefaultNote.tsx';
import {
  formatExportWarnings,
  memberCapGroupIntro,
  memberCapItemLine,
  wireNameShorteningIntro,
  type MemberCapGroup,
  type WireNameShortening,
  type WireNameShorteningGroup,
} from '../../builds/formatExportWarnings.ts';
import classes from './WarningsList.module.css';

export type WarningsListMode = 'full' | 'problems' | 'chip' | 'recap';

export interface WarningsListProps {
  warnings: readonly ExportWarning[];
  mode: WarningsListMode;
  channelSettings?: ChannelBehaviourSummary;
  operation?: 'write' | 'export';
  settingsLink?: { buildId: string; onClose: () => void };
  /** Display label for a channel id (callsign then name), for wire-name warnings that carry entityId. */
  channelLabel?: (entityId: string) => string | undefined;
  /** Shown in 'full' and 'recap' when there are no warnings at all. Default: "No warnings." */
  emptyText?: string;
  testId?: string;
}

function accordionControlLabel(title: string, count: number): string {
  return `${title} (${count})`;
}

function shorteningLine(
  item: WireNameShortening,
  channelLabel?: (entityId: string) => string | undefined,
): string {
  let original = item.original;
  if (item.entityId && channelLabel) {
    // Wire-name preview shows the exported string; here we show callsign then name when we know the channel id.
    const label = channelLabel(item.entityId);
    if (label) original = label;
  }
  if (item.isCollision) {
    return `"${original}" → "${item.exported}" (collision)`;
  }
  if (item.stillExceedsLimit && item.exported === item.original) {
    return `"${original}"`;
  }
  if (item.stillExceedsLimit) {
    return `"${original}" → "${item.exported}" (still too long)`;
  }
  return `"${original}" → "${item.exported}"`;
}

function ShortenedGroupPanel({
  group,
  channelLabel,
}: {
  group: WireNameShorteningGroup;
  channelLabel?: (entityId: string) => string | undefined;
}) {
  return (
    <Stack gap={4}>
      <Text size="sm">{wireNameShorteningIntro(group)}</Text>
      <List size="sm" spacing={2} withPadding>
        {group.items.map((item, index) => (
          <List.Item key={`${item.original}-${item.exported}-${index}`}>
            <Text span size="sm" ff="monospace">
              {shorteningLine(item, channelLabel)}
            </Text>
          </List.Item>
        ))}
      </List>
    </Stack>
  );
}

function MemberCapGroupPanel({ group }: { group: MemberCapGroup }) {
  return (
    <Stack gap={4}>
      <Text size="sm">{memberCapGroupIntro(group)}</Text>
      <List size="sm" spacing={2} withPadding>
        {group.items.map((item) => (
          <List.Item key={`${item.label}-${item.count}-${item.truncatedFrom ?? ''}`}>
            <Text span size="sm" ff="monospace">
              {memberCapItemLine(item, group.kind)}
            </Text>
          </List.Item>
        ))}
      </List>
    </Stack>
  );
}

function BuildDefaultList({
  warnings,
  review,
}: {
  warnings: readonly BuildDefaultExportWarning[];
  review?: boolean;
}) {
  return warnings.map((warning) => (
    <BuildDefaultNote key={warning.field} warning={warning} review={review} />
  ));
}

/** Build defaults in place: expected, but worth seeing, so open rather than folded into the notes. */
function BuildDefaultsSection({ warnings }: { warnings: readonly BuildDefaultExportWarning[] }) {
  if (warnings.length === 0) return null;
  return (
    <Alert color="blue" title="In this build" role="group" data-testid="warnings-list-build">
      <Stack gap="sm">
        <BuildDefaultList warnings={warnings} />
      </Stack>
    </Alert>
  );
}

function notesSummaryLine(
  formatted: ReturnType<typeof formatExportWarnings>,
  infoCount: number,
): string {
  const shortenCount = formatted.shortenedInfoGroups.reduce((n, g) => n + g.items.length, 0);
  if (
    formatted.generalInfo.length === 0 &&
    formatted.shortenedInfoGroups.length > 0 &&
    shortenCount === infoCount
  ) {
    return quantity(shortenCount, 'name') + ' shortened';
  }
  return quantity(infoCount, 'detail');
}

function ProblemGroups({
  formatted,
  channelLabel,
  inAccordion,
  operation,
  review,
}: {
  formatted: ReturnType<typeof formatExportWarnings>;
  channelLabel?: (entityId: string) => string | undefined;
  inAccordion: boolean;
  operation?: WarningsListProps['operation'];
  review?: boolean;
}) {
  const { general, unlinkedGroup, memberCapGroups, shortenedProblemGroups } = formatted;

  const groups = (
    <Stack gap="sm">
      <BuildDefaultList warnings={formatted.buildDefaultProblems} review={review} />
      {general.map((warning, index) => (
        <Text key={`general-${index}`} size="sm">
          {warning}
        </Text>
      ))}
      {unlinkedGroup != null || memberCapGroups.length > 0 || shortenedProblemGroups.length > 0 ? (
        <Accordion multiple variant="separated" defaultValue={inAccordion ? [] : undefined}>
          {unlinkedGroup != null ? (
            <Accordion.Item value="unlinked">
              <Accordion.Control>
                {accordionControlLabel(unlinkedGroup.title, unlinkedGroup.items.length)}
              </Accordion.Control>
              <Accordion.Panel>
                <Stack gap={4}>
                  {unlinkedGroup.items.map((warning, index) => (
                    <Text key={`unlinked-${index}`} size="sm">
                      {warning}
                    </Text>
                  ))}
                </Stack>
              </Accordion.Panel>
            </Accordion.Item>
          ) : null}
          {memberCapGroups.map((group) => {
            const value = `member-cap-${group.kind}-${group.cap}-${group.profileLabel ?? ''}`;
            return (
              <Accordion.Item key={value} value={value}>
                <Accordion.Control>
                  {accordionControlLabel(group.title, group.items.length)}
                </Accordion.Control>
                <Accordion.Panel>
                  <MemberCapGroupPanel group={group} />
                </Accordion.Panel>
              </Accordion.Item>
            );
          })}
          {shortenedProblemGroups.map((group) => {
            const value = `shortened-problem-${group.entityKind}-${group.maxLen}-${group.profileLabel ?? ''}`;
            return (
              <Accordion.Item key={value} value={value}>
                <Accordion.Control>
                  {accordionControlLabel(group.title, group.items.length)}
                </Accordion.Control>
                <Accordion.Panel>
                  <ShortenedGroupPanel group={group} channelLabel={channelLabel} />
                </Accordion.Panel>
              </Accordion.Item>
            );
          })}
        </Accordion>
      ) : null}
    </Stack>
  );

  if (inAccordion) return groups;

  return (
    <Alert
      color="yellow"
      title={operation === 'write' ? 'Check before writing' : 'Check before export'}
    >
      {groups}
    </Alert>
  );
}

function NotesSection({
  formatted,
  infoCount,
  channelLabel,
}: {
  formatted: ReturnType<typeof formatExportWarnings>;
  infoCount: number;
  channelLabel?: (entityId: string) => string | undefined;
}) {
  const { generalInfo, shortenedInfoGroups } = formatted;
  if (infoCount === 0) return null;

  const summary = notesSummaryLine(formatted, infoCount);

  return (
    <Accordion multiple variant="separated" defaultValue={[]} data-testid="warnings-list-notes">
      <Accordion.Item value="notes">
        <Accordion.Control c="dimmed">{summary}</Accordion.Control>
        <Accordion.Panel>
          <Stack gap="sm">
            {generalInfo.map((note, index) => (
              <Text key={`note-${index}`} size="sm">
                {note}
              </Text>
            ))}
            {shortenedInfoGroups.map((group) => {
              const value = `shortened-info-${group.entityKind}-${group.maxLen}-${group.profileLabel ?? ''}`;
              return (
                <Stack key={value} gap={4}>
                  <Text size="sm" fw={500}>
                    {accordionControlLabel(group.title, group.items.length)}
                  </Text>
                  <ShortenedGroupPanel group={group} channelLabel={channelLabel} />
                </Stack>
              );
            })}
          </Stack>
        </Accordion.Panel>
      </Accordion.Item>
    </Accordion>
  );
}

function chipSummary({
  problems,
  notices,
  details,
}: ReturnType<typeof formatExportWarnings>['counts']): string {
  if (!problems && !notices && !details) return 'No warnings.';
  return [
    problems ? quantity(problems, 'problem') : 'No problems',
    notices ? quantity(notices, 'notice') : null,
    details ? quantity(details, 'detail') : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

export default function WarningsList({
  warnings,
  mode,
  channelSettings,
  operation,
  settingsLink,
  channelLabel,
  emptyText = 'No warnings.',
  testId = 'warnings-list',
}: WarningsListProps) {
  const inRouter = useInRouterContext();
  const formatted = formatExportWarnings(warnings);
  const { counts } = formatted;
  const foldedCount = counts.details;
  const exception = formatted.buildDefaultProblems.find((row) => row.field === 'transmit');
  const state =
    mode === 'full' && channelSettings ? (
      <Text size="sm" fw={600}>
        {settingsSummary(channelSettings)}
      </Text>
    ) : null;
  const settings =
    inRouter &&
    settingsLink &&
    channelSettings &&
    (channelSettings.buildDefaults || channelSettings.overrideChannels) ? (
      <Link
        to={'/builds/' + settingsLink.buildId + '/export/settings#channel-behaviour'}
        onClick={settingsLink.onClose}
      >
        Close and view build settings
      </Link>
    ) : null;

  if (mode === 'chip') {
    return (
      <Text className={classes.chip} data-testid={testId}>
        {chipSummary(counts)}
      </Text>
    );
  }

  if (mode === 'problems') {
    if (!counts.problems) return null;
    return (
      <Stack gap="sm" data-testid={testId}>
        <ProblemGroups
          formatted={formatted}
          channelLabel={channelLabel}
          inAccordion={false}
          operation="write"
          review
        />
      </Stack>
    );
  }

  if (warnings.length === 0 && state)
    return (
      <Stack gap="xs" data-testid={testId}>
        {state}
        {settings}
      </Stack>
    );
  if (warnings.length === 0) {
    return (
      <Text size="sm" c="dimmed" data-testid={testId}>
        {emptyText}
      </Text>
    );
  }

  if (mode === 'recap') {
    return (
      <Stack gap="xs" data-testid={testId}>
        {exception && (
          <Text component="h3" fw={700} size="sm">
            {transmitException(exception.kept.length)}
          </Text>
        )}
        <Text className={classes.recapSummary}>{chipSummary(counts)}</Text>
        <Accordion variant="separated" defaultValue={null}>
          <Accordion.Item value="details">
            <Accordion.Control>Details</Accordion.Control>
            <Accordion.Panel>
              <Stack gap="sm">
                {counts.problems > 0 ? (
                  <ProblemGroups formatted={formatted} channelLabel={channelLabel} inAccordion />
                ) : null}
                <BuildDefaultsSection warnings={formatted.buildDefaults} />
                <NotesSection
                  formatted={formatted}
                  infoCount={foldedCount}
                  channelLabel={channelLabel}
                />
              </Stack>
            </Accordion.Panel>
          </Accordion.Item>
        </Accordion>
      </Stack>
    );
  }

  // full
  return (
    <Stack gap="sm" data-testid={testId}>
      {state}
      {counts.problems > 0 ? (
        <ProblemGroups
          formatted={formatted}
          channelLabel={channelLabel}
          inAccordion={false}
          operation={operation}
        />
      ) : null}
      <BuildDefaultsSection warnings={formatted.buildDefaults} />
      {settings}
      <NotesSection formatted={formatted} infoCount={foldedCount} channelLabel={channelLabel} />
    </Stack>
  );
}
