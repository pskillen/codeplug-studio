import { describe, expect, it } from 'vitest';
import { isStockAtD890ModelId } from './constants.ts';

describe('isStockAtD890ModelId', () => {
  it.each(['AT-D890UV', 'at-d890uv', 'ID890UV', 'id890uv'])('%s is the stock D890', (id) => {
    expect(isStockAtD890ModelId(id)).toBe(true);
  });

  it.each(['AT-D890UV-RadioFoundry', 'AT-D890UV-MM9PDY', 'D890', 'DM-32UV', ''])(
    '%s is not the stock D890',
    (id) => {
      expect(isStockAtD890ModelId(id)).toBe(false);
    },
  );
});
