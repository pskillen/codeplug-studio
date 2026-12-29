import type { DigitalChannelMode } from '@core/models/libraryTypes.ts';
import { describe, expect, it } from 'vitest';
import {
  emptyLibrary,
  newChannel,
  newDigitalContact,
  newRxGroupList,
  newTalkGroup,
} from '@core/domain/factories.ts';
import { defaultModeProfile } from '@core/domain/modeProfiles.ts';
import { modeTalk } from './modeTalk.ts';

const projectId = '11111111-1111-4111-8111-111111111111';

function sentenceText(parts: { text: string; strong?: boolean }[]): string {
  return parts.map((p) => p.text).join('');
}

function strongTexts(parts: { text: string; strong?: boolean }[]): string[] {
  return parts.filter((p) => p.strong).map((p) => p.text);
}

describe('modeTalk', () => {
  const library = emptyLibrary();
  const tgScotland = newTalkGroup(projectId, 'Scotland', 2351);
  // One station, two modes: the DMR ID and the NXDN ID are different numbers.
  const contactJo = {
    ...newDigitalContact(projectId, 'Jo Bloggs', 2350123),
    modes: ['dmr', 'nxdn'] as DigitalChannelMode[],
    nxdnId: 4321,
  };
  const rxList = newRxGroupList(projectId, 'BrandMeister NI');
  library.talkGroups.push(tgScotland);
  library.digitalContacts.push(contactJo);
  library.rxGroupLists.push(rxList);

  it('FM repeater with matching CTCSS tones', () => {
    const channel = {
      ...newChannel(projectId, 'Test'),
      rxFrequency: 439_550_000,
      txFrequency: 430_550_000,
    };
    const talk = modeTalk(
      { mode: 'fm', rxTone: '94.8', txTone: '94.8', squelch: null, bandwidthKHz: null },
      channel,
      library,
    );
    expect(sentenceText(talk.sentence)).toBe(
      'Send a 94.8 Hz tone to open the repeater. It sends the same tone back.',
    );
    expect(strongTexts(talk.sentence)).toEqual(['94.8 Hz']);
    expect(talk.facts.map((f) => f.key)).toEqual([]);
    expect(talk.empty).toBe(false);
  });

  it('FM repeater with DCS TX and different RX', () => {
    const channel = {
      ...newChannel(projectId, 'Test'),
      rxFrequency: 145_600_000,
      txFrequency: 145_000_000,
    };
    const talk = modeTalk(
      { mode: 'fm', rxTone: 'D071I', txTone: 'D023N', squelch: null, bandwidthKHz: null },
      channel,
      library,
    );
    expect(sentenceText(talk.sentence)).toBe(
      'Send DCS code 023N to open the repeater. It sends DCS code 071I back.',
    );
    expect(talk.facts).toEqual([]);
  });

  it('FM repeater without TX tone', () => {
    const channel = {
      ...newChannel(projectId, 'Test'),
      rxFrequency: 439_550_000,
      txFrequency: 430_550_000,
    };
    const talk = modeTalk(
      { mode: 'fm', rxTone: '103.5', txTone: 'none', squelch: null, bandwidthKHz: null },
      channel,
      library,
    );
    expect(sentenceText(talk.sentence)).toBe('No tone needed to open it. It sends 103.5 Hz back.');
    expect(talk.facts.map((f) => f.key)).toEqual([]);
  });

  it('FM simplex with TX tone', () => {
    const channel = {
      ...newChannel(projectId, 'Test'),
      rxFrequency: 145_500_000,
      txFrequency: 145_500_000,
    };
    const talk = modeTalk(
      { mode: 'fm', rxTone: 'none', txTone: '94.8', squelch: null, bandwidthKHz: null },
      channel,
      library,
    );
    expect(sentenceText(talk.sentence)).toBe('Talk direct on this frequency. Use a 94.8 Hz tone.');
  });

  it('FM simplex DCS', () => {
    const channel = {
      ...newChannel(projectId, 'Test'),
      rxFrequency: 145_500_000,
      txFrequency: 145_500_000,
    };
    const talk = modeTalk(
      { mode: 'fm', rxTone: 'none', txTone: 'D023N', squelch: null, bandwidthKHz: null },
      channel,
      library,
    );
    expect(sentenceText(talk.sentence)).toBe('Talk direct on this frequency. Use DCS code 023N.');
  });

  it('FM receive only', () => {
    const channel = {
      ...newChannel(projectId, 'Test'),
      rxFrequency: 145_500_000,
      txFrequency: null,
    };
    const talk = modeTalk(
      { mode: 'fm', rxTone: '110.9', txTone: '110.9', squelch: null, bandwidthKHz: 12.5 },
      channel,
      library,
    );
    expect(sentenceText(talk.sentence)).toBe('Receive only.');
    expect(talk.facts.map((f) => f.key).sort()).toEqual(['bandwidth', 'tone']);
  });

  it('SSB upper sideband', () => {
    const channel = newChannel(projectId, 'Test');
    const talk = modeTalk(
      {
        mode: 'ssb',
        rxTone: 'none',
        txTone: 'none',
        squelch: null,
        bandwidthKHz: null,
        ssbSideband: 'usb',
      },
      channel,
      library,
    );
    expect(sentenceText(talk.sentence)).toBe('Upper sideband.');
    expect(talk.facts.map((f) => f.key)).toEqual([]);
  });

  it('DMR talk group channel', () => {
    const channel = newChannel(projectId, 'Test');
    const talk = modeTalk(
      {
        mode: 'dmr',
        colourCode: 1,
        timeslot: 2,
        ownDigitalIdId: null,
        contactRef: { kind: 'talkGroup', id: tgScotland.id },
        rxGroupListId: null,
        dmrMode: 'repeater',
        sendTalkerAlias: 'on',
      },
      channel,
      library,
    );
    expect(sentenceText(talk.sentence)).toBe(
      'Talk on TG 2351 Scotland, timeslot 2, colour code 1.',
    );
    expect(talk.facts.map((f) => f.key).sort()).toEqual(['dmrMode', 'talkerAlias']);
  });

  it('DMR private contact', () => {
    const channel = newChannel(projectId, 'Test');
    const talk = modeTalk(
      {
        mode: 'dmr',
        colourCode: 1,
        timeslot: 2,
        ownDigitalIdId: null,
        contactRef: { kind: 'digitalContact', id: contactJo.id },
        rxGroupListId: null,
      },
      channel,
      library,
    );
    expect(sentenceText(talk.sentence)).toBe(
      'Call Jo Bloggs (2350123) directly, timeslot 2, colour code 1.',
    );
  });

  it('DMR with no contact but RX list only', () => {
    const channel = newChannel(projectId, 'Test');
    const talk = modeTalk(
      {
        mode: 'dmr',
        colourCode: null,
        timeslot: null,
        ownDigitalIdId: null,
        contactRef: null,
        rxGroupListId: rxList.id,
      },
      channel,
      library,
    );
    expect(sentenceText(talk.sentence)).toBe('Listens to BrandMeister NI.');
    expect(talk.empty).toBe(false);
  });

  it('DMR timeslot and colour only', () => {
    const channel = newChannel(projectId, 'Test');
    const talk = modeTalk(
      {
        mode: 'dmr',
        colourCode: 1,
        timeslot: 2,
        ownDigitalIdId: null,
        contactRef: null,
        rxGroupListId: rxList.id,
      },
      channel,
      library,
    );
    expect(sentenceText(talk.sentence)).toBe(
      'Timeslot 2, colour code 1. Listens to BrandMeister NI.',
    );
  });

  it('NXDN talk group with equal RAN', () => {
    const channel = newChannel(projectId, 'Test');
    const talk = modeTalk(
      {
        mode: 'nxdn',
        rxRan: 1,
        txRan: 1,
        ownDigitalIdId: null,
        contactRef: { kind: 'talkGroup', id: tgScotland.id },
        rxGroupListId: null,
        nxdnRate: 'nxdn96',
      },
      channel,
      library,
    );
    expect(sentenceText(talk.sentence)).toBe('Talk on TG 2351 Scotland, RAN 1.');
    expect(talk.facts.map((f) => f.key)).toEqual(['rate']);
  });

  it('NXDN split RAN without contact', () => {
    const channel = newChannel(projectId, 'Test');
    const talk = modeTalk(
      {
        mode: 'nxdn',
        rxRan: 1,
        txRan: 2,
        ownDigitalIdId: null,
        contactRef: null,
        rxGroupListId: null,
      },
      channel,
      library,
    );
    expect(sentenceText(talk.sentence)).toBe('RAN 1, sending RAN 2.');
    expect(talk.facts.map((f) => f.key)).not.toContain('rxRan');
    expect(talk.facts.map((f) => f.key)).not.toContain('txRan');
  });

  it('NXDN talk group with split RAN', () => {
    const channel = newChannel(projectId, 'Test');
    const tgWide = newTalkGroup(projectId, 'Wide Area', 65000, 'nxdn');
    library.talkGroups.push(tgWide);
    const talk = modeTalk(
      {
        mode: 'nxdn',
        rxRan: 1,
        txRan: 2,
        ownDigitalIdId: null,
        contactRef: { kind: 'talkGroup', id: tgWide.id },
        rxGroupListId: null,
        nxdnRate: 'nxdn96',
      },
      channel,
      library,
    );
    expect(sentenceText(talk.sentence)).toBe('Talk on TG 65000 Wide Area, RAN 1, sending RAN 2.');
    expect(talk.facts.map((f) => f.key)).toEqual(['rate']);
  });

  it('NXDN private call with split RAN', () => {
    const channel = newChannel(projectId, 'Test');
    const talk = modeTalk(
      {
        mode: 'nxdn',
        rxRan: 1,
        txRan: 2,
        ownDigitalIdId: null,
        contactRef: { kind: 'digitalContact', id: contactJo.id },
        rxGroupListId: null,
      },
      channel,
      library,
    );
    expect(sentenceText(talk.sentence)).toBe(
      'Call Jo Bloggs (4321) directly, RAN 1, sending RAN 2.',
    );
    expect(talk.facts.map((f) => f.key)).not.toContain('rxRan');
    expect(talk.facts.map((f) => f.key)).not.toContain('txRan');
  });

  it('DMR with unresolved RX list id still offers empty edit state', () => {
    const channel = newChannel(projectId, 'Test');
    const talk = modeTalk(
      {
        mode: 'dmr',
        colourCode: null,
        timeslot: null,
        ownDigitalIdId: null,
        contactRef: null,
        rxGroupListId: '00000000-0000-4000-8000-000000000099',
      },
      channel,
      library,
    );
    expect(sentenceText(talk.sentence)).toBe('No DMR settings yet.');
    expect(talk.empty).toBe(true);
  });

  it('D-STAR with UR and RPT1', () => {
    const channel = newChannel(projectId, 'Test');
    const talk = modeTalk(
      { mode: 'dstar', urCall: 'CQCQCQ', rpt1Call: 'GB7XX B', rpt2Call: '' },
      channel,
      library,
    );
    expect(sentenceText(talk.sentence)).toBe('Call CQCQCQ through GB7XX B.');
    expect(talk.facts.map((f) => f.key)).toEqual([]);
  });

  it('D-STAR UR only', () => {
    const channel = newChannel(projectId, 'Test');
    const talk = modeTalk(
      { mode: 'dstar', urCall: 'CQCQCQ', rpt1Call: '', rpt2Call: '' },
      channel,
      library,
    );
    expect(sentenceText(talk.sentence)).toBe('Call CQCQCQ.');
  });

  it('YSF DG-ID', () => {
    const channel = newChannel(projectId, 'Test');
    const talk = modeTalk({ mode: 'ysf', dgId: 12, wiresDtmfId: '' }, channel, library);
    expect(sentenceText(talk.sentence)).toBe('Use DG-ID 12.');
    expect(talk.facts.map((f) => f.key)).toEqual([]);
  });

  it.each([
    [{ dgId: 12, rxDgId: 12 }, 'Use DG-ID 12. Hears only DG-ID 12.', []],
    [{ dgId: null, rxDgId: 34 }, 'Hears only DG-ID 34.', []],
    [{ dgId: 12, rxDgId: 0 }, 'Use DG-ID 12.', ['rxDgId']],
  ])('YSF receive DG-ID %o', (ids, sentence, facts) => {
    const channel = newChannel(projectId, 'Test');
    const talk = modeTalk({ mode: 'ysf', wiresDtmfId: '', ...ids }, channel, library);
    expect(sentenceText(talk.sentence)).toBe(sentence);
    expect(talk.facts.map((f) => f.key)).toEqual(facts);
  });

  it('Tetra talk group and network', () => {
    const channel = newChannel(projectId, 'Test');
    const tg9 = newTalkGroup(projectId, 'Local', 9, 'tetra');
    library.talkGroups.push(tg9);
    const talk = modeTalk(
      {
        mode: 'tetra',
        mcc: 234,
        mnc: 1,
        gssi: 9,
        colorCode: 1,
        talkGroupRef: { kind: 'talkGroup', id: tg9.id },
      },
      channel,
      library,
    );
    expect(sentenceText(talk.sentence)).toBe('Talk on TG 9 Local, network 234-1.');
    expect(talk.facts.map((f) => f.key).sort()).toEqual(['colourCode', 'gssi']);
  });

  it('Tetra gssi only', () => {
    const channel = newChannel(projectId, 'Test');
    const talk = modeTalk(
      {
        mode: 'tetra',
        mcc: null,
        mnc: null,
        gssi: 12345,
        colorCode: null,
        talkGroupRef: null,
      },
      channel,
      library,
    );
    expect(sentenceText(talk.sentence)).toBe('Talk on TG 12345.');
  });

  it('P25 with nothing set', () => {
    const channel = newChannel(projectId, 'Test');
    expect(
      sentenceText(
        modeTalk(
          { mode: 'p25' } as unknown as import('@core/models/library.ts').ChannelModeProfile,
          channel,
          library,
        ).sentence,
      ),
    ).toBe('No P25 settings yet.');
  });

  it('describes the M17 destination and CAN, with filtering as a separate fact', () => {
    const channel = newChannel(projectId, 'Test');
    const talk = modeTalk(
      { mode: 'm17', can: 3, destination: 'ECHO', playEveryCan: true },
      channel,
      library,
    );
    expect(sentenceText(talk.sentence)).toBe('Calls ECHO on CAN 3.');
    expect(strongTexts(talk.sentence)).toEqual(['ECHO', 'CAN 3']);
    expect(talk.facts).toEqual([{ key: 'listen', label: 'Listen', value: 'Every CAN' }]);
    expect(talk.empty).toBe(false);
    expect(sentenceText(modeTalk(defaultModeProfile('m17'), channel, library).sentence)).toBe(
      'Calls ALL on CAN 0.',
    );
  });

  it('nothing set on DMR', () => {
    const channel = newChannel(projectId, 'Test');
    const talk = modeTalk(
      {
        mode: 'dmr',
        colourCode: null,
        timeslot: null,
        ownDigitalIdId: null,
        contactRef: null,
        rxGroupListId: null,
      },
      channel,
      library,
    );
    expect(sentenceText(talk.sentence)).toBe('No DMR settings yet.');
    expect(talk.empty).toBe(true);
  });

  it('drops unresolved contact refs from the sentence', () => {
    const channel = newChannel(projectId, 'Test');
    const talk = modeTalk(
      {
        mode: 'dmr',
        colourCode: 1,
        timeslot: 2,
        ownDigitalIdId: null,
        contactRef: { kind: 'talkGroup', id: 'missing-id' },
        rxGroupListId: null,
      },
      channel,
      library,
    );
    expect(sentenceText(talk.sentence)).toBe('Timeslot 2, colour code 1.');
  });

  it('sentence copy never names vendors or CPS tools', () => {
    const channel = {
      ...newChannel(projectId, 'Test'),
      rxFrequency: 439_550_000,
      txFrequency: 430_550_000,
    };
    const blob = [
      sentenceText(
        modeTalk(
          { mode: 'fm', rxTone: '94.8', txTone: '94.8', squelch: null, bandwidthKHz: null },
          channel,
          library,
        ).sentence,
      ),
      sentenceText(
        modeTalk(
          {
            mode: 'dmr',
            colourCode: 1,
            timeslot: 2,
            ownDigitalIdId: null,
            contactRef: { kind: 'talkGroup', id: tgScotland.id },
            rxGroupListId: rxList.id,
          },
          channel,
          library,
        ).sentence,
      ),
      sentenceText(
        modeTalk(
          { mode: 'dstar', urCall: 'CQCQCQ', rpt1Call: 'GB7XX', rpt2Call: '' },
          channel,
          library,
        ).sentence,
      ),
      sentenceText(
        modeTalk(
          { mode: 'p25' } as unknown as import('@core/models/library.ts').ChannelModeProfile,
          channel,
          library,
        ).sentence,
      ),
    ].join('\n');
    expect(blob).not.toMatch(/Anytone|DM-?32|OpenGD77|RadioFoundry|\bcps\b/i);
  });
});

describe('P25 talk', () => {
  const library = emptyLibrary();
  const tg = newTalkGroup(projectId, 'Local', 1, 'p25');
  const contact = newDigitalContact(projectId, 'Alex', 123, 'p25');
  library.talkGroups.push(tg);
  library.digitalContacts.push(contact);
  const channel = newChannel(projectId, 'Test');
  const p = {
    mode: 'p25' as const,
    rxNac: 0x293,
    txNac: null,
    ownDigitalIdId: null,
    contactRef: null,
  };
  it('P25 talk group sentence', () =>
    expect(
      sentenceText(
        modeTalk({ ...p, contactRef: { kind: 'talkGroup', id: tg.id } }, channel, library).sentence,
      ),
    ).toBe('Talk on TG 1 Local, NAC 293.'));
  it('P25 private call sentence', () =>
    expect(
      sentenceText(
        modeTalk({ ...p, contactRef: { kind: 'digitalContact', id: contact.id } }, channel, library)
          .sentence,
      ),
    ).toBe('Call Alex (123) directly, NAC 293.'));
  it('P25 split NAC sentence', () =>
    expect(sentenceText(modeTalk({ ...p, txNac: 0x2a3 }, channel, library).sentence)).toBe(
      'NAC 293, sending NAC 2A3.',
    ));
});
