import { useMediaQuery } from '@mantine/hooks';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { MOBILE_MAX_WIDTH_MEDIA_QUERY } from '../../lib/breakpoints.ts';
import { stickyMapHeight } from '../../lib/stickyMapHeight.ts';
import MapSheet from './MapSheet.tsx';
import SegmentedControl from './SegmentedControl.tsx';
import type { MapSheetSnap } from './mapSheetSnap.ts';
import classes from './ListMapLayout.module.css';

/** Height of the controls sheet's slim peek bar (grabber + one line). */
const PEEK_PX = 64;
/** Room left above the controls sheet at `full`: the top bar's toggle stays reachable. */
const FULL_TOP_INSET_PX = 16;

export interface ListMapLayoutProps {
  /** Page header (title, count, actions). Above the split on desktop; top of the controls sheet on mobile. */
  head?: ReactNode;
  /** The list or table. Left pane on desktop, the list swipe pane on mobile. */
  list: ReactNode;
  /** Feedback about the list (e.g. a bulk-edit result). Top of the list pane on desktop and mobile, above `controls`. */
  notices?: ReactNode;
  /**
   * Filters, search, view switches and other page controls that sit above the list. On desktop they
   * render at the top of the list pane; on mobile they move into the bottom controls sheet so the
   * list pane starts at the table.
   */
  controls?: ReactNode;
  /**
   * Controls that must stay visible next to the list on mobile (search, filters): rendered at the
   * top of the list pane, above the list, instead of in the controls sheet. Ignored on desktop,
   * where `controls` already sits above the list.
   */
  listHeadControls?: ReactNode;
  /** The live map. Rendered once and fills its container (`height: 100%`). */
  map: ReactNode;
  /** Small controls tied to the map (e.g. Show my location). Above the map on desktop, in the controls sheet on mobile. */
  mapExtras?: ReactNode;
  /** Note under the map on desktop (legend); at the end of the extras in the controls sheet on mobile. */
  mapNote?: ReactNode;
  /** Short title in the mobile top bar, next to the List | Map toggle. */
  title: ReactNode;
  /** One-line summary in the mobile controls sheet's peek bar (e.g. "128 channels · 3 filters"). */
  controlsSummary?: ReactNode;
  /** Compact action at the right of the peek bar (e.g. a small New button). */
  controlsAction?: ReactNode;
  /** Initial controls sheet snap on mobile. Default `peek`; use `full` for a form to fill in first. */
  initialControlsSnap?: MapSheetSnap;
  /** Controlled controls sheet snap (mobile). Omit to let the layout manage it. */
  controlsSnap?: MapSheetSnap;
  onControlsSnapChange?: (snap: MapSheetSnap) => void;
  /** Accessible name stem for the panes and the controls sheet ("Channels" -> "Channels controls"). */
  sheetLabel?: string;
  /** Class for the desktop root (page padding). */
  desktopClassName?: string;
}

type SwipePane = 'list' | 'map';

/** Which pane a horizontal scroll position of the swipe track is nearest to. */
function paneForScroll(el: HTMLElement): SwipePane {
  const max = el.scrollWidth - el.clientWidth;
  return max > 0 && el.scrollLeft > max / 2 ? 'map' : 'list';
}

/** A small edge grip lets the user swipe back without interfering with map panning. */
function MapGrip({ onBack }: { onBack: () => void }) {
  return (
    <div className={classes.swipeAnchor}>
      <button type="button" className={classes.swipeHandle} onClick={onBack} aria-label="Show list">
        <span aria-hidden="true">‹</span>
      </button>
    </div>
  );
}

function SwipePanes({
  title,
  head,
  list,
  notices,
  controls,
  listHeadControls,
  map,
  mapExtras,
  mapNote,
  controlsSummary,
  controlsAction,
  initialControlsSnap = 'peek',
  controlsSnap,
  onControlsSnapChange,
  sheetLabel,
}: Omit<ListMapLayoutProps, 'desktopClassName'> & { sheetLabel: string }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [pane, setPane] = useState<SwipePane>('list');
  const [ownSnap, setOwnSnap] = useState<MapSheetSnap>(initialControlsSnap);
  const snap = controlsSnap ?? ownSnap;
  const setSnap = useCallback(
    (next: MapSheetSnap) => {
      setOwnSnap(next);
      onControlsSnapChange?.(next);
    },
    [onControlsSnapChange],
  );
  const lock = useRef<{ target: SwipePane; timer: number } | null>(null);
  const hasSheet = Boolean(head || controls || mapExtras || mapNote || controlsSummary);

  const onScroll = useCallback(() => {
    const el = trackRef.current;
    if (!el) return;
    const next = paneForScroll(el);
    if (lock.current) {
      // A programmatic scroll is animating: wait until it arrives rather than flip-flopping.
      if (next !== lock.current.target) return;
      window.clearTimeout(lock.current.timer);
      lock.current = null;
    }
    setPane(next);
  }, []);

  const goTo = useCallback((target: SwipePane) => {
    const el = trackRef.current;
    setPane(target);
    if (!el) return;
    if (lock.current) window.clearTimeout(lock.current.timer);
    lock.current = {
      target,
      timer: window.setTimeout(() => {
        lock.current = null;
      }, 900),
    };
    const left = target === 'map' ? el.scrollWidth - el.clientWidth : 0;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (typeof el.scrollTo === 'function') {
      el.scrollTo({ left, behavior: reduce ? 'auto' : 'smooth' });
    } else {
      el.scrollLeft = left;
    }
  }, []);

  useEffect(
    () => () => {
      if (lock.current) window.clearTimeout(lock.current.timer);
    },
    [],
  );

  // The map can be laid out while off screen; nudge Leaflet to re-measure once it is the active pane.
  useEffect(() => {
    if (pane === 'map') window.dispatchEvent(new Event('resize'));
  }, [pane]);

  const peekPx = hasSheet ? PEEK_PX : 0;

  return (
    <div
      className={classes.mobile}
      style={{ '--controls-peek': `${peekPx}px` } as CSSProperties}
      data-swipe-layout=""
    >
      <div className={classes.topBar}>
        <span className={classes.topTitle}>{title}</span>
        <SegmentedControl
          aria-label="Display"
          size="md"
          value={pane}
          onChange={(v) => goTo(v as SwipePane)}
          options={[
            { value: 'list', label: 'List' },
            { value: 'map', label: 'Map' },
          ]}
        />
      </div>
      <div className={classes.swipeArea}>
        <div
          ref={trackRef}
          className={classes.swipeTrack}
          onScroll={onScroll}
          data-pane={pane}
          aria-label={sheetLabel}
        >
          {pane === 'map' ? <MapGrip onBack={() => goTo('list')} /> : null}
          <section
            inert={pane !== 'list'}
            className={classes.swipeListPane}
            aria-label={`${sheetLabel} list`}
          >
            <div className={classes.sheetBody}>
              {notices}
              {listHeadControls}
              {list}
            </div>
          </section>
          <section
            inert={pane !== 'map'}
            className={classes.swipeMapPane}
            aria-label={`${sheetLabel} map`}
          >
            <div className={`${classes.fullMap} ${classes.swipeMapFill}`}>{map}</div>
          </section>
        </div>
        {hasSheet ? (
          <MapSheet
            snap={snap}
            onSnapChange={setSnap}
            label={`${sheetLabel} controls`}
            peekPx={PEEK_PX}
            fullTopInsetPx={FULL_TOP_INSET_PX}
            compact
            backdrop
            toggleOnTap
            header={
              <div className={classes.peekBar}>
                <button
                  type="button"
                  className={classes.peekSummary}
                  aria-label={typeof controlsSummary === 'string' ? controlsSummary : undefined}
                  aria-expanded={snap !== 'peek'}
                  onClick={() => setSnap(snap === 'peek' ? 'half' : 'peek')}
                >
                  {controlsSummary ?? title}
                </button>
                {controlsAction ? <div className={classes.peekAction}>{controlsAction}</div> : null}
              </div>
            }
          >
            <div className={classes.sheetBody}>
              {head}
              {mapExtras || mapNote ? (
                <div className={classes.extras}>
                  {mapExtras}
                  {mapNote}
                </div>
              ) : null}
              {controls}
            </div>
          </MapSheet>
        ) : null}
      </div>
    </div>
  );
}

/**
 * List + map composition for library list pages (#1498). Desktop: the controls and list scroll
 * with the page and the map is sticky, filling the viewport height. Mobile: list and map are two
 * swipeable panes, with the page header and controls in a bottom {@link MapSheet}. The mobile
 * layout fills the viewport, so the route must be full-bleed on mobile (see `fullBleedRoutes.ts`).
 */
export default function ListMapLayout({
  head,
  list,
  notices,
  controls,
  listHeadControls,
  map,
  mapExtras,
  mapNote,
  title,
  controlsSummary,
  controlsAction,
  initialControlsSnap,
  controlsSnap,
  onControlsSnapChange,
  sheetLabel = 'Results',
  desktopClassName,
}: ListMapLayoutProps) {
  const isMobile = useMediaQuery(MOBILE_MAX_WIDTH_MEDIA_QUERY, false, {
    getInitialValueInEffect: false,
  });
  const [display, setDisplay] = useState<'list' | 'split' | 'map'>('split');
  const [mapWidth, setMapWidth] = useState(36);
  const paneRef = useRef<HTMLDivElement>(null);
  const [mapHeight, setMapHeight] = useState<number | null>(null);

  // Desktop: fit the sticky map to the first screen below the app chrome.
  useLayoutEffect(() => {
    const pane = paneRef.current;
    if (isMobile || !pane) return;
    const measure = () => {
      const top = pane.getBoundingClientRect().top + window.scrollY;
      setMapHeight(stickyMapHeight(window.innerHeight, top));
    };
    measure();
    window.addEventListener('resize', measure);
    const ro = new ResizeObserver(measure);
    ro.observe(document.body);
    return () => {
      window.removeEventListener('resize', measure);
      ro.disconnect();
    };
  }, [isMobile, display]);

  if (!isMobile) {
    return (
      <div className={[classes.desktop, desktopClassName].filter(Boolean).join(' ')}>
        <div className={classes.desktopBar}>
          <div className={classes.desktopHead}>{head}</div>
          <SegmentedControl
            aria-label="Display"
            value={display}
            size="md"
            onChange={setDisplay}
            options={[
              { value: 'list', label: 'List' },
              { value: 'split', label: 'Split' },
              { value: 'map', label: 'Map' },
            ]}
          />
        </div>
        <div
          className={classes.split}
          data-display={display}
          style={{ '--map-width': mapWidth + '%' } as CSSProperties}
        >
          <div className={classes.listPane}>
            {notices}
            {controls}
            {display === 'list' && mapExtras && <div className={classes.extras}>{mapExtras}</div>}
            <div hidden={display === 'map'}>{list}</div>
          </div>
          <div ref={paneRef} className={classes.mapPane} hidden={display === 'list'}>
            <div
              className={classes.stickyMap}
              style={mapHeight != null ? { height: mapHeight } : undefined}
            >
              {display !== 'list' && (display === 'split' || mapExtras) ? (
                <div className={classes.extras}>
                  {mapExtras}
                  {display === 'split' && (
                    <label className={classes.width}>
                      Map width
                      <input
                        type="range"
                        min="28"
                        max="65"
                        value={mapWidth}
                        onChange={(e) => setMapWidth(e.currentTarget.valueAsNumber)}
                      />
                    </label>
                  )}
                </div>
              ) : null}
              <div className={classes.mapFrame}>{map}</div>
              {mapNote ? <div className={classes.note}>{mapNote}</div> : null}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <SwipePanes
      title={title}
      head={head}
      list={list}
      notices={notices}
      controls={controls}
      listHeadControls={listHeadControls}
      map={map}
      mapExtras={mapExtras}
      mapNote={mapNote}
      controlsSummary={controlsSummary}
      controlsAction={controlsAction}
      initialControlsSnap={initialControlsSnap}
      controlsSnap={controlsSnap}
      onControlsSnapChange={onControlsSnapChange}
      sheetLabel={sheetLabel}
    />
  );
}
