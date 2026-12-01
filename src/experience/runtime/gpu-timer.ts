/**
 * GPU frame timing (EXT_disjoint_timer_query_webgl2). `stats()` is side-effect free;
 * `reset()` starts an epoch whose older queries are drained but discarded; disjoint
 * events invalidate pending results.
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

export interface GpuSample {
  ms: number;
  epoch: number;
  tier: string;
}

export interface GpuStats {
  epoch: number;
  samples: number;
  pending: number;
  discardedDisjoint: number;
  tiers: string[];
  p50: number | null;
  p95: number | null;
  p99: number | null;
  max: number | null;
}

function percentile(sorted: number[], p: number): number | null {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

export class GpuTimer {
  private pending: { q: WebGLQuery; epoch: number; tier: string }[] = [];
  private samples: GpuSample[] = [];
  private epoch = 0;
  private discarded = 0;
  private active: { q: WebGLQuery; epoch: number; tier: string } | null = null;

  constructor(
    private readonly gl: TimerGL,
    private readonly ext: TimerExt,
    private readonly cap = 2000,
    private readonly maxInFlight = 8,
  ) {}

  begin(tier: string): void {
    if (this.active || this.pending.length >= this.maxInFlight) return;
    const q = this.gl.createQuery();
    if (!q) return;
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q);
    this.active = { q, epoch: this.epoch, tier };
  }

  end(): void {
    if (!this.active) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.pending.push(this.active);
    this.active = null;
    this.poll();
  }

  poll(): void {
    const disjoint = Boolean(this.gl.getParameter(this.ext.GPU_DISJOINT_EXT));
    while (this.pending.length) {
      const head = this.pending[0];
      if (!this.gl.getQueryParameter(head.q, this.gl.QUERY_RESULT_AVAILABLE)) break;
      this.pending.shift();
      const ns = Number(this.gl.getQueryParameter(head.q, this.gl.QUERY_RESULT));
      this.gl.deleteQuery(head.q);
      if (disjoint) {
        this.discarded++;
        continue;
      }
      if (head.epoch !== this.epoch) continue;
      this.samples.push({ ms: ns / 1e6, epoch: head.epoch, tier: head.tier });
      if (this.samples.length > this.cap) this.samples.shift();
    }
  }

  reset(): number {
    this.epoch++;
    this.samples = [];
    this.discarded = 0;
    return this.epoch;
  }

  stats(): GpuStats {
    const ms = this.samples.map((s) => s.ms).sort((a, b) => a - b);
    const r = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100);
    return {
      epoch: this.epoch,
      samples: ms.length,
      pending: this.pending.length,
      discardedDisjoint: this.discarded,
      tiers: [...new Set(this.samples.map((s) => s.tier))],
      p50: r(percentile(ms, 0.5)),
      p95: r(percentile(ms, 0.95)),
      p99: r(percentile(ms, 0.99)),
      max: r(ms.length ? ms[ms.length - 1] : null),
    };
  }
}
