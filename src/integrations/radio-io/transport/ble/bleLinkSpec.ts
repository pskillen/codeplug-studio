/**
 * Radio-neutral description of a Bluetooth LE link. Radio modules supply a spec; nothing under `transport/`
 * knows any radio.
 */

/** Full 128-bit lowercase UUID string. */
export type BleUuid = string;

/** Expand a 16-bit assigned number (0xffe0) to its full 128-bit UUID. */
export function bleUuid16(short: number): BleUuid {
  return `0000${short.toString(16).padStart(4, '0')}-0000-1000-8000-00805f9b34fb`;
}

/** One scan filter offered in the device chooser. */
export interface BleRequestFilter {
  readonly name?: string;
  readonly namePrefix?: string;
  readonly services?: readonly BleUuid[];
}

/** Everything the byte pipe needs to know about one radio's Bluetooth link. */
export interface BleLinkSpec {
  /**
   * Radio target profiles whose Write and Restore over this link have never been tried on a radio. `prodDisabled` is
   * their own prod flag, whatever the link's other flags say. Before connecting, the operator reads `warning` and
   * ticks `label`.
   */
  untriedWrite?: {
    profileIds: readonly string[];
    prodDisabled: boolean;
    warning: string;
    label: string;
  };
  /**
   * The one refusal of a Write or Restore the operator may confirm past: the interlock key it throws, and the copy of
   * the unticked box offered with it.
   */
  writeConfirm?: { interlockKey: string; label: string; note: string };
  readonly id: string;
  readonly requestFilters: readonly BleRequestFilter[] | 'accept-all';
  /** Found after connect, or the spec does not match. */
  readonly serviceUuid: BleUuid;
  readonly writeCharacteristicUuid: BleUuid;
  /** May equal the write characteristic. */
  readonly notifyCharacteristicUuid: BleUuid;
  readonly writeMode: 'with-response' | 'without-response';
  /** Largest piece handed to one GATT write. */
  readonly chunkBytes: number;
  readonly interChunkDelayMs: number;
  /** Wait after notifications start, before open resolves. */
  readonly notifySettleMs: number;
  /** Largest single pipe.write(); refused above. */
  readonly maxWriteBytes: number;
  readonly pairing: 'none' | 'passkey';
  /** Protocol hint: payload per write frame on this link. */
  readonly writeFrameBytes?: number;
  /** Protocol hint: floor for a write-ACK wait. */
  readonly ackTimeoutMs?: number;
  /** Protocol hint: first Write estimate. */
  readonly nominalBytesPerSecond?: number;
  /** UI copy: how to put the radio in Bluetooth mode and what the chooser shows. Carried by the radio. */
  readonly connectHint?: string;
  /** UI copy: what a Bluetooth read cannot see. Carried by the radio. */
  readonly readNote?: string;
  /** UI copy: what the Done step says after a Write over this link (e.g. a mode the radio was left in). Carried by the radio. */
  readonly doneNote?: string;
  /** UI copy: what the Restore Review step says about this link. Carried by the radio. */
  readonly restoreReviewNote?: string;
  /** App: hide the Bluetooth choice on prod (developer mode shows it). */
  readonly prodDisabled?: boolean;
  /** App: hide Write/Restore over this link on prod. */
  readonly prodWriteDisabled?: boolean;
}

/** A device the operator granted, by the backend that will drive it. */
export type GrantedBleDevice =
  | { readonly backend: 'web-bluetooth'; readonly device: BluetoothDevice }
  | { readonly backend: 'capacitor-ble'; readonly deviceId: string; readonly name?: string };
