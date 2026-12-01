import { describe, expect, it } from 'vitest';
import { seedX } from '../src/experience/math/seeds';

describe('particle seeds', () => {
  it('every tier prefix covers [0, 1) evenly', () => {
    for (const n of [14000, 30000, 52000]) {
      const bins = new Array(20).fill(0);
      for (let i = 0; i < n; i++) bins[Math.floor(seedX(i) * 20)]++;
      const expected = n / 20;
      for (const b of bins) expect(Math.abs(b - expected) / expected).toBeLessThan(0.02);
    }
  });
});
