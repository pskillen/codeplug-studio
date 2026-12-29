import { render, screen, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { Satellite } from '@core/models/satellite.ts';
import { emptyLibrary } from '@core/domain/factories.ts';
import SatelliteDetailPage from './SatelliteDetailPage.tsx';

const SATELLITE: Satellite = {
  id: 'sat-1',
  projectId: 'proj-1',
  revision: 1,
  updatedAt: '2026-01-01T00:00:00.000Z',
  name: 'ISS',
  noradId: 25544,
  enabled: true,
  source: 'celestrak',
  tleLine1: '1 25544U 98067A   26001.00000000  .00000000  00000-0  00000-0 0  9999',
  tleLine2: '2 25544  51.6400   0.0000 0000000   0.0000   0.0000 15.50000000000000',
  epoch: '2026-01-01T00:00:00.000Z',
  classification: 'U',
  inclinationDeg: 51.64,
  raanDeg: 100.1234,
  eccentricity: 0.0001234,
  argPerigeeDeg: 80.5,
  meanAnomalyDeg: 120.25,
  meanMotionRevPerDay: 15.5,
  bstar: 0.0002,
  elementSetNumber: 999,
  revolutionNumber: 12345,
  transmitters: [
    {
      id: 'transmitter-1',
      label: 'Transmitter',
      mode: null,
      uplinkHz: 145_800_000,
      downlinkHz: 437_800_000,
      uplinkToneHz: 67.0,
      downlinkToneHz: null,
      source: 'manual',
      satnogsUuid: null,
      satnogsAlive: null,
      satnogsStatus: null,
      satnogsSyncedAt: null,
      dismissed: false,
      includeInWrite: true,
    },
  ],
};

// The globe is lazy-loaded and creates a WebGL context. jsdom has none, and under load the chunk
// resolved after the test finished, throwing an unhandled error that failed the whole run.
vi.mock('../../components/SatelliteGlobe/SatelliteGlobe.tsx', () => ({
  default: () => <div data-testid="satellite-globe" />,
}));

vi.mock('../../state/useProjects.ts', () => ({
  useProjects: () => ({ activeProjectId: 'proj-1' }),
}));
const mockUseLibrary = vi.fn();
vi.mock('../../state/useLibrary.ts', () => ({
  useLibrary: () => mockUseLibrary(),
}));

const mockUsePassesForSatellite = vi.fn();
vi.mock('./usePassesForSatellite.ts', () => ({
  usePassesForSatellite: (...args: unknown[]) => mockUsePassesForSatellite(...args),
}));

const mockUseTrackingSettings = vi.fn();
vi.mock('../../state/useTrackingSettings.ts', () => ({
  useTrackingSettings: () => mockUseTrackingSettings(),
}));

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <MantineProvider>
        <Routes>
          <Route path="/tracking/satellites/:satelliteId" element={<SatelliteDetailPage />} />
        </Routes>
      </MantineProvider>
    </MemoryRouter>,
  );
}

describe('SatelliteDetailPage', () => {
  beforeEach(() => {
    mockUseTrackingSettings.mockReturnValue({
      settings: null,
      loading: false,
      save: vi.fn(),
    });
  });

  it('renders the detail panel fields for a known satellite', () => {
    mockUseLibrary.mockReturnValue({
      library: { ...emptyLibrary(), satellites: [SATELLITE] },
      loading: false,
      reload: vi.fn(),
    });
    mockUsePassesForSatellite.mockReturnValue({
      passes: [],
      loading: false,
      error: null,
      hasObserver: true,
    });

    renderAt('/tracking/satellites/sat-1');

    expect(screen.getAllByText('ISS').length).toBeGreaterThan(0);
    expect(screen.getByText('NORAD 25544')).toBeInTheDocument();
    expect(screen.getByText('25544')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Manage in library' })).toHaveAttribute(
      'href',
      '/library/satellite-keps?scope=track&focus=sat-1',
    );
    expect(screen.queryByRole('checkbox', { name: /radio write/i })).toBeNull();
    // Static uplink/downlink/tone now render on both SatelliteDetailPanel and NextPassCard.
    expect(screen.getAllByText('145.8 MHz').length).toBeGreaterThan(0);
    expect(screen.getAllByText('437.8 MHz').length).toBeGreaterThan(0);
    expect(screen.getAllByText('67 Hz').length).toBeGreaterThan(0);
    expect(screen.getByText('Not set')).toBeInTheDocument();
  });

  it('keeps the full active pass once and only completed passes in history', () => {
    const now = Date.parse('2026-12-30T02:34:11Z');
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      mockUseLibrary.mockReturnValue({
        library: { ...emptyLibrary(), satellites: [SATELLITE] },
        loading: false,
      });
      mockUsePassesForSatellite.mockClear().mockImplementation((_satellite, { fromAt, toAt }) => {
        // Like the worker, clip any pass crossing a sweep boundary.
        const passes = [
          ['2026-12-30T01:10:00Z', '2026-12-30T01:15:00Z'],
          ['2026-12-30T02:30:00Z', '2026-12-30T02:40:00Z'],
          ['2027-01-02T02:44:00Z', '2027-01-02T02:50:00Z'],
        ].flatMap(([rise, set]) => {
          const start = Math.max(Date.parse(fromAt), Date.parse(rise));
          const end = Math.min(Date.parse(toAt), Date.parse(set));
          return start < end
            ? [
                {
                  aosAt: new Date(start).toISOString(),
                  losAt: new Date(end).toISOString(),
                  durationSec: (end - start) / 1000,
                  maxElevationDeg: 45,
                  maxElevationAt: new Date((start + end) / 2).toISOString(),
                },
              ]
            : [];
        });
        return { passes, loading: false, error: null, hasObserver: true };
      });
      renderAt('/tracking/satellites/sat-1');
      const upcoming = within(screen.getByText('Upcoming passes').closest('section')!);
      const history = within(screen.getByText('Past passes').closest('section')!);
      expect(upcoming.getByText('02:30:00 UTC')).toBeInTheDocument();
      expect(upcoming.getByText('02:40:00 UTC')).toBeInTheDocument();
      expect(upcoming.getByText('10m 00s')).toBeInTheDocument();
      expect(upcoming.queryByText('02:44:00 UTC')).toBeNull();
      expect(history.getByText('5m 00s')).toBeInTheDocument();
      expect(history.queryByText('02:30:00 UTC')).toBeNull();
      const window = mockUsePassesForSatellite.mock.calls[0][1];
      expect(window.fromAt).toBe('2026-12-27T02:04:00.000Z');
      expect(window.toAt).toBe('2027-01-02T03:05:00.000Z');
    } finally {
      clock.mockRestore();
    }
  });

  it('highlights the next-pass card as above-horizon during an active pass with an observer set', () => {
    mockUseLibrary.mockReturnValue({
      library: { ...emptyLibrary(), satellites: [SATELLITE] },
      loading: false,
      reload: vi.fn(),
    });
    mockUsePassesForSatellite.mockReturnValue({
      passes: [
        {
          aosAt: new Date(Date.now() - 60_000).toISOString(),
          losAt: new Date(Date.now() + 60_000).toISOString(),
          maxElevationAt: new Date().toISOString(),
          maxElevationDeg: 45,
          durationSec: 120,
        },
      ],
      loading: false,
      error: null,
      hasObserver: true,
    });
    mockUseTrackingSettings.mockReturnValue({
      settings: { location: { lat: 51.5, lon: -0.1 } },
      loading: false,
      save: vi.fn(),
    });

    renderAt('/tracking/satellites/sat-1');

    expect(screen.getByText(/above horizon/i)).toBeInTheDocument();
  });

  it('shows a not-found message for an unknown satellite id', () => {
    mockUseLibrary.mockReturnValue({
      library: { ...emptyLibrary(), satellites: [SATELLITE] },
      loading: false,
      reload: vi.fn(),
    });
    mockUsePassesForSatellite.mockReturnValue({
      passes: [],
      loading: false,
      error: null,
      hasObserver: true,
    });

    renderAt('/tracking/satellites/does-not-exist');

    expect(screen.getByText('Satellite not found')).toBeInTheDocument();
    expect(screen.getByText('Back to Satellites')).toBeInTheDocument();
  });

  it('shows a loading state while the library is loading', () => {
    mockUseLibrary.mockReturnValue({
      library: emptyLibrary(),
      loading: true,
      reload: vi.fn(),
    });
    mockUsePassesForSatellite.mockReturnValue({
      passes: [],
      loading: false,
      error: null,
      hasObserver: false,
    });

    renderAt('/tracking/satellites/sat-1');

    expect(screen.getByText('Loading library…')).toBeInTheDocument();
  });
});
