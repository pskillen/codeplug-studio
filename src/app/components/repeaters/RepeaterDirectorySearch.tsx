import { useMemo, useState, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import classes from './RepeaterDirectorySearch.module.css';
import { Anchor, MultiSelect } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconSearch } from '@tabler/icons-react';
import type { Channel } from '@core/models/library.ts';
import { coordsToLocator } from '@core/domain/maidenhead.ts';
import { toTitleCase } from '@core/domain/titleCase.ts';
import { reverseGeocode, GeocodeError } from '@integrations/geocode/index.ts';
import {
  normaliseRepeaterBookCountry,
  repeaterBookRegionForCountry,
} from '@integrations/repeaters/repeaterbook/countryNames.ts';
import {
  repeaterListingToChannel,
  type BrandMeisterTalkGroupLookupProgress,
  type ListingGeometryFilter,
  type MapListingOptions,
  type RepeaterListing,
  type RepeaterSource,
} from '@integrations/repeaters/index.ts';
import { useRepeaterDirectorySearch } from '../../hooks/useRepeaterDirectorySearch.ts';
import { useMapSettings } from '../../hooks/useMapSettings.ts';
import { MOBILE_MAX_WIDTH_MEDIA_QUERY } from '../../lib/breakpoints.ts';
import { isSimplex } from '../../lib/channels.ts';
import { ICON_SIZE_NAV, ICON_STROKE } from '../../lib/iconSizes.ts';
import { isOperationalStatus } from '../../lib/repeaters.ts';
import { repeaterSearchCapabilities } from '../../lib/repeaterSearchCapabilities.ts';
import { REPEATERBOOK_TOKEN_GUIDE } from '../../lib/credentialGuides.tsx';
import CredentialMissingNotice from '../settings/CredentialMissingNotice.tsx';
import { modeFilterOptions } from '../../lib/channelModes.ts';
import { hzToMhzString } from '../../lib/units.ts';
import { persistence } from '../../state/persistence.ts';
import { useLibrary } from '../../state/useLibrary.ts';
import { useProjects } from '../../state/useProjects.ts';
import { listingDisplayLocator } from '@integrations/repeaters/listingLocator.ts';
import UseMyLocationButton from '../UseMyLocationButton/UseMyLocationButton.tsx';
import { BandPillsForRepeaterListing, ModePillsForRepeaterListing } from '../pills/index.ts';
import CountryComboboxField from '../directories/CountryComboboxField.tsx';
import DirectoryIngestPage from '../directories/DirectoryIngestPage.tsx';
import pageClasses from '../directories/DirectoryIngestPage.module.css';
import CodeplugMap from '../CodeplugMap/CodeplugMap.tsx';
import {
  Button,
  Checkbox,
  DataTable,
  FormField,
  DesignSystemV2Provider,
  ListMapLayout,
  ModalShell,
  Panel,
  SegmentedControl,
  StatusBanner,
  TextInput,
  ToggleSwitch,
  type DataTableColumn,
  type MapSheetSnap,
} from '../v2/index.ts';
import { findChannelByCallsign } from './findChannelByCallsign.ts';
import { buildRepeaterDirectoryRows } from './repeaterDirectoryRows.ts';
import RepeaterListingUpdateDialog from './RepeaterListingUpdateDialog.tsx';
import BrandMeisterTalkGroupLookupProgressBar from './BrandMeisterTalkGroupLookupProgressBar.tsx';
import {
  formatBrandMeisterImportMessage,
  persistBrandMeisterImport,
} from '../../lib/brandmeisterImport.ts';
import { channelViewPath } from '../../lib/channelPaths.ts';

const BAND_OPTIONS = [
  { value: '2M', label: '2 m' },
  { value: '70CM', label: '70 cm' },
  { value: '4M', label: '4 m' },
  { value: '6M', label: '6 m' },
  { value: '23CM', label: '23 cm' },
];

const GEOMETRY_FILTER_OPTIONS: { label: string; value: ListingGeometryFilter }[] = [
  { label: 'All', value: 'all' },
  { label: 'Simplex', value: 'simplex' },
  { label: 'Split', value: 'split' },
];

const REGION_OPTIONS = [
  { label: 'North America', value: 'na' as const },
  { label: 'Rest of world', value: 'row' as const },
];

const SOURCE_META: Record<
  RepeaterSource,
  { label: string; url: string; attributionSuffix: string }
> = {
  ukrepeater: {
    label: 'ukrepeater.net',
    url: 'https://ukrepeater.net',
    attributionSuffix:
      ' (RSGB ETCC beta API). For amateur programming convenience — not authoritative for emergency operations.',
  },
  brandmeister: {
    label: 'BrandMeister',
    url: 'https://brandmeister.network',
    attributionSuffix:
      '. For amateur programming convenience — not authoritative for emergency operations.',
  },
  irts: {
    label: 'IRTS',
    url: 'https://www.irts.ie/cgi/repeater.cgi',
    attributionSuffix:
      '. For amateur programming convenience — not authoritative for emergency operations.',
  },
  repeaterbook: {
    label: 'RepeaterBook',
    url: 'https://www.repeaterbook.com/',
    attributionSuffix:
      ' — data courtesy of RepeaterBook.com. For amateur programming convenience — not a substitute for RepeaterBook search.',
  },
  ocarc: {
    label: 'OCARC',
    url: 'https://www.ocarc.ca/frequencies',
    attributionSuffix:
      ' — data courtesy of the Okanagan Amateur Radio Club. For amateur programming convenience — not authoritative for emergency operations.',
  },
};

const UK_MODE_FILTER_OPTIONS = modeFilterOptions().filter((o) => o.value !== 'other');

const GATED_SELECTION_CAPTION =
  "Already-in-library rows are dimmed and can't be re-added — use Update to refresh their frequency/tone from the directory.";

export interface RepeaterDirectorySearchProps {
  source: RepeaterSource;
  title: string;
  description: string;
}

function listingKey(listing: RepeaterListing): string {
  return `${listing.source}:${listing.remoteId}`;
}

function formatListingFrequencies(rxHz: number | null, txHz: number | null): string {
  if (isSimplex(rxHz, txHz)) {
    const freq = hzToMhzString(rxHz) || '—';
    return `Simplex ${freq} MHz`;
  }
  return `RX ${hzToMhzString(rxHz) || '—'} / TX ${hzToMhzString(txHz) || '—'} MHz`;
}

function displayListingName(listing: RepeaterListing, titleCaseNames: boolean): string {
  if (!listing.name) return '—';
  return titleCaseNames ? toTitleCase(listing.name) : listing.name;
}

function displayListingStatus(listing: RepeaterListing, titleCaseNames: boolean): string {
  if (!listing.status) return '—';
  return titleCaseNames ? toTitleCase(listing.status) : listing.status;
}

export default function RepeaterDirectorySearch({
  source,
  title,
  description,
}: RepeaterDirectorySearchProps) {
  const navigate = useNavigate();
  const { activeProjectId } = useProjects();
  const { library } = useLibrary();
  const search = useRepeaterDirectorySearch(source);
  const { mapboxToken } = useMapSettings();
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const [addedChannelIds, setAddedChannelIds] = useState<Record<string, string>>({});
  const [addMessage, setAddMessage] = useState<string | null>(null);
  const [updateChannel, setUpdateChannel] = useState<Channel | null>(null);
  const [updateListing, setUpdateListing] = useState<RepeaterListing | null>(null);
  const [updateOpen, setUpdateOpen] = useState(false);
  const [importTalkGroups, setImportTalkGroups] = useState(true);
  const [adding, setAdding] = useState(false);
  const [tgLookupProgress, setTgLookupProgress] =
    useState<BrandMeisterTalkGroupLookupProgress | null>(null);
  const [locationHint, setLocationHint] = useState<string | null>(null);
  const isMobile = useMediaQuery(MOBILE_MAX_WIDTH_MEDIA_QUERY, false, {
    getInitialValueInEffect: false,
  });
  // The form opens at full height; once results arrive it collapses so the results get the screen.
  const [controlsSnap, setControlsSnap] = useState<MapSheetSnap>('full');

  const isUk = source === 'ukrepeater';
  const isBrandmeister = source === 'brandmeister';
  const isRepeaterbook = source === 'repeaterbook';
  const sourceMeta = SOURCE_META[source];
  // BrandMeister listings carry no coordinates, so there is no map to swipe to.
  const swipeMobile = isMobile && source !== 'brandmeister';
  const capabilities = repeaterSearchCapabilities(source);
  const useTitleCaseNames = capabilities.titleCaseNames && search.titleCaseNames;

  useEffect(() => {
    if (source !== 'irts') return;
    void search.search('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source]);

  const mapOptions: MapListingOptions = useMemo(
    () => ({
      titleCaseText: useTitleCaseNames,
      omitComment: isBrandmeister,
    }),
    [useTitleCaseNames, isBrandmeister],
  );

  function existingChannel(listing: RepeaterListing): Channel | null {
    return findChannelByCallsign(library.channels, listing.callsign);
  }

  const [chosenScope, setScope] = useState<'all' | 'new' | 'existing' | null>(null);
  const scope = chosenScope ?? (library.channels.length ? 'new' : 'all');
  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [order, setOrder] = useState('callsign');
  const matches = useMemo(
    () => buildRepeaterDirectoryRows(search.listings, library.channels, listingKey),
    [search.listings, library.channels],
  );

  const available = (row: (typeof matches)[number]) => !row.existing && !added.has(row.key);
  const missing = matches.filter(available);
  const rows = useMemo(() => {
    if (!isUk) return matches;
    const visible = matches.filter(
      (row) => scope === 'all' || (scope === 'new') === (!row.existing && !added.has(row.key)),
    );
    const byName = order.startsWith('name');
    const direction = order.endsWith('-desc') ? -1 : 1;
    return visible.sort(
      (a, b) =>
        direction *
        ((byName ? a.listing.name : a.listing.callsign) ?? '').localeCompare(
          (byName ? b.listing.name : b.listing.callsign) ?? '',
        ),
    );
  }, [matches, isUk, scope, added, order]);
  const selectedRows = useMemo(() => {
    if (!isUk || !selectedKeys.length) return [];
    const keys = new Set(selectedKeys);
    return buildRepeaterDirectoryRows(search.fetchedListings, library.channels, listingKey).filter(
      (r) => keys.has(r.key) && !r.existing && !added.has(r.key),
    );
  }, [selectedKeys, isUk, search.fetchedListings, library.channels, added]);
  const hadResults = useRef(false);
  useEffect(() => {
    if (rows.length > 0 && !hadResults.current) {
      hadResults.current = true;
      setControlsSnap('peek');
    }
  }, [rows.length]);

  const mapChannels = useMemo(() => {
    if (!activeProjectId) return [];
    return rows
      .map((row) => row.listing)
      .filter((listing) => listing.location != null)
      .map((listing) => repeaterListingToChannel(listing, activeProjectId, mapOptions));
  }, [activeProjectId, rows, mapOptions]);

  const mapSkippedCount = useMemo(
    () => rows.filter(({ listing }) => listing.location == null).length,
    [rows],
  );

  function libraryChannelIdForRow(row: (typeof rows)[number]): string | null {
    return row.existing?.id ?? addedChannelIds[row.key] ?? null;
  }

  function recordListingAdded(key: string, channelId: string) {
    setAdded((prev) => new Set(prev).add(key));
    setAddedChannelIds((prev) => ({ ...prev, [key]: channelId }));
  }

  function openUpdate(listing: RepeaterListing) {
    const channel = existingChannel(listing);
    if (!channel) return;
    setUpdateChannel(channel);
    setUpdateListing(listing);
    setUpdateOpen(true);
  }

  const resultColumns = useMemo((): DataTableColumn<(typeof rows)[number]>[] => {
    return [
      {
        key: 'callsign',
        header: 'Callsign',
        width: '120px',
        render: (row) => {
          const id = libraryChannelIdForRow(row);
          if (id) {
            return (
              <Link to={channelViewPath(id)} className="libraryListNameLink">
                {row.listing.callsign}
              </Link>
            );
          }
          return <strong>{row.listing.callsign}</strong>;
        },
        sortValue: (row) => row.listing.callsign,
      },
      {
        key: 'band',
        header: 'Band',
        width: '88px',
        render: (row) => (
          <BandPillsForRepeaterListing
            rxFrequencyHz={row.listing.rxFrequencyHz}
            txFrequencyHz={row.listing.txFrequencyHz}
            wireBand={row.listing.band}
            size="xs"
          />
        ),
      },
      {
        key: 'location',
        header: capabilities.locationLabel,
        render: (row) => displayListingName(row.listing, useTitleCaseNames),
        sortValue: (row) => displayListingName(row.listing, useTitleCaseNames),
      },
      {
        key: 'status',
        header: 'Status',
        width: '100px',
        render: (row) => (
          <span style={{ color: isOperationalStatus(row.listing.status) ? undefined : '#c2410c' }}>
            {displayListingStatus(row.listing, useTitleCaseNames)}
          </span>
        ),
      },
      {
        key: 'mode',
        header: 'Mode',
        width: '100px',
        hideOnMobile: true,
        render: (row) => <ModePillsForRepeaterListing modes={row.listing.modes} size="xs" />,
      },
      {
        key: 'frequencies',
        header: 'Frequencies',
        hideOnMobile: true,
        render: (row) =>
          formatListingFrequencies(row.listing.rxFrequencyHz, row.listing.txFrequencyHz),
      },
      {
        key: 'locator',
        header: 'Locator',
        width: '80px',
        hideOnMobile: true,
        render: (row) => listingDisplayLocator(row.listing) ?? '—',
      },
      {
        key: 'actions',
        header: '',
        width: '140px',
        hideable: false,
        align: 'right',
        render: (row) => {
          const { listing } = row;
          const isAdded = added.has(row.key);
          const libraryChannelId = libraryChannelIdForRow(row);
          if (row.existing) {
            return (
              <Button variant="outline" size="sm" onClick={() => openUpdate(listing)}>
                Update
              </Button>
            );
          }
          if (isAdded && libraryChannelId) {
            return (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => navigate(channelViewPath(libraryChannelId))}
              >
                Open
              </Button>
            );
          }
          return (
            <Button
              variant={isAdded ? 'secondary' : 'primary'}
              size="sm"
              disabled={isAdded || adding}
              loading={adding}
              onClick={() => void handleAdd(listing)}
            >
              {isAdded ? 'Added' : 'Add'}
            </Button>
          );
        },
      },
    ];
  }, [added, addedChannelIds, adding, capabilities.locationLabel, useTitleCaseNames, rows]);

  async function handleAdd(listing: RepeaterListing) {
    if (!activeProjectId) return;
    setAdding(true);
    setAddMessage(null);
    try {
      if (source === 'brandmeister') {
        const result = await persistBrandMeisterImport({
          listing,
          projectId: activeProjectId,
          library,
          mapOptions,
          importTalkGroups,
          persistence,
          onTalkGroupLookupProgress: importTalkGroups ? setTgLookupProgress : undefined,
        });
        if (!result.ok) {
          setAddMessage(result.message);
          return;
        }
        setAdded((prev) => new Set(prev).add(listingKey(listing)));
        setAddMessage(formatBrandMeisterImportMessage(result));
        return;
      }
      const channel = repeaterListingToChannel(listing, activeProjectId, mapOptions);
      const result = await persistence.putChannel(channel, null);
      if (result.ok) {
        recordListingAdded(listingKey(listing), channel.id);
        setAddMessage(`Added ${listing.callsign} to Channels.`);
      }
    } finally {
      setAdding(false);
      setTgLookupProgress(null);
    }
  }

  async function handleAddSelected() {
    if (!activeProjectId) return;
    setAdding(true);
    let addedCount = 0;
    let skipped = 0;
    const warnings: string[] = [];
    let workingLibrary = library;
    const selected = new Set(selectedKeys);
    try {
      for (const row of isUk ? selectedRows : rows) {
        if (!selected.has(row.key)) continue;
        if (!available(row)) {
          skipped++;
          continue;
        }
        if (source === 'brandmeister') {
          const result = await persistBrandMeisterImport({
            listing: row.listing,
            projectId: activeProjectId,
            library: workingLibrary,
            mapOptions,
            importTalkGroups,
            persistence,
            onTalkGroupLookupProgress: importTalkGroups ? setTgLookupProgress : undefined,
          });
          if (result.ok) {
            addedCount++;
            workingLibrary = result.library;
            setAdded((prev) => new Set(prev).add(row.key));
            if (result.warning) warnings.push(result.warning);
          } else {
            skipped++;
          }
          continue;
        }
        const channel = repeaterListingToChannel(row.listing, activeProjectId, mapOptions);
        const result = await persistence.putChannel(channel, null);
        if (result.ok) {
          addedCount++;
          recordListingAdded(row.key, channel.id);
        } else {
          skipped++;
        }
      }
      setAddMessage(
        addedCount > 0
          ? `Added ${addedCount} channel${addedCount === 1 ? '' : 's'}${skipped ? ` (${skipped} skipped)` : ''}${warnings.length ? `. ${warnings[0]}` : ''}.`
          : 'No channels were added.',
      );
      setSelectedKeys([]);
    } finally {
      setAdding(false);
      setTgLookupProgress(null);
    }
  }

  async function handleUseMyLocation(lat: number, lon: number) {
    const locator = coordsToLocator(lat, lon, isUk ? 6 : 4);
    if (isRepeaterbook) {
      search.setLocatorFilter(locator);
      setLocationHint(null);
      try {
        const reverse = await reverseGeocode(
          { lat, lon },
          { mapboxToken: mapboxToken.trim() || undefined },
        );
        const country = normaliseRepeaterBookCountry(reverse?.country);
        if (country) {
          search.setCountry(country);
          search.setRegion(repeaterBookRegionForCountry(country));
          setLocationHint(
            reverse?.label
              ? `Near ${reverse.label} — locator filter ${locator}`
              : `Locator ${locator}`,
          );
          await search.search();
          return;
        }
        setLocationHint(
          `Locator filter set to ${locator}. Pick a country from the list and search again.`,
        );
      } catch (err) {
        setLocationHint(
          err instanceof GeocodeError
            ? `${err.message} Locator filter set to ${locator}.`
            : `Could not look up country. Locator filter set to ${locator}.`,
        );
      }
      return;
    }

    setSelectedKeys([]);
    setAddMessage(null);
    search.setQuery(locator);
    await search.search(locator);
  }

  const resultsTable = (
    <DataTable
      variant="embedded"
      rows={rows}
      getRowId={(row) => row.key}
      columns={resultColumns}
      caption={GATED_SELECTION_CAPTION}
      selectable
      selectedKeys={selectedKeys}
      onSelectionChange={setSelectedKeys}
      isRowSelectable={available}
      bulkActions={
        <>
          <Button
            size="sm"
            disabled={selectedKeys.length === 0 || adding}
            loading={adding}
            onClick={() => void handleAddSelected()}
          >
            Add selected ({selectedKeys.length})
          </Button>
          {added.size > 0 ? (
            <Button variant="secondary" size="sm" onClick={() => navigate('/library/channels')}>
              View library
            </Button>
          ) : null}
        </>
      }
    />
  );

  const dialogChannel =
    updateChannel && updateListing
      ? (library.channels.find((c) => c.id === updateChannel.id) ?? updateChannel)
      : updateChannel;

  const searchFormBody = (
    <>
      {isRepeaterbook && !search.hasToken ? (
        <CredentialMissingNotice guide={REPEATERBOOK_TOKEN_GUIDE} action="Searching RepeaterBook" />
      ) : null}

      {capabilities.regionSelector ? (
        <div className={pageClasses.filterGrid}>
          <FormField label="Region" className={pageClasses.filterField}>
            <SegmentedControl
              options={REGION_OPTIONS}
              value={search.region}
              onChange={(value) => search.setRegion(value)}
            />
          </FormField>
          {search.region === 'na' ? (
            <FormField label="State ID (FIPS)" className={pageClasses.filterField}>
              <TextInput
                variant="plain"
                placeholder="e.g. 06 for California"
                value={search.stateId}
                onChange={(e) => search.setStateId(e.currentTarget.value)}
              />
            </FormField>
          ) : null}
          {capabilities.countryAutocomplete ? (
            <CountryComboboxField
              label={search.region === 'row' ? 'Country' : 'Country (optional)'}
              value={search.country}
              onChange={search.setCountry}
              placeholder={
                search.region === 'row'
                  ? 'Start typing — e.g. United Kingdom'
                  : 'United States or Canada'
              }
              className={pageClasses.filterFieldWide}
            />
          ) : (
            <FormField
              label={search.region === 'row' ? 'Country' : 'Country (optional)'}
              className={pageClasses.filterFieldWide}
            >
              <TextInput
                variant="plain"
                placeholder={
                  search.region === 'row' ? 'e.g. Switzerland' : 'United States or Canada'
                }
                value={search.country}
                onChange={(e) => search.setCountry(e.currentTarget.value)}
              />
            </FormField>
          )}
        </div>
      ) : null}

      {locationHint ? <p className={pageClasses.attribution}>{locationHint}</p> : null}

      {capabilities.locatorFilter ? (
        <FormField
          label="Locator filter"
          hint="Client-side Maidenhead prefix filter (e.g. JO22) to narrow large country result sets."
          className={pageClasses.filterField}
        >
          <TextInput
            variant="plain"
            placeholder="e.g. JO22"
            value={search.locatorFilter}
            onChange={(e) => search.setLocatorFilter(e.currentTarget.value.toUpperCase())}
          />
        </FormField>
      ) : null}

      <div className={pageClasses.filterGrid}>
        <FormField label="Search" className={pageClasses.filterFieldWide}>
          <TextInput
            variant="plain"
            placeholder={
              capabilities.unifiedQuery
                ? 'Callsign, locator, or town'
                : source === 'irts'
                  ? 'Callsign or location (optional)'
                  : isRepeaterbook
                    ? 'Callsign (optional; % wildcards supported)'
                    : 'e.g. GB3RF'
            }
            value={search.query}
            onChange={(e) => search.setQuery(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void search.search();
            }}
          />
        </FormField>
        {capabilities.bandFilter ? (
          <FormField label="Band filter" className={pageClasses.filterField}>
            <MultiSelect
              placeholder="Any band"
              data={BAND_OPTIONS}
              value={search.bandFilter}
              onChange={search.setBandFilter}
              clearable
              variant="unstyled"
            />
          </FormField>
        ) : null}
        {capabilities.geometryFilter ? (
          <FormField label="Geometry" className={pageClasses.filterField}>
            <SegmentedControl
              options={GEOMETRY_FILTER_OPTIONS}
              value={search.geometryFilter}
              onChange={(value) => search.setGeometryFilter(value)}
            />
          </FormField>
        ) : null}
        {capabilities.modeFilter ? (
          <FormField label="Mode filter" className={pageClasses.filterField}>
            <MultiSelect
              placeholder="Any mode"
              data={UK_MODE_FILTER_OPTIONS}
              value={search.modeFilter}
              onChange={search.setModeFilter}
              clearable
              variant="unstyled"
            />
          </FormField>
        ) : null}
      </div>

      <div className={pageClasses.filterActions}>
        {capabilities.operationalOnly ? (
          <ToggleSwitch
            label="Operational only"
            checked={search.operationalOnly}
            onChange={search.setOperationalOnly}
          />
        ) : null}
        {capabilities.titleCaseNames ? (
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <Checkbox
              checked={search.titleCaseNames}
              onCheckedChange={search.setTitleCaseNames}
              aria-label="Title case names"
            />
            Title case names
          </label>
        ) : null}
        {isBrandmeister ? (
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
            <Checkbox
              checked={importTalkGroups}
              onCheckedChange={setImportTalkGroups}
              aria-label="Import talk groups and RX group list"
            />
            Import talk groups and RX group list
          </label>
        ) : null}
        {capabilities.useMyLocation ? (
          <UseMyLocationButton onLocation={(lat, lon) => void handleUseMyLocation(lat, lon)} />
        ) : null}
        <Button
          leftSection={<IconSearch size={ICON_SIZE_NAV} stroke={ICON_STROKE} />}
          onClick={() => void search.search()}
          loading={search.loading}
          disabled={isRepeaterbook && !search.hasToken}
        >
          Search
        </Button>
      </div>

      {search.error ? (
        <StatusBanner tone="warning">
          {search.error}{' '}
          <Anchor href={sourceMeta.url} target="_blank" rel="noopener noreferrer">
            {sourceMeta.label}
          </Anchor>
        </StatusBanner>
      ) : null}

      {addMessage ? <StatusBanner tone="success">{addMessage}</StatusBanner> : null}
    </>
  );

  const attribution = (
    <p className={pageClasses.attribution}>
      Data from{' '}
      <a href={sourceMeta.url} target="_blank" rel="noopener noreferrer">
        {sourceMeta.label}
      </a>
      {sourceMeta.attributionSuffix}
    </p>
  );

  const updateDialogs = (
    <>
      {dialogChannel && updateListing ? (
        <RepeaterListingUpdateDialog
          channel={dialogChannel}
          listing={updateListing}
          mapOptions={mapOptions}
          opened={updateOpen}
          onClose={() => setUpdateOpen(false)}
          onApplyAndSave={() => undefined}
        />
      ) : null}

      <ModalShell
        open={Boolean(tgLookupProgress)}
        onClose={() => undefined}
        title="Loading BrandMeister talk groups"
        dismissible={false}
      >
        <BrandMeisterTalkGroupLookupProgressBar progress={tgLookupProgress} />
      </ModalShell>
    </>
  );

  if (isUk) {
    const searched = search.fetchedListings.length > 0 && !search.error;
    const bandOptions = [...BAND_OPTIONS];
    for (const band of [
      ...search.bandFilter,
      ...search.fetchedListings.map((l) => l.band.toUpperCase()),
    ]) {
      if (band && !bandOptions.some((o) => o.value === band))
        bandOptions.push({ value: band, label: band.toLowerCase() });
    }
    const resetFilters = () => {
      search.setBandFilter([]);
      search.setModeFilter([]);
      search.setGeometryFilter('all');
      search.setOperationalOnly(false);
    };
    const toggle = (key: string, checked: boolean) =>
      setSelectedKeys((prev) =>
        checked ? [...new Set([...prev, key])] : prev.filter((k) => k !== key),
      );
    const review = (
      <Button size="sm" disabled={adding || search.loading} onClick={() => setReviewing(true)}>
        Review ({selectedRows.length})
      </Button>
    );
    const back = (
      <Button size="sm" variant="secondary" onClick={() => navigate('/library/channels')}>
        Channels
      </Button>
    );
    const options = (
      <div className={classes.options}>
        <label>
          <Checkbox checked={search.titleCaseNames} onCheckedChange={search.setTitleCaseNames} />
          Title case names
        </label>
        {attribution}
      </div>
    );
    const area =
      search.kind === 'locator'
        ? search.submittedQuery.slice(0, 4).toUpperCase()
        : search.submittedQuery;
    const filterSummary = [
      ...search.bandFilter.map(
        (value) => bandOptions.find((option) => option.value === value)?.label,
      ),
      ...search.modeFilter.map(
        (value) => UK_MODE_FILTER_OPTIONS.find((option) => option.value === value)?.label,
      ),
      search.geometryFilter === 'all' ? null : search.geometryFilter,
      search.operationalOnly ? 'Operational' : null,
    ]
      .filter(Boolean)
      .join(' · ');
    const controls = (
      <div className={classes.controls}>
        <form
          className={classes.query}
          onSubmit={(e) => {
            e.preventDefault();
            if (search.loading || adding) return;
            setFiltersExpanded(false);
            setSelectedKeys([]);
            setAddMessage(null);
            void search.search();
          }}
        >
          <TextInput
            aria-label="Callsign, locator, or town"
            placeholder="Callsign, locator, or town"
            value={search.query}
            onChange={(e) => search.setQuery(e.currentTarget.value)}
          />
          <Button type="submit" loading={search.loading} disabled={adding}>
            Search
          </Button>
        </form>
        {isMobile && searched && (
          <button
            type="button"
            className={classes.filterSummary}
            aria-expanded={filtersExpanded}
            onClick={() => setFiltersExpanded(!filtersExpanded)}
          >
            <strong>Filters {filtersExpanded ? '▴' : '▾'}</strong>
            <span>{filterSummary || 'All results'}</span>
          </button>
        )}
        {(!isMobile || !searched || filtersExpanded) && (
          <>
            {' '}
            <div className={classes.settings}>
              <UseMyLocationButton
                label="Use GPS"
                disabled={adding || search.loading}
                onLocation={(lat, lon) => void handleUseMyLocation(lat, lon)}
              />
              <ToggleSwitch
                label="Operational only"
                checked={search.operationalOnly}
                onChange={search.setOperationalOnly}
              />
            </div>
            <div className={classes.pair}>
              <MultiSelect
                aria-label="Band filter"
                placeholder={search.bandFilter.length ? undefined : 'Any band'}
                data={bandOptions}
                value={search.bandFilter}
                onChange={search.setBandFilter}
                clearable
              />
              <MultiSelect
                aria-label="Mode filter"
                placeholder={search.modeFilter.length ? undefined : 'Any mode'}
                data={UK_MODE_FILTER_OPTIONS}
                value={search.modeFilter}
                onChange={search.setModeFilter}
                clearable
              />
            </div>
            <div className={classes.settings}>
              <SegmentedControl
                aria-label="Geometry"
                size="md"
                options={GEOMETRY_FILTER_OPTIONS}
                value={search.geometryFilter}
                onChange={search.setGeometryFilter}
              />
              <Button size="sm" variant="secondary" onClick={resetFilters}>
                Clear filters
              </Button>
            </div>
          </>
        )}
        {!isMobile && (
          <details>
            <summary>Import options and source</summary>
            {options}
          </details>
        )}
        {search.error && <StatusBanner tone="warning">{search.error}</StatusBanner>}
        {addMessage && <div role="status">{addMessage}</div>}
        {searched && !search.loading && (
          <>
            <div className={classes.settings}>
              <strong>
                {search.kind === 'locator' ? `Square ${area}` : area} · {matches.length} of{' '}
                {search.fetchedListings.length}
              </strong>
              <select
                aria-label="Sort results"
                value={order}
                onChange={(e) => setOrder(e.target.value)}
              >
                <option value="callsign">Callsign ↑</option>
                <option value="callsign-desc">Callsign ↓</option>
                <option value="name">Location ↑</option>
                <option value="name-desc">Location ↓</option>
              </select>
            </div>
            <SegmentedControl
              className={classes.scopes}
              aria-label="Library status"
              size="md"
              value={scope}
              onChange={setScope}
              options={[
                { value: 'new', label: `New ${missing.length}` },
                { value: 'existing', label: `In library ${matches.length - missing.length}` },
                { value: 'all', label: `All ${matches.length}` },
              ]}
            />
            <div className={classes.settings}>
              {missing.length > 0 && scope !== 'existing' ? (
                <label>
                  <Checkbox
                    checked={missing.every((r) => selectedKeys.includes(r.key))}
                    indeterminate={
                      missing.some((r) => selectedKeys.includes(r.key)) &&
                      !missing.every((r) => selectedKeys.includes(r.key))
                    }
                    onCheckedChange={(checked) => {
                      const keys = new Set(missing.map((r) => r.key));
                      setSelectedKeys((prev) =>
                        checked
                          ? [...new Set([...prev, ...keys])]
                          : prev.filter((k) => !keys.has(k)),
                      );
                    }}
                  />
                  Select {missing.length} new
                </label>
              ) : (
                <span />
              )}
              {selectedRows.length > 0 && (
                <Button size="sm" variant="secondary" onClick={() => setSelectedKeys([])}>
                  Clear selection
                </Button>
              )}
            </div>
          </>
        )}
      </div>
    );
    const listingRow = (row: (typeof rows)[number], reviewOnly = false) => {
      const { listing: l } = row;
      const id = libraryChannelIdForRow(row);
      const name = displayListingName(l, useTitleCaseNames);
      const identity = (
        <>
          <strong>{l.callsign}</strong> {name}
        </>
      );
      const info = (
        <span className={classes.meta}>
          <ModePillsForRepeaterListing modes={l.modes} size="xs" />
          <span>
            {l.band} · {listingDisplayLocator(l) ?? '—'}
          </span>
          {!isOperationalStatus(l.status) && (
            <strong>{displayListingStatus(l, useTitleCaseNames)}</strong>
          )}
          <span>{formatListingFrequencies(l.rxFrequencyHz, l.txFrequencyHz)}</span>
        </span>
      );
      return (
        <div key={row.key} className={classes.row}>
          {id ? (
            <Link className={classes.identity} to={channelViewPath(id)}>
              <span>
                {identity}
                {info}
              </span>
            </Link>
          ) : (
            <label className={classes.identity}>
              <Checkbox
                aria-label={`Select ${l.callsign} ${l.band}`}
                checked={selectedKeys.includes(row.key)}
                disabled={adding || !available(row)}
                onCheckedChange={(checked) => toggle(row.key, checked)}
              />
              <span>
                {identity}
                {info}
              </span>
            </label>
          )}
          {!reviewOnly &&
            (row.existing ? (
              <Button size="sm" variant="secondary" disabled={adding} onClick={() => openUpdate(l)}>
                Update
              </Button>
            ) : (
              <Button
                size="sm"
                variant="secondary"
                disabled={adding || !available(row)}
                onClick={() => void handleAdd(l)}
              >
                {id ? 'Added' : 'Add'}
              </Button>
            ))}
        </div>
      );
    };
    const resultList = search.loading ? (
      <p role="status">Searching…</p>
    ) : !searched ? (
      <div className={classes.empty}>
        <strong>Find UK repeaters</strong>
        <p>Enter a callsign, town or locator. A full locator searches its four-character square.</p>
        <p>
          Choose individual channels or select all new matches. Existing callsigns can be updated
          separately.
        </p>
        {attribution}
      </div>
    ) : !rows.length ? (
      <div className={classes.empty}>
        {!matches.length
          ? 'No results match these filters.'
          : scope === 'new'
            ? 'All matches are already in your library.'
            : 'No matching callsigns in your library.'}
      </div>
    ) : (
      <div>{rows.map((r) => listingRow(r))}</div>
    );
    const visibleKeys = new Set(rows.map((row) => row.key));
    const hidden = selectedRows.filter((row) => !visibleKeys.has(row.key)).length;
    return (
      <DesignSystemV2Provider>
        <ListMapLayout
          desktopClassName={classes.desktop}
          title="ukrepeater.net"
          sheetLabel="Directory"
          head={
            !isMobile && (
              <div className={classes.heading}>
                {back}
                <h1>ukrepeater.net</h1>
                {selectedRows.length > 0 && review}
              </div>
            )
          }
          listHeadControls={controls}
          controls={isMobile ? options : controls}
          controlsSummary="Import options"
          controlsAction={selectedRows.length ? review : back}
          list={resultList}
          map={
            <CodeplugMap
              channels={mapChannels}
              zones={[]}
              allChannels={mapChannels}
              height="100%"
            />
          }
          mapNote={mapSkippedCount > 0 ? `${mapSkippedCount} without coordinates` : undefined}
        />
        <ModalShell
          open={reviewing}
          onClose={() => setReviewing(false)}
          title="Review new channels"
          dismissible={!adding}
          footer={
            <>
              <Button variant="secondary" disabled={adding} onClick={() => setReviewing(false)}>
                Back
              </Button>
              <Button
                disabled={!selectedRows.length}
                loading={adding}
                onClick={async () => {
                  await handleAddSelected();
                  setReviewing(false);
                }}
              >
                Add selected ({selectedRows.length})
              </Button>
            </>
          }
        >
          {adding && <p role="status">Saving channels…</p>}
          {hidden > 0 && (
            <p>
              {hidden} selected outside the current view. All selected channels are listed here.
            </p>
          )}
          {selectedRows.map((r) => listingRow(r, true))}
        </ModalShell>
        {updateDialogs}
      </DesignSystemV2Provider>
    );
  }

  // Mobile: search form in the controls sheet, results as list | map swipe panes (full-bleed route).
  if (swipeMobile) {
    const resultCount = rows.length;
    return (
      <DesignSystemV2Provider>
        <ListMapLayout
          title={title}
          sheetLabel="Search"
          controlsSnap={controlsSnap}
          onControlsSnapChange={setControlsSnap}
          controlsSummary={
            resultCount > 0
              ? `${resultCount} result${resultCount === 1 ? '' : 's'}${
                  selectedKeys.length > 0 ? ` · ${selectedKeys.length} selected` : ''
                }`
              : `Search ${sourceMeta.label}`
          }
          controlsAction={
            selectedKeys.length > 0 ? (
              <Button size="sm" loading={adding} onClick={() => void handleAddSelected()}>
                Add ({selectedKeys.length})
              </Button>
            ) : (
              <Button
                size="sm"
                leftSection={<IconSearch size={14} stroke={ICON_STROKE} />}
                loading={search.loading}
                disabled={isRepeaterbook && !search.hasToken}
                onClick={() => void search.search()}
              >
                Search
              </Button>
            )
          }
          head={<p className={pageClasses.attribution}>{description}</p>}
          controls={
            <>
              {searchFormBody}
              {attribution}
              <Button variant="secondary" onClick={() => navigate('/library/channels')}>
                Back to library
              </Button>
            </>
          }
          list={
            rows.length > 0 ? (
              resultsTable
            ) : (
              <p className={pageClasses.attribution}>
                {search.loading
                  ? 'Searching…'
                  : 'Results appear here. Open Search below to run a query.'}
              </p>
            )
          }
          map={
            <CodeplugMap
              channels={mapChannels}
              zones={[]}
              allChannels={mapChannels}
              height="100%"
            />
          }
          mapNote={
            mapSkippedCount > 0 ? (
              <p className={pageClasses.attribution}>
                {mapSkippedCount} listing{mapSkippedCount === 1 ? '' : 's'} without coordinates not
                shown on map.
              </p>
            ) : undefined
          }
        />
        {updateDialogs}
      </DesignSystemV2Provider>
    );
  }

  return (
    <DirectoryIngestPage
      crumb="Channels"
      crumbTo="/library/channels"
      title={title}
      subtitle={description}
      footer={
        <Button variant="secondary" onClick={() => navigate('/library/channels')}>
          Back to library
        </Button>
      }
    >
      <Panel title="Search" sub={`Query ${sourceMeta.label} and add matches to your library.`}>
        {searchFormBody}
      </Panel>

      {rows.length > 0 ? (
        <Panel title="Results">
          {mapChannels.length === 0 ? (
            resultsTable
          ) : (
            <ListMapLayout
              title="Results"
              list={resultsTable}
              map={
                <CodeplugMap
                  channels={mapChannels}
                  zones={[]}
                  allChannels={mapChannels}
                  height="100%"
                />
              }
              mapNote={
                mapSkippedCount > 0 ? (
                  <p className={pageClasses.attribution}>
                    {mapSkippedCount} listing{mapSkippedCount === 1 ? '' : 's'} without coordinates
                    not shown on map.
                  </p>
                ) : undefined
              }
            />
          )}
        </Panel>
      ) : null}

      {attribution}

      {updateDialogs}
    </DirectoryIngestPage>
  );
}
