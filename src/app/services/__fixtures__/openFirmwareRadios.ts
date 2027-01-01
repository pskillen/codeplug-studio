/** Scripted OpenGD77 and RadioFoundry radios that keep what they are sent. Call `holding` for one with a codeplug. */
import { OpenGd77ScriptedPipe } from '@integrations/radio-io/radios/opengd77/__fixtures__/scriptedPipe.ts';
import { RADIOFOUNDRY_CABLE_BOARDS } from '@integrations/radio-io/radios/radiofoundry/board.ts';
import { ScriptedPipe } from '@integrations/radio-io/radios/radiofoundry/__fixtures__/scriptedPipe.ts';
import { RadioFoundryCableProtocol } from '@integrations/radio-io/radios/radiofoundry/protocol.ts';
import type { RadioSession } from '@integrations/radio-io/types.ts';
import { descriptorFor, write, type Chunks, type Lib } from './singlePartWrite.ts';

const BLOCK = 0x1000;

export interface ScriptedRadio {
  open: () => Promise<RadioSession>;
  memory: () => Chunks;
  /** Change the radio's memory behind Studio's back, as its own menus would. */
  poke: (address: number, bytes: Iterable<number>) => void;
  /** Addresses of the sectors or blocks the radio was sent since `holding` returned. */
  sent: () => number[];
}

export interface RadioUnderTest {
  profileId: string;
  kind: 'opengd77' | 'radiofoundry';
  blank: () => ScriptedRadio;
  /** A radio that took a full Write of `lib`. */
  holding: (lib: Lib) => Promise<ScriptedRadio>;
}

function openGd77(profileId: string, type: number): ScriptedRadio {
  const pipe = new OpenGd77ScriptedPipe(type);
  const inner = pipe as unknown as { flash: Map<number, number>; rebooted: boolean };
  let before = new Map<number, number>();
  const memory = (): Chunks => {
    const out = new Map<number, Uint8Array>();
    for (const [address, value] of inner.flash) {
      const base = address - (address % BLOCK);
      let chunk = out.get(base);
      if (!chunk) out.set(base, (chunk = new Uint8Array(BLOCK).fill(0xff)));
      chunk[address % BLOCK] = value;
    }
    return out;
  };
  return {
    memory,
    open: async () => {
      inner.rebooted = false;
      before = new Map(inner.flash);
      const descriptor = descriptorFor(profileId);
      const radio = descriptor.protocolFactory();
      await radio.connect(pipe, { settleScale: 0 });
      return { descriptor, pipe, radio };
    },
    poke: (address, bytes) => [...bytes].forEach((v, i) => inner.flash.set(address + i, v)),
    sent: () => {
      const out = new Set<number>();
      for (const [address, value] of inner.flash)
        if ((before.get(address) ?? 0xff) !== value) out.add(address - (address % BLOCK));
      return [...out].sort((a, b) => a - b);
    },
  };
}

function radioFoundry(board: (typeof RADIOFOUNDRY_CABLE_BOARDS)[number]): ScriptedRadio {
  const pipe = new ScriptedPipe(0xff);
  pipe.versionText = `proto=1\ngit=454a5b76\ngit_time=1795365604\nsource=official\nboard=${board.versionBoardNames[0]}\nfeatures=M17 APRS DMR M17_CONTACTS\n`;
  pipe.physicalBase = board.limits.PHYSICAL_CODEPLUG_BASE;
  return {
    memory: () => pipe.blocks,
    open: async () => {
      pipe.openedBlocks.length = 0;
      const radio = new RadioFoundryCableProtocol(board);
      await radio.connect(pipe);
      return { descriptor: descriptorFor(board.radioIoProfileId), pipe, radio };
    },
    poke: (address, bytes) =>
      [...bytes].forEach((v, i) => {
        const at = address + i;
        const base = at - (at % BLOCK);
        const block = pipe.blocks.get(base) ?? new Uint8Array(BLOCK).fill(0xff);
        block[at % BLOCK] = v;
        pipe.blocks.set(base, block);
      }),
    sent: () => [...pipe.openedBlocks],
  };
}

function underTest(
  profileId: string,
  kind: RadioUnderTest['kind'],
  blank: () => ScriptedRadio,
): RadioUnderTest {
  return {
    profileId,
    kind,
    blank,
    holding: async (lib) => {
      const radio = blank();
      await write(
        await radio.open(),
        profileId,
        lib,
        { codeplug: true, contacts: true },
        'library',
      );
      return radio;
    },
  };
}

export const radios: RadioUnderTest[] = [
  ...(
    [
      ['radio-io-opengd77-1701', 0x08],
      ['radio-io-opengd77-md9600', 0x05],
    ] as const
  ).map(([id, type]) => underTest(id, 'opengd77', () => openGd77(id, type))),
  ...RADIOFOUNDRY_CABLE_BOARDS.map((board) =>
    underTest(board.radioIoProfileId, 'radiofoundry', () => radioFoundry(board)),
  ),
];
