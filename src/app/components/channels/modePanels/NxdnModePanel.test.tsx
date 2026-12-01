import { MemoryRouter } from 'react-router-dom';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import DesignSystemV2Provider from '../../v2/DesignSystemV2Provider.tsx';
import ModePanel from './ModePanel.tsx';
import { testModePanelContextWithLibrary } from './testContext.ts';
import { defaultModeProfile } from '@core/domain/modeProfiles.ts';
import {
  emptyLibrary,
  newDigitalContact,
  newRxGroupList,
  newTalkGroup,
} from '@core/domain/factories.ts';
import {
  nxdnCallFromSelectValue,
  nxdnCallOptions,
  nxdnCallValue,
  nxdnRxGroupListOptions,
} from '../../../lib/nxdnProfileFields.ts';
import { dmrContactOptions } from '../../../lib/dmrProfileFields.ts';
import type { ChannelModeProfileNxdn } from '@core/models/library.ts';

const dmrTg = newTalkGroup('p', 'World', 91, 'dmr');
const nxdnTg = newTalkGroup('p', 'NX Group', 10, 'nxdn');
const nxdnContact = newDigitalContact('p', 'NX Bob', 12, 'nxdn');
const dmrContact = newDigitalContact('p', 'DMR Bob', 99, 'dmr');
const nxdnList = {
  ...newRxGroupList('p', 'NX only'),
  members: [{ ref: { kind: 'talkGroup' as const, id: nxdnTg.id } }],
};
const mixedList = {
  ...newRxGroupList('p', 'Mixed'),
  members: [
    { ref: { kind: 'talkGroup' as const, id: nxdnTg.id } },
    { ref: { kind: 'talkGroup' as const, id: dmrTg.id } },
  ],
};
const library = {
  ...emptyLibrary(),
  talkGroups: [dmrTg, nxdnTg],
  digitalContacts: [nxdnContact, dmrContact],
  rxGroupLists: [nxdnList, mixedList],
};

describe('NXDN call and RX group list options', () => {
  it('lists NXDN talk groups then NXDN contacts only', () => {
    expect(nxdnCallOptions(library).map((o) => o.label)).toEqual([
      'None',
      'NX Group (group)',
      'NX Bob',
    ]);
  });

  it('encodes talk groups with a tg: prefix and contacts bare, and decodes back', () => {
    expect(nxdnCallValue({ kind: 'talkGroup', id: 'a' })).toBe('tg:a');
    expect(nxdnCallValue({ kind: 'digitalContact', id: 'b' })).toBe('b');
    expect(nxdnCallFromSelectValue('tg:a')).toEqual({ kind: 'talkGroup', id: 'a' });
    expect(nxdnCallFromSelectValue('b')).toEqual({ kind: 'digitalContact', id: 'b' });
    expect(nxdnCallFromSelectValue('')).toBeNull();
  });

  it('hides mixed lists unless one is already chosen', () => {
    expect(nxdnRxGroupListOptions(library, null).map((o) => o.label)).toEqual(['None', 'NX only']);
    expect(nxdnRxGroupListOptions(library, mixedList.id).map((o) => o.label)).toEqual([
      'None',
      'NX only',
      'Mixed (mixes modes)',
    ]);
  });
});

describe('call options and a contact with several modes', () => {
  const both = {
    ...newDigitalContact('p', 'Bo Both', 2_340_002, 'dmr'),
    modes: ['dmr' as const, 'nxdn' as const],
    nxdnId: 45,
  };
  const m17Only = { ...newDigitalContact('p', 'Paddy M17', 0, 'm17'), callsign: 'MM9PDY' };
  const bothList = {
    ...newRxGroupList('p', 'NX with Bo'),
    members: [
      { ref: { kind: 'talkGroup' as const, id: nxdnTg.id } },
      { ref: { kind: 'digitalContact' as const, id: both.id } },
    ],
  };
  const multi = {
    ...library,
    digitalContacts: [nxdnContact, dmrContact, both, m17Only],
    rxGroupLists: [nxdnList, mixedList, bothList],
  };

  it('offers a DMR channel the contacts that have DMR, and no others', () => {
    expect(dmrContactOptions(multi, null).map((o) => o.label)).toEqual([
      'None',
      'DMR Bob',
      'Bo Both',
      'World (group)',
    ]);
  });

  it('keeps a saved pick that has no DMR mode visible, marked as not DMR', () => {
    const labels = dmrContactOptions(multi, { kind: 'digitalContact', id: nxdnContact.id }).map(
      (o) => o.label,
    );
    expect(labels).toContain('NX Bob (not DMR)');
    expect(labels).not.toContain('Paddy M17');
  });

  it('offers an NXDN channel the same contact, and an RX list that holds it', () => {
    expect(nxdnCallOptions(multi).map((o) => o.label)).toEqual([
      'None',
      'NX Group (group)',
      'NX Bob',
      'Bo Both',
    ]);
    expect(nxdnRxGroupListOptions(multi, null).map((o) => o.label)).toEqual([
      'None',
      'NX only',
      'NX with Bo',
    ]);
  });
});

describe('NxdnModePanel', () => {
  it('shows the chosen NXDN contact as the Call and the rate', () => {
    const profile: ChannelModeProfileNxdn = {
      ...(defaultModeProfile('nxdn') as ChannelModeProfileNxdn),
      contactRef: { kind: 'digitalContact', id: nxdnContact.id },
      nxdnRate: 'nxdn96',
    };
    render(
      <MemoryRouter>
        <DesignSystemV2Provider>
          <ModePanel
            profile={profile}
            onPatch={() => {}}
            context={testModePanelContextWithLibrary(library)}
          />
        </DesignSystemV2Provider>
      </MemoryRouter>,
    );
    expect(screen.getByLabelText('Call', { selector: 'input' })).toHaveValue('NX Bob');
    expect(screen.getByLabelText('Rate', { selector: 'input' })).toHaveValue('NXDN96 (12.5 kHz)');
    expect(screen.getByLabelText('Unit ID', { selector: 'input' })).toHaveValue(
      'Default (none set)',
    );
  });
});
