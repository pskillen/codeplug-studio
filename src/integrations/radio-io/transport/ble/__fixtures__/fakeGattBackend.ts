import { RadioClosedError, RadioLinkAuthError } from '../../../kit/errors.ts';
import type { GattBackend, GattBackendConnection } from '../blePipe.ts';
import { bleLinkAuthMessage, type BleLinkSpec, type GrantedBleDevice } from '../bleLinkSpec.ts';

/** A fake GATT backend for tests: scripted services, a write log, and pushed notifications. */
export class FakeGattBackend implements GattBackend, GattBackendConnection {
  /** Service UUIDs the fake device "has". */
  services: string[];
  /** Every chunk written, in order. */
  readonly writes: { chunk: Uint8Array; withResponse: boolean }[] = [];
  /** Called after each written chunk. */
  onWrite?: (chunk: Uint8Array) => void;
  /** When true, writes reject as an authentication failure. */
  authRefuse = false;
  /** When true, starting notifications rejects as an authentication failure. */
  notifyAuthRefuse = false;
  /** When set, writes reject with this error (after the auth check). */
  writeError?: Error;
  spec!: BleLinkSpec;
  notifyStarted = false;
  disconnected = false;
  private onNotify?: (b: Uint8Array) => void;
  private onCut?: () => void;

  constructor(services: string[]) {
    this.services = services;
  }

  async connect(
    _device: GrantedBleDevice,
    specs: readonly BleLinkSpec[],
  ): Promise<GattBackendConnection> {
    const spec = specs.find((s) => this.services.includes(s.serviceUuid));
    if (!spec)
      throw new RadioClosedError('The radio does not offer the expected Bluetooth service.');
    this.spec = spec;
    return this;
  }

  async write(chunk: Uint8Array, withResponse: boolean): Promise<void> {
    if (this.authRefuse) throw new RadioLinkAuthError(bleLinkAuthMessage(this.spec));
    if (this.writeError) throw this.writeError;
    this.writes.push({ chunk: chunk.slice(), withResponse });
    this.onWrite?.(chunk);
  }

  async startNotifications(onNotify: (b: Uint8Array) => void): Promise<void> {
    if (this.notifyAuthRefuse) throw new RadioLinkAuthError(bleLinkAuthMessage(this.spec));
    this.onNotify = onNotify;
    this.notifyStarted = true;
  }

  onDisconnect(cb: () => void): void {
    this.onCut = cb;
  }

  async disconnect(): Promise<void> {
    this.disconnected = true;
  }

  /** Push one notification. */
  notify(bytes: Uint8Array): void {
    this.onNotify?.(bytes.slice());
  }

  /** Push `bytes` as several notifications of at most `size` bytes. */
  notifyChunked(bytes: Uint8Array, size: number): void {
    for (let o = 0; o < bytes.length; o += size) this.notify(bytes.slice(o, o + size));
  }

  /** Drop the link from the radio's side. */
  cut(): void {
    this.disconnected = true;
    this.onCut?.();
  }
}

/** A granted device for tests; the fake ignores it. */
export const FAKE_DEVICE: GrantedBleDevice = { backend: 'capacitor-ble', deviceId: 'fake' };

/** Build a {@link FakeGattBackend} that offers `services`. */
export function fakeGattBackend(services: string[]): FakeGattBackend {
  return new FakeGattBackend(services);
}
