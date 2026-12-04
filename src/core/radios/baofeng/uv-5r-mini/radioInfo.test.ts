import { describe, expect, it } from 'vitest';
import { uv5rMiniStockProjection } from './firmware.ts';
import {
  uv5rMiniVariantOfBase,
  uv5rMiniAnswerOptions,
  uv5rMiniLayoutFromRadioInfo,
  UV5RMINI_RADIO_LAYOUT_QUESTION,
} from './radioInfo.ts';
import { UV5RMINI_STOCK_BASES } from './stockBases.ts';
import { fromHex, RADIO_REPORT_EXAMPLE_HEX } from './__fixtures__/radioReportFrame.ts';

describe('UV-5R Mini radio identity', () => {
  it('resolves all three stock tuples to their own bases', () => {
    for (const b of UV5RMINI_STOCK_BASES) {
      expect(
        uv5rMiniLayoutFromRadioInfo({
          suffix: b.suffix,
          firmware: b.firmware,
          hardware: b.hardware,
        }),
      ).toEqual({ kind: 'layout', layout: b.layout, codeBase: b.base });
    }
    expect(
      uv5rMiniLayoutFromRadioInfo({ suffix: ' nrfb ', firmware: '0.05', hardware: '1.7' }),
    ).toMatchObject({ kind: 'layout', codeBase: 'nrfb-v0.05' });
  });

  it('waits for all three answers and refuses an unlisted tuple', () => {
    for (const answers of [
      { suffix: '', firmware: 'V0.05', hardware: 'V1.7' },
      { suffix: 'NRFB', firmware: '', hardware: 'V1.7' },
      { suffix: 'NRFB', firmware: 'V0.05', hardware: '' },
    ]) {
      expect(uv5rMiniLayoutFromRadioInfo(answers)).toEqual({ kind: 'incomplete' });
    }
    expect(
      uv5rMiniLayoutFromRadioInfo({ suffix: 'NRF', firmware: 'V0.05', hardware: 'V1.7' }),
    ).toMatchObject({ kind: 'refused' });
    expect(
      uv5rMiniLayoutFromRadioInfo({ suffix: 'NRFB', firmware: 'V0.05', hardware: 'Other' }),
    ).toMatchObject({ kind: 'refused' });
  });

  it('a synthetic fourth row supplies identity, stock and layout without a new branch', () => {
    const row = {
      ...UV5RMINI_STOCK_BASES[0]!,
      base: 'test-base',
      suffix: 'TEST',
      firmware: 'V9.9',
      hardware: 'V9.8',
      layout: 'L3' as const,
      fileName: 'test.ufw',
    };
    const rows = [...UV5RMINI_STOCK_BASES, row];
    expect(
      uv5rMiniLayoutFromRadioInfo(
        { suffix: row.suffix, firmware: row.firmware, hardware: row.hardware },
        rows,
      ),
    ).toEqual({ kind: 'layout', layout: row.layout, codeBase: row.base });
    expect(uv5rMiniAnswerOptions(rows)).toMatchObject({
      suffix: expect.arrayContaining(['TEST']),
      firmware: expect.arrayContaining(['V9.9']),
      hardware: expect.arrayContaining(['V9.8']),
    });
    expect(uv5rMiniStockProjection(rows).alsoAccepts.at(-1)).toMatchObject({
      baseName: row.base,
      members: [{ fileName: row.fileName }],
    });
    expect(uv5rMiniStockProjection(rows).layouts).toContain(row.layout);
  });

  it('says where each line is: Hardware on Radio Info, the suffix on the hold-8 start-up screen', () => {
    const q = UV5RMINI_RADIO_LAYOUT_QUESTION;
    expect(q.firmwareHelp).toBeUndefined();
    expect(q.hardwareHelp).toBe('From Radio Info (MENU → Radio Info).');
    expect(q.suffixLabel).toBe('Suffix');
    expect(q.suffixHelp).toBe(
      'Not on Radio Info. Switch the radio off, then hold 8 while switching it on: for about a second it shows 5RMINI NRF or 5RMINI NRFB, then boots normally. Repeat it, or film the screen with your phone, if you miss it.',
    );
  });

  it('names the variant of a base by its suffix', () => {
    expect(uv5rMiniVariantOfBase('nrf-v0.27')).toBe('nrf');
    expect(uv5rMiniVariantOfBase('nrfb-v0.04')).toBe('nrfb');
    expect(uv5rMiniVariantOfBase('synthetic')).toBeUndefined();
  });

  it('reads the radio report first and asks all three questions for stock', () => {
    const q = UV5RMINI_RADIO_LAYOUT_QUESTION;
    expect(q.omitFirmwareLine).not.toBe(true);
    expect(q.firmwareOptions).toEqual(uv5rMiniAnswerOptions().firmware);
    expect(q.report!.resolve(new Uint8Array(64).fill(0xff))).toBeNull();
    expect(q.report!.resolve(fromHex(RADIO_REPORT_EXAMPLE_HEX))).toMatchObject({
      kind: 'layout',
      layout: 'L2',
    });
  });
});
