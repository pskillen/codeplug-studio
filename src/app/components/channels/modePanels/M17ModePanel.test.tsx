import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { emptyLibrary, newDigitalContact } from '@core/domain/factories.ts';
import { defaultModeProfile } from '@core/domain/modeProfiles.ts';
import type { ChannelModeProfileM17 } from '@core/models/library.ts';
import DesignSystemV2Provider from '../../v2/DesignSystemV2Provider.tsx';
import ModePanel from './ModePanel.tsx';
import { testModePanelContextWithLibrary } from './testContext.ts';

const paddy = { ...newDigitalContact('p', 'Paddy', 0, 'm17'), id: 'c-paddy', callsign: 'MM9PDY' };
const dmr = { ...newDigitalContact('p', 'Alice', 2_340_001, 'dmr'), id: 'c-dmr' };
const library = { ...emptyLibrary(), digitalContacts: [dmr, paddy] };

function renderPanel(profile: Partial<ChannelModeProfileM17> = {}, contacts = library) {
  const onPatch = vi.fn();
  render(
    <MemoryRouter>
      <DesignSystemV2Provider>
        <ModePanel
          profile={{ ...(defaultModeProfile('m17') as ChannelModeProfileM17), ...profile }}
          onPatch={onPatch}
          context={testModePanelContextWithLibrary(contacts)}
        />
      </DesignSystemV2Provider>
    </MemoryRouter>,
  );
  return { onPatch, input: screen.getByRole('combobox', { name: 'Destination' }) };
}

// jsdom has no scrollIntoView; an open Mantine dropdown calls it on the active option.
beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

describe('M17 destination picker', () => {
  it('shows ALL for a blank destination and offers the fixed rows and M17 contacts', async () => {
    const { input } = renderPanel();
    expect(input).toHaveValue('ALL');
    fireEvent.click(input);
    for (const name of ['ALL', 'ECHO', 'INFO', 'UNLINK', 'Paddy (MM9PDY)']) {
      expect(await screen.findByRole('option', { name })).toBeInTheDocument();
    }
    expect(screen.queryByRole('option', { name: /Alice/ })).not.toBeInTheDocument();
  });

  it('picking a contact sets the ref and its callsign', async () => {
    const { onPatch, input } = renderPanel();
    fireEvent.click(input);
    fireEvent.click(await screen.findByRole('option', { name: 'Paddy (MM9PDY)' }));
    expect(onPatch).toHaveBeenCalledWith({
      destination: 'MM9PDY',
      destinationRef: { kind: 'digitalContact', id: 'c-paddy' },
    });
  });

  it('picking a fixed row clears the ref', async () => {
    const { onPatch, input } = renderPanel({
      destination: 'MM9PDY',
      destinationRef: { kind: 'digitalContact', id: 'c-paddy' },
    });
    expect(input).toHaveValue('Paddy (MM9PDY)');
    fireEvent.click(input);
    fireEvent.click(await screen.findByRole('option', { name: 'UNLINK' }));
    expect(onPatch).toHaveBeenCalledWith({ destination: 'UNLINK', destinationRef: undefined });
  });

  it('a typed callsign becomes a Typed row', async () => {
    const { onPatch, input } = renderPanel();
    fireEvent.change(input, { target: { value: 'ab1cd' } });
    fireEvent.click(await screen.findByRole('option', { name: 'AB1CD' }));
    expect(onPatch).toHaveBeenCalledWith({ destination: 'AB1CD', destinationRef: undefined });
  });

  it('shows the stored callsign and says so when the picked contact is gone', () => {
    const { input } = renderPanel(
      { destination: 'MM9PDY', destinationRef: { kind: 'digitalContact', id: 'c-paddy' } },
      { ...emptyLibrary(), digitalContacts: [dmr] },
    );
    expect(input).toHaveValue('MM9PDY');
    expect(screen.getByText(/The contact this channel called is gone/)).toBeInTheDocument();
  });

  it('flags stored text that is not an M17 address', () => {
    renderPanel({ destination: '@ECHO' });
    expect(screen.getByText(/M17 destination must be blank/)).toBeInTheDocument();
  });
});
