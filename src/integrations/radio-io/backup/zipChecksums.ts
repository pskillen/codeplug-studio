const END_RECORD = 0x06054b50;
const DIRECTORY_ENTRY = 0x02014b50;
const END_RECORD_SIZE = 22;
const ENTRY_SIZE = 46;
const MAX_COMMENT = 0xffff;

/**
 * The CRC-32 a zip keeps for each of its members, from its central directory. `unzipSync` doesn't compare them, so a
 * caller that must notice a damaged file does. `null` when the directory can't be read or names a member twice.
 */
export function zipMemberChecksums(zip: Uint8Array): Map<string, number> | null {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const first = Math.max(0, zip.length - END_RECORD_SIZE - MAX_COMMENT);
  let end = zip.length - END_RECORD_SIZE;
  while (end >= first && view.getUint32(end, true) !== END_RECORD) end--;
  if (end < first) return null;
  const found = new Map<string, number>();
  let at = view.getUint32(end + 16, true);
  for (let left = view.getUint16(end + 10, true); left > 0; left--) {
    if (at + ENTRY_SIZE > end || view.getUint32(at, true) !== DIRECTORY_ENTRY) return null;
    const nameLength = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(
      zip.subarray(at + ENTRY_SIZE, at + ENTRY_SIZE + nameLength),
    );
    if (found.has(name)) return null;
    found.set(name, view.getUint32(at + 16, true));
    at += ENTRY_SIZE + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return found;
}
