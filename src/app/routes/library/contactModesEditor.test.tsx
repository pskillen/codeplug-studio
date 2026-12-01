import { fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { newDigitalContact } from '@core/domain/factories.ts';
import type { DigitalContact } from '@core/models/library.ts';
import { DigitalContactEditor } from './DigitalContactEditor.tsx';

const mocks = vi.hoisted(() => ({ putDigitalContact: vi.fn() }));

vi.mock('../../state/persistence.ts', () => ({ persistence: mocks }));
vi.mock('../../components/contacts/RadioidContactVerifyPanel.tsx', () => ({
  default: () => <div>RadioID check</div>,
}));
vi.mock('../../state/useLibrary.ts', async () => {
  const { emptyLibrary, newChannel } = await import('@core/domain/factories.ts');
  // One channel calls the contact `used` on DMR.
  const channel = {
    ...newChannel('p', 'Example'),
    callsign: 'GB7XX',
    modeProfiles: [
      {
        mode: 'dmr' as const,
        colourCode: 1,
        timeslot: 1 as const,
        ownDigitalIdId: null,
        contactRef: { kind: 'digitalContact' as const, id: 'used' },
        rxGroupListId: null,
      },
    ],
  };
  const library = { ...emptyLibrary(), channels: [channel] };
  return {
    useLibrary: () => ({
      projectId: 'p',
      library,
      loading: false,
      reload: async () => {},
      deleteEntity: async () => ({ ok: true }),
      deleteAllDigitalContacts: async () => ({ ok: true }),
    }),
  };
});

function renderEditor(entity: DigitalContact | null) {
  const element = <DigitalContactEditor projectId="p" entity={entity} />;
  const router = createMemoryRouter([{ path: '*', element }], { initialEntries: ['/x'] });
  return render(<RouterProvider router={router} />);
}

function chip(name: string): HTMLElement {
  return screen.getByRole('button', { name, pressed: undefined });
}

function isOn(name: string): boolean {
  return chip(name).getAttribute('aria-pressed') === 'true';
}

function type(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function save() {
  fireEvent.click(screen.getByRole('button', { name: 'Save contact' }));
}

function saved(): DigitalContact {
  return mocks.putDigitalContact.mock.calls[0]![0] as DigitalContact;
}

const alice = () => ({ ...newDigitalContact('p', 'Alice', 2_340_001, 'dmr'), callsign: 'GM0AAA' });

beforeEach(() => {
  mocks.putDigitalContact.mockReset().mockResolvedValue({ ok: true });
});

describe('DigitalContactEditor: modes', () => {
  it('shows a chip per mode with the contact modes on, and only their ID fields', () => {
    renderEditor(alice());
    expect(isOn('DMR')).toBe(true);
    expect(isOn('NXDN')).toBe(false);
    expect(isOn('M17')).toBe(false);
    expect(screen.getByLabelText('DMR ID')).toHaveValue('2340001');
    expect(screen.queryByLabelText('NXDN ID')).toBeNull();
    expect(screen.queryByLabelText('P25 ID')).toBeNull();
    expect(screen.getByText('RadioID check')).toBeTruthy();
  });

  it('adds NXDN, P25 and M17 to a DMR contact, each with its own identity', () => {
    renderEditor(alice());
    fireEvent.click(chip('NXDN'));
    fireEvent.click(chip('P25'));
    fireEvent.click(chip('M17'));
    type('NXDN ID', '1234');
    type('P25 ID', '77');
    save();
    expect(saved()).toMatchObject({
      modes: ['dmr', 'p25', 'nxdn', 'm17'],
      digitalId: 2_340_001,
      p25Id: 77,
      nxdnId: 1234,
      callsign: 'GM0AAA',
    });
  });

  it('checks each ID against its own range and saves nothing while one is wrong', () => {
    renderEditor(alice());
    fireEvent.click(chip('NXDN'));
    type('NXDN ID', '65520');
    expect(screen.getByText('NXDN IDs are 1–65519')).toBeTruthy();
    save();
    expect(mocks.putDigitalContact).not.toHaveBeenCalled();
    type('NXDN ID', '65519');
    fireEvent.click(chip('P25'));
    save();
    // A blank P25 ID is an error once a save was tried.
    expect(screen.getByText('P25 unit IDs are 1–16777214')).toBeTruthy();
    expect(mocks.putDigitalContact).not.toHaveBeenCalled();
  });

  it('needs a DMR ID for a contact with DMR', () => {
    renderEditor(null);
    type('Name', 'New');
    save();
    expect(screen.getByText('DMR IDs are 1–16777215')).toBeTruthy();
    expect(mocks.putDigitalContact).not.toHaveBeenCalled();
  });

  it('never turns the last mode off', () => {
    renderEditor(alice());
    fireEvent.click(chip('DMR'));
    expect(isOn('DMR')).toBe(true);
    expect(screen.getByText('A contact needs at least one mode.')).toBeTruthy();
  });

  it('clears the ID of a mode that is turned off', () => {
    const contact = {
      ...alice(),
      modes: ['dmr', 'nxdn'] as DigitalContact['modes'],
      nxdnId: 1234,
    };
    renderEditor(contact);
    expect(screen.getByLabelText('NXDN ID')).toHaveValue('1234');
    fireEvent.click(chip('NXDN'));
    expect(screen.queryByLabelText('NXDN ID')).toBeNull();
    save();
    expect(saved().modes).toEqual(['dmr']);
    expect(saved()).not.toHaveProperty('nxdnId');
  });

  it('keeps a mode on while a channel of that mode calls the contact, and names the channel', () => {
    const contact = {
      ...alice(),
      id: 'used',
      modes: ['dmr', 'nxdn'] as DigitalContact['modes'],
      nxdnId: 1234,
    };
    renderEditor(contact);
    fireEvent.click(chip('DMR'));
    expect(isOn('DMR')).toBe(true);
    expect(
      screen.getByText('DMR stays on: channel GB7XX — Example calls this contact in DMR.'),
    ).toBeTruthy();
    // A mode no channel uses can still be turned off.
    fireEvent.click(chip('NXDN'));
    expect(isOn('NXDN')).toBe(false);
  });

  it('turns DMR off for an M17 station: no DMR ID field, no RadioID check, ID stored as 0', () => {
    renderEditor({ ...alice(), modes: ['dmr', 'm17'], callsign: 'mm9pdy' });
    fireEvent.click(chip('DMR'));
    expect(screen.queryByLabelText('DMR ID')).toBeNull();
    expect(screen.queryByText('RadioID check')).toBeNull();
    save();
    expect(saved()).toMatchObject({ modes: ['m17'], digitalId: 0, callsign: 'MM9PDY' });
  });
});
