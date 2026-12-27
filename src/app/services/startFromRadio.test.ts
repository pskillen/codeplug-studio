import { describe, expect, it, onTestFinished } from 'vitest';
import { UV5R_MINI_DESCRIPTOR } from '@integrations/radio-io/radios/uv5r-mini/descriptor.ts';
import {
  firmwareFlashOfferedForTarget,
  listReadableRadios,
  modFirmwareLabelForTarget,
  radioTargetHasWrite,
  suggestedProjectName,
} from './startFromRadio.ts';

describe('startFromRadio', () => {
  it('lists each readable radio model once, with every firmware the read understands', () => {
    const radios = listReadableRadios();
    expect(radios.map((r) => [r.id, r.firmwareLabels])).toEqual([
      ['baofeng-uv5r-mini', ['Stock', 'MM9PDY']],
      ['qyt-kt-wp12', ['Stock']],
      ['qyt-kt-wp12-mm9pdy', ['MM9PDY']],
    ]);
    expect(radios[0]).toMatchObject({
      label: 'Baofeng UV-5R Mini',
      firmwareLabels: ['Stock', 'MM9PDY'],
      egress: { formatId: 'radio-io', profileId: 'radio-io-uv5r-mini' },
    });
  });

  it('leaves out firmware this site does not offer', () => {
    expect(listReadableRadios((fw) => !fw.prodHidden).map((r) => r.id)).toEqual([
      'baofeng-uv5r-mini',
      'qyt-kt-wp12',
    ]);
  });

  it('knows which targets Studio only reads', () => {
    expect(radioTargetHasWrite('qyt-kt-wp12')).toBe(true);
    expect(radioTargetHasWrite('qyt-kt-wp12-mm9pdy')).toBe(true);
    UV5R_MINI_DESCRIPTOR.writeUnavailable = true;
    onTestFinished(() => void delete UV5R_MINI_DESCRIPTOR.writeUnavailable);
    expect(radioTargetHasWrite('baofeng-uv5r-mini')).toBe(false);
  });

  it('suggests a project name from the model', () => {
    expect(suggestedProjectName(listReadableRadios()[0]!)).toBe('My UV-5R Mini');
  });

  it('knows the modded firmware label and whether the flasher is offered', () => {
    expect(modFirmwareLabelForTarget('baofeng-uv5r-mini')).toBe('MM9PDY');
    expect(firmwareFlashOfferedForTarget('baofeng-uv5r-mini', 'dev')).toBe(true);
    expect(firmwareFlashOfferedForTarget('unknown', 'dev')).toBe(false);
  });
});
