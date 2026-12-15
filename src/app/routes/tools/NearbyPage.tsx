import { useMediaQuery } from '@mantine/hooks';
import { IconCurrentLocation } from '@tabler/icons-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { bandFromFrequencyMhz } from '@core/domain/bandCatalog.ts';
import {
  formatBearingLabel,
  formatCoordParam,
  formatDistanceInUnit,
  parseLatLon,
  rankByDistance,
  unitToMetres,
  type DistanceUnit,
} from '@core/domain/fieldGeo.ts';
import type { ChannelMode } from '@core/models/libraryTypes.ts';
import { repeaterListingToChannel } from '@integrations/repeaters/index.ts';
import FieldMap, {
  type FieldMapMarker,
  type FieldMapPin,
} from '../../components/FieldTools/FieldMap.tsx';
import MapToolLayout from '../../components/FieldTools/MapToolLayout.tsx';
import PlaceInput from '../../components/FieldTools/PlaceInput.tsx';
import { Button, Checkbox, Pill } from '../../components/v2/index.ts';
import { useDistanceUnit } from '../../hooks/useDistanceUnit.ts';
import { useGeolocation } from '../../hooks/useGeolocation.ts';
import { useMeshtasticNodesNear } from '../../hooks/useMeshtasticNodesNear.ts';
import { useNearbyQuery } from '../../hooks/useNearbyQuery.ts';
import { useUkRepeatersNear } from '../../hooks/useUkRepeatersNear.ts';
import { MOBILE_MAX_WIDTH_MEDIA_QUERY } from '../../lib/breakpoints.ts';
import { getModeDefinition, type ChannelMode as DisplayMode } from '../../lib/channelModes.ts';
import {
  NEARBY_BAND_CHOICES,
  NEARBY_MODE_CHOICES,
  applyNearbyFilters,
  buildNearbyItems,
  nearbyMarkerMode,
  nearbySourcesSummary,
  type NearbyItem,
} from '../../lib/nearbyRepeaters.ts';
import { placeFromCoords, type Place } from '../../lib/resolvePlace.ts';
import { hzToMhzString } from '../../lib/units.ts';
import { persistence } from '../../state/persistence.ts';
import { useLibrary } from '../../state/useLibrary.ts';
import { useProjects } from '../../state/useProjects.ts';
import { DSV2_TOKENS } from '../../theme-v2.ts';
import Chip from './Chip.tsx';
import classes from './FieldTools.module.css';

const RADIUS_CHOICES = [10, 25, 50, 100] as const;
const PIN_COLOUR = '#4f8cff';
const MAX_ROWS = 60;

function radiusKmToChoice(km: number, unit: DistanceUnit): number {
  return unit === 'mi' ? Math.round(km / 1.609344) : Math.round(km);
}

/** Text colour on a mode fill: light on the dark fills, dark elsewhere. */
function modeTextColour(mode: DisplayMode): string {
  const light = mode === 'dstar' || mode === 'dmr' || mode === 'tetra';
  return light ? DSV2_TOKENS.colors.pillTextLight : DSV2_TOKENS.colors.pillTextDark;
}

function modePill(mode: ChannelMode) {
  const def = getModeDefinition(mode);
  return (
    <Pill key={mode} tone="semantic" color={def.color} textColor={modeTextColour(mode)}>
      {def.label}
    </Pill>
  );
}

function bandPill(item: NearbyItem) {
  const band = item.rxFrequencyHz != null ? bandFromFrequencyMhz(item.rxFrequencyHz / 1e6) : null;
  return band?.id;
}

/** Nearby repeaters: pick a point, set radius / source / filters, see a nearest-first list. */
export default function NearbyPage() {
  const [params, setParams] = useSearchParams();
  const isMobile = useMediaQuery(MOBILE_MAX_WIDTH_MEDIA_QUERY, false, {
    getInitialValueInEffect: false,
  });
  const { activeProjectId, activeProject } = useProjects();
  const { library } = useLibrary();
  const { requestLocation, loading: gpsLoading, error: gpsError } = useGeolocation();
  const [unit, setUnit] = useDistanceUnit();
  const [newOnly, setNewOnly] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const [addMessage, setAddMessage] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const rowRefs = useRef(new Map<string, HTMLElement>());

  const hasProject = activeProjectId != null;
  const channels = hasProject ? library.channels : [];

  const point = parseLatLon(params.get('lat'), params.get('lon'));
  const pointLabel = params.get('pl') || undefined;
  const {
    radiusKm,
    sources,
    bands,
    modes,
    operationalOnly,
    setRadiusKm,
    toggleSource,
    toggleBand,
    toggleMode,
    setOperationalOnly,
  } = useNearbyQuery();

  const patch = useCallback(
    (changes: Record<string, string | null>) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(changes)) {
            if (v == null || v === '') next.delete(k);
            else next.set(k, v);
          }
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  const setPoint = useCallback(
    (p: Place) => {
      patch({ lat: formatCoordParam(p.lat), lon: formatCoordParam(p.lon), pl: p.label });
      setSelectedKey(null);
      setPicked([]);
    },
    [patch],
  );

  const locateMe = useCallback(async () => {
    const r = await requestLocation();
    if (r) setPoint(placeFromCoords(r.lat, r.lon, 'gps', 'My location'));
  }, [requestLocation, setPoint]);

  // Start at the user's position unless the URL already carries a point.
  useEffect(() => {
    if (point) return;
    void requestLocation().then((r) => {
      if (r) setPoint(placeFromCoords(r.lat, r.lon, 'gps', 'My location'));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const radiusM = radiusKm * 1000;
  const uk = useUkRepeatersNear(point, radiusM, sources.includes('ukrepeater'));
  const mesh = useMeshtasticNodesNear(point, radiusM, sources.includes('meshtastic'));
  const loading = uk.loading || mesh.loading;

  const canFilterNew = hasProject && sources.includes('ukrepeater');
  const onlyNew = canFilterNew && newOnly;
  const ranked = useMemo(() => {
    if (!point) return [];
    const items = applyNearbyFilters(
      buildNearbyItems({
        listings: uk.listings,
        channels,
        sources,
        meshtasticNodes: mesh.nodes,
      }),
      { bands, modes, operationalOnly },
    );
    const visible = onlyNew
      ? items.filter((item) => item.listing && !item.inLibrary && !added.has(item.key))
      : items;
    return rankByDistance(visible, point, (i) => i.location, radiusM);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    onlyNew,
    added,
    point?.lat,
    point?.lon,
    uk.listings,
    mesh.nodes,
    channels,
    sources,
    bands,
    modes,
    operationalOnly,
    radiusM,
  ]);

  const shown = ranked.slice(0, MAX_ROWS);
  const radiusLabel = `${radiusKmToChoice(radiusKm, unit)} ${unit}`;

  const pins: FieldMapPin[] = point
    ? [
        {
          id: 'point',
          lat: point.lat,
          lon: point.lon,
          label: '',
          colour: PIN_COLOUR,
          draggable: true,
        },
      ]
    : [];
  const markers: FieldMapMarker[] = shown.map((r, i) => {
    const mode = nearbyMarkerMode(r.item);
    return {
      id: r.item.key,
      lat: r.item.location.lat,
      lon: r.item.location.lon,
      label: String(i + 1),
      colour: getModeDefinition(mode).color,
      textColour: modeTextColour(mode),
      selected: r.item.key === selectedKey,
    };
  });

  const selectKey = (key: string, scroll: boolean) => {
    setSelectedKey(key);
    if (scroll) rowRefs.current.get(key)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };

  const addItems = async (items: NearbyItem[]) => {
    if (!activeProjectId) return;
    setAdding(true);
    setAddMessage(null);
    let ok = 0;
    const done = new Set<string>();
    try {
      for (const item of items) {
        if (!item.listing || item.inLibrary || added.has(item.key)) continue;
        const channel = repeaterListingToChannel(item.listing, activeProjectId, {
          titleCaseText: true,
        });
        const result = await persistence.putChannel(channel, null);
        if (result.ok) {
          ok++;
          done.add(item.key);
        }
      }
      setPicked((prev) => prev.filter((key) => !done.has(key)));
      setAdded((prev) => new Set([...prev, ...done]));
      setAddMessage(
        ok > 0 ? `Added ${ok} channel${ok === 1 ? '' : 's'} to your library.` : 'Nothing to add.',
      );
    } finally {
      setAdding(false);
    }
  };

  // Display-only rows (e.g. Meshtastic) have no `listing`, so they are never addable.
  const addable = shown.filter(
    (r) => r.item.listing && !r.item.inLibrary && !added.has(r.item.key),
  );

  const selected = addable.filter(({ item }) => picked.includes(item.key));
  const placeInput = (
    <PlaceInput
      label="Search point"
      placeholder="Address, postcode, locator or callsign"
      place={point ? placeFromCoords(point.lat, point.lon, 'map', pointLabel) : null}
      onPlace={(p) => p && setPoint(p)}
      channels={channels}
      allowGps
    />
  );

  const filters = (
    <div className={classes.card}>
      <div className={classes.chipRow}>
        <span className={classes.chipLabel}>Radius</span>
        <div className={classes.chips} role="group" aria-label="Radius">
          {RADIUS_CHOICES.map((n) => {
            const km = unitToMetres(n, unit) / 1000;
            return (
              <Chip key={n} active={Math.abs(radiusKm - km) < 0.5} onClick={() => setRadiusKm(km)}>
                {n} {unit}
              </Chip>
            );
          })}
        </div>
      </div>
      <div className={classes.chipRow}>
        <span className={classes.chipLabel}>Unit</span>
        <div className={classes.chips} role="group" aria-label="Distance unit">
          {(['mi', 'km'] as const).map((u) => (
            <Chip key={u} active={u === unit} onClick={() => setUnit(u)}>
              {u}
            </Chip>
          ))}
        </div>
      </div>
      <div className={classes.chipRow}>
        <span className={classes.chipLabel}>Source</span>
        <div className={classes.chips} role="group" aria-label="Source">
          <Chip active={sources.includes('ukrepeater')} onClick={() => toggleSource('ukrepeater')}>
            ukrepeater.net
          </Chip>
          <Chip
            active={sources.includes('library')}
            disabled={!hasProject}
            title={hasProject ? undefined : 'Open a project to search its library'}
            onClick={() => toggleSource('library')}
          >
            My library
          </Chip>
          <Chip active={sources.includes('meshtastic')} onClick={() => toggleSource('meshtastic')}>
            Meshtastic
          </Chip>
        </div>
      </div>
      <div className={classes.chipRow}>
        <span className={classes.chipLabel}>Band</span>
        <div className={classes.chips} role="group" aria-label="Band">
          {NEARBY_BAND_CHOICES.map((b) => (
            <Chip key={b.id} active={bands.includes(b.id)} onClick={() => toggleBand(b.id)}>
              {b.label}
            </Chip>
          ))}
        </div>
      </div>
      <div className={classes.chipRow}>
        <span className={classes.chipLabel}>Mode</span>
        <div className={classes.chips} role="group" aria-label="Mode">
          {NEARBY_MODE_CHOICES.map((m) => (
            <Chip key={m.id} active={modes.includes(m.id)} onClick={() => toggleMode(m.id)}>
              {m.label}
            </Chip>
          ))}
        </div>
      </div>
      <div className={classes.chipRow}>
        <span className={classes.chipLabel}>Status</span>
        <div className={classes.chips} role="group" aria-label="Status">
          {canFilterNew && (
            <Chip active={newOnly} onClick={() => setNewOnly(!newOnly)}>
              New only
            </Chip>
          )}
          <Chip active={operationalOnly} onClick={() => setOperationalOnly(!operationalOnly)}>
            Operational
          </Chip>
        </div>
      </div>
    </div>
  );

  const filterCount = bands.length + modes.length + Number(operationalOnly) + Number(onlyNew);
  const summary = (
    <div className={classes.summary}>
      <span className={classes.summaryTitle}>
        {!point
          ? gpsLoading
            ? 'Finding you…'
            : 'Pick a point'
          : loading
            ? 'Searching…'
            : `${ranked.length} repeater${ranked.length === 1 ? '' : 's'} within ${radiusLabel}`}
      </span>
      <span className={classes.status}>nearest first</span>
    </div>
  );

  const bulkAdd =
    hasProject && addable.length > 0 ? (
      <div className={classes.bulk}>
        <label>
          <Checkbox
            checked={selected.length === addable.length}
            indeterminate={!!selected.length && selected.length < addable.length}
            disabled={adding}
            onCheckedChange={(checked) => setPicked(checked ? addable.map((r) => r.item.key) : [])}
          />
          Select all ({addable.length})
        </label>
        <Button
          variant={selected.length ? 'primary' : 'secondary'}
          disabled={!!picked.length && !selected.length}
          size="sm"
          loading={adding}
          title={`Add to ${activeProject?.name ?? 'project'}`}
          onClick={() => void addItems((selected.length ? selected : addable).map((r) => r.item))}
        >
          {picked.length ? `Add selected (${selected.length})` : `Add all (${addable.length})`}
        </Button>
      </div>
    ) : null;

  const list = (
    <>
      {gpsError && !point ? (
        <div className={classes.error} role="alert">
          {gpsError}. Search for a place above instead, or tap the map.
        </div>
      ) : null}
      {uk.error ? (
        <div className={classes.error} role="alert">
          {uk.error}
        </div>
      ) : null}
      {mesh.error ? (
        <div className={classes.error} role="alert">
          {mesh.error}
        </div>
      ) : null}
      {mesh.radiusCapped ? (
        <div className={classes.status}>Meshtastic nodes are only searched within 100 km.</div>
      ) : null}
      {mesh.truncated ? (
        <div className={classes.status}>Meshflow returned only the nearest 500 nodes.</div>
      ) : null}
      {addMessage ? <div className={classes.status}>{addMessage}</div> : null}
      {point && !loading && shown.length === 0 ? (
        <div className={classes.empty}>
          No repeaters within {radiusLabel}. Try a larger radius or fewer filters.
        </div>
      ) : null}
      <div className={classes.list} role="list">
        {shown.map((r, i) => {
          const item = r.item;
          const selected = item.key === selectedKey;
          const isIn = item.inLibrary || added.has(item.key);
          return (
            <div
              key={item.key}
              role="listitem"
              ref={(el) => {
                if (el) rowRefs.current.set(item.key, el);
                else rowRefs.current.delete(item.key);
              }}
              tabIndex={0}
              aria-current={selected || undefined}
              className={[classes.row, selected ? classes.rowSelected : '']
                .filter(Boolean)
                .join(' ')}
              onClick={() => selectKey(item.key, false)}
              onKeyDown={(e) => {
                if (e.currentTarget !== e.target) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  selectKey(item.key, false);
                }
              }}
            >
              {hasProject && item.listing && !isIn ? (
                <Checkbox
                  aria-label={`Select ${item.callsign} ${item.name}`}
                  disabled={adding}
                  checked={picked.includes(item.key)}
                  onClick={(e) => e.stopPropagation()}
                  onCheckedChange={(checked) =>
                    setPicked((prev) =>
                      checked ? [...prev, item.key] : prev.filter((key) => key !== item.key),
                    )
                  }
                />
              ) : (
                <span className={classes.rank}>{i + 1}</span>
              )}
              <span className={classes.rowMain}>
                <span className={classes.rowTitle}>
                  {item.callsign && <strong>{item.callsign}</strong>}
                  {item.callsign === item.name ? null : item.name}
                </span>
                <span className={classes.rowMeta}>
                  {bandPill(item)}
                  {item.modes.map(modePill)}
                  {item.rxFrequencyHz != null ? (
                    <span className={classes.mono}>{hzToMhzString(item.rxFrequencyHz)}</span>
                  ) : null}
                  {item.detail ? <span>{item.detail}</span> : null}
                  {isIn ? <span className={classes.inLibrary}>✓ In library</span> : null}
                </span>
              </span>
              <span className={classes.rowDistance}>
                <strong>{formatDistanceInUnit(r.distanceM, unit)}</strong>
                <span>{formatBearingLabel(r.bearingDeg)}</span>
              </span>
              {hasProject && item.listing && !isIn ? (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={adding}
                  onClick={(e) => {
                    e.stopPropagation();
                    void addItems([item]);
                  }}
                >
                  + Add
                </Button>
              ) : (
                <span />
              )}
            </div>
          );
        })}
      </div>
      {ranked.length > shown.length ? (
        <div className={classes.status}>
          Showing the nearest {shown.length} of {ranked.length}. Narrow the radius or filters to see
          the rest.
        </div>
      ) : null}
    </>
  );

  return (
    <MapToolLayout
      title="Nearby repeaters"
      description="Filters are saved on this device. Pick a point to see the closest matches."
      mapHint="Click the map or drag the pin to move the point"
      mapOverlay={placeInput}
      desktopLead={
        <>
          {placeInput}
          <div>
            <Button
              variant="primary"
              size="sm"
              loading={gpsLoading}
              leftSection={<IconCurrentLocation size={16} stroke={1.75} />}
              onClick={() => void locateMe()}
            >
              Use my location
            </Button>
          </div>
        </>
      }
      showViewToggle
      sheetHeader={summary}
      sheetLabel="Nearby repeaters"
      initialSnap="half"
      map={
        <FieldMap
          pins={pins}
          markers={markers}
          ring={point ? { lat: point.lat, lon: point.lon, radiusM } : null}
          onMapClick={(lat, lon) => setPoint(placeFromCoords(lat, lon, 'map'))}
          onPinDrag={(_id, lat, lon) => setPoint(placeFromCoords(lat, lon, 'map'))}
          onMarkerClick={(key) => selectKey(key, true)}
          fitKey={point ? `${point.lat},${point.lon},${radiusKm}` : 'none'}
          fitInsetBottomPx={isMobile ? 300 : 0}
        />
      }
    >
      <div>
        <Chip active={filtersOpen} onClick={() => setFiltersOpen(!filtersOpen)}>
          {`${radiusLabel} · ${nearbySourcesSummary(sources, hasProject)} · Filters${filterCount ? ` (${filterCount})` : ''} ${filtersOpen ? '▴' : '▾'}`}
        </Chip>
      </div>
      {filtersOpen ? filters : null}
      {!isMobile ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {summary}
          {bulkAdd}
        </div>
      ) : (
        bulkAdd
      )}
      {list}
    </MapToolLayout>
  );
}
