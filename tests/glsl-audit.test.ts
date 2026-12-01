import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Regression guard: smoothstep(edge0, edge1, x) is undefined in GLSL ES when edge0 >= edge1.
const files: string[] = [];
const walk = (d: string) => readdirSync(d).forEach((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : f.endsWith('.ts') && files.push(join(d, f))));
walk('src/experience');

describe('GLSL portability', () => {
  it('no smoothstep with literal edges in descending order', () => {
    const bad: string[] = [];
    for (const f of files) {
      for (const m of readFileSync(f, 'utf8').matchAll(/smoothstep\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)/g)) {
        if (Number(m[1]) >= Number(m[2])) bad.push(`${f}: ${m[0]}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
