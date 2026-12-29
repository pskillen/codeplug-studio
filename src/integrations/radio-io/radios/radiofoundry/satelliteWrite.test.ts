import { describe, expect, it } from 'vitest';
import { RadioInterlockError, RadioIoError } from '../../kit/errors.ts';
import { FakeSatelliteRadio } from './__fixtures__/fakeSatelliteRadio.ts';
import { DM32UV_RADIOFOUNDRY_CABLE_BOARD } from './board.ts';
import { createRadioFoundryCableProtocol } from './protocol.ts';
import {
  SAT_OP_ABORT,
  SAT_OP_COMMIT,
  SAT_OP_DATA,
  SAT_OP_INFO,
  SAT_OP_LIST,
  SAT_OP_PROFILE_STAGE_CHUNK,
  SAT_OP_PROFILE_VALUES_GET,
  SAT_OP_REPLACE_BEGIN,
  SATELLITE_COMMAND,
  serialiseSatelliteRecords,
  type RadioFoundrySatelliteRecord,
} from './satellite.ts';
import type { RadioFoundrySatelliteProfile } from '@core/radios/radiofoundry/satelliteCapability.ts';
import {
  probeRadioFoundrySatellites,
  RadioFoundrySatellitesUnavailableError,
  formatRadioFoundrySatelliteFrames,
  writeRadioFoundrySatellites,
  type RadioFoundrySatelliteFrame,
} from './satelliteWrite.ts';

function tleLine1(catalog: number, epochField: string): string {
  const cat = String(catalog).padStart(5, '0');
  const line = `1 ${cat}U 98067A   ${epochField.padEnd(15).slice(0, 15)}  .00016717 00000-0  10230-3 0  9990`;
  return line;
}

function tleLine2(catalog: number): string {
  const cat = String(catalog).padStart(5, '0');
  return `2 ${cat}  51.6416 247.4627 0006703 130.5360 325.0288 15.49560319 99999`;
}

function tle(catalog: number, epoch: string) {
  return { line1: tleLine1(catalog, epoch), line2: tleLine2(catalog) };
}

function satOps(pipe: FakeSatelliteRadio): number[] {
  return pipe.ops.filter((e) => e.command === SATELLITE_COMMAND).map((e) => e.op);
}

function twoSatellites(): {
  records: RadioFoundrySatelliteRecord[];
  profiles: RadioFoundrySatelliteProfile[];
} {
  const a = tle(43017, '24045.12345678');
  const b = tle(25544, '24045.51782528');
  const records: RadioFoundrySatelliteRecord[] = [
    { catalogId: 43017, name: 'AO-91', line1: a.line1, line2: a.line2 },
    { catalogId: 25544, name: 'ISS', line1: b.line1, line2: b.line2 },
  ];
  const profiles: RadioFoundrySatelliteProfile[] = [
    { catalogId: 43017, rxHz: 436_795_000, txHz: 145_850_000, toneTenths: 670 },
    { catalogId: 25544, rxHz: 436_795_000, txHz: 145_850_000, toneTenths: 0 },
  ];
  return { records, profiles };
}

async function connectedRadio(pipe: FakeSatelliteRadio) {
  const radio = createRadioFoundryCableProtocol(DM32UV_RADIOFOUNDRY_CABLE_BOARD);
  await radio.connect(pipe);
  return radio;
}

describe('writeRadioFoundrySatellites', () => {
  it('replaces the set and verifies it by reading back', async () => {
    const pipe = new FakeSatelliteRadio();
    const radio = await connectedRadio(pipe);
    const { records, profiles } = twoSatellites();
    const stream = serialiseSatelliteRecords(records, 48);
    const dataChunks = Math.ceil(stream.length / 59);

    const result = await writeRadioFoundrySatellites(radio, { records, profiles });
    expect(result).toEqual({ written: 2, capacity: 10 });
    expect(satOps(pipe)).toEqual([
      SAT_OP_INFO,
      SAT_OP_REPLACE_BEGIN,
      ...Array(dataChunks).fill(SAT_OP_DATA),
      SAT_OP_PROFILE_STAGE_CHUNK,
      SAT_OP_COMMIT,
      SAT_OP_INFO,
      SAT_OP_LIST,
      SAT_OP_PROFILE_VALUES_GET,
    ]);
    expect([...pipe.inventory].sort((a, b) => a.catalogId - b.catalogId)).toEqual(
      [...records].sort((a, b) => a.catalogId - b.catalogId),
    );
  });

  it('records every SATELLITE frame and status', async () => {
    const pipe = new FakeSatelliteRadio();
    const radio = await connectedRadio(pipe);
    const frameLog: RadioFoundrySatelliteFrame[] = [];
    await writeRadioFoundrySatellites(radio, twoSatellites(), { frameLog });
    expect(frameLog.map((f) => f.op)).toEqual(satOps(pipe));
    expect(frameLog.every((f) => f.status === 0)).toBe(true);
    expect(frameLog[0]).toMatchObject({ op: SAT_OP_INFO, argsLen: 0, status: 0, bodyLen: 5 });
    expect(formatRadioFoundrySatelliteFrames(frameLog)[0]).toBe(
      '0 INFO args=0B -> status 0, body 5B',
    );
  });

  it('attaches the frame log as debugText when the read-back does not match', async () => {
    const pipe = new FakeSatelliteRadio();
    pipe.listWrongEpoch = true;
    const radio = await connectedRadio(pipe);
    const err = await writeRadioFoundrySatellites(radio, twoSatellites()).catch((e) => e);
    expect(err.debugText).toContain('SATELLITE frames sent');
    expect(err.debugText).toContain('INFO args=0B -> status 0');
    expect(err.debugText).toContain('LIST args=2B');
  });

  it('attaches the frame log when the radio refuses COMMIT', async () => {
    const pipe = new FakeSatelliteRadio();
    pipe.commitStatus = 7;
    const radio = await connectedRadio(pipe);
    const err = await writeRadioFoundrySatellites(radio, twoSatellites()).catch((e) => e);
    expect(err.debugText).toContain('4 COMMIT args=');
    expect(err.debugText).toContain('status 7');
    expect(err.debugText).toContain('5 ABORT');
  });

  it('reports an older build as unavailable', async () => {
    const pipe = new FakeSatelliteRadio();
    pipe.fixedStatus.set(SAT_OP_INFO, 1);
    const radio = await connectedRadio(pipe);
    await expect(probeRadioFoundrySatellites(radio)).resolves.toEqual({
      supported: false,
      reason: "This radio's RadioFoundry build is older than satellite support.",
    });
    await expect(writeRadioFoundrySatellites(radio, twoSatellites())).rejects.toBeInstanceOf(
      RadioFoundrySatellitesUnavailableError,
    );
    expect(satOps(pipe).includes(SAT_OP_REPLACE_BEGIN)).toBe(false);
  });

  it('reports satellite tracking off', async () => {
    const pipe = new FakeSatelliteRadio();
    pipe.fixedStatus.set(SAT_OP_INFO, 4);
    pipe.versionText =
      'proto=1\ngit=454a5b76\ngit_time=1795365604\nsource=official\nboard=DM-32UV\nfeatures=\noff=SATELLITE_TLE\n';
    const radio = await connectedRadio(pipe);
    await expect(writeRadioFoundrySatellites(radio, twoSatellites())).rejects.toThrow(
      "This radio's RadioFoundry build has satellite tracking switched off.",
    );
    expect(satOps(pipe)).toEqual([SAT_OP_INFO]);
  });

  it('says so when the firmware has nowhere to store satellites', async () => {
    const pipe = new FakeSatelliteRadio();
    pipe.fixedStatus.set(SAT_OP_INFO, 4);
    const radio = await connectedRadio(pipe);
    await expect(writeRadioFoundrySatellites(radio, twoSatellites())).rejects.toThrow(
      "This radio's firmware has nowhere to store satellite data.",
    );
    expect(satOps(pipe)).toEqual([SAT_OP_INFO]);
  });

  it.each([6, 7, 8])('writes and reads back at satellite protocol %i', async (protocol) => {
    const pipe = new FakeSatelliteRadio();
    pipe.protocol = protocol;
    const radio = await connectedRadio(pipe);
    await expect(writeRadioFoundrySatellites(radio, twoSatellites())).resolves.toEqual({
      written: 2,
      capacity: 10,
    });
    expect(pipe.inventory).toHaveLength(2);
    expect(satOps(pipe).slice(-4)).toEqual([
      SAT_OP_COMMIT,
      SAT_OP_INFO,
      SAT_OP_LIST,
      SAT_OP_PROFILE_VALUES_GET,
    ]);
  });

  it.each([
    [
      5,
      "This radio's firmware is too old for Studio to write satellites: it has satellite protocol 5, and Studio needs 6 or later.",
    ],
    [
      9,
      "This radio's firmware is newer than this Studio supports for satellites: it has satellite protocol 9, and Studio supports up to 8.",
    ],
  ])('refuses satellite protocol %i before any transaction', async (protocol, message) => {
    const pipe = new FakeSatelliteRadio();
    pipe.protocol = protocol;
    const radio = await connectedRadio(pipe);
    await expect(writeRadioFoundrySatellites(radio, twoSatellites())).rejects.toThrow(message);
    expect(satOps(pipe)).toEqual([SAT_OP_INFO]);
  });

  it('refuses more satellites than the radio holds', async () => {
    const pipe = new FakeSatelliteRadio();
    pipe.capacity = 1;
    const radio = await connectedRadio(pipe);
    await expect(writeRadioFoundrySatellites(radio, twoSatellites())).rejects.toThrow(
      'This radio holds 1 satellites; 2 were selected.',
    );
    expect(satOps(pipe).includes(SAT_OP_REPLACE_BEGIN)).toBe(false);
  });

  it('aborts when DATA does not advance', async () => {
    const pipe = new FakeSatelliteRadio();
    pipe.dataBadOffset = true;
    const radio = await connectedRadio(pipe);
    await expect(writeRadioFoundrySatellites(radio, twoSatellites())).rejects.toThrow(
      'The radio did not accept the satellite data.',
    );
    expect(satOps(pipe).includes(SAT_OP_ABORT)).toBe(true);
    expect(satOps(pipe).includes(SAT_OP_COMMIT)).toBe(false);
  });

  it('aborts when the radio refuses the frequencies', async () => {
    const pipe = new FakeSatelliteRadio();
    pipe.profileStageStatus = 2;
    const radio = await connectedRadio(pipe);
    await expect(writeRadioFoundrySatellites(radio, twoSatellites())).rejects.toThrow(
      'The radio refused the satellite frequencies.',
    );
    expect(satOps(pipe).includes(SAT_OP_ABORT)).toBe(true);
    expect(satOps(pipe).includes(SAT_OP_COMMIT)).toBe(false);
  });

  it('aborts when COMMIT is refused', async () => {
    const pipe = new FakeSatelliteRadio();
    pipe.commitStatus = 7;
    const radio = await connectedRadio(pipe);
    await expect(writeRadioFoundrySatellites(radio, twoSatellites())).rejects.toThrow(
      'The radio reported an error while saving the satellites (status 7).',
    );
    expect(satOps(pipe).includes(SAT_OP_ABORT)).toBe(true);
  });

  it('fails when the read-back differs', async () => {
    const pipe = new FakeSatelliteRadio();
    pipe.listWrongEpoch = true;
    const radio = await connectedRadio(pipe);
    await expect(writeRadioFoundrySatellites(radio, twoSatellites())).rejects.toThrow(
      'The satellites on the radio after the write do not match what Studio sent.',
    );
    expect(satOps(pipe).filter((op) => op === SAT_OP_ABORT).length).toBe(0);
  });

  it('retries while the radio is busy', async () => {
    const pipe = new FakeSatelliteRadio();
    pipe.busyCounts.set(SAT_OP_REPLACE_BEGIN, 2);
    const radio = await connectedRadio(pipe);
    await expect(writeRadioFoundrySatellites(radio, twoSatellites())).resolves.toBeDefined();
  });

  it('checks the input before touching the radio', async () => {
    const pipe = new FakeSatelliteRadio();
    const radio = await connectedRadio(pipe);
    const { records, profiles } = twoSatellites();
    const many = Array.from({ length: 11 }, (_, i) => ({
      ...records[0]!,
      catalogId: 1000 + i,
      name: `S${i}`,
    }));
    const manyProfiles = many.map((r) => ({
      catalogId: r.catalogId,
      rxHz: 436_795_000,
      txHz: 145_850_000,
      toneTenths: 0,
    }));
    await expect(
      writeRadioFoundrySatellites(radio, { records: many, profiles: manyProfiles }),
    ).rejects.toThrow();
    await expect(
      writeRadioFoundrySatellites(radio, {
        records,
        profiles: [{ ...profiles[0]!, catalogId: 99999 }],
      }),
    ).rejects.toThrow();
    await expect(
      writeRadioFoundrySatellites(radio, { records: [], profiles: [] }),
    ).rejects.toThrow();
    expect(satOps(pipe).length).toBe(0);
  });

  it('never sends operations outside the allowlist', async () => {
    const pipe = new FakeSatelliteRadio();
    const radio = await connectedRadio(pipe);
    for (const op of [2, 6, 7, 8, 10, 13, 200]) {
      await expect(radio.satelliteRequest(op, new Uint8Array(0), 100)).rejects.toBeInstanceOf(
        RadioInterlockError,
      );
    }
    expect(pipe.ops.filter((e) => e.command === SATELLITE_COMMAND).length).toBe(0);
  });

  it('probes without writing', async () => {
    const pipe = new FakeSatelliteRadio();
    const radio = await connectedRadio(pipe);
    pipe.ops.length = 0;
    const result = await probeRadioFoundrySatellites(radio);
    expect(result).toEqual({
      supported: true,
      info: { protocol: 7, capacity: 10, installed: 0 },
    });
    expect(satOps(pipe)).toEqual([SAT_OP_INFO]);
  });

  describe('what the radio holds after a write that did not finish', () => {
    async function stopped(
      setUp: (pipe: FakeSatelliteRadio, controller: AbortController) => void,
    ): Promise<{ err: RadioIoError; pipe: FakeSatelliteRadio }> {
      const pipe = new FakeSatelliteRadio();
      const radio = await connectedRadio(pipe);
      const controller = new AbortController();
      setUp(pipe, controller);
      const err: unknown = await writeRadioFoundrySatellites(radio, twoSatellites(), {
        signal: controller.signal,
      }).then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(RadioIoError);
      return { err: err as RadioIoError, pipe };
    }
    const cancelAt = (op: number) => (pipe: FakeSatelliteRadio, controller: AbortController) => {
      pipe.onOp = (seen) => {
        if (seen === op) controller.abort();
      };
    };

    it('nothing sent: cancelled at the version check', async () => {
      const { err, pipe } = await stopped(cancelAt(SAT_OP_INFO));
      expect(err.sent).toBe('nothing-sent');
      expect(err.cancelMessage).toBe('Write cancelled. Nothing was written.');
      expect(satOps(pipe)).toEqual([SAT_OP_INFO]);
    });

    it.each([
      ['REPLACE_BEGIN', SAT_OP_REPLACE_BEGIN],
      ['DATA', SAT_OP_DATA],
      ['PROFILE_STAGE_CHUNK', SAT_OP_PROFILE_STAGE_CHUNK],
    ])('the old set: cancelled at %s, before COMMIT', async (_name, op) => {
      const { err, pipe } = await stopped(cancelAt(op));
      expect(err.sent).toBe('nothing-saved');
      expect(err.cancelMessage).toBe('Write cancelled. The radio keeps the satellites it had.');
      expect(satOps(pipe)).not.toContain(SAT_OP_COMMIT);
      expect(satOps(pipe).at(-1)).toBe(SAT_OP_ABORT);
      expect(pipe.inventory).toEqual([]);
    });

    it('the old set: the link fails before COMMIT', async () => {
      const { err } = await stopped((pipe) => (pipe.silentOp = SAT_OP_DATA));
      expect(err.sent).toBe('nothing-saved');
      expect(err.message).not.toContain('may hold');
    });

    it('either set: COMMIT is not answered', async () => {
      const { err, pipe } = await stopped((p) => (p.silentOp = SAT_OP_COMMIT));
      expect(pipe.inventory).toHaveLength(2);
      expect(err.sent).toBe('may-hold-part');
      expect(err.message).toContain('The radio may hold the new satellites or the ones it had.');
      expect(err.debugText).toContain('4 COMMIT args=');
    });

    it('either set: COMMIT is refused', async () => {
      const { err } = await stopped((pipe) => (pipe.commitStatus = 7));
      expect(err.sent).toBe('may-hold-part');
    });

    it("either set: the browser's own link error at COMMIT", async () => {
      const { err } = await stopped((pipe) => {
        pipe.onOp = (op) => {
          if (op === SAT_OP_COMMIT) throw new DOMException('The device has been lost.');
        };
      });
      expect(err.sent).toBe('may-hold-part');
      expect(err.message).toBe(
        'The device has been lost. The radio may hold the new satellites or the ones it had.',
      );
    });

    it('the new set: cancelled while COMMIT was on its way', async () => {
      const { err, pipe } = await stopped(cancelAt(SAT_OP_COMMIT));
      expect(pipe.inventory).toHaveLength(2);
      expect(err.sent).toBe('write-complete');
      expect(err.cancelMessage).toBe(
        'Write cancelled after the radio saved the new satellites. Studio did not finish checking them.',
      );
    });

    it('the new set: the link fails during the read-back', async () => {
      const { err } = await stopped((pipe) => (pipe.silentOp = SAT_OP_LIST));
      expect(err.sent).toBe('write-complete');
      expect(err.message).toContain(
        'The radio saved the new satellites, but Studio could not check them.',
      );
    });

    it('a read-back that differs says only that', async () => {
      const { err } = await stopped((pipe) => (pipe.listWrongEpoch = true));
      expect(err.sent).toBe('write-complete');
      expect(err.message).toBe(
        'The satellites on the radio after the write do not match what Studio sent.',
      );
    });
  });
});
