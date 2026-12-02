/**
 * KT-WP12 Check write: reads the whole image back and compares the bytes Write sent, plus the span above
 * `uploadEnd` against its pre-write read (a "Never written" group that proves the fence on hardware).
 */
import type {
  WriteVerifyCaptureResult,
  WriteVerifyDebugContext,
  WriteVerifyHooks,
  WriteVerifyPendingPayload,
  WriteVerifyRegionGroup,
  WriteVerifyResult,
} from '../../writeVerify.ts';
import type { RadioSession } from '../../types.ts';
import {
  buildWriteVerifyResult,
  compareStagingAgainstLookup,
  formatWriteVerifyDebugMarkdown,
  memoryMapByteLookup,
  regionAtFromManifest,
  summarizeWriteVerifyRegions,
} from '../../writeVerifyCompare.ts';
import type { BtechLayout } from './layout.ts';
import { BtechCloneProtocol } from './protocol.ts';
import { buildBtechRegionManifest } from './writeRole.ts';

const GROUPS: readonly WriteVerifyRegionGroup[] = [
  { id: 'replaced', label: 'Written from build' },
  { id: 'kept', label: 'Retained from radio' },
  { id: 'never-written', label: 'Never written' },
];

interface NeverWrittenKept {
  start: number;
  bytes: number[];
}

export function createBtechWriteVerifyHooks(layout: BtechLayout): WriteVerifyHooks {
  const manifest = buildBtechRegionManifest(layout);
  return {
    // Pending the owner's bench check: the radio keeps its session open after Write.
    requiresCrossSessionReconnect: false,

    captureAfterUpload(session: RadioSession): WriteVerifyCaptureResult | undefined {
      if (!(session.radio instanceof BtechCloneProtocol)) return undefined;
      const staging = session.radio.takeUploadStagingSnapshot();
      if (!staging) return undefined;
      const never = session.radio.takeNeverWrittenSnapshot();
      return {
        staging,
        ...(never
          ? {
              kept: {
                btechNeverWritten: { start: never.start, bytes: Array.from(never.bytes) },
              },
            }
          : {}),
      };
    },

    async runVerify(session, pending: WriteVerifyPendingPayload, opts): Promise<WriteVerifyResult> {
      if (!(session.radio instanceof BtechCloneProtocol)) {
        throw new Error(`Write verify is only supported for ${layout.protocolLabel}.`);
      }
      const started = performance.now();
      const image = await session.radio.download({
        onProgress: opts?.onProgress,
        signal: opts?.signal,
      });
      const elapsedMs = Math.round(performance.now() - started);
      const never = pending.kept?.['btechNeverWritten'] as NeverWrittenKept | undefined;
      const chunks = [...pending.staging.chunks];
      if (never) {
        for (let o = 0; o < never.bytes.length; o += layout.writeBlockSize) {
          chunks.push({
            address: never.start + o,
            data: Uint8Array.from(never.bytes.slice(o, o + layout.writeBlockSize)),
          });
        }
      }
      const combined = { capturedAt: pending.staging.capturedAt, chunks };
      const mismatches = compareStagingAgainstLookup(combined, memoryMapByteLookup(image), (addr) =>
        regionAtFromManifest(manifest, addr),
      );
      const regions = summarizeWriteVerifyRegions(combined, mismatches, manifest, (id) => {
        const region = manifest.find((r) => r.id === id);
        return region
          ? Math.max(0, Math.min(region.start + region.length, image.size) - region.start)
          : 0;
      });
      return buildWriteVerifyResult({
        model: layout.radioModelId,
        elapsedMs,
        totalBytesRead: image.size,
        staging: combined,
        mismatches,
        regions,
        regionGroups: GROUPS,
      });
    },

    formatDebugMarkdown(result: WriteVerifyResult, context: WriteVerifyDebugContext): string {
      return formatWriteVerifyDebugMarkdown(result, context, [
        `${layout.protocolLabel} verify reads the whole 0x${layout.imageSize.toString(16).toUpperCase()} image back; 0x${layout.uploadEnd.toString(16).toUpperCase()} and above must match the pre-write read.`,
      ]);
    },
  };
}
