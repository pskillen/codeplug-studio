import { Alert, Loader, Menu } from '@mantine/core';
import { IconPlus, IconWorldSearch, IconChevronRight, IconArrowsSort } from '@tabler/icons-react';
import { useMediaQuery } from '@mantine/hooks';
import { Fragment, useCallback, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { Channel, ChannelTone } from '@core/models/library.ts';
import { zonesWithDirectChannelMember } from '@core/domain/zoneMembership.ts';
import { applyFilters, channelHasGeolocation } from '@core/domain/mapProjection.ts';
import {
  findAnalogProfile,
  isAnalogChannelModeProfile,
  resolveChannelPrimaryMode,
} from '@core/domain/modeProfiles.ts';
import { coordsToLocator } from '@core/domain/maidenhead.ts';
import { haversineDistanceM } from '@core/domain/geoDistance.ts';
import CodeplugMap from '../../../components/CodeplugMap/CodeplugMap.tsx';
import {
  Button,
  Checkbox,
  DataTable,
  DesignSystemV2Provider,
  DismissibleNotice,
  ListMapLayout,
  Pill,
  SearchInput,
  SegmentedControl,
  type DataTableColumn,
  type DataTableSortState as V2Sort,
} from '../../../components/v2/index.ts';
import { sortRowsByColumn } from '../../../components/v2/DataTable.tsx';
import { DSV2_TOKENS } from '../../../theme-v2.ts';
import { MOBILE_MAX_WIDTH_MEDIA_QUERY } from '../../../lib/breakpoints.ts';
import UseMyLocationButton from '../../../components/UseMyLocationButton/UseMyLocationButton.tsx';
import AddFromDataSourceModal from '../../../components/library/AddFromDataSourceModal.tsx';
import ChannelBulkEditModal from '../../../components/library/ChannelBulkEditModal.tsx';
import ChannelCard from '../../../components/library/ChannelCard.tsx';
import ChannelListBulkActions from '../../../components/library/ChannelListBulkActions.tsx';
import ChannelListDeleteAction from '../../../components/library/ChannelListDeleteAction.tsx';
import ChannelListFilters, {
  ChannelListAppliedFilters,
} from '../../../components/library/ChannelListFilters.tsx';
import ChannelModeSummaries from '../../../components/channels/ChannelModeSummaries.tsx';
import ChannelZonesListCell from '../../../components/library/ChannelZonesListCell.tsx';
import LibraryInventoryHeader from '../../../components/library/LibraryInventoryHeader.tsx';
import {
  CHANNEL_OPTIONAL_COLUMNS,
  CHANNEL_TABLE_TONE_COLUMN,
  channelListCardColumnsKey,
  channelListColumnsKey,
  channelTableHideableColumns,
  loadChannelCardVisibleColumns,
  loadChannelVisibleColumns,
} from '../../../hooks/channelListQueryUtils.ts';
import { useChannelListQuery } from '../../../hooks/useChannelListQuery.ts';
import { usePersistedChannelColumnSort } from '../../../hooks/usePersistedChannelColumnSort.ts';
import { usePersistedChannelListLayout } from '../../../hooks/usePersistedChannelListLayout.ts';
import {
  DATATABLE_NAME_SORT_KEY,
  type DataTableSortState as V1Sort,
} from '../../../lib/dataTable/sort.ts';
import {
  distanceLabelForChannel,
  useFilteredChannels,
} from '../../../hooks/useChannelListFilters.ts';
import { formatChannelRxTxListCell, formatFrequencyHz } from '../../../lib/formatFrequency.ts';
import {
  dmrContactDisplayName,
  dmrRxGroupListName,
  channelScanListName,
} from '../../../lib/entityRefs.ts';
import { bandFromChannel } from '../../../lib/bands.ts';
import { getModeDefinition, type ChannelMode } from '../../../lib/channelModes.ts';
import type { ModeSummaryLookup } from '../../../lib/channelModeSummary.ts';
import { channelModesForFilter, channelSelectionName } from '../../../lib/channels.ts';
import { ICON_SIZE_NAV, ICON_STROKE } from '../../../lib/iconSizes.ts';
import {
  createNameColumn,
  usePersistedColumnVisibility,
  v1SortToV2,
  v2SortToV1,
} from '../../../lib/libraryListTable.tsx';
import { useProjects } from '../../../state/useProjects.ts';
import { useOperatorPosition } from '../../../state/operatorPosition.tsx';
import { useLibrary } from '../../../state/useLibrary.ts';
import {
  bulkDeleteAlertColor,
  formatChannelBulkDeleteMessage,
  type PersistChannelBulkDeleteOutcome,
} from '../../../lib/channelBulkDelete.ts';
import {
  formatChannelBulkApplyMessage,
  type ChannelBulkApplyOutcome,
} from '../../../lib/channelBulkEdit.ts';
import {
  channelHasDmrProfile,
  formatAprsAssignmentSummary,
} from '../../../lib/aprsBindingHelpers.ts';
import pageClasses from '../../../components/library/LibraryInventoryPage.module.css';
import { groupChannelsForCardView } from './groupChannels.ts';
import classes from './ChannelsListPage.module.css';
import { channelEditPath, channelViewPath } from '../../../lib/channelPaths.ts';

const CHANNEL_LAYOUT_OPTIONS = [
  { value: 'table', label: 'Table' },
  { value: 'cards', label: 'Cards' },
] as const;

const CHANNEL_CARD_GROUP_OPTIONS = [
  { value: 'none', label: 'None' },
  { value: 'zone', label: 'Zone' },
  { value: 'band', label: 'Band' },
  { value: 'duplex', label: 'Simplex/split' },
] as const;

function percentLabel(value: number | null): string {
  if (value == null) return '—';
  return `${value}%`;
}

function modePillTextColor(mode: ChannelMode): string {
  return mode === 'dstar' || mode === 'dmr' || mode === 'tetra'
    ? DSV2_TOKENS.colors.pillTextLight
    : DSV2_TOKENS.colors.pillTextDark;
}

/** Joined mode pill group — SplitFilter-style segments with per-mode semantic fills. */
function renderJoinedModePills(modes: ChannelMode[], main: ChannelMode | null): ReactNode {
  if (modes.length === 0) return null;
  return (
    <div className={classes.joinedModePill} role="presentation">
      {modes.map((mode) => {
        const def = getModeDefinition(mode);
        const isMain = main === mode;
        return (
          <span
            key={mode}
            className={`${classes.joinedModeSegment}${isMain ? ` ${classes.joinedModeSegmentMain}` : ''}`}
            style={{ backgroundColor: def.color, color: modePillTextColor(mode) }}
          >
            {def.label}
            {isMain ? <span className={classes.srOnly}> (main mode)</span> : null}
          </span>
        );
      })}
    </div>
  );
}

/** Name column cell — callsign + band on one line; name link below; mode summaries last (table only). */
function renderChannelNameCell(channel: Channel, lookup: ModeSummaryLookup): ReactNode {
  const name = channel.name || '—';
  const callsign = channel.callsign?.trim();
  const band = bandFromChannel(channel.rxFrequency, channel.txFrequency);

  return (
    <div className={classes.nameCell}>
      <Link to={channelViewPath(channel.id)} className={classes.channelName}>
        {callsign && <strong>{callsign}</strong>} {name}
      </Link>
      <div className={classes.pillRow}>
        {band && <span>{band.label}</span>}
        <ChannelModeSummaries channel={channel} lookup={lookup} layout="wrap" size="xs" />
      </div>
    </div>
  );
}

/** Compact mobile row and the identity above the optional detailed table. */
function renderChannelIdentity(channel: Channel, distance?: string) {
  const modes = channel.modeProfiles.map((p) => p.mode);
  return (
    <div className={classes.identity}>
      <div className={classes.channelName}>
        {channel.callsign && <strong>{channel.callsign} </strong>}
        {channel.name}
        {distance && <small>{distance}</small>}
      </div>
      <div className={classes.pillRow}>
        <span className={classes.frequency}>{formatFrequencyHz(channel.rxFrequency) || '—'}</span>
        <span>{bandFromChannel(channel.rxFrequency, channel.txFrequency)?.label}</span>
        {renderJoinedModePills(modes, modes.length > 1 ? resolveChannelPrimaryMode(channel) : null)}
      </div>
    </div>
  );
}

function formatChannelToneValue(tone: ChannelTone): string {
  return tone === 'none' ? '-' : tone;
}

function formatChannelRxTxTones(rxTone: ChannelTone, txTone: ChannelTone): string {
  return `${formatChannelToneValue(rxTone)} / ${formatChannelToneValue(txTone)}`;
}

/** Tone column cell — `rx / tx` for a single analog profile, one `MODE: rx / tx` line per profile otherwise. */
function renderChannelToneCell(channel: Channel): ReactNode {
  const analogProfiles = channel.modeProfiles.filter(isAnalogChannelModeProfile);
  if (analogProfiles.length === 0) return '—';
  if (analogProfiles.length === 1) {
    const profile = analogProfiles[0]!;
    return formatChannelRxTxTones(profile.rxTone, profile.txTone);
  }
  return (
    <>
      {analogProfiles.map((profile, index) => (
        <Fragment key={profile.mode}>
          {index > 0 ? <br /> : null}
          {getModeDefinition(profile.mode).label}:{' '}
          {formatChannelRxTxTones(profile.rxTone, profile.txTone)}
        </Fragment>
      ))}
    </>
  );
}

function channelToneSortValue(channel: Channel): string {
  const profile = findAnalogProfile(channel);
  if (!profile) return '';
  return formatChannelRxTxTones(profile.rxTone, profile.txTone);
}

const CHANNEL_TONE_COLUMN: DataTableColumn<Channel> = {
  key: CHANNEL_TABLE_TONE_COLUMN.key,
  header: CHANNEL_TABLE_TONE_COLUMN.header,
  hideable: true,
  defaultVisible: CHANNEL_TABLE_TONE_COLUMN.defaultVisible,
  hideOnMobile: true,
  render: renderChannelToneCell,
  sortValue: channelToneSortValue,
};

export default function ChannelsListPage() {
  const isMobile = useMediaQuery(MOBILE_MAX_WIDTH_MEDIA_QUERY, false, {
    getInitialValueInEffect: false,
  });
  const navigate = useNavigate();
  const { library, loading, projectId, deleteEntity, reload } = useLibrary();
  const { activeProjectId } = useProjects();
  const { channels, zones } = library;
  const { position, setPosition, clearPosition } = useOperatorPosition();
  const query = useChannelListQuery();
  const filtered = useFilteredChannels(channels, query, position, zones, { skipSort: true });
  const [columnSortOverride, setColumnSortOverride] = usePersistedChannelColumnSort();
  const [layoutState, { setLayout, setCardGroup }] = usePersistedChannelListLayout();
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [detailed, setDetailed] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const compact = isMobile && !detailed && layoutState.layout === 'table';
  const selectionMode = selecting || selectedKeys.length > 0;
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [addFromOpen, setAddFromOpen] = useState(false);
  const [bulkEditMessage, setBulkEditMessage] = useState<string | null>(null);
  const [bulkEditMessageColor, setBulkEditMessageColor] = useState<'green' | 'orange' | 'red'>(
    'green',
  );
  const [cardDetailsPickerOpen, setCardDetailsPickerOpen] = useState(false);

  const columnStorageKey = activeProjectId ? channelListColumnsKey(activeProjectId) : undefined;
  const cardColumnStorageKey = activeProjectId
    ? channelListCardColumnsKey(activeProjectId)
    : undefined;
  const loadVisibleColumns = useCallback(
    () => (activeProjectId ? loadChannelVisibleColumns(activeProjectId) : []),
    [activeProjectId],
  );
  const loadVisibleCardColumns = useCallback(
    () => (activeProjectId ? loadChannelCardVisibleColumns(activeProjectId) : []),
    [activeProjectId],
  );
  const tableHideableDefs = useMemo(() => channelTableHideableColumns(), []);
  const cardHideableDefs = useMemo(
    () =>
      CHANNEL_OPTIONAL_COLUMNS.map((col) => ({
        key: col.key,
        defaultVisible: col.defaultVisible,
      })),
    [],
  );
  const [visibleKeys, setVisibleKeys] = usePersistedColumnVisibility(
    columnStorageKey,
    tableHideableDefs,
    columnStorageKey ? loadVisibleColumns : undefined,
  );
  const [cardVisibleKeys, setCardVisibleKeys] = usePersistedColumnVisibility(
    cardColumnStorageKey,
    cardHideableDefs,
    cardColumnStorageKey ? loadVisibleCardColumns : undefined,
  );

  const effectiveV1Sort = useMemo((): V1Sort => {
    if (columnSortOverride) return columnSortOverride;
    if (query.sortMode === 'distance' && position) {
      return { columnKey: 'distance', direction: 'asc' };
    }
    return { columnKey: DATATABLE_NAME_SORT_KEY, direction: 'asc' };
  }, [columnSortOverride, query.sortMode, position]);

  const handleSortChange = useCallback(
    (state: V2Sort | null) => {
      if (!state) {
        setColumnSortOverride(null);
        if (query.sortMode === 'distance') {
          query.setSortMode('name');
        }
        return;
      }
      const v1 = v2SortToV1(state);
      if (!v1) return;
      if (v1.columnKey === DATATABLE_NAME_SORT_KEY) {
        setColumnSortOverride(v1);
        if (query.sortMode === 'distance') {
          query.setSortMode('name');
        }
        return;
      }
      if (v1.columnKey === 'distance') {
        setColumnSortOverride(v1);
        query.setSortMode('distance');
        return;
      }
      setColumnSortOverride(v1);
      if (query.sortMode === 'distance') {
        query.setSortMode('name');
      }
    },
    [query, setColumnSortOverride],
  );

  const optionalColumnDefs = useMemo((): DataTableColumn<Channel>[] => {
    return CHANNEL_OPTIONAL_COLUMNS.map((col) => {
      const base = {
        key: col.key,
        header: col.header,
        hideable: true,
        defaultVisible: col.defaultVisible,
        hideOnMobile: col.key !== 'band' && col.key !== 'mode' && col.key !== 'rxTx',
      };

      if (col.key === 'zones') {
        return {
          ...base,
          render: (ch: Channel) => <ChannelZonesListCell channel={ch} zones={zones} />,
          sortValue: (ch: Channel) =>
            zonesWithDirectChannelMember(ch.id, zones)
              .map((z) => z.name)
              .join(', '),
        };
      }
      if (col.key === 'abbreviation') {
        return {
          ...base,
          render: (ch: Channel) => ch.abbreviation?.trim() || '—',
          sortValue: (ch: Channel) => ch.abbreviation?.trim() || '',
        };
      }
      if (col.key === 'band') {
        return {
          ...base,
          render: (ch: Channel) => {
            const band = bandFromChannel(ch.rxFrequency, ch.txFrequency);
            if (!band) return '—';
            return (
              <Pill tone="semantic" color={band.color} textColor={DSV2_TOKENS.colors.pillTextLight}>
                {band.label}
              </Pill>
            );
          },
          sortValue: (ch: Channel) => ch.rxFrequency ?? ch.txFrequency ?? 0,
        };
      }
      if (col.key === 'mode') {
        return {
          ...base,
          render: (ch: Channel) =>
            ch.modeProfiles.length === 0 ? (
              '—'
            ) : (
              <ChannelModeSummaries channel={ch} lookup={library} layout="wrap" size="xs" />
            ),
          sortValue: (ch: Channel) => channelModesForFilter(ch).join(','),
        };
      }
      if (col.key === 'rxTx') {
        return {
          ...base,
          header: 'Frequency',
          render: (ch: Channel) => formatChannelRxTxListCell(ch.rxFrequency, ch.txFrequency),
          sortValue: (ch: Channel) => ch.rxFrequency ?? ch.txFrequency,
        };
      }
      if (col.key === 'contact') {
        return {
          ...base,
          render: (ch: Channel) => dmrContactDisplayName(library, ch.id) || '—',
          sortValue: (ch: Channel) => dmrContactDisplayName(library, ch.id),
        };
      }
      if (col.key === 'rgl') {
        return {
          ...base,
          render: (ch: Channel) => dmrRxGroupListName(library, ch.id) || '—',
          sortValue: (ch: Channel) => dmrRxGroupListName(library, ch.id),
        };
      }
      if (col.key === 'scanList') {
        return {
          ...base,
          render: (ch: Channel) => channelScanListName(library, ch.id) || '—',
          sortValue: (ch: Channel) => channelScanListName(library, ch.id),
        };
      }
      if (col.key === 'aprs') {
        const slots = library.aprsConfiguration?.channelSlots ?? [];
        return {
          ...base,
          render: (ch: Channel) => {
            if (!channelHasDmrProfile(ch)) return '—';
            return formatAprsAssignmentSummary(ch.aprs, slots, channels);
          },
          sortValue: (ch: Channel) => {
            if (!channelHasDmrProfile(ch)) return '';
            return formatAprsAssignmentSummary(ch.aprs, slots, channels);
          },
        };
      }
      if (col.key === 'distance') {
        return {
          ...base,
          render: (ch: Channel) => (position ? distanceLabelForChannel(ch, position) : '—'),
          sortValue: (ch: Channel) => {
            if (!position || !channelHasGeolocation(ch)) return null;
            return haversineDistanceM(
              position.lat,
              position.lon,
              ch.location!.lat,
              ch.location!.lon,
            );
          },
        };
      }
      if (col.key === 'power') {
        return {
          ...base,
          render: (ch: Channel) => percentLabel(ch.power),
          sortValue: (ch: Channel) => ch.power,
        };
      }
      if (col.key === 'comment') {
        return {
          ...base,
          render: (ch: Channel) => ch.comment || '—',
          sortValue: (ch: Channel) => ch.comment || '',
        };
      }
      return {
        ...base,
        render: (ch: Channel) =>
          ch.location && ch.useLocation
            ? coordsToLocator(ch.location.lat, ch.location.lon, 6)
            : '—',
        sortValue: (ch: Channel) =>
          ch.location && ch.useLocation ? coordsToLocator(ch.location.lat, ch.location.lon, 6) : '',
      };
    });
  }, [channels, library, position, zones]);

  const columns = useMemo((): DataTableColumn<Channel>[] => {
    const nameColumn = createNameColumn<Channel>({
      getName: (ch) => ch.name || '—',
      sortValue: (ch) => [ch.name, ch.callsign].join(' '),
      getPath: (ch) => channelViewPath(ch.id),
      render: (ch) => renderChannelNameCell(ch, library),
      hideOnMobile: true,
    });

    // Band and Mode are merged into the Name column above; Tone (table-only) is
    // inserted right after Frequency (`rxTx`).
    const tableOptionalColumnDefs = optionalColumnDefs.reduce<DataTableColumn<Channel>[]>(
      (acc, col) => {
        if (col.key === 'band' || col.key === 'mode') return acc;
        acc.push(col);
        if (col.key === 'rxTx') acc.push(CHANNEL_TONE_COLUMN);
        return acc;
      },
      [],
    );

    return [
      { ...nameColumn, width: 'minmax(16rem, 1fr)' },
      {
        key: 'callsign',
        header: 'Callsign',
        hideable: true,
        defaultVisible: false,
        sortValue: (ch) => ch.callsign || null,
        render: (ch) => ch.callsign,
      },
      ...tableOptionalColumnDefs,
      {
        key: 'actions',
        header: '',
        hideable: false,
        width: '52px',
        render: (ch: Channel) => <ChannelListDeleteAction channel={ch} />,
      },
    ];
  }, [library, optionalColumnDefs]);

  const cardFieldColumns = useMemo(
    () => optionalColumnDefs.filter((col) => cardVisibleKeys.includes(col.key)),
    [optionalColumnDefs, cardVisibleKeys],
  );

  const zoneGroupFieldColumns = useMemo(
    () => cardFieldColumns.filter((col) => col.key !== 'zones'),
    [cardFieldColumns],
  );

  const effectiveV2Sort = useMemo(() => v1SortToV2(effectiveV1Sort), [effectiveV1Sort]);

  const sortedFiltered = useMemo(
    () => sortRowsByColumn(filtered, columns, effectiveV2Sort),
    [filtered, columns, effectiveV2Sort],
  );

  const cardGroups = useMemo(() => {
    if (layoutState.layout !== 'cards' || layoutState.cardGroup === 'none') return null;
    return groupChannelsForCardView(sortedFiltered, zones, layoutState.cardGroup, query.zoneFilter);
  }, [layoutState, sortedFiltered, zones, query.zoneFilter]);

  const filteredUniqueIds = useMemo(() => [...new Set(filtered.map((ch) => ch.id))], [filtered]);

  const allCardsSelected =
    filteredUniqueIds.length > 0 && filteredUniqueIds.every((id) => selectedKeys.includes(id));
  const someCardsSelected = selectedKeys.length > 0 && !allCardsSelected;

  const toggleChannelSelected = useCallback((channelId: string, selected: boolean) => {
    setSelectedKeys((prev) => {
      if (selected) return prev.includes(channelId) ? prev : [...prev, channelId];
      return prev.filter((key) => key !== channelId);
    });
  }, []);

  const toggleSelectAllCards = useCallback(() => {
    setSelectedKeys((prev) =>
      allCardsSelected
        ? prev.filter((id) => !filteredUniqueIds.includes(id))
        : [...new Set([...prev, ...filteredUniqueIds])],
    );
  }, [allCardsSelected, filteredUniqueIds]);

  const clearCardSelection = useCallback(() => {
    setSelectedKeys([]);
  }, []);

  const renderChannelCard = useCallback(
    (channel: Channel, fieldCols: DataTableColumn<Channel>[]) => (
      <ChannelCard
        key={channel.id}
        channel={channel}
        fieldColumns={fieldCols}
        selected={selectedKeys.includes(channel.id)}
        onSelectedChange={(selected) => toggleChannelSelected(channel.id, selected)}
      />
    ),
    [selectedKeys, toggleChannelSelected],
  );

  const toggleCardDetailVisible = useCallback(
    (key: string, checked: boolean) => {
      if (checked) {
        setCardVisibleKeys([...cardVisibleKeys, key]);
        return;
      }
      setCardVisibleKeys(cardVisibleKeys.filter((visibleKey) => visibleKey !== key));
    },
    [cardVisibleKeys, setCardVisibleKeys],
  );

  // Full library selection, not the current filter — search/filters only hide rows.
  const selectedChannels = useMemo(() => {
    const selectedSet = new Set(selectedKeys);
    return channels.filter((ch) => selectedSet.has(ch.id));
  }, [channels, selectedKeys]);

  const handleCreateZoneFromSelected = useCallback(() => {
    const selectedSet = new Set(selectedKeys);
    const orderedIds = channels.filter((ch) => selectedSet.has(ch.id)).map((ch) => ch.id);
    if (orderedIds.length === 0) return;
    setSelectedKeys([]);
    navigate('/library/zones/new', { state: { initialChannelIds: orderedIds } });
  }, [channels, navigate, selectedKeys]);

  const handleBulkEdit = useCallback(() => {
    if (selectedChannels.length === 0) return;
    if (selectedChannels.length === 1) {
      navigate(channelEditPath(selectedChannels[0]!.id));
      return;
    }
    setBulkEditMessage(null);
    setBulkEditMessageColor('green');
    setBulkEditOpen(true);
  }, [navigate, selectedChannels]);

  const handleBulkEditApplied = useCallback((outcome: ChannelBulkApplyOutcome) => {
    setBulkEditMessage(formatChannelBulkApplyMessage(outcome));
    setBulkEditMessageColor('green');
    setSelectedKeys([]);
  }, []);

  const handleBulkDeleted = useCallback((outcome: PersistChannelBulkDeleteOutcome) => {
    setBulkEditMessage(formatChannelBulkDeleteMessage(outcome));
    setBulkEditMessageColor(bulkDeleteAlertColor(outcome));
    setSelectedKeys([]);
  }, []);

  const distanceSortPending = query.sortMode === 'distance' && !position;
  const mapChannels = filtered;
  const { skipped } = applyFilters(filtered, { requireUseLocation: true, skipZero: true });

  const channelsEmptyMessage = 'No channels in this project yet.';
  const channelsFilteredEmptyMessage = query.nameFilter.trim()
    ? `No channels match “${query.nameFilter.trim()}”.`
    : 'No channels match your filters.';

  const listActions = (
    <div className={pageClasses.toolbarActions}>
      <Button
        variant="secondary"
        leftSection={<IconWorldSearch size={ICON_SIZE_NAV} stroke={ICON_STROKE} />}
        onClick={() => setAddFromOpen(true)}
      >
        Add from directory
      </Button>
      <Button
        variant="primary"
        leftSection={<IconPlus size={ICON_SIZE_NAV} stroke={ICON_STROKE} />}
        onClick={() => navigate('/library/channels/new')}
      >
        New channel
      </Button>
      <Button variant="outline" onClick={() => navigate('/library/channels/defaults')}>
        Channel defaults
      </Button>
    </div>
  );

  // Shown at the top of the list pane on every layout: feedback about the list, not controls.
  const listNotices = (
    <>
      {distanceSortPending ? (
        <DismissibleNotice tone="info">
          Distance sort needs your location. Sorted by name until set — use the Distance column
          header after setting location.
        </DismissibleNotice>
      ) : null}

      {bulkEditMessage ? (
        <Alert
          color={bulkEditMessageColor}
          withCloseButton
          onClose={() => setBulkEditMessage(null)}
          className={classes.alert}
        >
          {bulkEditMessage}
        </Alert>
      ) : null}
    </>
  );

  const searchRow = (
    <div className={classes.searchRow}>
      <SearchInput
        value={query.nameFilterInput}
        onChange={(event) => query.setNameFilter(event.currentTarget.value)}
        placeholder="Name or callsign"
        aria-label="Search table"
        className={classes.search}
      />
      {query.nameFilterPending ? <Loader size={16} /> : null}
    </div>
  );

  const layoutSwitch = (
    <SegmentedControl
      value={layoutState.layout}
      onChange={(value) => setLayout(value as 'table' | 'cards')}
      options={CHANNEL_LAYOUT_OPTIONS.map((opt) => ({ value: opt.value, label: opt.label }))}
      className={classes.filterViewSwitch}
    />
  );

  const cardGroupControl =
    layoutState.layout === 'cards' ? (
      <SegmentedControl
        value={layoutState.cardGroup}
        onChange={(value) => setCardGroup(value as 'none' | 'zone' | 'band' | 'duplex')}
        options={CHANNEL_CARD_GROUP_OPTIONS.map((opt) => ({
          value: opt.value,
          label: opt.label,
        }))}
        className={classes.groupModeControl}
      />
    ) : null;

  const sortOptions = columns.filter((col) => col.sortValue);
  const sortLabel = sortOptions.find((col) => col.key === effectiveV2Sort.key)?.header ?? 'Name';
  const listHeadControls = (
    <div className={classes.mobileListHead}>
      <div className={classes.mobileFilterRow}>
        {searchRow}
        <ChannelListFilters />
      </div>
      <ChannelListAppliedFilters />
      <div className={classes.browseBar}>
        <Menu shadow="md" width={212} position="bottom-start">
          <Menu.Target>
            <button type="button" aria-label="Sort channels">
              <IconArrowsSort size={16} /> {sortLabel}{' '}
              {effectiveV2Sort.direction === 'asc' ? '↑' : '↓'}
            </button>
          </Menu.Target>
          <Menu.Dropdown style={{ maxHeight: '55dvh', overflowY: 'auto' }}>
            {sortOptions.map((col) => (
              <Menu.Item
                key={col.key}
                mih={42}
                onClick={() =>
                  handleSortChange({
                    key: col.key,
                    direction:
                      effectiveV2Sort.key === col.key && effectiveV2Sort.direction === 'asc'
                        ? 'desc'
                        : 'asc',
                  })
                }
              >
                {col.header}{' '}
                {effectiveV2Sort.key === col.key
                  ? effectiveV2Sort.direction === 'asc'
                    ? '↑'
                    : '↓'
                  : ''}
              </Menu.Item>
            ))}
          </Menu.Dropdown>
        </Menu>
        {compact && (
          <button
            type="button"
            onClick={() => {
              if (selectionMode) clearCardSelection();
              setSelecting(!selectionMode);
            }}
          >
            {selectionMode ? 'Done' : 'Select'}
          </button>
        )}
      </div>
    </div>
  );

  const listControls = isMobile ? (
    <>
      <SegmentedControl
        aria-label="Channel layout"
        size="md"
        options={[{ value: 'compact', label: 'Compact' }, ...CHANNEL_LAYOUT_OPTIONS]}
        value={compact ? 'compact' : layoutState.layout}
        onChange={(v) => {
          setDetailed(v === 'table');
          setLayout(v === 'cards' ? 'cards' : 'table');
        }}
      />
      {cardGroupControl}
      <Button variant="secondary" onClick={() => navigate('/library/channels/defaults')}>
        Channel defaults
      </Button>
    </>
  ) : (
    <>
      <div className={classes.filterRow}>
        {searchRow}
        <ChannelListFilters />
        {layoutSwitch}
      </div>
      <ChannelListAppliedFilters />
      {cardGroupControl}
    </>
  );

  const selectionBar = (
    <div className={classes.cardSelectionToolbar}>
      <label className={classes.cardSelectAll}>
        <Checkbox
          checked={allCardsSelected}
          indeterminate={someCardsSelected}
          onCheckedChange={toggleSelectAllCards}
          aria-label="Select all channels"
        />
        <span>Select all</span>
      </label>
      <span className={classes.cardSelectionCount}>{selectedKeys.length} selected</span>
      <div className={classes.cardBulkActions}>
        <ChannelListBulkActions
          selectedCount={selectedKeys.length}
          onBulkEdit={handleBulkEdit}
          onCreateZoneFromSelected={handleCreateZoneFromSelected}
        />
      </div>
      <button type="button" className={classes.clearSelection} onClick={clearCardSelection}>
        Clear
      </button>
    </div>
  );
  const listContent = (
    <>
      {((compact && selectionMode) ||
        (layoutState.layout === 'cards' && selectedKeys.length > 0)) &&
        selectionBar}
      {compact ? (
        <DataTable
          columns={[]}
          rows={sortedFiltered}
          getRowId={(ch) => ch.id}
          emptyMessage={channels.length ? channelsFilteredEmptyMessage : channelsEmptyMessage}
          mobileCard={(ch) => {
            const checked = selectedKeys.includes(ch.id);
            const identity = renderChannelIdentity(
              ch,
              position && channelHasGeolocation(ch)
                ? distanceLabelForChannel(ch, position)
                : undefined,
            );
            return selectionMode ? (
              <label className={classes.compactRow}>
                <Checkbox
                  checked={checked}
                  aria-label={`Select ${channelSelectionName(ch)}`}
                  onCheckedChange={(value) => toggleChannelSelected(ch.id, value)}
                />
                {identity}
              </label>
            ) : (
              <Link className={classes.compactRow} to={channelViewPath(ch.id)}>
                {identity}
                <IconChevronRight size={18} />
              </Link>
            );
          }}
        />
      ) : layoutState.layout === 'cards' ? (
        <div className={classes.cardChrome}>
          <div className={classes.cardMetaRow}>
            <span className={classes.cardCount}>
              {sortedFiltered.length === channels.length
                ? `${sortedFiltered.length} result${sortedFiltered.length === 1 ? '' : 's'}`
                : `Showing ${sortedFiltered.length} of ${channels.length}`}
            </span>
            <div className={classes.cardDetailsPickerWrapper}>
              <Button
                variant="ghost"
                size="sm"
                aria-expanded={cardDetailsPickerOpen}
                onClick={() => setCardDetailsPickerOpen((open) => !open)}
              >
                Show/hide details
              </Button>
              {cardDetailsPickerOpen ? (
                <div className={classes.cardDetailsPicker} role="menu">
                  {CHANNEL_OPTIONAL_COLUMNS.map((col) => (
                    <label key={col.key} className={classes.cardDetailsPickerRow}>
                      <Checkbox
                        checked={cardVisibleKeys.includes(col.key)}
                        onCheckedChange={(checked) => toggleCardDetailVisible(col.key, checked)}
                      />
                      <span>{col.header}</span>
                    </label>
                  ))}
                </div>
              ) : null}
            </div>
          </div>

          {sortedFiltered.length === 0 ? (
            <p className={classes.zoneGroupsEmpty}>
              {channels.length === 0 ? channelsEmptyMessage : channelsFilteredEmptyMessage}
            </p>
          ) : cardGroups ? (
            <div className={classes.zoneGroups}>
              {cardGroups.map((group) => (
                <section key={group.key} className={classes.zoneSection}>
                  <h2 className={classes.zoneSectionTitle}>{group.title}</h2>
                  <div className={classes.zoneCardGrid}>
                    {sortRowsByColumn(group.channels, columns, effectiveV2Sort).map((ch) =>
                      renderChannelCard(
                        ch,
                        layoutState.cardGroup === 'zone' ? zoneGroupFieldColumns : cardFieldColumns,
                      ),
                    )}
                  </div>
                </section>
              ))}
            </div>
          ) : (
            <div className={classes.zoneCardGrid}>
              {sortedFiltered.map((ch) => renderChannelCard(ch, cardFieldColumns))}
            </div>
          )}
        </div>
      ) : (
        <DataTable
          columns={columns}
          rows={filtered}
          getRowId={(ch) => ch.id}
          totalRowCount={channels.length}
          visibleKeys={visibleKeys}
          onVisibleKeysChange={setVisibleKeys}
          sort={effectiveV2Sort}
          onSortChange={handleSortChange}
          selectable
          rowLabel={channelSelectionName}
          stickyFirstColumn
          mobileIdentity={(ch) => (
            <Link className={classes.compactRow} to={channelViewPath(ch.id)}>
              {renderChannelIdentity(ch)}
            </Link>
          )}
          mobileIdentityLabel="Channel"
          selectedKeys={selectedKeys}
          onSelectionChange={setSelectedKeys}
          bulkActions={
            <ChannelListBulkActions
              selectedCount={selectedKeys.length}
              onBulkEdit={handleBulkEdit}
              onCreateZoneFromSelected={handleCreateZoneFromSelected}
            />
          }
          emptyMessage={channelsEmptyMessage}
          filteredEmptyMessage={channelsFilteredEmptyMessage}
          onRowActivate={(ch) => navigate(channelViewPath(ch.id))}
        />
      )}

      <ChannelBulkEditModal
        opened={bulkEditOpen}
        onClose={() => setBulkEditOpen(false)}
        channels={selectedChannels}
        projectId={projectId}
        library={library}
        deleteEntity={deleteEntity}
        reload={reload}
        onApplied={handleBulkEditApplied}
        onDeleted={handleBulkDeleted}
      />

      <AddFromDataSourceModal opened={addFromOpen} onClose={() => setAddFromOpen(false)} />
    </>
  );

  const mapExtras = position ? (
    <>
      {position.accuracyMeters != null && Number.isFinite(position.accuracyMeters) ? (
        <span>My location accuracy ±{Math.round(position.accuracyMeters)} m</span>
      ) : null}
      <Button variant="ghost" size="sm" onClick={clearPosition}>
        Clear my location
      </Button>
    </>
  ) : (
    <UseMyLocationButton
      label="Use my location"
      onLocation={(lat, lon, accuracyMeters) =>
        setPosition({ lat, lon, accuracyMeters: accuracyMeters ?? null })
      }
    />
  );

  const mapNote =
    skipped.length > 0 ? (
      <span>
        {skipped.length} channel{skipped.length === 1 ? '' : 's'} not shown on map (missing
        coordinates, Use Location = No, or 0,0).
      </span>
    ) : undefined;

  const mapContent = (
    <CodeplugMap
      channels={mapChannels}
      zones={zones}
      allChannels={mapChannels}
      library={library}
      height="100%"
      operatorPosition={position}
      onChannelClick={(id) => navigate(channelViewPath(id))}
      onZoneClick={(id) => navigate(`/library/zones/${id}`)}
    />
  );

  if (loading) {
    return (
      <DesignSystemV2Provider>
        <div className={pageClasses.page}>
          <LibraryInventoryHeader title="Channels" subtitle="Loading library…" />
        </div>
      </DesignSystemV2Provider>
    );
  }

  const countLabel =
    channels.length === 1
      ? '1 channel in this project'
      : `${channels.length} channels in this project`;

  return (
    <DesignSystemV2Provider>
      <ListMapLayout
        desktopClassName={pageClasses.page}
        title={
          <>
            Channels{' '}
            <small>
              {filtered.length === channels.length
                ? channels.length
                : `${filtered.length} / ${channels.length}`}
            </small>
          </>
        }
        head={
          isMobile ? undefined : (
            <LibraryInventoryHeader title="Channels" subtitle={countLabel} actions={listActions} />
          )
        }
        notices={listNotices}
        controls={listControls}
        listHeadControls={isMobile ? listHeadControls : undefined}
        list={listContent}
        map={mapContent}
        mapExtras={mapExtras}
        mapNote={mapNote}
        sheetLabel="Channels"
        controlsSummary="View & GPS"
        controlsAction={
          <>
            <Button
              variant="primary"
              size="sm"
              leftSection={<IconWorldSearch size={16} />}
              onClick={() => setAddFromOpen(true)}
            >
              Directory
            </Button>
            <Button
              size="sm"
              variant="secondary"
              leftSection={<IconPlus size={14} stroke={ICON_STROKE} />}
              onClick={() => navigate('/library/channels/new')}
            >
              New
            </Button>
          </>
        }
      />
    </DesignSystemV2Provider>
  );
}
