import { useCallback, useMemo, useState } from 'react';
import { useDebouncedValue } from '@mantine/hooks';
import { Badge, Group, Switch, Text, Tooltip } from '@mantine/core';
import { isEntityExcluded } from '@core/domain/formatBuildOverrides.ts';
import type { BuildEntityOverride } from '@core/models/formatBuild.ts';
import type { Channel } from '@core/models/library.ts';
import type { RadioBuild } from '@core/models/radioBuild.ts';
import type { LibrarySlice } from '@core/services/assemble.ts';
import type { WirePreviewEntityKind, WirePreviewRow } from '@core/services/previewWireRows.ts';
import type { ZoneGroupingLayout } from '@core/models/traitLayout.ts';
import { layoutEntry } from '@core/import-export/zoneDerivedScanLists/members.ts';
import { findZoneGroupingSection } from '@core/domain/zoneGroupingLayout.ts';
import { LIST_NAME_FILTER_DEBOUNCE_MS } from '@integrations/listPrefs/index.ts';
import { modeLabel } from '../../../lib/channelModes.ts';
import { channelWireNameStyleSuggestions } from '../../../lib/channelWireNameStyleSuggestions.ts';
import {
  channelWireResolutionRows,
  zoneDerivedScanResolutionRows,
  zoneWireResolutionRows,
  type ResolutionFieldRow,
} from '../../../lib/wirePreviewResolution.ts';
import DataTable, { type DataTableSortState } from '../../v2/DataTable.tsx';
import WirePreviewListNameCell from './WirePreviewListNameCell.tsx';
import WirePreviewDisplayCell from './WirePreviewDisplayCell.tsx';
import WirePreviewInclusionCell from './WirePreviewInclusionCell.tsx';
import WirePreviewExportNameCell from './WirePreviewExportNameCell.tsx';
import { modeProfileSummary } from '../../../lib/channelModeSummary.ts';
import { rowEffectivelyIncluded } from './wirePreviewRowUtils.ts';
import type { WireNameSuggestion } from './WireNameInlineEditor.tsx';
import {
  applyWirePreviewNestCollapse,
  filterNestedWirePreviewRows,
  groupWirePreviewChannelRows,
  type WirePreviewTableRow,
} from './groupWirePreviewChannelRows.ts';

export interface WirePreviewReorderConfig {
  orderedKeys: string[];
  onMove: (rowKey: string, direction: 'up' | 'down') => void;
  onSetOrder: (orderedKeys: string[]) => void;
  disabled?: boolean;
  /** Enable multi-select + drag toolbar (default false). */
  bulkReorder?: boolean;
}

/** DM32 / Anytone zones table — inline export-as-scan-list toggle per zone row. */
export interface WirePreviewZoneScanColumnConfig {
  layout: ZoneGroupingLayout;
  saving: boolean;
  onExportScanListChange: (zoneId: string, enabled: boolean) => void;
  /** When false, hide the export scan list control for that zone (e.g. airband-only on D890). */
  showExportScanListForZone?: (zoneId: string) => boolean;
}

/** Inline Skip / Force export on the wire list (dense include controls). */
export interface WirePreviewInclusionColumnConfig {
  saving?: boolean;
  onExcludedChange: (row: WirePreviewRow, excluded: boolean) => void;
  onForceIncludeChange?: (row: WirePreviewRow, forceInclude: boolean) => void;
}

export interface WirePreviewDataTableProps {
  rows: WirePreviewRow[];
  onRowActivate: (row: WirePreviewRow) => void;
  entityKind?: WirePreviewEntityKind;
  search?: string;
  onSearchChange?: (value: string) => void;
  sort?: DataTableSortState | null;
  onSortChange?: (state: DataTableSortState | null) => void;
  reorder?: WirePreviewReorderConfig;
  locationByKey?: Map<string, number>;
  zoneScanColumn?: WirePreviewZoneScanColumnConfig;
  inclusionColumn?: WirePreviewInclusionColumnConfig;
  emptyMessage?: string;
  /**
   * Channel overrides for parent-id skip when nesting Channels projections (#560).
   * When omitted, nest chrome still groups but parent Skip state defaults to false.
   */
  channelOverrides?: readonly BuildEntityOverride[];
  selectedKeys?: string[];
  onSelectedKeysChange?: (keys: string[]) => void;
  /** Export name limit for the active egress profile — feeds the inline editor + markers. */
  nameLimit?: number;
  /** Inline export-name edit (wire-preview rework phase 6) — omit to keep the name read-only. */
  onWireNameChange?: (row: WirePreviewRow, wireName: string) => void;
  /**
   * Channel rows only — library channel lookup for per-`ChannelExportNameMode` suggestions
   * (ux-proposal.md §6a). Omit to fall back to the single build-default suggestion.
   */
  channelsById?: Map<string, Channel>;
  /**
   * Build + library slice for the row-editor Resolution section (channel rows, ux-proposal.md
   * §1) and the optional Resolution columns (channel + zone rows, hideable, off by default —
   * same column-visibility picker as the existing Details column). Omit either to leave
   * Resolution off (e.g. before library loads).
   */
  build?: RadioBuild;
  library?: LibrarySlice | null;
}

/**
 * One suggestion per identity for most kinds; channel rows get one per
 * `ChannelExportNameMode` when a library channel lookup is available (ux-proposal.md §6a).
 *
 * Per-style suggestions are computed from the library channel's own callsign/name only —
 * correct for a plain channel row, but wrong for m×n / multi-mode expansion rows, whose
 * `key` differs from `libraryEntityId` and whose `generatedWireName` already carries a
 * second axis (site, talk group, mode) that the per-style composer knows nothing about.
 * Offering "style" suggestions there would silently drop that axis. Expansion rows keep
 * the single, already-correctly-composed `generatedWireName` suggestion instead.
 */
function wireNameSuggestionsForRow(
  row: WirePreviewRow,
  channelsById: Map<string, Channel> | undefined,
  nameLimit: number | undefined,
): WireNameSuggestion[] {
  const isExpansionRow = row.key !== row.libraryEntityId;
  if (row.entityKind === 'channel' && channelsById && !isExpansionRow) {
    const channel = channelsById.get(row.libraryEntityId);
    if (channel) return channelWireNameStyleSuggestions(channel, nameLimit);
  }
  return [{ value: row.generatedWireName }];
}

/**
 * Optional hideable resolution columns (ux-proposal.md §1, wire-preview rework phase 8) —
 * one per behavioural field, reproducing the deleted `/builds/:id/export-resolution` About
 * page's channel matrix. Off by default via the existing Details-column `defaultVisible`
 * convention; a row without a resolved field (e.g. no DMR profile for Talker alias) shows
 * a dash rather than an empty cell.
 */
function resolutionFieldColumns(
  byKey: Map<string, ResolutionFieldRow[]> | null,
  defs: { key: string; header: string }[],
) {
  if (!byKey) return [];
  return defs.map((def) => ({
    key: `resolution-${def.key}`,
    header: def.header,
    hideable: true,
    defaultVisible: false,
    render: (row: WirePreviewTableRow) => {
      const field = byKey.get(row.key)?.find((entry) => entry.key === def.key);
      if (!field) {
        return (
          <Text size="sm" c="dimmed">
            —
          </Text>
        );
      }
      return (
        <Text size="sm">
          {field.value}
          <Text span size="xs" c="dimmed">
            {' '}
            · {field.layer}
          </Text>
        </Text>
      );
    },
  }));
}

export default function WirePreviewDataTable({
  rows,
  onRowActivate,
  entityKind,
  search = '',
  onSearchChange,
  sort,
  onSortChange,
  reorder,
  locationByKey,
  zoneScanColumn,
  inclusionColumn,
  emptyMessage = 'No library entities of this type yet.',
  channelOverrides,
  selectedKeys,
  onSelectedKeysChange,
  nameLimit,
  onWireNameChange,
  channelsById,
  build,
  library,
}: WirePreviewDataTableProps) {
  const [internalSort, setInternalSort] = useState<DataTableSortState | null>(null);
  const effectiveSort = sort !== undefined ? sort : internalSort;
  const setSort = onSortChange ?? setInternalSort;
  const [debouncedSearch] = useDebouncedValue(search, LIST_NAME_FILTER_DEBOUNCE_MS);
  const [collapsedParentIds, setCollapsedParentIds] = useState<Set<string>>(() => new Set());

  const nestChannels = entityKind === 'channel';

  // Resolution reading (ux-proposal.md §1) — computed once per row key, not per column, so
  // the row-editor Resolution section and the optional hideable columns below share one pass.
  const channelResolutionByKey = useMemo(() => {
    if (entityKind !== 'channel' || !build || !library || !channelsById) return null;
    const map = new Map<string, ResolutionFieldRow[]>();
    for (const row of rows) {
      const channel = channelsById.get(row.libraryEntityId);
      if (!channel) continue;
      map.set(row.key, channelWireResolutionRows(channel, row, build, library));
    }
    return map;
  }, [entityKind, build, library, channelsById, rows]);

  const zoneResolutionByKey = useMemo(() => {
    if (entityKind !== 'zone' || !build || !library) return null;
    const zoneGroupingLayout = findZoneGroupingSection(build);
    const zoneById = new Map(library.zones.map((zone) => [zone.id, zone]));
    const map = new Map<
      string,
      {
        fields: ResolutionFieldRow[];
        zoneDerivedScan?: ReturnType<typeof zoneDerivedScanResolutionRows>;
      }
    >();
    for (const row of rows) {
      const zone = zoneById.get(row.libraryEntityId);
      if (!zone) continue;
      map.set(row.key, {
        fields: zoneWireResolutionRows(row),
        zoneDerivedScan: zoneDerivedScanResolutionRows(zone, build, library, zoneGroupingLayout),
      });
    }
    return map;
  }, [entityKind, build, library, rows]);

  const nestedRows = useMemo(() => {
    if (!nestChannels) return rows as WirePreviewTableRow[];
    return groupWirePreviewChannelRows(rows, (parentId) =>
      isEntityExcluded(channelOverrides, parentId),
    );
  }, [nestChannels, rows, channelOverrides]);

  const filteredRows = useMemo(() => {
    const searched = filterNestedWirePreviewRows(nestedRows, debouncedSearch ?? '');
    if (!nestChannels) return searched;
    return applyWirePreviewNestCollapse(searched, collapsedParentIds);
  }, [nestedRows, debouncedSearch, nestChannels, collapsedParentIds]);

  const toggleNest = useCallback((parentId: string) => {
    setCollapsedParentIds((prev) => {
      const next = new Set(prev);
      if (next.has(parentId)) next.delete(parentId);
      else next.add(parentId);
      return next;
    });
  }, []);

  const handleRowActivate = useCallback(
    (row: WirePreviewTableRow) => {
      if (row.nestRole === 'parent') {
        toggleNest(row.libraryEntityId);
        return;
      }
      onRowActivate(row);
    },
    [onRowActivate, toggleNest],
  );

  const reorderEnabled = Boolean(reorder) && !reorder?.disabled;
  const bulkReorderEnabled = Boolean(reorder?.bulkReorder) && reorderEnabled;

  const columns = useMemo(
    () => [
      {
        key: 'libraryName',
        header: 'Library name',
        sortable: true,
        sortValue: (row: WirePreviewTableRow) => row.displayLabel.toLowerCase(),
        render: (row: WirePreviewTableRow) => (
          <WirePreviewListNameCell
            row={row}
            nestExpanded={!collapsedParentIds.has(row.libraryEntityId)}
            onToggleNest={
              row.nestRole === 'parent' ? () => toggleNest(row.libraryEntityId) : undefined
            }
          />
        ),
      },
      ...(inclusionColumn
        ? [
            {
              key: 'inclusion',
              header: 'Skip / Force',
              hideable: false,
              render: (row: WirePreviewTableRow) => (
                <WirePreviewInclusionCell
                  row={row}
                  disabled={inclusionColumn.saving}
                  onExcludedChange={inclusionColumn.onExcludedChange}
                  onForceIncludeChange={
                    row.nestRole === 'parent' ? undefined : inclusionColumn.onForceIncludeChange
                  }
                />
              ),
            },
          ]
        : []),
      ...(locationByKey
        ? [
            {
              key: 'location',
              header: 'Location',
              sortable: true,
              sortValue: (row: WirePreviewTableRow) => locationByKey.get(row.key) ?? 0,
              render: (row: WirePreviewTableRow) => (
                <Text size="sm">
                  {row.nestRole === 'parent' ? '—' : (locationByKey.get(row.key) ?? '—')}
                </Text>
              ),
            },
          ]
        : []),
      ...(entityKind === 'contact'
        ? [
            {
              key: 'callsign',
              header: 'Callsign',
              sortable: true,
              sortValue: (row: WirePreviewTableRow) => row.libraryCallsign?.toLowerCase() ?? '',
              render: (row: WirePreviewTableRow) => (
                <Text size="sm">{row.libraryCallsign?.trim() || '—'}</Text>
              ),
            },
          ]
        : []),
      {
        key: 'exportName',
        header: 'Export name',
        // Wider than the default minmax(8rem, 1fr) — the edit state needs room for a text
        // input, Save/Revert icons, and a suggestion line without crowding (#1217 follow-up).
        width: onWireNameChange ? 'minmax(14rem, 2fr)' : undefined,
        sortable: true,
        sortValue: (row: WirePreviewTableRow) => row.effectiveWireName.toLowerCase(),
        render: (row: WirePreviewTableRow) => {
          if (row.nestRole === 'parent') {
            return (
              <Text size="sm" c="dimmed">
                —
              </Text>
            );
          }
          if (!onWireNameChange) {
            return (
              <Text size="sm" fw={row.hasWireNameOverride ? 600 : 400}>
                {row.effectiveWireName}
              </Text>
            );
          }
          const suggestions = wireNameSuggestionsForRow(row, channelsById, nameLimit);
          return (
            <WirePreviewExportNameCell
              row={row}
              nameLimit={nameLimit}
              disabled={!rowEffectivelyIncluded(row)}
              suggestions={suggestions}
              onWireNameChange={onWireNameChange}
            />
          );
        },
      },
      ...(entityKind === 'channel'
        ? [
            {
              key: 'mode',
              header: 'Mode',
              sortable: true,
              sortValue: (row: WirePreviewTableRow) => row.channelMode ?? '',
              render: (row: WirePreviewTableRow) => {
                if (row.nestRole === 'parent') {
                  return (
                    <Text size="sm" c="dimmed">
                      —
                    </Text>
                  );
                }
                if (!row.channelMode) {
                  return (
                    <Text size="sm" c="dimmed">
                      —
                    </Text>
                  );
                }
                const badge = (
                  <Badge
                    size="xs"
                    variant="light"
                    style={{ flexShrink: 0 }}
                    tt={row.channelMode === 'dpmr' ? 'none' : undefined}
                  >
                    {row.channelMode === 'dpmr' ? modeLabel('dpmr') : row.channelMode.toUpperCase()}
                  </Badge>
                );
                if (row.expansionNote) {
                  return <Tooltip label={row.expansionNote}>{badge}</Tooltip>;
                }
                const profile =
                  channelsById && library
                    ? channelsById
                        .get(row.libraryEntityId)
                        ?.modeProfiles.find((p) => p.mode === row.channelMode)
                    : undefined;
                const detail = profile && library ? modeProfileSummary(profile, library) : '';
                return (
                  <Group gap={6} wrap="nowrap" style={{ minWidth: 0, maxWidth: '100%' }}>
                    {badge}
                    {detail ? (
                      <Text
                        size="xs"
                        c="dimmed"
                        title={detail}
                        style={{
                          fontFamily: 'var(--dsv2-font-mono)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          minWidth: 0,
                        }}
                      >
                        {detail}
                      </Text>
                    ) : null}
                  </Group>
                );
              },
            },
            ...resolutionFieldColumns(channelResolutionByKey, [
              { key: 'transmit', header: 'Transmit' },
              { key: 'txPermit', header: 'TX permit' },
              { key: 'talkerAlias', header: 'Talker alias (DMR)' },
              { key: 'squelch', header: 'Analog squelch' },
            ]),
          ]
        : []),
      ...(entityKind === 'zone' && zoneResolutionByKey
        ? [
            {
              key: 'zoneDerivedScanResolution',
              header: 'Zone-derived scan',
              hideable: true,
              defaultVisible: false,
              render: (row: WirePreviewTableRow) => {
                const resolution = zoneResolutionByKey.get(row.key);
                const members = resolution?.zoneDerivedScan;
                if (!members) {
                  return (
                    <Text size="sm" c="dimmed">
                      —
                    </Text>
                  );
                }
                const included = members.filter((member) => member.value === 'Include').length;
                return (
                  <Text size="sm">
                    {included} include, {members.length - included} skip
                  </Text>
                );
              },
            },
          ]
        : []),
      ...(zoneScanColumn
        ? [
            {
              key: 'exportScanList',
              header: 'Export scan list',
              sortable: true,
              sortValue: (row: WirePreviewTableRow) => {
                if (row.entityKind !== 'zone') return '';
                const entry = layoutEntry(zoneScanColumn.layout, row.libraryEntityId);
                return entry?.exportScanList ? '1' : '0';
              },
              render: (row: WirePreviewTableRow) => {
                if (row.entityKind !== 'zone') {
                  return (
                    <Text size="sm" c="dimmed">
                      —
                    </Text>
                  );
                }
                const entry = layoutEntry(zoneScanColumn.layout, row.libraryEntityId);
                const showScan =
                  zoneScanColumn.showExportScanListForZone?.(row.libraryEntityId) ?? true;
                if (!showScan) {
                  return (
                    <Text size="sm" c="dimmed">
                      —
                    </Text>
                  );
                }
                return (
                  <Group gap="xs" onClick={(event) => event.stopPropagation()}>
                    <Switch
                      size="xs"
                      aria-label={`Export ${row.displayLabel} as scan list`}
                      checked={entry?.exportScanList ?? false}
                      disabled={zoneScanColumn.saving}
                      onChange={(event) =>
                        zoneScanColumn.onExportScanListChange(
                          row.libraryEntityId,
                          event.currentTarget.checked,
                        )
                      }
                    />
                  </Group>
                );
              },
            },
          ]
        : []),
      {
        key: 'status',
        header: 'Status',
        render: (row: WirePreviewTableRow) => {
          if (row.nestRole === 'parent') {
            return (
              <Badge size="xs" variant="light" color={row.excluded ? 'orange' : 'gray'}>
                {row.excluded ? 'All skipped' : `${row.nestChildCount} projections`}
              </Badge>
            );
          }
          const included = rowEffectivelyIncluded(row);
          return (
            <Group gap="xs">
              {!included ? (
                <Badge size="xs" variant="light" color="orange">
                  Skipped
                </Badge>
              ) : (
                <Badge size="xs" variant="light" color="green">
                  Included
                </Badge>
              )}
              {row.hasWireNameOverride ? (
                <Badge size="xs" variant="outline">
                  Name override
                </Badge>
              ) : null}
              {row.hasMemberOrderOverride ? (
                <Badge size="xs" variant="light" color="yellow">
                  Custom member order
                </Badge>
              ) : null}
            </Group>
          );
        },
      },
      {
        key: 'details',
        header: 'Details',
        hideable: true,
        defaultVisible: false,
        render: (row: WirePreviewTableRow) =>
          row.nestRole === 'parent' ? (
            <Text size="sm" c="dimmed">
              —
            </Text>
          ) : (
            <WirePreviewDisplayCell row={row} />
          ),
      },
    ],
    [
      collapsedParentIds,
      inclusionColumn,
      locationByKey,
      entityKind,
      zoneScanColumn,
      toggleNest,
      onWireNameChange,
      nameLimit,
      channelsById,
      library,
      channelResolutionByKey,
      zoneResolutionByKey,
    ],
  );

  return (
    <DataTable
      rows={filteredRows}
      getRowId={(row) => (row.nestRole === 'parent' ? `nest-parent:${row.key}` : row.key)}
      columns={columns}
      onRowActivate={handleRowActivate}
      getRowVariant={(row) => (row.nestRole === 'parent' ? 'nestParent' : undefined)}
      sort={effectiveSort}
      onSortChange={setSort}
      search={
        onSearchChange
          ? {
              value: search,
              onChange: onSearchChange,
              placeholder:
                entityKind === 'contact' ? 'Filter name or callsign…' : 'Filter preview rows…',
              pending: search !== debouncedSearch,
            }
          : undefined
      }
      totalRowCount={rows.length}
      resultCount={filteredRows.length}
      filteredEmptyMessage="No matching rows"
      emptyMessage={emptyMessage}
      selectable={bulkReorderEnabled}
      selectedKeys={bulkReorderEnabled ? selectedKeys : undefined}
      onSelectionChange={bulkReorderEnabled ? onSelectedKeysChange : undefined}
      isRowSelectable={(row) => row.nestRole !== 'parent' && row.nestRole !== 'child'}
      reorderMode={reorderEnabled}
      bulkReorder={bulkReorderEnabled}
      onReorder={
        reorderEnabled
          ? (nextRows) => reorder!.onSetOrder(nextRows.map((row) => row.key))
          : undefined
      }
      onClearSelection={() => onSelectedKeysChange?.([])}
      caption={
        reorder
          ? 'Click a row to edit export overrides. Drag or bulk-move to change export order; filter disables reorder.'
          : nestChannels
            ? 'Expanded channels nest under a shaded parent. Parent Skip omits all projections; child Skip omits one wire. Click a projection to edit overrides.'
            : 'Click a row to edit export overrides. Sort and filter affect display only — not export order.'
      }
    />
  );
}
