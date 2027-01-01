import { describe, expect, it } from 'vitest';
import {
  newAprsConfiguration,
  newDigitalContact,
  newOwnDigitalId,
  newRadioBuildForProfile,
} from '@core/domain/factories.ts';
import type { LibrarySlice } from '@core/services/assemble.ts';
import { InMemoryProjectPersistence } from '@integrations/persistence/inMemory.ts';
import {
  DMR_ID_DATABASE_ADDRESS,
  DMR_ID_DATABASE_AREA1_RECORDS,
  DMR_ID_DATABASE_RECORD_BYTES,
} from '@integrations/radio-io/radios/radiofoundry/idDatabase.ts';
import { prepareRadioWriteImage } from './radioIoSession.ts';

const FALLBACK = 'Digital contacts will be written from the chosen source.';
/** Contact table in the open-firmware image. */
const CONTACT_BASE = 0xa7620;

function library(contacts: LibrarySlice['digitalContacts'] = []): LibrarySlice {
  return {
    channels: [],
    zones: [],
    scanLists: [],
    talkGroups: [],
    digitalContacts: contacts,
    analogContacts: [],
    rxGroupLists: [],
    ownDigitalIds: [{ ...newOwnDigitalId('p1', 'dmr', 'MM9PDY', 2_351_234), isDefault: true }],
    aprsConfiguration: null,
  };
}

function reviewNote(contacts: readonly unknown[] | undefined, partOn: boolean): string | null {
  if (!partOn) return null;
  return contacts ? `${contacts.length} digital contacts will be written.` : FALLBACK;
}

describe('prepareRadioWriteImage RadioFoundry contacts (#1495)', () => {
  it('counts library contacts and does not use the empty-source fallback', async () => {
    const { build, egress } = newRadioBuildForProfile('p1', 'radio-io-dm32uv-radiofoundry');
    const contact = { ...newDigitalContact('p1', 'Alice', 1001, 'dmr'), id: 'dc-1' };
    const prepared = await prepareRadioWriteImage(build, egress, library([contact]), {
      dualBank: {
        mode: 'codeplug',
        options: { includeLibraryContacts: true, includeDigitalIdDirectory: false },
      },
    });
    expect(prepared.organisation.digitalContacts).toEqual([
      expect.objectContaining({ digitalId: 1001, wireName: 'Alice' }),
    ]);
    expect(reviewNote(prepared.organisation.digitalContacts, true)).toBe(
      '1 digital contacts will be written.',
    );
    expect(prepared.radioFoundryWrite?.owned[CONTACT_BASE]).toBe(1);
    expect(prepared.radioFoundryWrite?.owned[DMR_ID_DATABASE_ADDRESS]).toBe(0);

    const none = await prepareRadioWriteImage(build, egress, library(), {
      dualBank: {
        mode: 'codeplug',
        options: { includeLibraryContacts: true, includeDigitalIdDirectory: false },
      },
    });
    expect(none.organisation.digitalContacts).toEqual([]);
    expect(reviewNote(none.organisation.digitalContacts, true)).not.toBe(FALLBACK);
    expect(reviewNote(none.organisation.digitalContacts, true)).toBe(
      '0 digital contacts will be written.',
    );
  });

  it('fits the build to the contacts on the radio when Digital contacts is off', async () => {
    const { build, egress } = newRadioBuildForProfile('p1', 'radio-io-dm32uv-radiofoundry');
    const contact = { ...newDigitalContact('p1', 'Alice', 1001, 'dmr'), id: 'dc-1' };
    const prepared = await prepareRadioWriteImage(build, egress, library([contact]), {
      dualBank: {
        mode: 'codeplug',
        options: { includeLibraryContacts: false, includeDigitalIdDirectory: false },
      },
    });
    expect(prepared.organisation.digitalContacts).toBeUndefined();
    expect(prepared.radioFoundryWrite?.contactTable).toEqual({
      kind: 'fit',
      records: [expect.any(Uint8Array)],
    });
    // No channel calls Alice, so she is not in what is sent.
    expect(prepared.radioFoundryWrite?.bytes[CONTACT_BASE]).toBe(0xff);
    expect(prepared.radioFoundryWrite?.owned[DMR_ID_DATABASE_ADDRESS]).toBe(0);
  });

  it('owns the DMR ID database when the directory source has a row', async () => {
    const { build, egress } = newRadioBuildForProfile('p1', 'radio-io-dm32uv-radiofoundry');
    const store = new InMemoryProjectPersistence();
    await store.putDigitalIdDirectoryEntriesBatch([
      {
        projectId: 'p1',
        digitalId: 123456,
        mode: 'dmr',
        name: 'Ada',
        callsign: 'M7ABC',
        city: '',
        state: '',
        country: '',
      },
    ]);
    const prepared = await prepareRadioWriteImage(build, egress, library(), {
      dualBank: {
        mode: 'codeplug',
        options: { includeLibraryContacts: false, includeDigitalIdDirectory: true },
      },
      persistence: store,
      projectId: 'p1',
    });
    expect(prepared.radioFoundryWrite?.owned[DMR_ID_DATABASE_ADDRESS]).toBe(1);
    expect(prepared.radioFoundryWrite?.bytes[DMR_ID_DATABASE_ADDRESS]).toBe(0x49);
    expect(prepared.radioFoundryWrite?.bytes[DMR_ID_DATABASE_ADDRESS + 2]).toBe(0x4e);
    expect(prepared.organisation.digitalContacts).toHaveLength(1);
    expect(reviewNote(prepared.organisation.digitalContacts, true)).toBe(
      '1 digital contacts will be written.',
    );
  });

  it('carries area 2 when the directory exceeds area 1 (#G34)', async () => {
    const rowCount = 10_000;
    const { build, egress } = newRadioBuildForProfile('p1', 'radio-io-dm32uv-radiofoundry');
    const store = new InMemoryProjectPersistence();
    await store.putDigitalIdDirectoryEntriesBatch(
      Array.from({ length: rowCount }, (_, i) => ({
        projectId: 'p1',
        digitalId: 2_000_000 + i,
        mode: 'dmr' as const,
        name: `N${i}`,
        callsign: '',
        city: '',
        state: '',
        country: '',
      })),
    );
    const prepared = await prepareRadioWriteImage(build, egress, library(), {
      dualBank: {
        mode: 'codeplug',
        options: { includeLibraryContacts: false, includeDigitalIdDirectory: true },
      },
      persistence: store,
      projectId: 'p1',
    });
    const overflow = rowCount - DMR_ID_DATABASE_AREA1_RECORDS;
    expect(prepared.radioFoundryWrite?.area2?.length).toBe(overflow * DMR_ID_DATABASE_RECORD_BYTES);
    expect(prepared.radioFoundryWrite?.area2Owned?.every((b) => b === 1)).toBe(true);
    const b = prepared.radioFoundryWrite!.bytes;
    const count =
      b[DMR_ID_DATABASE_ADDRESS + 8]! |
      (b[DMR_ID_DATABASE_ADDRESS + 9]! << 8) |
      (b[DMR_ID_DATABASE_ADDRESS + 10]! << 16) |
      (b[DMR_ID_DATABASE_ADDRESS + 11]! << 24);
    expect(count).toBe(rowCount);
  });
});

describe('RadioFoundry APRS follows the Codeplug part', () => {
  it.each(['codeplug', 'digitalIdList'] as const)(
    'prepares %s with a shared private slot',
    async (mode) => {
      const { build, egress } = newRadioBuildForProfile('p1', 'radio-io-dm32uv-radiofoundry');
      const config = newAprsConfiguration('p1', 'Home');
      config.channelSlots = [
        { targetDmrId: null, channelRef: null, timeslot: null, callType: 'private' },
        { targetDmrId: 5057, channelRef: null, timeslot: 2, callType: 'private' },
      ];
      const prepared = await prepareRadioWriteImage(
        build,
        egress,
        { ...library(), aprsConfiguration: config },
        {
          dualBank: {
            mode,
            options: { includeLibraryContacts: true, includeDigitalIdDirectory: false },
          },
        },
      );
      const source = prepared.radioFoundryWrite!;
      expect(source.settings?.aprsDestination).toBe(mode === 'codeplug' ? 5057 : undefined);
      expect(source.settings?.mergeAprsRecord).toBe(mode === 'codeplug');
      expect(source.owned[0x1590]).toBe(mode === 'codeplug' ? 1 : 0);
      if (mode === 'codeplug') expect(source.bytes[0x1590]).toBe(0);
      const notes = prepared.warnings.flatMap((w) =>
        w.kind === 'general' && w.topic === 'APRS over DMR' ? [w] : [],
      );
      if (mode === 'codeplug') {
        expect(notes.map((w) => w.severity)).toEqual(['info', 'problem']);
        expect(notes[0]!.message).toContain('5057 from slot 2');
        expect(notes[1]!.message).toContain('BrandMeister retired 5057');
      } else expect(notes).toEqual([]);
    },
  );
});
