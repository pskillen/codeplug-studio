import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { emptyLibrary, newOwnDigitalId } from '@core/domain/factories.ts';
import type { ChannelModeProfileYsf } from '@core/models/library.ts';
import { DesignSystemV2Provider } from '../../v2/index.ts';
import { testModePanelContext } from './testContext.ts';
import YsfModePanel from './YsfModePanel.tsx';

function renderPanel(partial: Partial<ChannelModeProfileYsf> = {}, library = emptyLibrary()) {
  const onPatch = vi.fn();
  render(
    <MemoryRouter>
      <DesignSystemV2Provider>
        <YsfModePanel
          profile={{ mode: 'ysf', dgId: null, wiresDtmfId: '', ...partial }}
          onPatch={onPatch}
          context={testModePanelContext({ library })}
        />
      </DesignSystemV2Provider>
    </MemoryRouter>,
  );
  return onPatch;
}

describe('YsfModePanel', () => {
  it('edits the two DG-IDs apart', () => {
    const onPatch = renderPanel({ dgId: 5 });
    expect(screen.getByLabelText('TX DG-ID')).toHaveValue('5');
    expect(screen.getByText('Hears every DG-ID.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('RX DG-ID'), { target: { value: '12' } });
    expect(onPatch).toHaveBeenLastCalledWith({ rxDgId: 12 });
    fireEvent.change(screen.getByLabelText('TX DG-ID'), { target: { value: '' } });
    expect(onPatch).toHaveBeenLastCalledWith({ dgId: null });
  });

  it('says which DG-ID is heard and offers DN and VW', () => {
    const onPatch = renderPanel({ rxDgId: 12 });
    expect(screen.getByText('Hears only DG-ID 12.')).toBeInTheDocument();
    const voice = screen.getByRole('combobox', { name: 'PTT voice' });
    expect(voice).toHaveValue('DN (digital narrow)');
    fireEvent.click(voice);
    fireEvent.click(screen.getByRole('option', { name: 'VW (voice wide)', hidden: true }));
    expect(onPatch).toHaveBeenLastCalledWith({ voiceMode: 'vw' });
  });

  it('shows the default YSF callsign, not the M17 one', () => {
    const library = emptyLibrary();
    library.ownDigitalIds.push(
      { ...newOwnDigitalId('p', 'm17', 'Home', 'AB1CD'), isDefault: true },
      { ...newOwnDigitalId('p', 'ysf', 'Home', 'N0CALL'), isDefault: true },
    );
    renderPanel({}, library);
    const you = within(screen.getByRole('group', { name: 'You' }));
    expect(you.getByLabelText('YSF callsign')).toHaveValue('N0CALL');
    expect(you.getByLabelText('YSF callsign')).toHaveAttribute('readonly');
  });
});
