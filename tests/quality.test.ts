import { describe, expect, it } from 'vitest';
import { QualityController } from '../src/experience/runtime/quality';

const run = (q: QualityController, ms: number[], seconds: number) => {
  let t = 0;
  let i = 0;
  while (t < seconds) {
    const f = ms[i++ % ms.length];
    q.sample(f, f / 1000);
    t += f / 1000;
  }
};

describe('QualityController', () => {
  it('upgrades on a 60 Hz display when no frames are missed (vsync-capped deltas)', () => {
    const q = new QualityController('balanced', 'cinematic');
    run(q, [16.7], 12);
    expect(q.current).toBe('cinematic');
  });
  it('never exceeds the cap', () => {
    const q = new QualityController('efficient', 'balanced');
    run(q, [16.7], 60);
    expect(q.current).toBe('balanced');
  });
  it('downgrades when frames are missed, on 60 Hz and on 144 Hz', () => {
    for (const [base, slow] of [[16.7, 33.4], [6.94, 13.9]]) {
      const q = new QualityController('cinematic', 'cinematic');
      run(q, [base, slow, base, slow, base], 3);
      expect(q.current).not.toBe('cinematic');
    }
  });
  it('does not oscillate under steady, healthy 144 Hz frames', () => {
    const changes: string[] = [];
    const q = new QualityController('cinematic', 'cinematic', (t) => changes.push(t));
    run(q, [6.94, 7.1, 6.9], 30);
    expect(changes).toEqual([]);
  });
});
