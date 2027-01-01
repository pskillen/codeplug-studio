import { describe, expect, it } from 'vitest';
import { OpenGd77ScriptedPipe } from '@integrations/radio-io/radios/opengd77/__fixtures__/scriptedPipe.ts';
import {
  changedRegions,
  descriptorFor,
  includesText,
  LIB_A,
  LIB_B,
  memoryCrc,
  snapshot,
  write,
  type Chunks,
  type Region,
} from './__fixtures__/singlePartWrite.ts';

const REGIONS: readonly Region[] = [
  ['User Database', 0x50000, 0x58000],
  ['User Database', 0xd8000, 0xe0000],
];

/** The radio holds Studio library A, then takes a Write of library B. */
async function radioHoldingA(profileId: string, type: number) {
  const pipe = new OpenGd77ScriptedPipe(type);
  const descriptor = descriptorFor(profileId);
  const inner = pipe as unknown as { flash: Map<number, number>; rebooted: boolean };
  const open = async () => {
    inner.rebooted = false;
    const radio = descriptor.protocolFactory();
    await radio.connect(pipe, { settleScale: 0 });
    return { descriptor, pipe, radio };
  };
  const memory = (): Chunks => {
    const out = new Map<number, Uint8Array>();
    for (const [address, value] of inner.flash) {
      const base = address & ~0xfff;
      let chunk = out.get(base);
      if (!chunk) out.set(base, (chunk = new Uint8Array(0x1000).fill(0xff)));
      chunk[address & 0xfff] = value;
    }
    return out;
  };
  await write(await open(), profileId, LIB_A, { codeplug: true, contacts: true }, 'library');
  return { open, memory };
}

describe.each([
  ['radio-io-opengd77-1701', 0x08, { library: 'fec612f5', both: '2d58030e' }],
  ['radio-io-opengd77-md9600', 0x05, { library: 'fec612f5', both: '2d58030e' }],
] as const)('%s: one part ticked', (profileId, type, crc) => {
  it('ID directory alone changes only the User Database', async () => {
    const { open, memory } = await radioHoldingA(profileId, type);
    const before = memory();
    const run = await write(
      await open(),
      profileId,
      LIB_B,
      { codeplug: false, contacts: true },
      'directory',
    );
    expect(changedRegions(before, memory(), REGIONS)).toEqual(['User Database']);

    // Progress, the plan and the warnings name what is sent.
    const stages = new Set(run.progress.map((p) => p.stage));
    expect(stages).toEqual(new Set(['Pre-write read', 'User Database']));
    expect(run.review?.plan?.map((s) => s.label)).toEqual(['Pre-write read', 'User Database']);
    expect(run.result.warnings ?? []).toEqual([]);
    expect(run.result.writeVerifyPending).toBeDefined();
  });

  it('ID directory alone sends nothing when the read fails', async () => {
    const { open, memory } = await radioHoldingA(profileId, type);
    const before = memory();
    const session = await open();
    session.radio.download = () => Promise.reject(new Error('read failed'));
    await expect(
      write(session, profileId, LIB_B, { codeplug: false, contacts: true }, 'directory'),
    ).rejects.toThrow('read failed');
    expect(changedRegions(before, memory(), REGIONS)).toEqual([]);
  });

  it.each(['library', 'both'] as const)(
    'codeplug and contacts (%s) leave the same bytes as before the single-part fix',
    async (source) => {
      const { open, memory } = await radioHoldingA(profileId, type);
      await write(await open(), profileId, LIB_B, { codeplug: true, contacts: true }, source);
      const after = snapshot(memory());
      expect(includesText(after, 'PRIV-B1')).toBe(true);
      expect(memoryCrc(after)).toBe(crc[source]);
    },
  );
});
