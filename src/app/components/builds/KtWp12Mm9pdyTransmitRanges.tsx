/** The KT-WP12 MM9PDY's transmit ranges: up to four pairs of frequencies, or none. */
import { useEffect, useRef, useState } from 'react';
import { KT_WP12_MM9PDY_LIMITS as LIMITS } from '@core/radios/qyt/kt-wp12-mm9pdy/limits.ts';
import {
  mhzText,
  parseMhz,
  rangeText,
  rangesText,
  transmitRangeProblem,
  widerThanDefaults,
  type TransmitRange,
} from '@core/radios/qyt/kt-wp12-mm9pdy/radioSettings.ts';
import { LIST_NAME_FILTER_DEBOUNCE_MS } from '@integrations/listPrefs/index.ts';
import { Button, StatusBanner, TextInput } from '../v2/index.ts';
import classes from './KtWp12Mm9pdyRadioSettingsEditor.module.css';

export interface KtWp12Mm9pdyTransmitRangesProps {
  /** Loaded once. Give the component a new `key` to load others. */
  ranges: readonly TransmitRange[];
  onChange: (ranges: TransmitRange[]) => void;
}

interface Row {
  key: number;
  low: string;
  high: string;
  /** The range this row stands for: the last one typed that was good. */
  used: TransmitRange | null;
  problem: string | null;
}

const rowFor = (key: number, used: TransmitRange): Row => ({
  key,
  low: mhzText(used.lowHz),
  high: mhzText(used.highHz),
  used,
  problem: null,
});

/** Take what is typed when it is a good range, or say why it isn't. */
function settled(row: Row): Row {
  const { low, high, used } = row;
  // Untouched: a radio may hold a range that couldn't be typed in, and it stays as it was.
  if (used && low === mhzText(used.lowHz) && high === mhzText(used.highHz)) {
    return { ...row, problem: null };
  }
  if (!low.trim() || !high.trim()) {
    return { ...row, problem: used ? 'Fill in both, or remove the range.' : null };
  }
  const lowHz = parseMhz(low);
  const highHz = parseMhz(high);
  if (lowHz === null || highHz === null) {
    return { ...row, problem: 'Type both as a number of MHz, such as 145.5.' };
  }
  const problem = transmitRangeProblem({ lowHz, highHz });
  return problem ? { ...row, problem } : { ...row, used: { lowHz, highHz }, problem: null };
}

const rangesOf = (rows: readonly Row[]) => rows.flatMap((r) => (r.used ? [r.used] : []));

export default function KtWp12Mm9pdyTransmitRanges({
  ranges,
  onChange,
}: KtWp12Mm9pdyTransmitRangesProps) {
  const [rows, setRows] = useState<Row[]>(() => ranges.map((r, i) => rowFor(i, r)));
  const latest = useRef(rows);
  const nextKey = useRef(ranges.length);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const show = (next: Row[]) => {
    latest.current = next;
    setRows(next);
  };
  const settle = () => {
    clearTimeout(timer.current);
    timer.current = undefined;
    const before = rangesText(rangesOf(latest.current));
    show(latest.current.map(settled));
    const now = rangesOf(latest.current);
    if (rangesText(now) !== before) onChange(now);
  };
  // Leaving the page counts as leaving the field: what is typed and good is saved.
  const latestSettle = useRef(settle);
  useEffect(() => {
    latestSettle.current = settle;
  });
  useEffect(
    () => () => {
      if (timer.current !== undefined) latestSettle.current();
    },
    [],
  );
  const type = (key: number, typed: Partial<Pick<Row, 'low' | 'high'>>) => {
    show(latest.current.map((r) => (r.key === key ? { ...r, ...typed } : r)));
    clearTimeout(timer.current);
    timer.current = setTimeout(settle, LIST_NAME_FILTER_DEBOUNCE_MS);
  };
  const remove = (key: number) => {
    settle();
    show(latest.current.filter((r) => r.key !== key));
    onChange(rangesOf(latest.current));
  };
  const add = () =>
    show([
      ...latest.current,
      { key: nextKey.current++, low: '', high: '', used: null, problem: null },
    ]);

  const used = rangesOf(rows);
  const wider = widerThanDefaults(used);
  return (
    <div className={classes.ranges} role="group" aria-label="Transmit ranges">
      <div>
        <div className={classes.label}>Transmit ranges</div>
        <div className={classes.help}>
          The radio transmits only inside these, both ends included. They may overlap. Elsewhere it
          only receives.
        </div>
      </div>
      {rows.map((row, i) => {
        const odd = !row.problem && row.used ? transmitRangeProblem(row.used) : null;
        return (
          <div key={row.key} className={classes.range} role="group" aria-label={`Range ${i + 1}`}>
            <div className={classes.rangeInputs}>
              <TextInput
                label="From, MHz"
                mono
                inputMode="decimal"
                autoComplete="off"
                value={row.low}
                error={row.problem !== null}
                onChange={(e) => type(row.key, { low: e.currentTarget.value })}
                onBlur={settle}
              />
              <TextInput
                label="To, MHz"
                mono
                inputMode="decimal"
                autoComplete="off"
                value={row.high}
                error={row.problem !== null}
                onChange={(e) => type(row.key, { high: e.currentTarget.value })}
                onBlur={settle}
              />
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Remove range ${i + 1}`}
                onClick={() => remove(row.key)}
              >
                Remove
              </Button>
            </div>
            {row.problem ? (
              <div className={classes.problem} role="alert">
                {row.problem}{' '}
                {row.used
                  ? `Until then the range stays ${rangeText(row.used)}.`
                  : 'Until then it isn’t used.'}
              </div>
            ) : null}
            {odd ? (
              <div className={classes.help}>
                {odd} This one came from a radio, and stays as it is until you change it.
              </div>
            ) : null}
          </div>
        );
      })}
      {rows.length < LIMITS.TX_RANGE_MAX ? (
        <div>
          <Button variant="secondary" size="sm" onClick={add}>
            Add a range
          </Button>
        </div>
      ) : (
        <div className={classes.help}>The radio holds {LIMITS.TX_RANGE_MAX} ranges.</div>
      )}
      {used.length === 0 ? (
        <StatusBanner tone="warning">
          With no transmit range the radio never transmits.
        </StatusBanner>
      ) : null}
      {wider.length > 0 ? (
        <StatusBanner tone="info">
          Wider than Studio’s default ranges: {rangesText(wider)}. Check that you may transmit
          there.
        </StatusBanner>
      ) : null}
    </div>
  );
}
