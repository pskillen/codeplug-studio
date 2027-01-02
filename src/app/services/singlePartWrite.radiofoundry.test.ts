import { describe, expect, it } from 'vitest';
import { newAprsConfiguration } from '@core/domain/factories.ts';
import { RADIOFOUNDRY_CABLE_BOARDS } from '@integrations/radio-io/radios/radiofoundry/board.ts';
import { RadioFoundryCableProtocol } from '@integrations/radio-io/radios/radiofoundry/protocol.ts';
import { ScriptedPipe } from '@integrations/radio-io/radios/radiofoundry/__fixtures__/scriptedPipe.ts';
import {
  changedRegions,
  descriptorFor,
  includesText,
  LIB_A,
  LIB_B,
  memoryCrc,
  snapshot,
  write,
  type Lib,
  type Region,
} from './__fixtures__/singlePartWrite.ts';

const REGIONS: readonly Region[] = [
  ['ID database', 0x50000, 0x58000],
  ['ID database', 0xd8000, 0x1000000],
];

/**
 * Memory after a both-ticked Write, taken on the code before the single-part fix, with contact
 * modes: each numeric contact holds its scope and check bytes.
 */
const CRC: Record<string, { library: string; both: string }> = {
  'radio-io-dm32uv-radiofoundry': { library: 'e7e5b962', both: '3d0ecb6f' },
  'radio-io-dm1701-radiofoundry': { library: 'e7e5b962', both: '3d0ecb6f' },
  'radio-io-rt84-radiofoundry': { library: 'e7e5b962', both: '3d0ecb6f' },
  'radio-io-at-d890uv-radiofoundry': { library: 'e7e5b962', both: '3d0ecb6f' },
  'radio-io-md9600-radiofoundry': { library: '0f416e57', both: 'da90f85e' },
  'radio-io-rt90-radiofoundry': { library: '0f416e57', both: 'da90f85e' },
};

/** An APRS set and an M17 channel, so the settings area and the channel tags are in play too. */
const withExtras = (lib: Lib): Lib => ({
  ...lib,
  m17: true,
  aprs: { ...newAprsConfiguration('p1', `APRS-${lib.tag}`), name: `APRS-${lib.tag}` },
});

describe.each(RADIOFOUNDRY_CABLE_BOARDS.map((board) => [board.radioIoProfileId, board] as const))(
  '%s: one part ticked',
  (profileId, board) => {
    async function radioHoldingA() {
      const pipe = new ScriptedPipe(0xff);
      pipe.versionText = `proto=1\ngit=454a5b76\ngit_time=1795365604\nsource=official\nboard=${board.versionBoardNames[0]}\nfeatures=M17 APRS DMR\n`;
      pipe.physicalBase = board.limits.PHYSICAL_CODEPLUG_BASE;
      const open = async () => {
        const radio = new RadioFoundryCableProtocol(board);
        await radio.connect(pipe);
        return { descriptor: descriptorFor(profileId), pipe, radio };
      };
      await write(
        await open(),
        profileId,
        withExtras(LIB_A),
        { codeplug: true, contacts: true },
        'library',
      );
      pipe.openedBlocks.length = 0;
      return { pipe, open };
    }

    it('ID directory alone changes only the ID database', async () => {
      const { pipe, open } = await radioHoldingA();
      const before = snapshot(pipe.blocks);
      const run = await write(
        await open(),
        profileId,
        withExtras(LIB_B),
        { codeplug: false, contacts: true },
        'directory',
      );
      expect(changedRegions(before, pipe.blocks, REGIONS)).toEqual(['ID database']);
      expect(pipe.openedBlocks).toEqual([0x50000]);

      expect(run.review?.plan?.map((s) => s.label)).toEqual([
        'Block checksums',
        'Pre-write read',
        'ID database',
        'Commit',
      ]);
      const stages = new Set(run.progress.map((p) => p.stage));
      expect(stages).toContain('ID database');
      expect(stages).not.toContain('Codeplug blocks');
      expect(run.review?.radioWarnings ?? []).toEqual([]);
      expect(run.prepared.contactWarnings).toEqual([]);
    });

    it('ID directory alone sends nothing when the read fails', async () => {
      const { pipe, open } = await radioHoldingA();
      const session = await open();
      session.radio.download = () => Promise.reject(new Error('read failed'));
      await expect(
        write(
          session,
          profileId,
          withExtras(LIB_B),
          { codeplug: false, contacts: true },
          'directory',
        ),
      ).rejects.toThrow('read failed');
      expect(pipe.openedBlocks).toEqual([]);
    });

    it.each(['library', 'both'] as const)(
      'codeplug and contacts (%s) leave the same bytes as before the single-part fix',
      async (source) => {
        const { pipe, open } = await radioHoldingA();
        await write(
          await open(),
          profileId,
          withExtras(LIB_B),
          { codeplug: true, contacts: true },
          source,
        );
        expect(includesText(pipe.blocks, 'PRIV-B1')).toBe(true);
        expect(memoryCrc(pipe.blocks)).toBe(CRC[profileId]?.[source]);
      },
    );
  },
);
