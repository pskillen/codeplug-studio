import { useState, useRef, useMemo, useLayoutEffect } from 'react';
import {
  IconAdjustmentsHorizontal,
  IconAlertTriangle,
  IconArrowLeft,
  IconChevronRight,
  IconCircleMinus,
  IconLetterCase,
  IconCopy,
  IconAddressBook,
  IconInfoCircle,
  IconArrowsExchange,
} from '@tabler/icons-react';
import type { ExportWarning } from '@core/import-export/exportWarning.ts';
import type { ChannelBehaviourSummary } from '@core/import-export/channelBehaviourDefaults/buildDefaultNotes.ts';
import { channelViewPath } from '../../../lib/channelPaths.ts';
import { Link, useInRouterContext } from 'react-router-dom';
import { quantity, settingsSummary, transmitException } from '../../builds/buildDefaultCopy.ts';
import BuildDefaultNote from '../../builds/BuildDefaultNote.tsx';
import { reportGroups, type Group } from './reportGroups.ts';
import classes from './WarningsList.module.css';

export type WarningsListMode = 'full' | 'problems' | 'chip' | 'recap';

export interface WarningsListProps {
  warnings: readonly ExportWarning[];
  mode: WarningsListMode;
  channelSettings?: ChannelBehaviourSummary;
  operation?: 'write' | 'export';
  settingsLink?: { buildId: string; onClose: () => void };
  /** Display label for a channel id (callsign then name), for wire-name warnings that carry entityId. */
  channelLabel?: (entityId: string) => string | undefined;
  /** Shown in 'full' and 'recap' when there are no warnings at all. Default: "No warnings." */
  emptyText?: string;
  testId?: string;
}

const icons: Record<string, typeof IconInfoCircle> = {
  excluded: IconCircleMinus,
  inclusion: IconCircleMinus,
  modes: IconCopy,
  behaviour: IconAdjustmentsHorizontal,
  layout: IconAdjustmentsHorizontal,
  names: IconLetterCase,
  contacts: IconAddressBook,
  radio: IconArrowsExchange,
};
const picker: Record<string, string> = {
  excluded: 'Left out',
  modes: 'Modes',
  names: 'Names',
  behaviour: 'Overrides',
  radio: 'Settings',
  contacts: 'Contacts',
  collision: 'Collisions',
  expansion: 'Entries',
  unused: 'Unused',
  inclusion: 'Skipped',
  scan: 'Scan',
  layout: 'Layout',
  power: 'Power',
};
const pageSize = 10;
function visible(value: string) {
  return value.replace(/ +$/, (spaces) => '·'.repeat(spaces.length));
}
function inspectable(group: Group) {
  return !(
    group.rows.length === 1 &&
    group.rows[0]?.reason === group.hint &&
    (group.key.startsWith('problem') || group.key.startsWith('info'))
  );
}
function Outcome({ group, open }: { group: Group; open: () => void }) {
  const Icon = group.problem ? IconAlertTriangle : (icons[group.key] ?? IconInfoCircle);
  const content = (
    <>
      <Icon size={18} aria-hidden="true" />
      <span>
        <strong>{group.title}</strong>
        <small>{group.hint}</small>
      </span>
    </>
  );
  const props = {
    className: classes.outcome,
    'data-level': group.problem ? 'problem' : group.priority <= 2 ? 'loss' : 'info',
  };
  return inspectable(group) ? (
    <button type="button" {...props} data-group={group.key} onClick={open}>
      {content}
      <IconChevronRight size={16} aria-hidden="true" />
    </button>
  ) : (
    <div {...props}>{content}</div>
  );
}

export default function WarningsList({
  warnings,
  mode,
  channelSettings,
  operation,
  settingsLink,
  channelLabel,
  emptyText = 'No warnings.',
  testId = 'warnings-list',
}: WarningsListProps) {
  const inRouter = useInRouterContext();
  const root = useRef<HTMLDivElement>(null);
  const focus = useRef<'heading' | 'back' | null>(null);
  const last = useRef('');
  const [full, setFull] = useState(false);
  const [active, setActive] = useState('');
  const [filters, setFilters] = useState<Record<string, { query: string; page: number }>>({});
  const problems = warnings.filter((w) => w.severity === 'problem');
  const exception = warnings.find((w) => w.kind === 'build_default' && w.severity === 'problem');
  const groups = useMemo(
    () =>
      reportGroups(
        mode === 'problems' ? warnings.filter((w) => w.severity === 'problem') : warnings,
        mode === 'problems' ? undefined : channelSettings,
        channelLabel,
      ),
    [warnings, mode, channelSettings, channelLabel],
  );
  const current = groups.find((g) => g.key === active);
  const receipt = mode === 'recap' && !full;
  const { query = '', page = 0 } = filters[active] ?? {};
  const matches =
    current?.rows.filter((row) =>
      [row.label, row.before, row.after, row.reason]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    ) ?? [];
  const start = Math.min(page, Math.max(0, Math.ceil(matches.length / pageSize) - 1)) * pageSize;
  function change(query: string, page = 0) {
    setFilters({ ...filters, [active]: { query, page } });
  }
  function open(key: string) {
    last.current = key;
    focus.current = 'heading';
    setActive(key);
  }
  useLayoutEffect(() => {
    if (!focus.current) return;
    const target =
      focus.current === 'heading'
        ? root.current?.querySelector<HTMLElement>('h4')
        : Array.from(root.current?.querySelectorAll<HTMLElement>('[data-group]') ?? []).find(
            (el) => el.dataset.group === last.current,
          );
    target?.focus();
    target?.scrollIntoView?.({ block: 'nearest' });
    focus.current = null;
  }, [active]);
  const count = problems.length ? quantity(problems.length, 'problem') : '';
  const quiet =
    channelSettings &&
    channelSettings.channelCount > 0 &&
    !groups.some((group) => group.key === 'behaviour');
  if (mode === 'problems' && !count) return null;
  if (!groups.length && !count)
    return (
      <div data-testid={testId} className={classes.quiet}>
        {channelSettings ? settingsSummary(channelSettings) : emptyText}
      </div>
    );
  if (mode === 'chip')
    return (
      <span data-testid={testId} className={classes.quiet}>
        {[count, ...groups.filter((g) => !g.problem).map((g) => g.title)]
          .filter(Boolean)
          .join(' · ')}
      </span>
    );
  const immediate = groups.filter((g) => g.priority <= 2);
  const summary = receipt ? immediate : groups;
  return (
    <div className={classes.report} data-testid={testId} ref={root}>
      {count && !receipt && mode !== 'recap' && (
        <strong className={classes.problem}>
          {operation === 'write' || mode === 'problems'
            ? 'Check before writing'
            : 'Check before export'}
        </strong>
      )}
      {exception?.kind === 'build_default' &&
        (receipt || current ? (
          <h3 className={classes.problem}>{transmitException(exception.kept.length)}</h3>
        ) : (
          <BuildDefaultNote warning={exception} review={mode === 'problems'} />
        ))}
      {current ? (
        <>
          <button
            type="button"
            className={classes.link}
            onClick={() => {
              focus.current = 'back';
              setActive('');
            }}
          >
            <IconArrowLeft size={16} />
            Back to summary
          </button>
          <div className={classes.compare}>
            <nav aria-label="Report groups">
              {groups.filter(inspectable).map((g) => (
                <button
                  type="button"
                  key={g.key}
                  aria-label={g.title}
                  aria-current={g === current}
                  onClick={() => open(g.key)}
                >
                  {picker[g.key] ?? g.title}
                </button>
              ))}
            </nav>
            <section>
              <h4 tabIndex={-1}>{current.title}</h4>
              <small>{current.hint}</small>
              <input
                type="search"
                value={query}
                aria-label="Find a name, callsign or value"
                placeholder="Find a name, callsign or value"
                onChange={(e) => change(e.target.value)}
              />
              <table>
                <thead>
                  <tr>
                    <th>{current.key === 'names' ? 'Library name' : 'Item or setting'}</th>
                    <th>
                      {current.key === 'unused'
                        ? 'Saved value'
                        : current.key === 'names'
                          ? operation === 'write'
                            ? 'On radio'
                            : 'Export name'
                          : 'Result'}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {matches.slice(start, start + pageSize).map((row, index) => (
                    <tr key={index}>
                      <td>
                        <strong>
                          {row.id &&
                          inRouter &&
                          settingsLink &&
                          (channelSettings?.channelLabels?.has(row.id) ||
                            current.key === 'excluded' ||
                            current.key === 'modes') ? (
                            <Link onClick={settingsLink.onClose} to={channelViewPath(row.id)}>
                              {visible(row.label)}
                            </Link>
                          ) : (
                            visible(row.label)
                          )}
                        </strong>
                        {row.before && <small>{visible(row.before)}</small>}
                      </td>
                      <td>
                        {row.after && <span>{visible(row.after)}</span>}
                        <small>{row.reason}</small>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className={classes.pager}>
                <small role="status">
                  {matches.length
                    ? start +
                      1 +
                      '–' +
                      Math.min(start + pageSize, matches.length) +
                      ' of ' +
                      matches.length
                    : 'No matches'}
                </small>
                {matches.length > pageSize && (
                  <>
                    <button
                      type="button"
                      disabled={!start}
                      onClick={() => change(query, start / pageSize - 1)}
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={start + pageSize >= matches.length}
                      onClick={() => change(query, start / pageSize + 1)}
                    >
                      Next
                    </button>
                  </>
                )}
              </div>
              {current.key === 'names' && (
                <small>A dot marks a trailing space. Change export names in Wire preview.</small>
              )}
            </section>
          </div>
        </>
      ) : (
        <>
          {summary.map((group) => (
            <Outcome key={group.key} group={group} open={() => open(group.key)} />
          ))}
          {quiet && <small>{settingsSummary(channelSettings)}</small>}
          {receipt && (
            <small>
              {[
                count,
                ...groups
                  .filter((g) => ['behaviour', 'names', 'layout', 'unused'].includes(g.key))
                  .map((g) => g.title),
              ]
                .filter(Boolean)
                .join(' · ')}
            </small>
          )}
          {mode === 'recap' && (
            <button type="button" className={classes.link} onClick={() => setFull(!full)}>
              {full ? 'Short receipt' : 'Full report'}
              <IconChevronRight size={16} />
            </button>
          )}
        </>
      )}
      {settingsLink && inRouter && channelSettings && (
        <Link
          className={classes.link}
          to={'/builds/' + settingsLink.buildId + '/export/settings#channel-behaviour'}
          onClick={settingsLink.onClose}
        >
          Close and view build settings
        </Link>
      )}
    </div>
  );
}
