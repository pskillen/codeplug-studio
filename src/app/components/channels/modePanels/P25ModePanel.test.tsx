import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { defaultModeProfile } from '@core/domain/modeProfiles.ts';
import { emptyLibrary, newTalkGroup, newRxGroupList } from '@core/domain/factories.ts';
import DesignSystemV2Provider from '../../v2/DesignSystemV2Provider.tsx';
import ModePanel from './ModePanel.tsx';
import { testModePanelContextWithLibrary } from './testContext.ts';
import { p25CallOptions, p25RxGroupListOptions } from '../../../lib/p25ProfileFields.ts';
function setup() {
  const patch = vi.fn();
  render(
    <MemoryRouter>
      <DesignSystemV2Provider>
        <ModePanel
          profile={defaultModeProfile('p25')}
          onPatch={patch}
          context={testModePanelContextWithLibrary(emptyLibrary())}
        />
      </DesignSystemV2Provider>
    </MemoryRouter>,
  );
  return patch;
}
describe('P25 panel', () => {
  it('renders the four groups', () => {
    setup();
    for (const name of ['Access', 'Call', 'Listen', 'You'])
      expect(screen.getByText(name, { selector: 'h3' })).toBeInTheDocument();
  });
  it('typing 2a3 patches rxNac 0x2a3', () => {
    const p = setup();
    fireEvent.change(screen.getByLabelText('RX NAC'), { target: { value: '2a3' } });
    expect(p).toHaveBeenCalledWith({ rxNac: 0x2a3 });
  });
  it('Any patches rxNac 0xf7e', () => {
    const p = setup();
    fireEvent.click(screen.getByLabelText('Any'));
    expect(p).toHaveBeenCalledWith({ rxNac: 0xf7e });
  });
  it('clearing RX patches null', () => {
    const p = setup();
    fireEvent.change(screen.getByLabelText('RX NAC'), { target: { value: '2a3' } });
    fireEvent.change(screen.getByLabelText('RX NAC'), { target: { value: '' } });
    expect(p).toHaveBeenLastCalledWith({ rxNac: null });
  });
  it('TX empty is null', () => {
    const p = setup();
    fireEvent.change(screen.getByLabelText('TX NAC'), { target: { value: '293' } });
    fireEvent.change(screen.getByLabelText('TX NAC'), { target: { value: '' } });
    expect(p).toHaveBeenLastCalledWith({ txNac: null });
  });
  it('invalid text shows the message and does not patch', () => {
    const p = setup();
    fireEvent.change(screen.getByLabelText('RX NAC'), { target: { value: 'xyz' } });
    expect(screen.getByText('Enter 3 hex digits, 000–FFF')).toBeInTheDocument();
    expect(p).not.toHaveBeenCalled();
  });
  it('squelch and talkaround patch', () => {
    const p = setup();
    fireEvent.click(screen.getByLabelText('Squelch', { selector: 'input' }));
    fireEvent.click(screen.getByText('Selective'));
    expect(p).toHaveBeenCalledWith({ squelchMode: 'selective' });
    fireEvent.click(screen.getByLabelText('Talkaround', { selector: 'input' }));
    fireEvent.click(screen.getByText('Direct'));
    expect(p).toHaveBeenCalledWith({ operatingMode: 'direct' });
  });
  it('call lists only P25 rows', () => {
    const l = emptyLibrary();
    l.talkGroups.push(newTalkGroup('p', 'P25', 1, 'p25'), newTalkGroup('p', 'DMR', 1, 'dmr'));
    expect(p25CallOptions(l).map((x) => x.label)).toEqual([
      'None',
      'P25 (group, default talk group)',
    ]);
  });
  it('RX list hides lists with non-P25 members', () => {
    const l = emptyLibrary();
    const tg = newTalkGroup('p', 'DMR', 1, 'dmr');
    l.talkGroups.push(tg);
    l.rxGroupLists.push({
      ...newRxGroupList('p', 'DMR list'),
      members: [{ ref: { kind: 'talkGroup', id: tg.id } }],
    });
    expect(p25RxGroupListOptions(l, null)).toEqual([{ value: '', label: 'None' }]);
  });
});
