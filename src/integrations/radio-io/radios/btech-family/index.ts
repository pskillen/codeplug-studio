/** BTech clone-protocol family module barrel (QYT KT-WP12). */
export { KT_WP12_LAYOUT, KT_WP12_MODEL_IDS, type BtechLayout } from './layout.ts';
export { BtechCloneProtocol, createBtechCloneProtocol } from './protocol.ts';
export {
  BTECH_ADD_BIT,
  BTECH_POWER_MASK,
  BTECH_WIDE_BIT,
  decodeBtechChannel,
  decodeBtechChannels,
  decodeBtechFreq,
  encodeBtechChannelFresh,
  encodeBtechChannelsIntoImage,
  encodeBtechFreq,
  isBtechFreqReadable,
  listUnreadableBtechSlots,
} from './channelCodec.ts';
export {
  BTECH_DTCS_CODES,
  decodeBtechTone,
  encodeBtechTone,
  isBtechToneEncodable,
} from './dcsTable.ts';
export {
  decodeBtechBandBlock,
  isInBtechBand,
  readBtechBandLimits,
  splitChannelsByBand,
  type BtechBandBlock,
  type BtechBandLimits,
  type BtechBandPairMhz,
} from './bands.ts';
export {
  extractBtechHydration,
  memoryMapFromBtechHydration,
  mergeChannelsIntoBtechHydration,
} from './hydration.ts';
