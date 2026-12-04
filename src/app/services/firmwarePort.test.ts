import { describe, expect, it } from 'vitest';

import { isCapacitorFirmwarePort, type FirmwarePort } from './firmwarePort.ts';

describe('isCapacitorFirmwarePort', () => {
  it('is false, not a throw, for a missing port', () => {
    expect(isCapacitorFirmwarePort(undefined as unknown as FirmwarePort)).toBe(false);
    expect(isCapacitorFirmwarePort(null as unknown as FirmwarePort)).toBe(false);
  });
  it('recognises a Capacitor port and not a Web Serial one', () => {
    expect(
      isCapacitorFirmwarePort({ transport: 'capacitor', device: {} } as unknown as FirmwarePort),
    ).toBe(true);
    expect(isCapacitorFirmwarePort({} as unknown as FirmwarePort)).toBe(false);
  });
});
