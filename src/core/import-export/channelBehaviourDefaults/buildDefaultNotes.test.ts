import { describe, expect, it } from 'vitest';
import { newChannel } from '@core/domain/factories.ts';
import { defaultModeProfile } from '@core/domain/modeProfiles.ts';
import {
  buildDefaultChangedText,
  buildDefaultKeptText,
} from '@core/import-export/exportWarning.ts';
import { DEFAULT_CHANNEL_BEHAVIOUR_DEFAULTS } from '@core/models/channelBehaviourDefaults.ts';
import type { BuildExportSettings } from '@core/models/formatBuild.ts';
import type { Channel } from '@core/models/library.ts';
import {
  buildDefaultNotes,
  channelBehaviourReport,
  readTransmitNote,
} from './buildDefaultNotes.ts';

function channel(name: string, patch: Partial<Channel> = {}): Channel {
  return { ...newChannel('p1', name), modeProfiles: [defaultModeProfile('fm')], ...patch };
}

function notes(
  settings: Partial<BuildExportSettings>,
  channels: Channel[],
  target = { formatId: 'anytone', profileId: 'any' },
) {
  return buildDefaultNotes({
    ...target,
    exportSettings: settings as BuildExportSettings,
    libraryDefaults: DEFAULT_CHANNEL_BEHAVIOUR_DEFAULTS,
    channels,
  });
}

describe('buildDefaultNotes', () => {
  it('flags an explicit Allow TX over inherited RX only, ignoring repeated projections', () => {
    const own = channel('Harbour', { callsign: 'GB3AA', forbidTransmit: 'allow' });
    const args = {
      formatId: 'radio-io',
      profileId: 'radio-io-dm32uv',
      libraryDefaults: { ...DEFAULT_CHANNEL_BEHAVIOUR_DEFAULTS, forbidTransmit: true },
      channels: [own, own, channel('Default')],
      exportSettings: undefined,
    };
    const report = channelBehaviourReport(args);
    expect(report.notes).toMatchObject([
      {
        source: 'library',
        severity: 'problem',
        field: 'transmit',
        changedCount: 0,
        kept: [{ channelId: own.id, label: 'GB3AA — Harbour' }],
      },
    ]);
    expect(report.summary).toMatchObject({
      channelCount: 2,
      buildDefaults: 0,
      overrideChannels: 1,
    });
    expect(
      channelBehaviourReport({
        ...args,
        exportSettings: { defaultForbidTransmit: 'allow' } as BuildExportSettings,
      }).notes,
    ).toMatchObject([{ source: 'build', severity: 'info', changedCount: 1, kept: [] }]);
  });

  it('keeps matching overrides visible without creating an event', () => {
    const own = channel('Harbour', { forbidTransmit: 'allow', txPermit: 'permitAlways' });
    const args = {
      formatId: 'dm32',
      profileId: 'dm32',
      libraryDefaults: DEFAULT_CHANNEL_BEHAVIOUR_DEFAULTS,
      channels: [own, channel('Default')],
      exportSettings: {
        defaultForbidTransmit: 'allow',
        defaultSendTalkerAlias: 'on',
      } as BuildExportSettings,
    };
    const report = channelBehaviourReport(args);
    expect(report.notes).toEqual([]);
    expect(report.summary).toMatchObject({
      channelCount: 2,
      buildDefaults: 1,
      overrideChannels: 1,
    });
    expect(report.fields.transmit.agreed).toMatchObject([{ channelId: own.id }]);
    expect(report.fields.talkerAlias.written).toBe(false);
    expect(channelBehaviourReport({ ...args, channels: [] }).summary.channelCount).toBe(0);
  });

  it('is a problem when channels still transmit in a receive-only build, and names them', () => {
    const [note] = notes({ defaultForbidTransmit: 'forbid' }, [
      channel('Follows'),
      channel('Repeater', { callsign: 'GB3XX', forbidTransmit: 'allow' }),
      channel('Agrees', { forbidTransmit: 'forbid' }),
    ]);
    expect(note).toMatchObject({ severity: 'problem', field: 'transmit', changedCount: 1 });
    expect(note!.kept.map((row) => row.label)).toEqual(['GB3XX — Repeater']);
    expect(buildDefaultChangedText(note!)).toBe(
      "1 channel set to Default uses RX only here, not the library's Allow TX.",
    );
    expect(buildDefaultKeptText(note!)).toMatch(/^1 channel in this build is set to Allow TX/);
  });

  it('is info when the build only changes channels, or a channel stays receive only', () => {
    expect(notes({ defaultForbidTransmit: 'forbid' }, [channel('A')])[0]!.severity).toBe('info');
    const [kept] = notes({ defaultForbidTransmit: 'allow' }, [
      channel('A', { forbidTransmit: 'forbid' }),
    ]);
    expect(kept).toMatchObject({ severity: 'info', changedCount: 0 });
    expect(buildDefaultKeptText(kept!)).toBe('1 channel keeps its own setting instead: RX only.');
  });

  it('says nothing for no build default, or one that changes and meets nothing', () => {
    expect(notes({}, [channel('A', { forbidTransmit: 'allow' })])).toEqual([]);
    expect(notes({ defaultForbidTransmit: 'allow' }, [channel('A')])).toEqual([]);
  });

  it('counts a mode setting only on channels with that mode', () => {
    const [note] = notes({ defaultSendTalkerAlias: 'off' }, [
      channel('FM'),
      channel('DMR', { modeProfiles: [defaultModeProfile('dmr')] }),
    ]);
    expect(note).toMatchObject({ field: 'talkerAlias', changedCount: 1 });
  });

  it.each([
    ['anytone', 'any', ['transmit', 'txPermit', 'talkerAlias', 'analogSquelch']],
    ['dm32', 'any', ['transmit', 'txPermit', 'analogSquelch']],
    ['radiofoundry', 'any', ['transmit', 'talkerAlias']],
    ['opengd77', 'any', ['transmit']],
    ['radio-io', 'radio-io-dm32uv', ['transmit']],
    ['radio-io', 'radio-io-kt-wp12-mm9pdy', ['transmit', 'txPermit']],
  ])('%s %s reports only what it writes', (formatId, profileId, fields) => {
    const both = channel('Both', {
      modeProfiles: [defaultModeProfile('fm'), defaultModeProfile('dmr')],
    });
    const all = notes(
      {
        defaultForbidTransmit: 'forbid',
        defaultTxPermit: 'busyLock',
        defaultSendTalkerAlias: 'off',
        defaultAnalogSquelchMode: 'tone',
      },
      [both],
      { formatId, profileId },
    );
    expect(all.map((note) => note.field)).toEqual(fields);
  });
});

describe('readTransmitNote', () => {
  const library = DEFAULT_CHANNEL_BEHAVIOUR_DEFAULTS;
  it('warns when the build or library makes the read channels receive only', () => {
    expect(readTransmitNote({ count: 0, libraryDefaults: library })).toBeNull();
    expect(readTransmitNote({ count: 2, libraryDefaults: library })!.receiveOnly).toBe(false);
    const rxOnly = { ...library, forbidTransmit: true };
    expect(readTransmitNote({ count: 2, libraryDefaults: rxOnly })).toMatchObject({
      newlyDefault: 2,
      source: 'library',
      receiveOnly: true,
    });
    const build = (value: 'allow' | 'forbid') =>
      ({ defaultForbidTransmit: value }) as BuildExportSettings;
    expect(
      readTransmitNote({ count: 1, libraryDefaults: library, exportSettings: build('forbid') }),
    ).toMatchObject({ receiveOnly: true });
    expect(
      readTransmitNote({ count: 1, libraryDefaults: rxOnly, exportSettings: build('allow') }),
    ).toMatchObject({ receiveOnly: false, source: 'build', libraryForbids: true });
  });

  it('does not suggest the library could silence a build set to Allow TX', () => {
    const exportSettings = { defaultForbidTransmit: 'allow' } as BuildExportSettings;
    const note = readTransmitNote({ count: 1, libraryDefaults: library, exportSettings })!;
    expect(note).toMatchObject({ source: 'build', receiveOnly: false, libraryForbids: false });
  });

  it('repeats the receive-only warning, and only that, when nothing changed', () => {
    const again = { count: 0, followingCount: 3, libraryDefaults: library };
    expect(readTransmitNote(again)).toBeNull();
    const exportSettings = { defaultForbidTransmit: 'forbid' } as BuildExportSettings;
    expect(readTransmitNote({ ...again, exportSettings })).toMatchObject({
      alreadyDefault: 3,
      newlyDefault: 0,
      receiveOnly: true,
    });
    expect(readTransmitNote({ ...again, exportSettings, count: 1 })).toMatchObject({
      alreadyDefault: 2,
      newlyDefault: 1,
      receiveOnly: true,
    });
  });
});
