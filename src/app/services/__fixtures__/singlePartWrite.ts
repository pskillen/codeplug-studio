/**
 * Single-tick Write tests: two libraries that share nothing, and a `write` that calls the session service
 * with what the Write dialog passes for its ticks. A Write of one part must leave the rest of the radio alone.
 */
import {
  newChannel,
  newDigitalContact,
  newOwnDigitalId,
  newRadioBuildForProfile,
  newRxGroupList,
  newTalkGroup,
  newZone,
} from '@core/domain/factories.ts';
import {
  dualBankOptionsFromWriteSource,
  type DigitalContactsWriteSource,
} from '@core/domain/digitalIdDirectoryProjection.ts';
import type { LibrarySlice } from '@core/services/assemble.ts';
import { InMemoryProjectPersistence } from '@integrations/persistence/inMemory.ts';
import { listDescriptorsForProfile } from '@integrations/radio-io/registry.ts';
import { crc32Ieee } from '@integrations/radio-io/kit/checksums.ts';
import type { ProgressUpdate, RadioSession } from '@integrations/radio-io/types.ts';
import {
  prepareRadioWriteImage,
  uploadPreparedRadioWrite,
  type BeforeTransmitContext,
} from '../radioIoSession.ts';

const P = 'p1';

/**
 * `tgs`/`contacts` are [name, id]; each DMR channel calls `call`, which names a talk group or a
 * contact, or '' for no one.
 */
export interface Lib {
  tag: string;
  baseHz: number;
  tgs: [string, number][];
  contacts: [string, number][];
  calls: string[];
  rx: string[];
  ownId: [string, number][];
  /** Add an M17 channel, which carries channel tags on RadioFoundry. */
  m17?: boolean;
  /** Add NXDN talk groups and contacts, and an NXDN channel that calls the first talk group. */
  nxdn?: { tgs: [string, number][]; contacts: [string, number][]; ownId?: number };
  aprs?: LibrarySlice['aprsConfiguration'];
}

// The radio's own codeplug.
export const LIB_A: Lib = {
  tag: 'A',
  baseHz: 430_000_000,
  tgs: [
    ['TG-A1', 9001],
    ['TG-A2', 9002],
    ['TG-A3', 9003],
  ],
  contacts: [
    ['PRIV-A1', 5000001],
    ['PRIV-A2', 5000002],
  ],
  calls: ['TG-A1', 'TG-A3', 'PRIV-A2'],
  rx: ['TG-A2', 'TG-A3'],
  ownId: [['OWN-A', 2350001]],
};
// What is in Studio. Fewer talk groups, so every private contact lands in another slot.
export const LIB_B: Lib = {
  tag: 'B',
  baseHz: 440_000_000,
  tgs: [['TG-B1', 7001]],
  contacts: [
    ['PRIV-B1', 6000001],
    ['PRIV-B2', 6000002],
    ['PRIV-B3', 6000003],
  ],
  calls: ['TG-B1', 'PRIV-B3'],
  rx: ['TG-B1'],
  ownId: [['OWN-B', 2360001]],
};
/** A codeplug with no talk groups and no contacts. */
export const LIB_NO_CONTACTS: Lib = { ...LIB_B, tgs: [], contacts: [], calls: [''], rx: [] };
/** A codeplug whose only talk groups and contacts are NXDN. */
export const LIB_NXDN_ONLY: Lib = {
  ...LIB_NO_CONTACTS,
  nxdn: { tgs: [['TG-NX', 1234]], contacts: [['PRIV-NX', 5678]] },
};

export function buildFor(profileId: string, lib: Lib) {
  const tgs = lib.tgs.map(([n, id]) => ({ ...newTalkGroup(P, n, id), id: `id-${n}` }));
  const contacts = lib.contacts.map(([n, id]) => ({
    ...newDigitalContact(P, n, id, 'dmr'),
    id: `id-${n}`,
  }));
  for (const [n, id] of lib.nxdn?.tgs ?? [])
    tgs.push({ ...newTalkGroup(P, n, id, 'nxdn'), id: `id-${n}` });
  for (const [n, id] of lib.nxdn?.contacts ?? [])
    contacts.push({ ...newDigitalContact(P, n, id, 'nxdn'), id: `id-${n}` });
  const ref = (n: string) => ({
    kind: n.startsWith('TG') ? ('talkGroup' as const) : ('digitalContact' as const),
    id: `id-${n}`,
  });
  const rx = {
    ...newRxGroupList(P, `RX-${lib.tag}`),
    id: `rx-${lib.tag}`,
    members: lib.rx.map((n) => ({ ref: ref(n), timeslotOverride: null })),
  } as unknown as LibrarySlice['rxGroupLists'][number];
  const channels = lib.calls.map((call, i) => ({
    ...newChannel(P, `CH-${lib.tag}${i + 1}`),
    id: `ch-${lib.tag}${i + 1}`,
    rxFrequency: lib.baseHz + i * 25_000,
    txFrequency: lib.baseHz + i * 25_000,
    power: 100,
    modeProfiles: [
      {
        mode: 'dmr' as const,
        dmrMode: null,
        colourCode: 1,
        timeslot: 2 as const,
        ownDigitalIdId: null,
        contactRef: call ? ref(call) : null,
        rxGroupListId: rx.id,
      },
    ],
  })) as LibrarySlice['channels'];
  if (lib.m17)
    channels.push({
      ...channels[0]!,
      id: `ch-${lib.tag}-m17`,
      name: `M17-${lib.tag}`,
      modeProfiles: [
        {
          mode: 'm17',
          can: lib.tag === 'A' ? 3 : 4,
          playEveryCan: true,
          destination: `ECHO${lib.tag}`,
        },
      ],
    } as unknown as LibrarySlice['channels'][number]);
  if (lib.nxdn)
    channels.push({
      ...channels[0]!,
      id: `ch-${lib.tag}-nxdn`,
      name: `NXDN-${lib.tag}`,
      modeProfiles: [
        {
          mode: 'nxdn',
          rxRan: 1,
          txRan: 1,
          ownDigitalIdId: null,
          contactRef: ref(lib.nxdn.tgs[0]![0]),
          rxGroupListId: null,
          nxdnRate: 'nxdn48',
        },
      ],
    });
  const ownDigitalIds = lib.ownId.map(([n, id], i) => ({
    ...newOwnDigitalId(P, 'dmr', n, id),
    id: `own-${lib.tag}-${i}`,
    isDefault: i === 0,
  }));
  if (lib.nxdn?.ownId)
    ownDigitalIds.push({
      ...newOwnDigitalId(P, 'nxdn', 'OWN-NX', lib.nxdn.ownId),
      id: `own-${lib.tag}-nxdn`,
      isDefault: true,
    });
  const zone = {
    ...newZone(P, `ZONE-${lib.tag}`),
    id: `zone-${lib.tag}`,
    members: channels.map((c) => ({ kind: 'channel' as const, channelId: c.id })),
  };
  const library: LibrarySlice = {
    channels,
    zones: [zone],
    scanLists: [],
    talkGroups: tgs,
    digitalContacts: contacts,
    analogContacts: [],
    rxGroupLists: [rx],
    ownDigitalIds,
    aprsConfiguration: lib.aprs ?? null,
  };
  const { build, egress } = newRadioBuildForProfile(P, profileId);
  return {
    library,
    egress,
    build: {
      ...build,
      layout: {
        sections: [
          {
            kind: 'zoneGrouping' as const,
            zones: [{ id: zone.id, name: zone.name, channelIds: channels.map((c) => c.id) }],
          },
        ],
      },
    } as typeof build,
  };
}

export function descriptorFor(profileId: string) {
  const d = listDescriptorsForProfile(buildFor(profileId, LIB_A).egress.formatId, profileId)[0];
  if (!d) throw new Error(`no descriptor for ${profileId}`);
  return d;
}

export const DIRECTORY = [
  { digitalId: 3100001, name: 'Dir One', callsign: 'D1R' },
  { digitalId: 3100002, name: 'Dir Two', callsign: 'D2R' },
];

export interface WriteRun {
  prepared: Awaited<ReturnType<typeof prepareRadioWriteImage>>;
  result: Awaited<ReturnType<typeof uploadPreparedRadioWrite>>;
  /** What Review was given. */
  review: BeforeTransmitContext | undefined;
  progress: ProgressUpdate[];
}

/** The same calls with the same arguments as `useRadioWriteFlow`. */
export async function write(
  session: RadioSession,
  profileId: string,
  lib: Lib,
  parts: { codeplug: boolean; contacts: boolean; settings?: boolean },
  source: DigitalContactsWriteSource,
  extra: Parameters<typeof uploadPreparedRadioWrite>[3] = {},
): Promise<WriteRun> {
  const { library, egress, build } = buildFor(profileId, lib);
  const store = new InMemoryProjectPersistence();
  await store.putDigitalIdDirectoryEntriesBatch(
    DIRECTORY.map((row) => ({
      projectId: P,
      mode: 'dmr' as const,
      city: '',
      state: '',
      country: '',
      ...row,
    })),
  );
  const prepared = await prepareRadioWriteImage(build, egress, library, {
    dualBank: {
      mode: parts.codeplug ? 'codeplug' : 'digitalIdList',
      options: dualBankOptionsFromWriteSource(parts.contacts ? source : 'none'),
    },
    persistence: store,
    projectId: P,
  });
  let review: BeforeTransmitContext | undefined;
  const progress: ProgressUpdate[] = [];
  const { beforeTransmit, ...rest } = extra;
  const result = await uploadPreparedRadioWrite(session, egress, prepared.image, {
    organisation: prepared.organisation,
    channels: prepared.channels,
    ...(prepared.nxdn ? { nxdn: prepared.nxdn, warnings: prepared.warnings } : {}),
    ...(prepared.radioFoundryWrite ? { radioFoundryWrite: prepared.radioFoundryWrite } : {}),
    parts: { settings: false, keps: false, ...parts },
    onProgress: (update) => progress.push(update),
    beforeTransmit: async (ctx) => {
      review = ctx;
      return beforeTransmit?.(ctx);
    },
    ...rest,
  });
  return { prepared, result, review, progress };
}

/** Radio memory, sparse: bytes never written read as `0xff`. */
export type Chunks = ReadonlyMap<number, Uint8Array>;

export function snapshot(chunks: Chunks): Chunks {
  return new Map([...chunks].map(([address, data]) => [address, data.slice()]));
}

export type Region = readonly [name: string, start: number, end: number];

/** Names of the regions whose bytes differ; an address in no region is named by itself. */
export function changedRegions(
  before: Chunks,
  after: Chunks,
  regions: readonly Region[],
): string[] {
  const out = new Set<string>();
  for (const [address, data] of after) {
    const was = before.get(address);
    for (let i = 0; i < data.length; i += 1) {
      if (data[i] === (was?.[i] ?? 0xff)) continue;
      const at = address + i;
      const region = regions.find(([, start, end]) => at >= start && at < end);
      out.add(region?.[0] ?? `0x${at.toString(16)}`);
    }
  }
  return [...out].sort();
}

/** CRC of the whole memory, blank chunks left out: pins the bytes a Write leaves. */
export function memoryCrc(chunks: Chunks): string {
  const parts: number[] = [];
  for (const [address, data] of [...chunks].sort(([a], [b]) => a - b)) {
    if (data.every((v) => v === 0xff)) continue;
    parts.push(address & 0xff, (address >> 8) & 0xff, (address >> 16) & 0xff, address >>> 24);
    for (const v of data) parts.push(v);
  }
  return crc32Ieee(Uint8Array.from(parts)).toString(16).padStart(8, '0');
}

export function includesText(chunks: Chunks, text: string): boolean {
  return [...chunks.values()].some((data) =>
    new TextDecoder('latin1').decode(data).replaceAll('\0', '').includes(text),
  );
}
