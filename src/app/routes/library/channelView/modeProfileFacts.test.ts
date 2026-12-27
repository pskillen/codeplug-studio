import { describe, expect, it } from 'vitest';
import { emptyLibrary, newTalkGroup } from '@core/domain/factories.ts';
import { defaultModeProfile } from '@core/domain/modeProfiles.ts';
import { modeProfileFacts } from './modeProfileFacts.ts';

const projectId = '11111111-1111-4111-8111-111111111111';

describe('modeProfileFacts', () => {
  it('shows M17 broadcast and CAN filtering defaults', () => {
    expect(modeProfileFacts(defaultModeProfile('m17'), emptyLibrary())).toEqual([
      { key: 'can', label: 'CAN', value: '0', mono: true },
      { key: 'destination', label: 'Destination', value: 'ALL', mono: true },
      { key: 'listen', label: 'Listen', value: 'This CAN only' },
    ]);
  });

  it('collapses matching analog tones and hides unset fields', () => {
    const facts = modeProfileFacts(
      { mode: 'fm', rxTone: '110.9', txTone: '110.9', squelch: null, bandwidthKHz: 12.5 },
      emptyLibrary(),
    );
    expect(facts).toEqual([
      { key: 'tone', label: 'Tone', value: '110.9', mono: true },
      { key: 'bandwidth', label: 'Bandwidth', value: '12.5 kHz' },
    ]);
  });

  it('shows TX before RX when tones differ, and nothing for no tones', () => {
    expect(
      modeProfileFacts(
        { mode: 'fm', rxTone: 'none', txTone: '77.0', squelch: null, bandwidthKHz: null },
        emptyLibrary(),
      ),
    ).toEqual([{ key: 'txTone', label: 'TX tone', value: '77.0', mono: true }]);
    expect(
      modeProfileFacts(
        { mode: 'fm', rxTone: 'none', txTone: 'none', squelch: null, bandwidthKHz: null },
        emptyLibrary(),
      ),
    ).toEqual([]);
  });

  it('resolves the DMR talk group by id', () => {
    const library = emptyLibrary();
    const tg = newTalkGroup(projectId, 'Scotland', 2355);
    library.talkGroups.push(tg);
    const facts = modeProfileFacts(
      {
        mode: 'dmr',
        colourCode: 1,
        timeslot: 2,
        ownDigitalIdId: null,
        contactRef: { kind: 'talkGroup', id: tg.id },
        rxGroupListId: null,
      },
      library,
    );
    expect(facts).toEqual([
      { key: 'colourCode', label: 'Colour code', value: '1', mono: true },
      { key: 'timeslot', label: 'Timeslot', value: 'TS2' },
      { key: 'talkGroup', label: 'Talk group', value: 'Scotland' },
    ]);
  });
});

it('P25 facts: same NAC, split, Any, null TX, squelch, talkaround', () => {
  const p = {
    mode: 'p25' as const,
    rxNac: 0x293,
    txNac: null,
    ownDigitalIdId: null,
    contactRef: null,
  };
  expect(modeProfileFacts(p, emptyLibrary()).map((f) => [f.key, f.value])).toEqual([
    ['nac', '293'],
  ]);
  expect(
    modeProfileFacts(
      { ...p, txNac: 0x2a3, squelchMode: 'selective', operatingMode: 'direct' },
      emptyLibrary(),
    ).map((f) => [f.key, f.value]),
  ).toEqual([
    ['rxNac', '293'],
    ['txNac', '2A3'],
    ['squelch', 'Selective'],
    ['talkaround', 'Direct'],
  ]);
  expect(
    modeProfileFacts({ ...p, rxNac: 0xf7e }, emptyLibrary()).map((f) => [f.key, f.value]),
  ).toEqual([
    ['rxNac', 'Any'],
    ['txNac', '293'],
  ]);
});

it('YSF facts: both DG-IDs and the PTT voice', () => {
  const facts = (partial: object) =>
    modeProfileFacts({ mode: 'ysf', dgId: 12, wiresDtmfId: '', ...partial }, emptyLibrary()).map(
      (f) => [f.label, f.value],
    );
  expect(facts({})).toEqual([['TX DG-ID', '12']]);
  expect(facts({ rxDgId: 0, voiceMode: 'vw' })).toEqual([
    ['TX DG-ID', '12'],
    ['RX DG-ID', 'Every DG-ID'],
    ['PTT voice', 'VW'],
  ]);
});
