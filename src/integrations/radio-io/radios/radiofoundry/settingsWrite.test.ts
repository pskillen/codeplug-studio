/**
 * Cable merge of the RadioFoundry settings area. Refusals use the fake radio
 * and a settings sector; successful writes use the scripted pipe, which keeps
 * the blocks it accepts.
 */

import { describe, expect, it } from 'vitest';
import { newChannel, newOwnDigitalId } from '@core/domain/factories.ts';
import type { Channel } from '@core/models/library.ts';
import { encodeM17CallsignRecord } from '@core/import-export/formats/radiofoundry/m17.ts';
import {
  RADIOFOUNDRY_IMAGE_SIZE,
  SETTINGS_AREA_ADDRESS,
  channelSlotAddress,
} from '@core/import-export/formats/radiofoundry/layout.ts';
import { readRadioFoundrySettingsArea } from '@core/import-export/formats/radiofoundry/settingsArea.ts';
import { encodeRadioFoundrySettingsSector } from '@core/import-export/formats/radiofoundry/settingsAreaWrite.ts';
import type { AssembledBuild, AssembledChannel } from '@core/services/assemble.ts';
import { memoryMapFromBytes, memoryMapToBytes } from '../../kit/memoryMap.ts';
import { decodeDebugFrame } from '../../kit/codecs/radioFoundryDebugLink.ts';
import { RadioInterlockError } from '../../kit/errors.ts';
import {
  BLOCK_SIZE,
  CODEPLUG_COMMAND,
  OP_BEGIN,
  OP_BLOCK,
  OP_READ,
  OP_SUMS,
  PHYSICAL_CODEPLUG_BASE,
} from './constants.ts';
import { DM32UV_RADIOFOUNDRY_CABLE_BOARD } from './board.ts';
import { radioWithSettingsSector } from './__fixtures__/settingsSector.ts';
import { RadioFoundryCableProtocol, RF_SETTINGS_NEWER, RF_SETTINGS_STALE } from './protocol.ts';
import { ScriptedPipe } from './__fixtures__/scriptedPipe.ts';
import {
  radioFoundryWriteSourceFromAssembled,
  type RadioFoundryCableSettingsIntent,
  type RadioFoundryWriteSource,
} from './writeSource.ts';

const DM32_FAKE = { physicalBase: PHYSICAL_CODEPLUG_BASE };

function sector(entries: { key: number; value: Uint8Array }[]): Uint8Array {
  const encoded = encodeRadioFoundrySettingsSector(entries);
  if (!encoded.ok) throw new Error(`fixture overflow ${encoded.overflowBytes}`);
  return encoded.sector;
}

function codeplugOps(writes: Uint8Array[], from = 0): number[] {
  return writes
    .slice(from)
    .map((frame) => decodeDebugFrame(frame))
    .filter((frame) => frame.command === CODEPLUG_COMMAND)
    .map((frame) => frame.payload[0]!);
}

function writtenBlocks(pipe: ScriptedPipe): number[] {
  return pipe.writes
    .map((frame) => decodeDebugFrame(frame))
    .filter((frame) => frame.payload[0] === OP_BLOCK)
    .map(
      (frame) =>
        frame.payload[1]! |
        (frame.payload[2]! << 8) |
        (frame.payload[3]! << 16) |
        (frame.payload[4]! << 24),
    );
}

function blankImage(): { bytes: Uint8Array; owned: Uint8Array } {
  return {
    bytes: new Uint8Array(RADIOFOUNDRY_IMAGE_SIZE).fill(0xff),
    owned: new Uint8Array(RADIOFOUNDRY_IMAGE_SIZE),
  };
}

function mergingSource(
  partial: Partial<RadioFoundryCableSettingsIntent> = {},
  channelNumber = 1,
): RadioFoundryWriteSource {
  const image = blankImage();
  const slot = channelSlotAddress(channelNumber);
  image.owned[slot.bitmap] = 1;
  image.bytes[slot.bitmap] = 1;
  image.owned[slot.record] = 1;
  image.bytes[slot.record] = 0x41;
  return {
    ...image,
    warnings: [],
    settings: {
      ownsChannelTable: true,
      channelTags: partial.channelTags ?? new Map(),
      ...(partial.callsignRecord ? { callsignRecord: partial.callsignRecord } : {}),
      ...(partial.nxdnUnitIdRecord ? { nxdnUnitIdRecord: partial.nxdnUnitIdRecord } : {}),
      ...(partial.p25UnitIdRecord ? { p25UnitIdRecord: partial.p25UnitIdRecord } : {}),
      ...(partial.ysfCallsignRecord ? { ysfCallsignRecord: partial.ysfCallsignRecord } : {}),
    },
  };
}

const TAG = Uint8Array.of(6, 0xff, 0xa9, 0x18, 0x01, 0x03, 0, 0, 0, 0, 0, 0);

function ignoredImage() {
  return memoryMapFromBytes(Uint8Array.of(0));
}

async function connectScripted(fill = 0xff): Promise<{
  pipe: ScriptedPipe;
  proto: RadioFoundryCableProtocol;
}> {
  const pipe = new ScriptedPipe(fill);
  const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
  await proto.connect(pipe);
  return { pipe, proto };
}

describe('RadioFoundry settings merge refusals', () => {
  it('refuses a stale settings read before BEGIN', async () => {
    const pipe = radioWithSettingsSector(
      sector([{ key: 0x0003, value: Uint8Array.of(1) }]),
      DM32_FAKE,
    );
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
    await proto.connect(pipe);
    await proto.download({});
    proto.armWriteSource(mergingSource());
    const from = pipe.writes.length;
    const err = await proto.upload(ignoredImage(), {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RadioInterlockError);
    expect((err as Error).message).toBe(RF_SETTINGS_STALE);
    expect((err as RadioInterlockError).retry).toBe('none');
    expect((err as RadioInterlockError).sent).toBe('nothing-sent');
    const ops = codeplugOps(pipe.writes, from);
    expect(ops).not.toContain(OP_BEGIN);
    expect(ops).not.toContain(OP_BLOCK);
  });

  it('refuses a source that owns a settings byte before BEGIN', async () => {
    const pipe = radioWithSettingsSector(new Uint8Array(0x1000).fill(0xff), DM32_FAKE);
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
    await proto.connect(pipe);
    const from = pipe.writes.length;
    const image = blankImage();
    image.owned[SETTINGS_AREA_ADDRESS + 4] = 1;
    expect(() => proto.armWriteSource({ ...image, warnings: [] })).toThrow(/settings area/);
    const ops = codeplugOps(pipe.writes, from);
    expect(ops).not.toContain(OP_BEGIN);
    expect(ops).not.toContain(OP_BLOCK);
  });

  it('refuses a newer area before BEGIN', async () => {
    const newer = sector([{ key: 0x0001, value: Uint8Array.of(1) }]);
    newer[4] = 2;
    const pipe = radioWithSettingsSector(newer, DM32_FAKE);
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
    await proto.connect(pipe);
    proto.armWriteSource(mergingSource());
    await proto.download({ progressStage: 'Pre-write read' });
    const from = pipe.writes.length;
    const err = await proto.upload(ignoredImage(), {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RadioInterlockError);
    expect((err as Error).message).toBe(RF_SETTINGS_NEWER);
    expect((err as RadioInterlockError).sent).toBe('nothing-sent');
    const ops = codeplugOps(pipe.writes, from);
    expect(ops).not.toContain(OP_BEGIN);
    expect(ops).not.toContain(OP_BLOCK);
  });

  it('refuses an overflow before BEGIN', async () => {
    const full = sector([{ key: 0x0001, value: new Uint8Array(4070) }]);
    const pipe = radioWithSettingsSector(full, DM32_FAKE);
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
    await proto.connect(pipe);
    proto.armWriteSource(mergingSource({ channelTags: new Map([[1, TAG]]) }));
    await proto.download({ progressStage: 'Pre-write read' });
    const from = pipe.writes.length;
    const err = await proto.upload(ignoredImage(), {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RadioInterlockError);
    expect((err as Error).message).toMatch(/short by/);
    expect((err as RadioInterlockError).sent).toBe('nothing-sent');
    const ops = codeplugOps(pipe.writes, from);
    expect(ops).not.toContain(OP_BEGIN);
    expect(ops).not.toContain(OP_BLOCK);
  });
});

describe('RadioFoundry settings merge write', () => {
  it('reads the settings block even when another block is fully owned', async () => {
    const { pipe, proto } = await connectScripted(0xff);
    const kept = sector([{ key: 0x0300, value: Uint8Array.of(0xde, 0xad) }]);
    pipe.block(SETTINGS_AREA_ADDRESS).set(kept);
    const image = blankImage();
    image.owned.fill(1, 0, BLOCK_SIZE);
    const slot = channelSlotAddress(1);
    image.owned[slot.bitmap] = 1;
    image.bytes[slot.bitmap] = 1;
    proto.armWriteSource({ ...image, warnings: [] });
    const from = pipe.writes.length;
    await proto.download({ progressStage: 'Pre-write read' });
    const readAfter = pipe.writes
      .slice(from)
      .map((frame) => decodeDebugFrame(frame))
      .filter((frame) => frame.payload[0] === OP_READ)
      .map(
        (frame) =>
          frame.payload[1]! |
          (frame.payload[2]! << 8) |
          (frame.payload[3]! << 16) |
          (frame.payload[4]! << 24),
      );
    expect(readAfter).toContain(SETTINGS_AREA_ADDRESS);
    expect(readAfter).not.toContain(0);
    expect(proto.settingsArea()?.entries.map((entry) => entry.key)).toEqual([0x0300]);
  });

  it('writes channel blocks before the settings block and keeps unknown keys and callsign tails', async () => {
    const { pipe, proto } = await connectScripted();
    const callsign = encodeM17CallsignRecord('Q0TEST')!;
    const stored = new Uint8Array(callsign.length + 2);
    stored.set(callsign);
    stored[10] = 0xab;
    stored[11] = 0xcd;
    pipe.block(SETTINGS_AREA_ADDRESS).set(
      sector([
        { key: 0x0300, value: Uint8Array.of(0x11, 0x22) },
        { key: 0x0400, value: Uint8Array.of(2, 0xff, 0, 0, 1) },
        { key: 0x0401, value: Uint8Array.of(6, 0xff, 0, 0, 1, 1, 2, 3, 4, 5, 6, 7) },
        { key: 0x0a06, value: stored },
      ]),
    );
    const next = encodeM17CallsignRecord('AB1CD')!;
    const channel = 129;
    const slot = channelSlotAddress(channel);
    const blockAddr = slot.bitmap - (slot.bitmap % BLOCK_SIZE);
    proto.armWriteSource(
      mergingSource({ channelTags: new Map([[channel, TAG]]), callsignRecord: next }, channel),
    );
    await proto.download({ progressStage: 'Pre-write read' });
    const overlay = memoryMapToBytes(proto.overlayWriteImage());
    const planned = proto.plannedBlockCounts();
    await proto.upload(ignoredImage(), {});
    const written = writtenBlocks(pipe);
    expect(written).toContain(blockAddr);
    expect(written.indexOf(SETTINGS_AREA_ADDRESS)).toBeGreaterThan(written.indexOf(blockAddr));
    expect(written.length).toBe(planned?.write);
    expect([...overlay.subarray(SETTINGS_AREA_ADDRESS, SETTINGS_AREA_ADDRESS + 0x1000)]).toEqual([
      ...pipe.block(SETTINGS_AREA_ADDRESS),
    ]);
    const entries = readRadioFoundrySettingsArea(pipe.block(SETTINGS_AREA_ADDRESS)).entries;
    expect(entries.map((entry) => entry.key)).toEqual([0x0300, 0x0a06, 0x0400 + channel - 1]);
    expect([...entries[1]!.value.subarray(0, 10)]).toEqual([...next]);
    expect([...entries[1]!.value.subarray(10)]).toEqual([0xab, 0xcd]);
    expect([...entries[2]!.value]).toEqual([...TAG]);
  });

  it('writes an NXDN tag and the NXDN unit ID, and keeps the other records', async () => {
    const { pipe, proto } = await connectScripted();
    pipe.block(SETTINGS_AREA_ADDRESS).set(
      sector([
        { key: 0x0300, value: Uint8Array.of(0x11, 0x22) },
        // An older unit ID with a byte past the two Studio writes: that byte stays.
        { key: 0x0a04, value: Uint8Array.of(0x01, 0x00, 0xee) },
        { key: 0x0a06, value: encodeM17CallsignRecord('MM9PDY')! },
      ]),
    );
    const nxdnTag = Uint8Array.of(4, 0xff, 0xa9, 0x18, 0x01, 0x04, 0x05, 0x89);
    proto.armWriteSource(
      mergingSource({
        channelTags: new Map([[1, nxdnTag]]),
        nxdnUnitIdRecord: Uint8Array.of(0xd2, 0x04),
      }),
    );
    await proto.download({ progressStage: 'Pre-write read' });
    await proto.upload(ignoredImage(), {});
    const entries = readRadioFoundrySettingsArea(pipe.block(SETTINGS_AREA_ADDRESS)).entries;
    const byKey = new Map(entries.map((entry) => [entry.key, [...entry.value]]));
    expect(byKey.get(0x0400)).toEqual([...nxdnTag]);
    expect(byKey.get(0x0a04)).toEqual([0xd2, 0x04, 0xee]);
    expect(byKey.get(0x0300)).toEqual([0x11, 0x22]);
    expect(byKey.get(0x0a06)).toEqual([...encodeM17CallsignRecord('MM9PDY')!]);
  });

  it('writes a P25 tag and the P25 unit ID, and keeps the other records', async () => {
    const { pipe, proto } = await connectScripted();
    pipe.block(SETTINGS_AREA_ADDRESS).set(
      sector([
        { key: 0x0300, value: Uint8Array.of(0x11, 0x22) },
        { key: 0x0a02, value: Uint8Array.of(0x01, 0x00, 0x00, 0x00, 0xee) },
        { key: 0x0a04, value: Uint8Array.of(0xd2, 0x04) },
      ]),
    );
    const p25Tag = Uint8Array.of(2, 0xff, 0xa9, 0x18, 1, 0, 0, 0, 0, 0);
    proto.armWriteSource(
      mergingSource({
        channelTags: new Map([[1, p25Tag]]),
        p25UnitIdRecord: Uint8Array.of(0x4e, 0x61, 0xbc, 0),
      }),
    );
    await proto.download({ progressStage: 'Pre-write read' });
    await proto.upload(ignoredImage(), {});
    const entries = readRadioFoundrySettingsArea(pipe.block(SETTINGS_AREA_ADDRESS)).entries;
    const byKey = new Map(entries.map((entry) => [entry.key, [...entry.value]]));
    expect(byKey.get(0x0400)).toEqual([...p25Tag]);
    expect(byKey.get(0x0a02)).toEqual([0x4e, 0x61, 0xbc, 0, 0xee]);
    expect(byKey.get(0x0300)).toEqual([0x11, 0x22]);
    expect(byKey.get(0x0a04)).toEqual([0xd2, 0x04]);
  });

  it.each([
    ['replaces the first ten bytes of the YSF callsign', true],
    ["keeps the radio's own YSF callsign when the codeplug has none", false],
  ])('writes a YSF tag and %s', async (_what, supplied) => {
    const { pipe, proto } = await connectScripted();
    // SP5/P, then two bytes past the ten Studio writes.
    const stored = [0x53, 0x50, 0x35, 0x2f, 0x50, 0, 0, 0, 0, 0, 0xab, 0xcd];
    pipe.block(SETTINGS_AREA_ADDRESS).set(
      sector([
        { key: 0x0a06, value: encodeM17CallsignRecord('MM9PDY')! },
        { key: 0x0a67, value: Uint8Array.from(stored) },
      ]),
    );
    const ysfTag = Uint8Array.of(103, 0xff, 0xa9, 0x18, 1, 12, 0, 0);
    const n0call = [0x4e, 0x30, 0x43, 0x41, 0x4c, 0x4c, 0, 0, 0, 0];
    proto.armWriteSource(
      mergingSource({
        channelTags: new Map([[1, ysfTag]]),
        ...(supplied ? { ysfCallsignRecord: Uint8Array.from(n0call) } : {}),
      }),
    );
    await proto.download({ progressStage: 'Pre-write read' });
    await proto.upload(ignoredImage(), {});
    const entries = readRadioFoundrySettingsArea(pipe.block(SETTINGS_AREA_ADDRESS)).entries;
    const byKey = new Map(entries.map((entry) => [entry.key, [...entry.value]]));
    expect(byKey.get(0x0400)).toEqual([...ysfTag]);
    expect(byKey.get(0x0a67)).toEqual(supplied ? [...n0call, 0xab, 0xcd] : stored);
    expect(byKey.get(0x0a06)).toEqual([...encodeM17CallsignRecord('MM9PDY')!]);
  });

  it('drops every old channel tag on an FM write and leaves a write that does not own the table', async () => {
    const fm = radioFoundryWriteSourceFromAssembled(fmAssembled());
    const { pipe, proto } = await connectScripted();
    pipe.block(SETTINGS_AREA_ADDRESS).set(
      sector([
        { key: 0x0009, value: Uint8Array.of(0x44) },
        { key: 0x0400, value: Uint8Array.of(5, 0xff, 1, 2, 0) },
        { key: 0x0402, value: Uint8Array.of(6, 0xff, 3, 4, 1, 9, 9, 9, 9, 9, 9, 9) },
      ]),
    );
    proto.armWriteSource(fm);
    await proto.download({ progressStage: 'Pre-write read' });
    await proto.upload(ignoredImage(), {});
    const afterFm = readRadioFoundrySettingsArea(pipe.block(SETTINGS_AREA_ADDRESS)).entries.map(
      (entry) => entry.key,
    );
    expect(afterFm).toEqual([0x0009]);

    const { pipe: left, proto: leftProto } = await connectScripted();
    const kept = sector([{ key: 0x0400, value: Uint8Array.of(4, 0xff, 1, 2, 0) }]);
    left.block(SETTINGS_AREA_ADDRESS).set(kept);
    const image = blankImage();
    image.owned[0x00e0] = 1;
    image.bytes[0x00e0] = 0x54;
    leftProto.armWriteSource({ ...image, warnings: [] });
    await leftProto.download({ progressStage: 'Pre-write read' });
    await leftProto.upload(ignoredImage(), {});
    expect(writtenBlocks(left)).not.toContain(SETTINGS_AREA_ADDRESS);
    expect([...left.block(SETTINGS_AREA_ADDRESS)]).toEqual([...kept]);
  });

  it('omits 0xE000 on a repeat write', async () => {
    const { pipe, proto } = await connectScripted();
    proto.armWriteSource(mergingSource({ channelTags: new Map([[1, TAG]]) }));
    await proto.download({ progressStage: 'Pre-write read' });
    await proto.upload(ignoredImage(), {});
    expect(writtenBlocks(pipe)).toContain(SETTINGS_AREA_ADDRESS);
    const from = pipe.writes.length;
    await proto.upload(ignoredImage(), {});
    const second = pipe.writes
      .slice(from)
      .map((frame) => decodeDebugFrame(frame))
      .filter((frame) => frame.payload[0] === OP_BLOCK)
      .map(
        (frame) =>
          frame.payload[1]! |
          (frame.payload[2]! << 8) |
          (frame.payload[3]! << 16) |
          (frame.payload[4]! << 24),
      );
    expect(second).not.toContain(SETTINGS_AREA_ADDRESS);
  });

  it('writes a new callsign before the kind-6 tag so the second serialised write is unchanged', async () => {
    const source = radioFoundryWriteSourceFromAssembled(m17Assembled());
    const { pipe, proto } = await connectScripted();
    pipe.block(SETTINGS_AREA_ADDRESS).set(sector([{ key: 0x0003, value: Uint8Array.of(1) }]));
    proto.armWriteSource(source);
    await proto.download({ progressStage: 'Pre-write read' });
    await proto.upload(ignoredImage(), {});
    const first = readRadioFoundrySettingsArea(pipe.block(SETTINGS_AREA_ADDRESS)).entries.map(
      (entry) => entry.key,
    );
    expect(first).toEqual([0x0003, 0x0a06, 0x0400]);
    const from = pipe.writes.length;
    await proto.upload(ignoredImage(), {});
    const second = pipe.writes
      .slice(from)
      .map((frame) => decodeDebugFrame(frame))
      .filter((frame) => frame.payload[0] === OP_BLOCK)
      .map(
        (frame) =>
          frame.payload[1]! |
          (frame.payload[2]! << 8) |
          (frame.payload[3]! << 16) |
          (frame.payload[4]! << 24),
      );
    expect(second).not.toContain(SETTINGS_AREA_ADDRESS);
    expect(
      readRadioFoundrySettingsArea(pipe.block(SETTINGS_AREA_ADDRESS)).entries.map(
        (entry) => entry.key,
      ),
    ).toEqual(first);
  });

  it('re-reads only the settings block when a Read cache is already held', async () => {
    const { pipe, proto } = await cachedReadThenArm();
    const from = pipe.writes.length;
    await proto.refreshSettingsForWrite();
    expect(opAddresses(pipe, OP_SUMS, from)).toEqual([SETTINGS_AREA_ADDRESS]);
    const reads = opAddresses(pipe, OP_READ, from);
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.every((addr) => addr === SETTINGS_AREA_ADDRESS)).toBe(true);
    expect(codeplugOps(pipe.writes, from)).not.toContain(OP_BEGIN);
  });

  it('stops a settings refresh on a checksum mismatch before BEGIN', async () => {
    const { pipe, proto } = await cachedReadThenArm();
    const inner = proto as unknown as {
      readSums: (addresses: number[]) => Promise<Map<number, { crc: number; blank: boolean }>>;
    };
    const realReadSums = inner.readSums.bind(proto);
    inner.readSums = async (addresses) => {
      const sums = await realReadSums(addresses);
      const entry = sums.get(SETTINGS_AREA_ADDRESS)!;
      sums.set(SETTINGS_AREA_ADDRESS, { ...entry, crc: entry.crc ^ 0xfffffff });
      return sums;
    };
    const from = pipe.writes.length;
    await expect(proto.refreshSettingsForWrite()).rejects.toThrow(/checksum/);
    expect(opAddresses(pipe, OP_SUMS, from)).toEqual([SETTINGS_AREA_ADDRESS]);
    expect(codeplugOps(pipe.writes, from)).not.toContain(OP_BEGIN);
    expect(codeplugOps(pipe.writes, from)).not.toContain(OP_BLOCK);
  });
});

function opAddresses(pipe: ScriptedPipe, op: number, from = 0): number[] {
  return pipe.writes
    .slice(from)
    .map((frame) => decodeDebugFrame(frame))
    .filter((frame) => frame.payload[0] === op)
    .map(
      (frame) =>
        frame.payload[1]! |
        (frame.payload[2]! << 8) |
        (frame.payload[3]! << 16) |
        (frame.payload[4]! << 24),
    );
}

/** A finished Read, then arm, so refresh takes the partial 0xE000 path. */
async function cachedReadThenArm(): Promise<{
  pipe: ScriptedPipe;
  proto: RadioFoundryCableProtocol;
}> {
  const pipe = new ScriptedPipe(0xff);
  pipe.block(SETTINGS_AREA_ADDRESS).set(sector([{ key: 0x0003, value: Uint8Array.of(1) }]));
  const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD, {
    pause: async () => {},
  });
  await proto.connect(pipe);
  await proto.download({});
  proto.armWriteSource(mergingSource());
  return { pipe, proto };
}

function m17Assembled(): AssembledBuild {
  const entity: Channel = {
    ...newChannel('p', 'Echo'),
    rxFrequency: 145_500_000,
    txFrequency: 145_500_000,
    primaryMode: 'm17',
    modeProfiles: [{ mode: 'm17', can: 3, playEveryCan: true, destination: 'ECHO' }],
  };
  return {
    buildId: 'b',
    formatId: 'radiofoundry',
    profileId: 'radiofoundry-dm32uv',
    buildName: 'DM-32',
    channels: [{ entity, wireName: 'Echo' }],
    zones: [],
    scanLists: [],
    talkGroups: [],
    digitalContacts: [],
    analogContacts: [],
    rxGroupLists: [],
    ownDigitalIds: [
      { ...newOwnDigitalId('p', 'dmr', 'MM9PDY', 2_351_234), isDefault: true },
      { ...newOwnDigitalId('p', 'm17', 'AB1CD', 'AB1CD'), isDefault: true },
    ],
  };
}

function fmChannel(name: string): AssembledChannel {
  const entity: Channel = {
    ...newChannel('p', name),
    rxFrequency: 145_500_000,
    txFrequency: 145_500_000,
    modeProfiles: [
      { mode: 'fm', squelch: null, rxTone: 'none', txTone: 'none', bandwidthKHz: 12.5 },
    ],
  };
  return { entity, wireName: name };
}

function fmAssembled(): AssembledBuild {
  const channel = fmChannel('Local');
  return {
    buildId: 'b',
    formatId: 'radiofoundry',
    profileId: 'radiofoundry-dm32uv',
    buildName: 'DM-32',
    channels: [channel],
    zones: [],
    scanLists: [],
    talkGroups: [],
    digitalContacts: [],
    analogContacts: [],
    rxGroupLists: [],
    ownDigitalIds: [{ ...newOwnDigitalId('p', 'dmr', 'MM9PDY', 2_351_234), isDefault: true }],
  };
}

describe('RadioFoundry APRS destination without channel ownership', () => {
  it.each([
    ['APRS,DMR', true],
    ['APRS_CPS,APRS,DMR', true],
    ['APRS_CPS,DMR', false],
    ['APRS,DMR_GPS', false],
    [null, false],
  ] as const)('checks VERSION %s before replacing a whole scalar', async (features, allowed) => {
    const pipe = new ScriptedPipe(0xff);
    pipe.versionText = features == null ? null : 'board=DM-32UV\nfeatures=' + features + '\n';
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
    await proto.connect(pipe);
    const previous = Uint8Array.of(0xc1, 0x13, 0, 0, 0, 0, 0, 0);
    pipe.block(SETTINGS_AREA_ADDRESS).set(
      sector([
        { key: 0x0400, value: TAG },
        { key: 0x0011, value: previous },
        { key: 0x0300, value: Uint8Array.of(77) },
      ]),
    );
    proto.armWriteSource({
      ...blankImage(),
      warnings: [],
      settings: { ownsChannelTable: false, channelTags: new Map(), aprsDestination: 310999 },
    });
    await proto.download({ progressStage: 'Pre-write read' });
    const preview = proto.overlayWriteImage();
    expect(proto.aprsWriteFindings().map((w) => w.severity)).toEqual(allowed ? [] : ['problem']);
    await proto.upload(preview, {});
    expect(writtenBlocks(pipe)).toEqual(allowed ? [SETTINGS_AREA_ADDRESS] : []);
    const written = pipe.block(SETTINGS_AREA_ADDRESS);
    expect(preview.get(SETTINGS_AREA_ADDRESS, BLOCK_SIZE)).toEqual(written);
    expect(
      readRadioFoundrySettingsArea(written).entries.map(({ key, value }) => [key, ...value]),
    ).toEqual([
      [0x0400, ...TAG],
      [0x0011, ...(allowed ? [0xd7, 0xbe, 4, 0] : previous)],
      [0x0300, 77],
    ]);
  });
});

it('keeps the radio destination without a selection and omits a repeated identical set', async () => {
  const pipe = new ScriptedPipe(0xff);
  pipe.versionText = 'board=DM-32UV\nfeatures=APRS,DMR\n';
  const original = sector([{ key: 0x0011, value: Uint8Array.of(0xc1, 0x13, 0, 0) }]);
  pipe.block(SETTINGS_AREA_ADDRESS).set(original);
  for (const selected of [false, true]) {
    const proto = new RadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
    await proto.connect(pipe);
    proto.armWriteSource({
      ...blankImage(),
      warnings: [],
      settings: {
        ownsChannelTable: true,
        channelTags: new Map(),
        ...(selected ? { aprsDestination: 5057 } : {}),
      },
    });
    await proto.download({ progressStage: 'Pre-write read' });
    await proto.upload(proto.overlayWriteImage(), {});
    expect(writtenBlocks(pipe)).toEqual([]);
    expect(pipe.block(SETTINGS_AREA_ADDRESS)).toEqual(original);
  }
});
