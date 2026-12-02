import { describe, expect, it } from 'vitest';
import { GpuTimer, type TimerGL } from '../src/experience/runtime/gpu-timer';

function fakeGL() {
  let next = 1;
  const results = new Map<number, { ns: number; ready: boolean }>();
  const state = { disjoint: false };
  const gl: TimerGL & { complete(ns: number[]): void } = {
    QUERY_RESULT: 1,
    QUERY_RESULT_AVAILABLE: 2,
    createQuery: () => {
      const id = next++;
      results.set(id, { ns: 0, ready: false });
      return id as unknown as WebGLQuery;
    },
    deleteQuery: (q) => results.delete(q as unknown as number),
    beginQuery: () => {},
    endQuery: () => {},
    getQueryParameter: (q, p) => {
      const r = results.get(q as unknown as number)!;
      return p === 2 ? r.ready : r.ns;
    },
    // Reading GPU_DISJOINT_EXT clears it, as in the extension spec.
    getParameter: () => {
      const d = state.disjoint;
      state.disjoint = false;
      return d;
    },
    complete(ns: number[]) {
      let i = 0;
      for (const r of results.values()) if (!r.ready && i < ns.length) Object.assign(r, { ns: ns[i++], ready: true });
    },
  };
  return { gl, state };
}
const EXT = { TIME_ELAPSED_EXT: 10, GPU_DISJOINT_EXT: 11 };

describe('GpuTimer', () => {
  it('reading stats twice does not discard samples', () => {
    const { gl } = fakeGL();
    const t = new GpuTimer(gl, EXT);
    for (let i = 0; i < 3; i++) {
      t.begin('cinematic');
      t.end();
    }
    gl.complete([5e6, 6e6, 7e6]);
    t.poll();
    expect(t.stats().samples).toBe(3);
    expect(t.stats().samples).toBe(3);
    expect(t.stats().p50).toBe(6);
  });

  it('reset drains old-epoch queries without counting them', () => {
    const { gl } = fakeGL();
    const t = new GpuTimer(gl, EXT);
    t.begin('balanced');
    t.end();
    t.reset();
    gl.complete([9e6]);
    t.poll();
    const s = t.stats();
    expect(s.samples).toBe(0);
    expect(s.pending).toBe(0);
    t.begin('balanced');
    t.end();
    gl.complete([4e6]);
    t.poll();
    expect(t.stats().samples).toBe(1);
    expect(t.stats().tiers).toEqual(['balanced']);
  });

  it('disjoint events invalidate pending results', () => {
    const { gl, state } = fakeGL();
    const t = new GpuTimer(gl, EXT);
    t.begin('cinematic');
    t.end();
    gl.complete([5e6]);
    state.disjoint = true;
    t.poll();
    expect(t.stats().samples).toBe(0);
    expect(t.stats().discardedDisjoint).toBe(1);
  });

  it('a disjoint event also invalidates queries that were not yet available', () => {
    const { gl, state } = fakeGL();
    const t = new GpuTimer(gl, EXT);
    t.begin('cinematic');
    t.end();
    state.disjoint = true;
    t.poll();
    gl.complete([9000e6]);
    t.poll();
    expect(t.stats().samples).toBe(0);
    expect(t.stats().discardedDisjoint).toBe(1);
    t.begin('cinematic');
    t.end();
    gl.complete([5e6]);
    t.poll();
    expect(t.stats().p50).toBe(5);
  });

  it('keeps stages apart and reports refused begins', () => {
    const { gl } = fakeGL();
    const t = new GpuTimer(gl, EXT, 100, 2);
    t.begin('balanced', 'optic');
    t.end();
    t.begin('balanced', 'bloom');
    t.begin('balanced', 'bloom');
    t.end();
    t.begin('balanced', 'quiet');
    gl.complete([3e6, 1e6]);
    t.poll();
    const s = t.stats();
    expect(s.stages.optic.p50).toBe(3);
    expect(s.stages.bloom.p50).toBe(1);
    expect(s.samples).toBe(0);
    expect(s.skipped).toBe(2);
  });
});
