import { formatExportWarning, type ExportWarning } from '@core/import-export/exportWarning.ts';
import type {
  ChannelBehaviourSummary,
  OutputChoice,
} from '@core/import-export/channelBehaviourDefaults/buildDefaultNotes.ts';
import { behaviourCopy, quantity } from '../../builds/buildDefaultCopy.ts';
import {
  formatExportWarnings,
  memberCapGroupIntro,
  memberCapItemLine,
} from '../../builds/formatExportWarnings.ts';

export interface Line {
  label: string;
  before?: string;
  after?: string;
  reason: string;
  id?: string;
}
export interface Group {
  key: string;
  title: string;
  hint: string;
  rows: Line[];
  priority: number;
  problem: boolean;
}
const saved: Record<OutputChoice['group'], [string, string, number]> = {
  behaviour: ['Channel behaviour', 'Channel and mode settings take priority over defaults.', 3],
  unused: ['Saved but unused', 'These choices do not apply to this output.', 4],
  settings: [
    'Build settings',
    'Saved preferences for this build. Support depends on the output.',
    8,
  ],
  layout: ['Build overrides', 'Names, positions and other explicit choices.', 4],
  read: ['Library rows checked', 'See what was added, updated or left unchanged.', 4],
  scan: ['Scan membership', 'Check which setting decides each membership.', 4],
  squelch: ['Squelch levels', 'Analogue thresholds mapped to profile levels.', 5],
  power: ['Power levels', 'Library percentages mapped to profile levels.', 5],
  omitted: ['Outside this build', 'These library items are absent from the selected output.', 1],
  inclusion: ['Left out by this build', 'Explicit skips stay in the library.', 1],
  expansion: ['Channel entries', 'One channel can produce several entries.', 5],
};
function mode(value: string) {
  return value === 'dstar' ? 'D-STAR' : value === 'dpmr' ? 'dPMR' : value.toUpperCase();
}

export function reportGroups(
  warnings: readonly ExportWarning[],
  settings?: ChannelBehaviourSummary,
  lookup?: (id: string) => string | undefined,
) {
  const groups = new Map<string, Group>();
  function add(
    key: string,
    title: string,
    hint: string,
    priority: number,
    line: Line,
    problem = false,
  ) {
    let group = groups.get(key);
    if (!group) {
      group = { key, title, hint, priority, rows: [], problem };
      groups.set(key, group);
    }
    group.rows.push(line);
  }
  const formatted = formatExportWarnings(warnings);
  for (const cap of formatted.memberCapGroups) {
    for (const item of cap.items)
      add(
        'cap' + cap.kind + cap.cap + cap.profileLabel,
        cap.title,
        memberCapGroupIntro(cap),
        0,
        {
          label: item.label,
          before: String(item.truncatedFrom ?? item.count),
          after: 'Limit ' + cap.cap,
          reason: memberCapItemLine(item, cap.kind),
        },
        true,
      );
  }
  const names = new Map<string, number>();
  const modes = new Map<string, number>();
  const labelFor = (id?: string) => id && (settings?.channelLabels?.get(id) ?? lookup?.(id));
  const explicit = settings?.choices ?? [];
  for (const choice of explicit) {
    const [title, hint, priority] = saved[choice.group];
    add(choice.group, title, hint, priority, {
      id: choice.entityId,
      label: choice.label,
      before: choice.before,
      after: choice.after,
      reason: choice.field + ' · ' + choice.source,
    });
  }
  const absent = new Set(
    explicit.filter((c) => c.group === 'omitted' || c.group === 'inclusion').map((c) => c.entityId),
  );
  for (const w of warnings) {
    const problem = w.severity === 'problem';
    switch (w.kind) {
      case 'member_cap':
        break;
      case 'wire_name': {
        const collision = w.remediation === 'disambiguated';
        const name = w.entityKind === 'Channel' ? labelFor(w.entityId) : undefined;
        const key = collision ? 'collision' : problem ? 'tooLong' : 'names';
        if (!problem) names.set(w.entityKind, (names.get(w.entityKind) ?? 0) + 1);
        const reason = collision
          ? 'Already used by ' +
            (labelFor(w.peerId) || w.peerLabel || 'another ' + w.entityKind.toLowerCase()) +
            ' · ' +
            (w.sharedName ?? w.original)
          : [
              w.entityKind,
              w.limit + ' characters',
              w.profileLabel,
              problem ? (w.remediation === 'over_limit' ? 'Over limit' : 'Truncated') : 'Shortened',
            ]
              .filter(Boolean)
              .join(' · ');
        add(
          key,
          collision ? 'Name collisions' : problem ? 'Names over the limit' : 'Name changes',
          collision
            ? 'The first entry keeps the shared name. Check the replacement.'
            : problem
              ? 'Check names that were cut or still exceed the limit.'
              : '',
          problem ? 0 : 5,
          {
            id: w.entityId,
            label: name || w.original,
            before: name && name !== w.original ? w.original : undefined,
            after: w.exported,
            reason,
          },
          problem,
        );
        break;
      }
      case 'build_default': {
        if (problem || explicit.some((c) => c.group === 'behaviour')) break;
        const copy = behaviourCopy(w);
        for (const c of [...(w.changed ?? []), ...w.kept])
          add('behaviour', copy.title, copy.reason ?? '', 3, {
            id: c.channelId,
            label: c.label,
            before: 'value' in c ? w.buildValue : w.libraryValue,
            after: 'value' in c ? String(c.value) : w.buildValue,
            reason: copy.title,
          });
        break;
      }
      case 'keps_excluded':
        add('keps', 'Satellite data left out', 'These items could not be included.', 1, {
          label: w.label ?? w.satelliteId,
          reason: w.reason,
          after: 'Left out',
        });
        break;
      case 'unlinked': {
        if (w.items?.length) {
          for (const item of w.items)
            add(
              'unlinked',
              'Unlinked items included',
              w.message,
              0,
              { id: item.id, label: item.label, reason: w.message, after: 'Included' },
              true,
            );
        } else
          add(
            'unlinked',
            'Unlinked items included',
            'Check what will be included even without a link.',
            0,
            { label: w.message, reason: 'Unlinked item' },
            true,
          );
        break;
      }
      case 'zone_order':
      case 'zone_scan_set': {
        const message = formatExportWarning(w);
        add(
          w.kind,
          w.kind === 'zone_order' ? 'Zone order changed' : 'Zone scan sets',
          message,
          0,
          { label: 'zoneName' in w ? w.zoneName : 'Scan sets', reason: message },
          true,
        );
        break;
      }
      case 'general': {
        const fact = w.fact;
        if (fact?.type === 'excluded') {
          const reason =
            fact.reason === 'out-of-range'
              ? 'Outside the supported frequency range'
              : 'No supported mode';
          for (const c of fact.channels)
            add('excluded', 'Channels left out', reason, 1, {
              id: c.channelId,
              label: c.label,
              after: 'Left out',
              reason,
            });
        } else if (fact?.type === 'modes') {
          if (absent.has(fact.channel.channelId)) break;
          for (const value of fact.dropped)
            modes.set(mode(value), (modes.get(mode(value)) ?? 0) + 1);
          add('modes', 'Modes left out', '', 2, {
            id: fact.channel.channelId,
            label: fact.channel.label,
            before: fact.dropped.map(mode).join(', ') + ' left out',
            after: fact.kept.map(mode).join(', ') + ' kept',
            reason: 'Unsupported on this target',
          });
        } else if (fact?.type === 'contacts') {
          const used = Object.entries(fact.byMode).filter(([, n]) => n);
          const title =
            fact.used + ' of ' + fact.capacity.toLocaleString('en-GB') + ' contact slots used';
          const hint = used.map(([k, n]) => n + ' ' + mode(k)).join(' · ');
          for (const [k, n] of [...used, ['Free', fact.capacity - fact.used] as const])
            add('contacts', title, hint, 9, {
              label: k === 'Free' ? k : mode(k),
              after: String(n),
              reason: 'Contact slots',
            });
        } else if (fact?.type === 'settings-merge' || fact?.type === 'settings-kept') {
          const merge = fact.type === 'settings-merge';
          add(
            'radio',
            merge ? 'Channel tags replaced' : 'Settings area kept',
            merge
              ? 'Tones, systems and keys stay. Digital IDs may change.'
              : 'The settings area stays as supplied.',
            7,
            { label: merge ? 'Radio settings' : 'File settings', reason: w.message },
          );
          for (const [label, replace] of Object.entries(fact.replaces ?? {}))
            add('radio', '', '', 7, {
              label,
              before: 'On the radio',
              after: replace ? 'Use the build’s default Digital ID' : 'Keep the radio’s value',
              reason: replace
                ? 'Matching mode and default ID supplied'
                : 'No replacement record supplied',
            });
        } else {
          // Each problem keeps its own row, so none waits behind another on the same topic.
          const key = problem ? 'problem' + w.message : 'info' + (w.topic ?? 'other');
          add(
            key,
            w.topic ?? (problem ? 'Check this output' : 'Output information'),
            w.message,
            problem ? 0 : 6,
            { label: w.topic ?? 'Output', reason: w.message },
            problem,
          );
        }
        break;
      }
    }
  }
  for (const group of groups.values()) {
    const n = group.rows.length;
    switch (group.key) {
      case 'radio':
      case 'contacts':
        break;
      case 'excluded':
        group.title = quantity(n, 'channel') + ' left out';
        group.hint =
          [...new Set(group.rows.map((r) => r.reason))].join(' · ') + '. They stay in the library.';
        break;
      case 'modes':
        group.title = quantity(n, 'channel') + (n === 1 ? ' keeps' : ' keep') + ' only some modes';
        group.hint =
          'Left out · ' + Array.from(modes, ([k, count]) => k + ' on ' + count).join(' · ');
        break;
      case 'names':
        group.title = quantity(n, 'name change');
        group.hint = Array.from(names, ([k, count]) =>
          quantity(count, (k.toUpperCase() === 'APRS' ? 'APRS' : k.toLowerCase()) + ' name'),
        ).join(' · ');
        break;
      case 'collision':
        group.title = quantity(n, 'name collision');
        break;
      case 'behaviour': {
        if (!settings) break;
        const count = settings.overrideChannels;
        const defaults = settings.buildDefaults;
        group.title = count
          ? quantity(count, 'channel') + (count === 1 ? ' has' : ' have') + ' overrides'
          : quantity(defaults, 'active build default');
        const notes = formatted.buildDefaults.flatMap((note) => [
          note.changedCount ? behaviourCopy(note).title : null,
          note.kept.length
            ? quantity(note.kept.length, 'channel') +
              (note.kept.length === 1 ? ' keeps ' : ' keep ') +
              note.kept[0]!.value +
              ' · ' +
              note.source +
              ' default ' +
              note.buildValue
            : null,
          note.field === 'transmit' &&
          note.source === 'build' &&
          note.buildValue === 'Allow TX' &&
          note.libraryValue === 'RX only'
            ? 'The library default is RX only'
            : null,
        ]);
        group.hint =
          [
            ...notes,
            count
              ? defaults
                ? quantity(defaults, 'active build default')
                : 'No build defaults'
              : null,
          ]
            .filter(Boolean)
            .join(' · ') || group.hint;
        break;
      }
      default:
        if (n > 1 || group.key in saved) group.title += ' · ' + n;
    }
  }
  return [...groups.values()].sort((a, b) => a.priority - b.priority);
}
