/**
 * BTech family planned stages. Labels equal the `stage` strings the Write emits: 'Pre-write read'
 * (`prepareWriteImage`) and 'Upload' (`upload`); Restore emits 'Restore'. Weights are bytes on the wire including framing:
 * a read costs a 5-byte request and a 5-byte reply header per block, a write a 5-byte header and ACK.
 */
import type { PlannedStage, RadioOperation, RadioPlanContext } from '../../types.ts';
import type { BtechLayout } from './layout.ts';

export function createBtechPlanStages(
  layout: BtechLayout,
): (op: RadioOperation, ctx: RadioPlanContext) => PlannedStage[] {
  return (op) =>
    op === 'write'
      ? [
          {
            label: 'Pre-write read',
            weight: layout.imageSize + (layout.imageSize / layout.readBlockSize) * 10,
          },
          {
            label: 'Upload',
            weight: layout.uploadEnd + (layout.uploadEnd / layout.writeBlockSize) * 6,
          },
        ]
      : op === 'restore'
        ? [
            {
              label: 'Restore',
              weight: layout.uploadEnd + (layout.uploadEnd / layout.writeBlockSize) * 6,
            },
          ]
        : [];
}
