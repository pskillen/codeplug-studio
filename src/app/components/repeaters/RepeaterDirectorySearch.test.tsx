import 'fake-indexeddb/auto';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi } from 'vitest';
import { emptyLibrary, newChannel } from '@core/domain/factories.ts';
import { searchUkRepeaters, type RepeaterListing } from '@integrations/repeaters/index.ts';
import { persistence } from '../../state/persistence.ts';
import RepeaterDirectorySearch from './RepeaterDirectorySearch.tsx';

vi.mock('../../state/persistence.ts', () => ({
  persistence: { putChannel: vi.fn(async () => ({ ok: true })) },
}));
vi.mock('../../state/useProjects.ts', () => ({ useProjects: () => ({ activeProjectId: 'test' }) }));
vi.mock('../../state/useLibrary.ts', () => ({
  useLibrary: () => ({
    library: { ...emptyLibrary(), channels: [newChannel('test', 'One', 'GB3AA')] },
  }),
}));
vi.mock('../CodeplugMap/CodeplugMap.tsx', () => ({ default: () => null }));
vi.mock('@integrations/repeaters/index.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@integrations/repeaters/index.ts')>()),
  searchUkRepeaters: vi.fn(),
}));

const station: RepeaterListing = {
  source: 'ukrepeater',
  remoteId: '1',
  callsign: 'GB3AA',
  name: 'One',
  rxFrequencyHz: 145725000,
  txFrequencyHz: 145125000,
  rxToneHz: null,
  txToneHz: null,
  modes: ['fm'],
  primaryMode: 'fm',
  colourCode: null,
  locator: 'IO75',
  location: null,
  band: '2M',
  status: 'OPERATIONAL',
};

describe('UK directory top-up', () => {
  it('filters locally, keeps selections for review and adds only the chosen new channels', async () => {
    vi.mocked(searchUkRepeaters).mockResolvedValue({
      kind: 'locator',
      listings: [
        station,
        {
          ...station,
          remoteId: '2',
          callsign: 'GB3BB',
          name: 'Two',
          txFrequencyHz: station.rxFrequencyHz,
        },
        { ...station, remoteId: '3', callsign: 'GB3CC', name: 'Three' },
        { ...station, remoteId: '4', callsign: 'GB3DD', name: 'Four', status: 'OFFLINE' },
      ],
    });
    render(
      <MemoryRouter>
        <RepeaterDirectorySearch source="ukrepeater" title="UK" description="UK directory" />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByPlaceholderText('Callsign, locator, or town'), {
      target: { value: 'IO75wt' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByText('Square IO75 · 3 of 4')).toBeInTheDocument();
    expect(screen.getByText('New 2')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('In library 1')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Select GB3BB 2M'));
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Geometry' })).getByRole('button', {
        name: 'Split',
      }),
    );
    expect(screen.getByText('New 1')).toBeInTheDocument();
    expect(screen.queryByText('GB3BB')).toBeNull();
    expect(searchUkRepeaters).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('Review (1)'));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(/1 selected outside/)).toBeInTheDocument();
    expect(dialog.getByText('GB3BB')).toBeInTheDocument();
    fireEvent.click(dialog.getByText('Add selected (1)'));
    await waitFor(() => expect(persistence.putChannel).toHaveBeenCalledTimes(1));
    expect(persistence.putChannel).toHaveBeenCalledWith(
      expect.objectContaining({ callsign: 'GB3BB' }),
      null,
    );
    expect(await screen.findByText('Added 1 channel.')).toBeInTheDocument();
  });
});
