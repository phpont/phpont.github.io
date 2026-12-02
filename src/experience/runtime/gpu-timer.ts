/**
 * GPU timing (EXT_disjoint_timer_query_webgl2), diagnostic builds only. `stats()` is side-effect
 * free; `reset()` starts an epoch whose older queries are drained but discarded. A disjoint
 * event invalidates every query in flight when it is observed, available or not, because
 * reading GPU_DISJOINT_EXT clears the flag.
 */
export interface TimerGL {
  createQuery(): WebGLQuery | null;
  deleteQuery(q: WebGLQuery): void;
  beginQuery(target: number, q: WebGLQuery): void;
  endQuery(target: number): void;
  getQueryParameter(q: WebGLQuery, pname: number): unknown;
  getParameter(pname: number): unknown;
  readonly QUERY_RESULT: number;
  readonly QUERY_RESULT_AVAILABLE: number;
}

export interface TimerExt {
  readonly TIME_ELAPSED_EXT: number;
  readonly GPU_DISJOINT_EXT: number;
}

interface Pending {
  q: WebGLQuery;
  epoch: number;
  tier: string;
  stage: string;
}

export interface GpuSample {
  ms: number;
  epoch: number;
  tier: string;
  stage: string;
}

export interface Percentiles {
  samples: number;
  p50: number | null;
  p95: number | null;
  p99: number | null;
  max: number | null;
}

export interface GpuStats extends Percentiles {
  epoch: number;
  pending: number;
  discardedDisjoint: number;
  /** begin() calls refused because a query was active or too many were in flight. */
  skipped: number;
  tiers: string[];
  stages: Record<string, Percentiles>;
}

function percentile(sorted: number[], p: number): number | null {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

const round = (v: number | null) => (v === null ? null : Math.round(v * 1000) / 1000);

function summarize(values: number[]): Percentiles {
  const ms = [...values].sort((a, b) => a - b);
  return {
    samples: ms.length,
    p50: round(percentile(ms, 0.5)),
    p95: round(percentile(ms, 0.95)),
    p99: round(percentile(ms, 0.99)),
    max: round(ms.length ? ms[ms.length - 1] : null),
  };
}

export class GpuTimer {
  private pending: Pending[] = [];
  private samples: GpuSample[] = [];
  private epoch = 0;
  private discarded = 0;
  private skipped = 0;
  private active: Pending | null = null;

  constructor(
    private readonly gl: TimerGL,
    private readonly ext: TimerExt,
    private readonly cap = 4000,
    private readonly maxInFlight = 32,
  ) {}

  begin(tier: string, stage = 'frame'): void {
    if (this.active || this.pending.length >= this.maxInFlight) {
      this.skipped++;
      return;
    }
    const q = this.gl.createQuery();
    if (!q) return;
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q);
    this.active = { q, epoch: this.epoch, tier, stage };
  }

  end(): void {
    if (!this.active) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.pending.push(this.active);
    this.active = null;
    this.poll();
  }

  poll(): void {
    if (this.gl.getParameter(this.ext.GPU_DISJOINT_EXT)) {
      for (const p of this.pending) this.gl.deleteQuery(p.q);
      this.discarded += this.pending.length;
      this.pending = [];
      return;
    }
    while (this.pending.length) {
      const head = this.pending[0];
      if (!this.gl.getQueryParameter(head.q, this.gl.QUERY_RESULT_AVAILABLE)) break;
      this.pending.shift();
      const ns = Number(this.gl.getQueryParameter(head.q, this.gl.QUERY_RESULT));
      this.gl.deleteQuery(head.q);
      if (head.epoch !== this.epoch) continue;
      this.samples.push({ ms: ns / 1e6, epoch: head.epoch, tier: head.tier, stage: head.stage });
      if (this.samples.length > this.cap) this.samples.shift();
    }
  }

  reset(): number {
    this.epoch++;
    this.samples = [];
    this.discarded = 0;
    this.skipped = 0;
    return this.epoch;
  }

  stats(): GpuStats {
    const byStage = new Map<string, number[]>();
    for (const s of this.samples) {
      const list = byStage.get(s.stage) ?? [];
      list.push(s.ms);
      byStage.set(s.stage, list);
    }
    const stages: Record<string, Percentiles> = {};
    for (const [k, v] of byStage) stages[k] = summarize(v);
    return {
      epoch: this.epoch,
      pending: this.pending.length,
      discardedDisjoint: this.discarded,
      skipped: this.skipped,
      tiers: [...new Set(this.samples.map((s) => s.tier))],
      ...summarize(this.samples.filter((s) => s.stage === 'frame').map((s) => s.ms)),
      stages,
    };
  }
}
