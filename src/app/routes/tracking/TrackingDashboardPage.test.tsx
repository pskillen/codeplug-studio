import {
  loadTrackingDashboardPrefs,
  saveTrackingDashboardPrefs,
} from '@integrations/listPrefs/index.ts';
import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TrackingDashboardPage from './TrackingDashboardPage.tsx';

const store = vi.hoisted(() => ({
  library: vi.fn(),
  settings: vi.fn(),
  request: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock('../../state/useProjects.ts', () => ({ useProjects: () => ({ activeProjectId: 'demo' }) }));
vi.mock('../../state/useLibrary.ts', () => ({ useLibrary: store.library }));
vi.mock('../../state/useTrackingSettings.ts', () => ({ useTrackingSettings: store.settings }));
vi.mock('@app/hooks/useSatelliteKepsRefresh.ts', () => ({
  useSatelliteKepsRefresh: () => ({ refresh: store.refresh }),
}));
vi.mock('./usePassesForSatellite.ts', () => ({
  PASS_PREDICTION_DEBOUNCE_MS: 0,
  requestSatellitePasses: store.request,
}));
vi.mock('../../components/SatelliteTrackMap/SatelliteTrackMap.tsx', () => ({
  default: ({ selectedPass }: { selectedPass?: { satelliteName: string } }) => (
    <div>Map focus {selectedPass?.satelliteName}</div>
  ),
}));
vi.mock('../../components/SatelliteGlobe/SatelliteGlobe.tsx', () => ({
  default: ({
    highlightedSatelliteIds,
    onSelectSatellite,
  }: {
    highlightedSatelliteIds: Set<string>;
    onSelectSatellite: (id: string) => void;
  }) => (
    <>
      <div>Globe focus {[...highlightedSatelliteIds]}</div>
      <button onClick={() => onSelectSatellite('one')}>Pick First</button>
    </>
  ),
}));

const observer = { settings: { location: { lat: 51.5, lon: -0.1 }, maidenheadLocator: 'IO91WM' } };
const sat = {
  id: 'one',
  name: 'First',
  enabled: false,
  tracked: true,
  noradId: 25544,
  tleLine1: '1 25544U 98067A   26001.00000000  .00000000  00000-0  00000-0 0  9999',
  tleLine2: '2 25544  51.6400   0.0000 0000000   0.0000   0.0000 15.50000000000000',
  transmitters: [
    {
      id: 'pair',
      label: 'Repeater',
      uplinkHz: 145800000,
      downlinkHz: 437800000,
      includeInWrite: false,
    },
  ],
};
const second = { ...sat, id: 'two', name: 'Second', noradId: 25545, tleLine1: 'second' };
const ui = (path = '/tracking') => (
  <MemoryRouter initialEntries={[path]}>
    <MantineProvider>
      <TrackingDashboardPage />
    </MantineProvider>
  </MemoryRouter>
);
const summary = () => within(screen.getByRole('region', { name: 'Pass summary' }));
function pass(minutes: number) {
  const iso = (offset: number) => new Date(Date.now() + (minutes + offset) * 60000).toISOString();
  return {
    aosAt: iso(0),
    losAt: iso(8),
    maxElevationAt: iso(4),
    maxElevationDeg: 40,
    durationSec: 480,
  };
}

describe('Satellite Tracking', () => {
  beforeEach(() => {
    const prefs = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => prefs.get(key) ?? null,
      setItem: (key: string, value: string) => prefs.set(key, value),
    });
    store.settings.mockReturnValue(observer);
    store.library.mockReturnValue({
      library: {
        satellites: [
          { ...sat, epoch: new Date().toISOString() },
          { ...second, epoch: new Date(Date.now() - 18 * 86400000).toISOString() },
        ],
      },
    });
    store.request.mockImplementation(async (line: string) => [pass(line === 'second' ? 30 : -1)]);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });
  it('leads with a live tracked pass regardless of radio settings, then keeps focus across views and a new orbit', async () => {
    const page = render(ui());
    await screen.findByText('Above horizon');
    expect(summary().getByText(/Azimuth/)).toBeTruthy();
    expect(summary().getByText(/Live Doppler/)).toBeTruthy();
    expect(screen.getByText('Map focus First')).toBeTruthy();
    expect(screen.getByText(/Stale or unknown orbits/).closest('details')).not.toHaveAttribute(
      'open',
    );
    fireEvent.click(screen.getByText(/Stale or unknown orbits/));
    fireEvent.click(screen.getByRole('button', { name: /Second/ }));
    expect(summary().getByText(/Orbit 18 days old/)).toBeTruthy();
    expect(summary().getByText('Manage').closest('details')).not.toHaveAttribute('open');
    fireEvent.click(summary().getByText('Manage'));
    expect(summary().getByText('Stop tracking')).toBeVisible();
    expect(summary().getByText('Manage in library')).toHaveAttribute(
      'href',
      '/library/satellite-keps?scope=track&focus=two',
    );
    expect(summary().getByText('Details & history')).toHaveAttribute(
      'href',
      '/tracking/satellites/two',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Globe' }));
    await screen.findByText('Globe focus two');
    fireEvent.click(screen.getByRole('button', { name: 'Update Keps' }));
    expect(store.refresh).toHaveBeenCalledOnce();
    store.library.mockReturnValue({
      library: {
        satellites: [sat, { ...second, tleLine1: 'new', epoch: new Date().toISOString() }],
      },
    });
    store.request.mockImplementation(async (line: string) => [pass(line === 'new' ? 32 : 1)]);
    page.rerender(ui());
    await waitFor(() => expect(summary().queryByText(/Orbit 18 days old/)).toBeNull());
    expect(summary().getByText('Second')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Full table' }));
    expect(screen.getByText('Max elevation')).toBeTruthy();
    page.unmount();
    render(ui('/tracking?satellite=two&rise=' + encodeURIComponent(pass(32).aosAt)));
    await screen.findByText('Globe focus two');
  });
  it('separates absent observer, empty Track selection and empty prediction window', async () => {
    store.settings.mockReturnValue({ settings: null });
    const page = render(ui());
    expect(screen.getByText(/Set your observer/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Manage spacecraft' })).toHaveAttribute(
      'href',
      '/library/satellite-keps?scope=track',
    );
    store.settings.mockReturnValue(observer);
    store.library.mockReturnValue({
      library: { satellites: [{ ...sat, enabled: true, tracked: false }] },
    });
    page.rerender(ui());
    expect(screen.getByText(/No tracked satellites/)).toBeTruthy();
    store.library.mockReturnValue({ library: { satellites: [sat] } });
    store.request.mockResolvedValue([]);
    page.rerender(ui());
    await waitFor(() => expect(store.request).toHaveBeenCalledOnce());
    expect(screen.getByText(/No passes in the next/)).toBeTruthy();
  });
  it('keeps globe focus temporary and clears only spacecraft filters', async () => {
    const prefs = {
      windowHours: 24,
      minElevation: '50',
      onlyWithFrequencies: false,
      selectedSatelliteIds: ['one', 'removed'],
    };
    saveTrackingDashboardPrefs('demo', prefs);
    render(ui());
    await screen.findByText('1 spacecraft selected');
    fireEvent.click(screen.getByRole('button', { name: 'Globe' }));
    fireEvent.click(await screen.findByText('Pick First'));
    expect(screen.getByText('First only')).toBeTruthy();
    expect(loadTrackingDashboardPrefs('demo')).toEqual(prefs);
    fireEvent.click(screen.getByText('Back to selection'));
    expect(screen.getByText('1 spacecraft selected')).toBeTruthy();
    fireEvent.click(screen.getByText('Pick First'));
    fireEvent.click(screen.getByText(/Show all spacecraft/));
    expect(loadTrackingDashboardPrefs('demo')).toEqual({ ...prefs, selectedSatelliteIds: [] });
    await screen.findByText('No passes match these filters.');
  });
  it('ignores orphaned IDs and collapses unknown orbits until selected', async () => {
    saveTrackingDashboardPrefs('demo', { selectedSatelliteIds: ['removed'] });
    store.library.mockReturnValue({ library: { satellites: [sat] } });
    render(ui());
    await screen.findByText(/Only stale or undated orbits/);
    expect(screen.queryByRole('region', { name: 'Pass summary' })).toBeNull();
    fireEvent.click(screen.getByText(/Stale or unknown orbits/));
    fireEvent.click(screen.getByRole('button', { name: /First/ }));
    expect(summary().getByText(/Unknown orbit age/)).toBeTruthy();
  });
  it('offers a reset when only the frequency filter hides a prediction', async () => {
    store.library.mockReturnValue({ library: { satellites: [{ ...sat, transmitters: [] }] } });
    render(ui());
    fireEvent.click(await screen.findByRole('button', { name: 'Clear filters' }));
    fireEvent.click(screen.getByText(/Stale or unknown orbits/));
    fireEvent.click(screen.getByRole('button', { name: /First/ }));
    expect(summary().getByText('No frequencies saved')).toBeTruthy();
  });
});
