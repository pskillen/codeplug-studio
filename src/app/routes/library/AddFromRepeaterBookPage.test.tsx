import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { channelAddSources } from '../../lib/channelDataSources.ts';
import { REPEATERBOOK_PAUSED_PATH } from '../../lib/channelPaths.ts';
import AddFromRepeaterBookPage from './AddFromRepeaterBookPage.tsx';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('AddFromRepeaterBookPage', () => {
  it('explains the pause and offers other directories, with no search or token prompt', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(
      <MemoryRouter>
        <AddFromRepeaterBookPage />
      </MemoryRouter>,
    );

    expect(
      screen.getByRole('heading', { name: 'RepeaterBook search is paused' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/tokens made for other apps won't work in Studio/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Search ukrepeater.net' })).toHaveAttribute(
      'href',
      '/library/channels/add-from-ukrepeater',
    );
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /search/i })).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is marked as paused in the Add from… list', () => {
    const source = channelAddSources(true).find((s) => s.id === 'repeaterbook');
    expect(source?.path).toBe(REPEATERBOOK_PAUSED_PATH);
    expect(source?.badges).toEqual([{ label: 'Paused' }]);
  });
});
