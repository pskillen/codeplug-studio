import { describe, expect, it } from 'vitest';
import { bleLinksForProfile } from '../../types.ts';
import { UV5R_MINI_FFE0_LINK, UV5R_MINI_NUS_LINK } from './bleLinks.ts';
import { UV5R_MINI_DESCRIPTOR } from './descriptor.ts';
import { UV5R_MINI_MM9PDY_PROFILE_ID, UV5R_MINI_OPEN_PROFILE_ID } from './zoneBackup.ts';

describe('UV-5R Mini Bluetooth links', () => {
  it('pins the Open-UV5R-Mini Nordic UART link', () => {
    expect(UV5R_MINI_NUS_LINK).toMatchObject({
      id: 'uv5r-mini-nus',
      serviceUuid: '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
      writeCharacteristicUuid: '6e400002-b5a3-f393-e0a9-e50e24dcca9e',
      notifyCharacteristicUuid: '6e400003-b5a3-f393-e0a9-e50e24dcca9e',
      requestFilters: [{ services: ['6e400001-b5a3-f393-e0a9-e50e24dcca9e'] }],
      writeMode: 'with-response',
      chunkBytes: 20,
      maxWriteBytes: 0x84,
      pairing: 'passkey',
      writeFrameBytes: 0x40,
      prodDisabled: true,
      prodWriteDisabled: true,
    });
    expect(UV5R_MINI_NUS_LINK.pairingHint).toContain('KEY');
    expect(UV5R_MINI_FFE0_LINK.pairing).toBe('none');
    expect(UV5R_MINI_FFE0_LINK.writeFrameBytes).toBe(0x80);
  });

  it('carries the ident-timeout copy of each link', () => {
    expect(UV5R_MINI_FFE0_LINK.identTimeoutHint).toContain('Wireless Cps');
    expect(UV5R_MINI_NUS_LINK.identTimeoutHint).toContain('BT CHIRP');
    expect(UV5R_MINI_NUS_LINK.identTimeoutHint).not.toContain('Wireless Cps');
    expect(UV5R_MINI_FFE0_LINK.readNote).toBeUndefined();
  });

  it('lists FFE0 first, then NUS', () => {
    expect(UV5R_MINI_DESCRIPTOR.bleLinks).toEqual([UV5R_MINI_FFE0_LINK, UV5R_MINI_NUS_LINK]);
  });

  it('bleLinksForProfile', () => {
    const d = UV5R_MINI_DESCRIPTOR;
    expect(UV5R_MINI_OPEN_PROFILE_ID).toBe('radio-io-uv5r-mini-open');
    expect(bleLinksForProfile(d, UV5R_MINI_OPEN_PROFILE_ID)).toEqual([UV5R_MINI_NUS_LINK]);
    expect(bleLinksForProfile(d, UV5R_MINI_MM9PDY_PROFILE_ID)).toEqual([UV5R_MINI_FFE0_LINK]);
    expect(bleLinksForProfile(d, 'radio-io-uv5r-mini')).toEqual([UV5R_MINI_FFE0_LINK]);
    expect(bleLinksForProfile(d)).toEqual([UV5R_MINI_FFE0_LINK, UV5R_MINI_NUS_LINK]);
    expect(bleLinksForProfile({ bleLinks: [UV5R_MINI_NUS_LINK] }, 'x')).toEqual([
      UV5R_MINI_NUS_LINK,
    ]);
    expect(bleLinksForProfile(undefined)).toEqual([]);
  });
});
