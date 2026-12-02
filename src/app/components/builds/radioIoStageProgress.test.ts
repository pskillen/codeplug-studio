import { describe, expect, it } from 'vitest';
import type { ProgressUpdate } from '@integrations/radio-io/types.ts';
import {
  EMPTY_TRACKER,
  advanceTracker,
  etaSeconds,
  formatEta,
  overallProgress,
  type StageRow,
} from './radioIoStageProgress.ts';

function rows(statuses: Array<StageRow['status']>, weights = [100, 100, 100]): StageRow[] {
  return statuses.map((status, i) => ({
    id: `s${i}`,
    label: `Stage ${i}`,
    status,
    weight: weights[i] ?? 100,
  }));
}

describe('overallProgress', () => {
  it('weights done stages in full and the current stage by cur/max', () => {
    const r = rows(['success', 'active', 'pending'], [100, 300, 100]);
    const t = advanceTracker(EMPTY_TRACKER, r, { cur: 1, max: 2, msg: '' }, 0);
    const o = overallProgress(r, t, { cur: 1, max: 2, msg: '' });
    expect(o.total).toBe(500);
    expect(o.done).toBe(250);
    expect(o.fraction).toBeCloseTo(0.5);
  });

  it('drops an optional stage that was passed without ever running', () => {
    const r: StageRow[] = [
      { id: 'a', label: 'A', status: 'success', weight: 100 },
      { id: 'b', label: 'B', status: 'success', weight: 100, optional: true },
      { id: 'c', label: 'C', status: 'active', weight: 100 },
    ];
    const t = advanceTracker(EMPTY_TRACKER, r, { cur: 0, max: 1, msg: '' }, 0);
    expect(overallProgress(r, t, null).total).toBe(200);
  });

  it('is empty when no row has a weight', () => {
    const r: StageRow[] = [{ id: 'a', label: 'A', status: 'active' }];
    expect(overallProgress(r, EMPTY_TRACKER, null)).toEqual({ fraction: 0, done: 0, total: 0 });
  });

  it('never goes backwards when a stage is re-entered with a smaller fraction', () => {
    const r = rows(['active', 'pending']);
    let t = advanceTracker(EMPTY_TRACKER, r, { cur: 3, max: 4, msg: '' }, 0);
    t = advanceTracker(t, r, { cur: 1, max: 4, msg: '' }, 1000);
    expect(overallProgress(r, t, { cur: 1, max: 4, msg: '' }).fraction).toBeCloseTo(0.375);
  });
});

describe('etaSeconds', () => {
  it('waits 2 s, then counts down from the moving-average rate', () => {
    const r = rows(['active', 'pending']);
    let t = advanceTracker(EMPTY_TRACKER, r, { cur: 0, max: 100, msg: '' }, 0);
    t = advanceTracker(t, r, { cur: 25, max: 100, msg: '' }, 1000); // 25 units in 1 s
    expect(etaSeconds(r, t, { cur: 25, max: 100, msg: '' }, 1500)).toBeNull();
    const at3s = etaSeconds(r, t, { cur: 25, max: 100, msg: '' }, 3000)!;
    expect(at3s).toBeCloseTo(7, 5);
    t = advanceTracker(t, r, { cur: 50, max: 100, msg: '' }, 2000);
    const later = etaSeconds(r, t, { cur: 50, max: 100, msg: '' }, 3000)!;
    expect(later).toBeLessThan(at3s);
  });

  it('is null with no rate and never negative or NaN', () => {
    const r = rows(['active']);
    expect(etaSeconds(r, EMPTY_TRACKER, null, 10_000)).toBeNull();
    const done = rows(['success']);
    let t = advanceTracker(EMPTY_TRACKER, rows(['active']), { cur: 0, max: 1, msg: '' }, 0);
    t = advanceTracker(t, done, null, 1000);
    const eta = etaSeconds(done, t, null, 5000);
    expect(eta === null || eta >= 0).toBe(true);
    expect(Number.isNaN(eta ?? 0)).toBe(false);
  });
});

describe('etaSeconds with sub-millisecond frames', () => {
  it('does not overstate the time left when frames arrive faster than the 1 ms clock', () => {
    const total = 1_000_000;
    const r = rows(['active'], [total]);
    // 0.65 ms per frame, sampled on a 1 ms-resolution clock (as Date.now() would give).
    const frameMs = 0.65;
    let t = advanceTracker(EMPTY_TRACKER, r, { cur: 0, max: total, msg: '' }, 0);
    let cur = 0;
    let now = 0;
    for (let i = 0; i < 20_000; i++) {
      cur += 1;
      now = Math.floor((i + 1) * frameMs);
      const row = r.map((x) => ({ ...x, fraction: cur / total }));
      t = advanceTracker(t, row, { cur, max: total, msg: '' }, now);
    }
    const row = r.map((x) => ({ ...x, fraction: cur / total }));
    const eta = etaSeconds(row, t, { cur, max: total, msg: '' }, now);
    const truth = ((total - cur) * frameMs) / 1000;
    expect(eta).not.toBeNull();
    // Within 10% of the true time left (the old per-frame 1 ms sampling gave about 1.5x).
    expect(eta!).toBeGreaterThan(truth * 0.9);
    expect(eta!).toBeLessThan(truth * 1.1);
  });
});

describe('formatEta', () => {
  it('formats seconds and minutes', () => {
    expect(formatEta(2)).toBe('Almost done');
    expect(formatEta(40)).toBe('About 40 s left');
    expect(formatEta(125)).toBe('About 2 min 5 s left');
    expect(formatEta(120)).toBe('About 2 min left');
    expect(formatEta(-3)).toBe('Almost done');
  });
});

describe('KT-WP12 Write: pre-write read, restart wait, upload', () => {
  const PLAN = [
    { label: 'Pre-write read', weight: 1000 },
    { label: 'Upload', weight: 1000 },
  ];
  const stageRow = (i: number, status: StageRow['status'], fraction: number): StageRow => ({
    id: `s${i}`,
    label: PLAN[i]!.label,
    status,
    weight: PLAN[i]!.weight,
    fraction,
  });

  it('a restart wait moves no row, shows no percent and keeps the upload ETA on the upload rate', () => {
    let t = EMPTY_TRACKER;
    const pct: number[] = [];
    const step = (rs: StageRow[], p: ProgressUpdate, now: number) => {
      t = advanceTracker(t, rs, p, now);
      pct.push(overallProgress(rs, t, p).fraction);
    };
    // Pre-write read: 0 to 50 % of the whole job over 4 s.
    for (let i = 1; i <= 4; i++) {
      step(
        [stageRow(0, 'active', i / 4), stageRow(1, 'pending', 0)],
        { cur: i, max: 4, msg: '', stage: 'Pre-write read' },
        i * 1000,
      );
    }
    // Handshake, then the wait (7 s, cur up to its own max): Upload row is active at 0.
    const up0 = [stageRow(0, 'success', 1), stageRow(1, 'active', 0)];
    step(up0, { cur: 0, max: 784, msg: 'Upload handshake', stage: 'Upload' }, 4000);
    for (let i = 1; i <= 7; i++) {
      const w: ProgressUpdate = {
        cur: i * 1000,
        max: 7000,
        msg: 'Waiting for the radio to restart…',
        waiting: true,
      };
      step(up0, w, 4000 + i * 1000);
      expect(etaSeconds(up0, t, w, 4000 + i * 1000)).toBeNull();
    }
    expect(pct[pct.length - 1]).toBeCloseTo(0.5);
    // Upload: 314 of 784 blocks at 20 blocks/s from t = 11 s.
    let last: ProgressUpdate = { cur: 0, max: 784, msg: '', stage: 'Upload' };
    for (let i = 20; i <= 314; i += 20) {
      last = { cur: i, max: 784, msg: '', stage: 'Upload' };
      step(
        [stageRow(0, 'success', 1), stageRow(1, 'active', i / 784)],
        last,
        11000 + (i / 20) * 1000,
      );
    }
    const rs = [stageRow(0, 'success', 1), stageRow(1, 'active', 300 / 784)];
    const now = 11000 + 15 * 1000;
    const o = overallProgress(rs, t, last);
    expect(o.fraction).toBeCloseTo(0.5 + 0.5 * (300 / 784), 1);
    expect(o.fraction).toBeLessThan(0.75);
    for (let i = 1; i < pct.length; i++) expect(pct[i]!).toBeGreaterThanOrEqual(pct[i - 1]!);
    // 484 blocks left at 20 per second is about 24 s of weight, not "under 10 s".
    const eta = etaSeconds(rs, t, last, now)!;
    expect(eta).toBeGreaterThan(15);
    expect(eta).toBeLessThan(40);
  });
});
