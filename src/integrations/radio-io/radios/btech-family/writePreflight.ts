import type { RadioPreflightResult, RadioSession } from '../../types.ts';
import { BtechCloneProtocol } from './protocol.ts';
import type { BtechLayout } from './layout.ts';

/** Reads the ident the session already holds; sends no frame. Band limits arrive later as a finding. */
export function btechWritePreflight(
  layout: BtechLayout,
): (session: RadioSession) => Promise<RadioPreflightResult> {
  return async (session) => {
    const ident = session.radio instanceof BtechCloneProtocol ? session.radio.getLastIdent() : null;
    const fp = layout.fingerprints[0]!;
    const found =
      ident !== null &&
      Array.from({ length: Math.max(0, ident.length - fp.length + 1) }).some((_, i) =>
        fp.every((b, j) => ident[i + j] === b),
      );
    return {
      identity: { model: layout.protocolLabel },
      rows: [
        { label: 'Model', value: layout.protocolLabel },
        {
          label: 'Ident',
          value: found ? 'WP3094 (shared with Anysecu WP-9900 and QYT KT-9900)' : 'Not read',
          status: found ? 'ok' : 'warn',
        },
      ],
    };
  };
}
