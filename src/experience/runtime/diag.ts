import { GpuTimer, type GpuStats } from './gpu-timer';

/** Dev server only; a constant `false` in the production build. */
export const DIAG = import.meta.env.DEV;

export type GpuMode = 'off' | 'frame' | 'stages';

export interface DiagSnapshot {
  /** Flattened per rAF callback: timestamp, update ms, render-submission ms, rendered (0/1). */
  frames: number[];
  fields: string[];
  counters: Record<string, number>;
  tierLog: { t: number; tier: string; reason: string }[];
  gpu: GpuStats | null;
}

export class Diagnostics {
  readonly timer: GpuTimer | null;
  gpuMode: GpuMode = 'frame';
  recording = false;
  tierLocked = false;
  private frames: number[] = [];
  private counters: Record<string, number> = {};
  private tierLog: DiagSnapshot['tierLog'] = [];

  constructor(gl: WebGL2RenderingContext) {
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    this.timer = ext ? new GpuTimer(gl, ext) : null;
  }

  count(name: string, by = 1): void {
    if (this.recording) this.counters[name] = (this.counters[name] ?? 0) + by;
  }

  /** Runs fn, adding its wall time (ms) to a counter while recording. */
  time<T>(name: string, fn: () => T): T {
    if (!this.recording) return fn();
    const t0 = performance.now();
    const r = fn();
    this.count(name, performance.now() - t0);
    return r;
  }

  frame(now: number, updateMs: number, renderMs: number, rendered: boolean): void {
    if (this.recording) this.frames.push(now, updateMs, renderMs, rendered ? 1 : 0);
  }

  tier(tier: string, reason: string): void {
    this.tierLog.push({ t: performance.now(), tier, reason });
  }

  gpuBegin(tier: string): void {
    if (this.gpuMode === 'frame') this.timer?.begin(tier);
  }

  gpuEnd(): void {
    if (this.gpuMode === 'frame') this.timer?.end();
  }

  stage(name: string, tier: () => string, fn: () => void): void {
    if (this.gpuMode !== 'stages' || !this.timer) return fn();
    this.timer.begin(tier(), name);
    fn();
    this.timer.end();
  }

  take(): DiagSnapshot {
    this.timer?.poll();
    const snap: DiagSnapshot = {
      frames: this.frames,
      fields: ['now', 'updateMs', 'renderMs', 'rendered'],
      counters: this.counters,
      tierLog: this.tierLog,
      gpu: this.timer?.stats() ?? null,
    };
    this.frames = [];
    this.counters = {};
    this.tierLog = [];
    return snap;
  }
}
