import { fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { newDigitalContact } from '@core/domain/factories.ts';
import type { DigitalContact } from '@core/models/library.ts';
import { DigitalContactEditor } from './DigitalContactEditor.tsx';

const mocks = vi.hoisted(() => ({ putDigitalContact: vi.fn() }));

vi.mock('../../state/persistence.ts', () => ({ persistence: mocks }));
vi.mock('../../state/useLibrary.ts', async () => {
  const { emptyLibrary, newDigitalContact: contact } = await import('@core/domain/factories.ts');
  const existing = {
    ...contact('p', 'Reflector', 0, 'm17'),
    id: 'existing',
    callsign: 'M17-M17 A',
  };
  const library = { ...emptyLibrary(), digitalContacts: [existing] };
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

function m17(callsign: string): DigitalContact {
  return { ...newDigitalContact('p', 'Paddy', 0, 'm17'), callsign };
}

function renderEditor(entity: DigitalContact | null) {
  const element = <DigitalContactEditor projectId="p" entity={entity} />;
  const router = createMemoryRouter([{ path: '*', element }], { initialEntries: ['/x'] });
  return render(<RouterProvider router={router} />);
}

function save() {
  fireEvent.click(screen.getByRole('button', { name: 'Save contact' }));
}

function saved(): DigitalContact {
  return mocks.putDigitalContact.mock.calls[0]![0] as DigitalContact;
}

beforeEach(() => {
  mocks.putDigitalContact.mockReset().mockResolvedValue({ ok: true });
});

describe('DigitalContactEditor with mode M17', () => {
  it('hides the ID field and the RadioID check', () => {
    renderEditor(m17('MM9PDY'));
    expect(screen.queryByLabelText('DMR ID')).toBeNull();
    expect(screen.queryByLabelText('NXDN ID')).toBeNull();
    expect(screen.queryByText(/RadioID/)).toBeNull();
  });

  it('keeps the ID field for a DMR contact', () => {
    renderEditor(newDigitalContact('p', 'Alice', 2_340_001, 'dmr'));
    expect(screen.getByLabelText('DMR ID')).toBeTruthy();
  });

  it('saves the callsign in canonical form with ID 0', () => {
    renderEditor({ ...m17(' mm9pdy '), digitalId: 1234 });
    save();
    expect(mocks.putDigitalContact).toHaveBeenCalledTimes(1);
    expect(saved()).toMatchObject({ modes: ['m17'], callsign: 'MM9PDY', digitalId: 0 });
  });

  it('takes a reflector module with a space inside', () => {
    renderEditor(m17('m17-gb7 a'));
    save();
    expect(saved().callsign).toBe('M17-GB7 A');
  });

  it.each(['ALL', '@all', 'TOOLONG1234', 'MM9*PDY'])('refuses %s and shows why', (callsign) => {
    renderEditor(m17(callsign));
    expect(screen.getAllByText(/An M17 contact needs a callsign/).length).toBeGreaterThan(0);
    save();
    expect(mocks.putDigitalContact).not.toHaveBeenCalled();
  });

  it('refuses a blank callsign, with the error shown only after a save is tried', () => {
    renderEditor(m17(''));
    expect(screen.queryByText(/An M17 contact needs a callsign/)).toBeNull();
    save();
    expect(mocks.putDigitalContact).not.toHaveBeenCalled();
    expect(screen.getAllByText(/An M17 contact needs a callsign/).length).toBeGreaterThan(0);
  });

  it('warns about a second contact with the same callsign and still saves', () => {
    renderEditor(m17('m17-m17 a'));
    expect(screen.getByText(/"Reflector" already has this callsign/)).toBeTruthy();
    save();
    expect(mocks.putDigitalContact).toHaveBeenCalledTimes(1);
  });

  it('does not warn when the contact with that callsign is the one being edited', () => {
    renderEditor({ ...m17('M17-M17 A'), id: 'existing' });
    expect(screen.queryByText(/already has this callsign/)).toBeNull();
  });
});
