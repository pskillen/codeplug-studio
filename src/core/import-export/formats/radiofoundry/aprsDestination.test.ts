import { describe, expect, it } from 'vitest';
import type { AprsChannelSlot } from '@core/models/aprs.ts';
import { radioFoundryAprsDestination } from './aprsDestination.ts';

function slot(
  targetDmrId: number | null,
  callType: AprsChannelSlot['callType'] = 'private',
): AprsChannelSlot {
  return { targetDmrId, callType, channelRef: null, timeslot: null };
}

describe('RadioFoundry private APRS destination', () => {
  it('uses the first eligible slot in library order and explains other IDs', () => {
    const result = radioFoundryAprsDestination([
      slot(null),
      slot(5057, 'group'),
      slot(1.5),
      slot(310999),
      slot(204999),
    ]);
    expect(result.id).toBe(310999);
    expect(result.message).toContain('slot 4');
    expect(result.message).toContain('310999');
    expect(result.message).toContain('different IDs');
    expect(result.message).not.toContain('5057');
  });

  it('uses the private slot without a disagreement when a group has the same ID', () => {
    const result = radioFoundryAprsDestination([slot(5057, 'group'), slot(5057)]);
    expect(result.id).toBe(5057);
    expect(result.message).toContain('slot 2');
    expect(result.message).not.toContain('different IDs');
    expect(result.problem).toBe(false);
  });

  it('reports a different group ID while selecting the private slot', () => {
    const result = radioFoundryAprsDestination([slot(1, 'group'), slot(5057)]);
    expect(result.id).toBe(5057);
    expect(result.message).toContain('slot 2');
    expect(result.message).toContain('different IDs');
    expect(result.problem).toBe(true);
  });

  it.each([1, 16_776_415])('accepts %i and ignores null and duplicate IDs', (id) => {
    const result = radioFoundryAprsDestination([slot(id), slot(null), slot(id)]);
    expect(result.id).toBe(id);
    expect(result.message).not.toContain('different IDs');
  });

  it.each([
    { slots: [null], reason: 'No destination' },
    { slots: [], reason: 'No destination' },
    { slots: [slot(null, 'group')], reason: 'No destination' },
    { slots: [slot(5057, 'group'), slot(null)], reason: 'group' },
    {
      slots: [slot(0), slot(-1), slot(16_776_416), slot(NaN), slot(Infinity), slot(3.2)],
      reason: 'valid',
    },
  ])('explains why the destination stays when $reason', ({ slots, reason }) => {
    const result = radioFoundryAprsDestination(slots);
    expect(result.id).toBeUndefined();
    expect(result.message).toContain(reason);
  });
});
