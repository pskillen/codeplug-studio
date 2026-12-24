import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { defaultModeProfile } from '@core/domain/modeProfiles.ts';
import { emptyLibrary } from '@core/domain/factories.ts';
import DesignSystemV2Provider from '../../v2/DesignSystemV2Provider.tsx';
import ModePanel from './ModePanel.tsx';
import { testModePanelContextWithLibrary } from './testContext.ts';

function setup(patchProfile: Record<string, unknown> = {}) {
  const patch = vi.fn();
  render(
    <MemoryRouter>
      <DesignSystemV2Provider>
        <ModePanel
          profile={{ ...defaultModeProfile('dpmr'), ...patchProfile } as never}
          onPatch={patch}
          context={testModePanelContextWithLibrary(emptyLibrary())}
        />
      </DesignSystemV2Provider>
    </MemoryRouter>,
  );
  return patch;
}

describe('dPMR panel', () => {
  it('renders the four groups', () => {
    setup();
    for (const name of ['Access', 'Call', 'Listen', 'You'])
      expect(screen.getByText(name, { selector: 'h3' })).toBeInTheDocument();
  });

  it('initial addressing shows the Common ID and not the called and own ID', () => {
    setup();
    expect(screen.getByLabelText('Common ID')).toBeInTheDocument();
    expect(screen.queryByLabelText('Called ID')).toBeNull();
    expect(screen.queryByLabelText('Own ID')).toBeNull();
  });

  it('configured addressing shows the called and own ID and not the Common ID', () => {
    setup({ addressing: 'configured' });
    expect(screen.getByLabelText('Called ID')).toBeInTheDocument();
    expect(screen.getByLabelText('Own ID')).toBeInTheDocument();
    expect(screen.queryByLabelText('Common ID')).toBeNull();
  });

  it('patches a called number, and passes a bad one up with the message', () => {
    const p = setup({ addressing: 'configured' });
    fireEvent.change(screen.getByLabelText('Called ID'), { target: { value: '12' } });
    expect(p).toHaveBeenLastCalledWith({ calledId: '12' });
    expect(screen.getByText(/seven characters/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Called ID'), { target: { value: '123456*' } });
    expect(p).toHaveBeenLastCalledWith({ calledId: '123456*' });
  });

  it('clearing the own ID patches null', () => {
    const p = setup({ addressing: 'configured', ownId: '0000042' });
    fireEvent.change(screen.getByLabelText('Own ID'), { target: { value: '' } });
    expect(p).toHaveBeenLastCalledWith({ ownId: null });
  });

  it('an explicit channel code shows its number', () => {
    setup({ channelCode: 7 });
    expect(screen.getByLabelText('Code number')).toHaveValue('7');
  });

  it('switching to initial addressing drops a bad ID that the form would no longer show', async () => {
    // jsdom has no scrollIntoView, which the open Select calls.
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    const p = setup({ addressing: 'configured' });
    fireEvent.change(screen.getByLabelText('Called ID'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('combobox', { name: 'Addressing' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Initial (Common ID)' }));
    expect(p).toHaveBeenLastCalledWith({ addressing: null, calledId: null });
  });

  it('says under Listen what the squelch setting plays', () => {
    setup();
    expect(screen.getByRole('group', { name: 'Listen' })).toHaveTextContent(
      'Plays calls to this channel, to you and to everyone.',
    );
  });

  it('says under Listen that all calls play with squelch on every call', () => {
    setup({ squelchMode: 'all' });
    expect(screen.getByRole('group', { name: 'Listen' })).toHaveTextContent(
      'Plays every call on the channel code.',
    );
  });
});
