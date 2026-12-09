/**
 * Browser radio I/O — Web Serial transport + reusable protocol kit + radio registry.
 *
 * Architecture: docs/features/radio-read-write/protocol-kit-architecture.md
 */

export { bleLinksForProfile } from './types.ts';

export type {
  BlockCodec,
  BytePipe,
  CloneImageRadio,
  IdentResult,
  MemoryMap,
  ProgressFn,
  ProgressUpdate,
  RadioCapabilities,
  RadioCompatibleProfile,
  RadioDescriptor,
  RadioHydrationHooks,
  RadioSession,
  RadioWriteStrategy,
} from './types.ts';

export type {
  WriteVerifyCaptureResult,
  WriteVerifyDebugContext,
  WriteVerifyHooks,
  WriteVerifyKeptCompareResult,
  WriteVerifyKeptSnapshot,
  WriteVerifyMismatch,
  WriteVerifyPendingPayload,
  WriteVerifyRegionGroup,
  WriteVerifyRegionRow,
  WriteVerifyResult,
  WriteVerifyStagingChunk,
  WriteVerifyStagingSnapshot,
  WriteVerifyStagingSnapshotJson,
} from './writeVerify.ts';
export {
  deserializeWriteVerifyStagingSnapshot,
  serializeWriteVerifyStagingSnapshot,
} from './writeVerify.ts';

export type { RadioChannelDto, RadioTone } from './radioChannelDto.ts';
export type {
  RadioAprsDto,
  RadioDigitalContactDto,
  RadioRxGroupDto,
  RadioScanListDto,
  RadioTalkGroupDto,
  RadioWriteOrganisation,
  RadioWriteProjection,
  RadioZoneDto,
} from './radioWriteProjection.ts';

export * from './kit/index.ts';
export * from './transport/index.ts';
export * from './firmware/index.ts';
export {
  getRadioDescriptor,
  isProfileCompatibleWithAnyRadio,
  listDescriptorsForProfile,
  listRadioDescriptors,
} from './registry.ts';
export {
  UV5R_MINI_DESCRIPTOR,
  UV5R_MINI_MODEL_ID,
  createUv5rMiniProtocol,
  extractUv5rMiniHydration,
  mergeChannelsIntoUv5rMiniHydration,
  memoryMapFromUv5rMiniHydration,
  summariseUv5rMiniClone,
} from './radios/uv5r-mini/index.ts';
export {
  DM32UV_DESCRIPTOR,
  DM32UV_MODEL_ID,
  createDm32uvProtocol,
  extractDm32uvHydration,
  mergeChannelsIntoDm32uvHydration,
  summariseDm32uvClone,
} from './radios/dm32uv/index.ts';

// Optional BLE BytePipe (same interface) — deferred; see epic #594.
