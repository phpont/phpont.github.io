import { describe, expect, it } from 'vitest';
import { constellationNodes } from '../src/experience/scenes/structures';

describe('constellation layout', () => {
  for (const n of [3, 5, 9]) {
    it(`${n} nodes: unique, separated, stable prefix`, () => {
      const nodes = constellationNodes(n);
      expect(nodes).toHaveLength(n);
      let minD = Infinity;
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) minD = Math.min(minD, nodes[i].distanceTo(nodes[j]));
      expect(minD).toBeGreaterThan(2.5);
      // Appending contributions never moves existing nodes.
      const more = constellationNodes(n + 2);
      for (let i = 0; i < n; i++) expect(more[i].equals(nodes[i])).toBe(true);
    });
  }
});
