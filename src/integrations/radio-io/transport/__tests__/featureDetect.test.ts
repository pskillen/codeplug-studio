import { afterEach, describe, expect, it, vi } from 'vitest';
import { Capacitor } from '@capacitor/core';
import {
  BLUETOOTH_OFF_MESSAGE,
  getRadioBleUnsupportedMessage,
  isCapacitorBleSupported,
  isRadioBleSupported,
  isWebBluetoothSupported,
  getRadioSerialUnsupportedMessage,
  isCapacitorSerialSupported,
  isRadioSerialSupported,
  isWebSerialSupported,
} from '../featureDetect.ts';

describe('featureDetect', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('detects Web Serial when navigator.serial exists', () => {
    const originalNavigator = globalThis.navigator;
    try {
      Object.defineProperty(globalThis, 'navigator', {
        value: { serial: {} },
        writable: true,
        configurable: true,
      });
      expect(isWebSerialSupported()).toBe(true);
    } finally {
      Object.defineProperty(globalThis, 'navigator', {
        value: originalNavigator,
        writable: true,
        configurable: true,
      });
    }
  });

  it('detects Capacitor serial on native platforms', () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    expect(isCapacitorSerialSupported()).toBe(true);
    expect(isRadioSerialSupported()).toBe(true);
  });

  it('provides platform-aware unsupported messages', () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(false);
    const msg = getRadioSerialUnsupportedMessage();
    expect(msg).toContain('On desktop, use Chrome or Edge');
    expect(msg).toContain('Codeplug Studio companion app');
  });

  it('detects Web Bluetooth', () => {
    vi.stubGlobal('navigator', { bluetooth: { requestDevice: () => {} } });
    expect(isWebBluetoothSupported()).toBe(true);
    expect(isRadioBleSupported()).toBe(true);
    vi.stubGlobal('navigator', {});
    expect(isWebBluetoothSupported()).toBe(false);
    vi.unstubAllGlobals();
  });

  it('detects Capacitor BLE only on android', () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('android');
    expect(isCapacitorBleSupported()).toBe(true);
    vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios');
    expect(isCapacitorBleSupported()).toBe(false);
  });

  it('has the exact Bluetooth messages', () => {
    expect(getRadioBleUnsupportedMessage()).toBe(
      'Bluetooth needs Chrome or Edge on a computer or Android phone, or the Codeplug Studio Android app.',
    );
    expect(BLUETOOTH_OFF_MESSAGE).toBe(
      'Bluetooth is off on this device. Turn it on and try again.',
    );
  });
});
