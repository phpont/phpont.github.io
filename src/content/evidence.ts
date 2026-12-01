/** Every public claim, as verified on VERIFIED_AT. Static: the browser never calls GitHub. */
export const VERIFIED_AT = '2026-12-01';

export const SITE = {
  origin: 'https://phpont.github.io',
  name: 'Paulo Pontarolo',
  role: 'Software Engineer',
  subtitle: 'Full-stack engineering, Rust and software systems.',
  homeTitle: 'Paulo Pontarolo | Software Engineer & Rust Contributor',
  homeDescription:
    'Software engineer working across full-stack product development, Rust and systems programming. Selected work, open-source contributions to rust-analyzer, the Rust compiler and Vector, and interactive graphics experiments.',
} as const;

export const CONTACT = {
  email: 'paulohponta@gmail.com',
  github: 'https://github.com/phpont',
  linkedin: 'https://www.linkedin.com/in/paulo-pontarolo/',
} as const;

export type ContributionStatus = 'merged' | 'open';

export interface Contribution {
  slug: string;
  project: string;
  repo: string;
  /** Page headline; `title` is the pull request's own title. */
  headline: string;
  title: string;
  pr: { number: number; url: string; openedAt: string; mergedAt?: string };
  issue?: { label: string; url: string };
  status: ContributionStatus;
  statusNote: string;
  area: string;
  /** One line for the homepage list. */
  brief: string;
  summary: string;
  context: string[];
  problem: string[];
  change: string[];
  validation: string[];
  files: string[];
  diff: { additions: number; deletions: number };
}

export const CONTRIBUTIONS: Contribution[] = [
  {
    slug: 'rust-analyzer',
    project: 'rust-analyzer',
    repo: 'rust-lang/rust-analyzer',
    headline: 'A false type error on diverging array repeats',
    title: 'Reinfer the never type in array repeat expressions',
    pr: {
      number: 23232,
      url: 'https://github.com/rust-lang/rust-analyzer/pull/23232',
      openedAt: '2026-08-25',
      mergedAt: '2026-08-26',
    },
    issue: { label: 'rust-lang/rust-analyzer#23177', url: 'https://github.com/rust-lang/rust-analyzer/issues/23177' },
    status: 'merged',
    statusNote: 'Merged on 2026-08-26.',
    area: 'Language tooling · type inference',
    brief: 'Stopped a false type error on `[x; N]` when `x` never returns, matching what rustc does.',
    summary:
      'rust-analyzer reported a type error the compiler does not report, in array expressions like `[x; N]` whose value never returns. The fix makes its inference follow rustc here.',
    context: [
      'rust-analyzer is the language server behind most Rust editors. It has its own type checker, written to match rustc, so it can show types and errors while you type. When the two disagree, people see red squiggles for code that compiles.',
    ],
    problem: [
      'In an array repeat expression, `[value; N]`, the element type is usually taken from `value`. If `value` diverges (a `panic!()`, a `return`, a `loop {}`), its type is `!`, the never type, which can turn into any other type. The real element type then comes from how the array is used later.',
      'rust-analyzer fixed the element type to `!` as soon as it saw the diverging value. When later code needed, say, `[u32; N]`, it reported a mismatch that rustc does not.',
    ],
    change: [
      'rust-analyzer already had a helper for this situation, `infer_expr_suptype_coerce_never`, which lets a diverging expression coerce to the type that is eventually inferred. I routed array repeat expressions through it instead of plain `infer_expr`.',
      'This mirrors rustc: its `check_expr_repeat` checks the element against a fresh type variable through `check_expr_has_type_or_error`, which inserts a `NeverToAny` adjustment before the subtype check. I linked those lines in the pull request so the reasoning could be checked against the compiler.',
      'I added a regression test next to the existing never-type tests. The whole change is about twenty lines.',
    ],
    validation: ['The `hir-ty` test suite and the full test suite', 'Clippy on `hir-ty` and the project’s own lint task'],
    files: ['crates/hir-ty/src/infer/expr.rs', 'crates/hir-ty/src/tests/never_type.rs'],
    diff: { additions: 20, deletions: 1 },
  },
  {
    slug: 'rust-compiler',
    project: 'Rust compiler',
    repo: 'rust-lang/rust',
    headline: 'A skipped Windows debugger test, brought back',
    title: 'compiletest: add the auxiliary dylib path for CDB tests',
    pr: {
      number: 161793,
      url: 'https://github.com/rust-lang/rust/pull/161793',
      openedAt: '2026-08-26',
    },
    issue: { label: 'rust-lang/rust#134469', url: 'https://github.com/rust-lang/rust/issues/134469' },
    status: 'open',
    statusNote: 'Open, under review. Not merged.',
    area: 'Compiler infrastructure · Windows debuginfo tests',
    brief: 'Traced why a Windows debugger test was being skipped (a missing DLL path) and proposed the fix.',
    summary:
      'A Windows debugger test was being skipped because the test program could not find a DLL it depends on. I traced the failure and proposed a fix in the test harness.',
    context: [
      'compiletest is the harness that runs the Rust compiler’s own test suite. Its debuginfo tests compile a small program, run it under a debugger (GDB, LLDB, or CDB on Windows) and check what the debugger shows. Some tests carry `ignore-cdb` because they did not work under CDB.',
    ],
    problem: [
      'While looking into rust-lang/rust#134469 I reproduced one of those tests, `issue-13213.rs`, on `x86_64-pc-windows-msvc`. CDB itself started fine. The program under test did not: it exited with `0xc0000135`, Windows’ “DLL not found”.',
      'The test builds an auxiliary library as a DLL. The directory holding it was never added to the runtime search path, so the debuggee could not load `issue_13213_aux.dll`.',
    ],
    change: [
      'compiletest already has a mechanism for this, `aux_path`, which `compose_and_run` uses to extend the runtime search path. The CDB path was not passing the auxiliary output directory to it. I passed `aux_output_dir_name()` through.',
      'With the path in place the CDB variant of the test runs and passes, so the change also removes its `ignore-cdb` line. Three lines changed in each of two files.',
    ],
    validation: [
      'The test itself, forced to rerun, on x86_64-pc-windows-msvc',
      'compiletest’s own tests',
    ],
    files: ['src/tools/compiletest/src/runtest/debuginfo.rs', 'tests/debuginfo/issue-13213.rs'],
    diff: { additions: 3, deletions: 3 },
  },
  {
    slug: 'vector',
    project: 'Vector',
    repo: 'vectordotdev/vector',
    headline: 'Histogram updates that got slower over time',
    title: 'prometheus_remote_write: stop retaining histogram sample history',
    pr: {
      number: 27244,
      url: 'https://github.com/vectordotdev/vector/pull/27244',
      openedAt: '2026-11-18',
    },
    issue: { label: 'vectordotdev/vector#26985', url: 'https://github.com/vectordotdev/vector/issues/26985' },
    status: 'open',
    statusNote: 'Open, under review. Not merged.',
    area: 'Observability · metrics pipeline',
    brief: 'Histogram updates in the Prometheus remote write sink now cost the same however long a series lives.',
    summary:
      'In Vector’s Prometheus remote write sink, the work done for each histogram update grew with the series’ history. I proposed keeping only what the output needs: bucket counts, a count and a sum.',
    context: [
      'Vector is an open-source pipeline for logs and metrics. Its `prometheus_remote_write` sink sends metrics to Prometheus-compatible backends. Incremental histograms arrive as a stream of new observations that the sink has to fold into running totals.',
    ],
    problem: [
      'The sink normalized incremental histograms by keeping every raw sample it had received. Each update copied the accumulated samples, and encoding scanned them again to build the buckets.',
      'For a long-lived series, every update cost more than the one before, even though what gets sent is a fixed set of buckets.',
    ],
    change: [
      'When the configured buckets have finite boundaries, the sink now tracks per-bucket counts, the total count and the sum directly. Memory and work per update are bounded by the number of buckets. Other metric types, and bucket configurations the fast path does not support, still go through the existing `MetricSet` path.',
      'I first tried converting distributions earlier, in the shared normalization code. It was simpler but changed behaviour when raw and aggregated histograms alternate on the same series, and when the order of floating-point additions matters, so I kept the change inside the sink.',
      'The new state needs its own expiry. The fast path also still triggers `MetricSet` cleanup, so inactive series in the existing cache keep expiring.',
    ],
    validation: [
      'Unit tests in the sink’s test module',
      'A local load test: four `demo_logs` sources at one event per millisecond each, feeding one histogram series through `log_to_metric`, sent to a local HTTP receiver, plus a separate run against VictoriaMetrics',
    ],
    files: [
      'src/sinks/prometheus/remote_write/normalize.rs',
      'src/sinks/prometheus/remote_write/sink.rs',
      'src/sinks/prometheus/remote_write/tests.rs',
      'src/sinks/util/buffer/metrics/normalize.rs',
    ],
    diff: { additions: 375, deletions: 16 },
  },
];

export interface ProjectLink {
  label: string;
  href: string;
}

export interface Project {
  slug: string;
  name: string;
  kind: string;
  status: string;
  summary: string;
  stack: string[];
  links: ProjectLink[];
}

export const PROJECTS: Project[] = [
  {
    slug: 'dopecam',
    name: 'DopeCam',
    kind: 'Android → Windows webcam bridge',
    status: 'Released · v0.2.0 (2026-09-24)',
    summary:
      'Use an Android phone as a webcam on Windows, over your own Wi-Fi. The phone encodes video in hardware, the PC decodes and shows it as a regular camera that Meet, Discord or a browser can pick. No cable, account or cloud service in between.',
    stack: ['Java 17 · Camera2 · MediaCodec', 'C++20 · Media Foundation · D3D11', 'RTP / H.264'],
    links: [
      { label: 'Read the case study', href: '/work/dopecam/' },
      { label: 'Source code', href: 'https://github.com/phpont/dopecam' },
      { label: 'Releases', href: 'https://github.com/phpont/dopecam/releases' },
    ],
  },
  {
    slug: 'dopeflashcards',
    name: 'DopeFlashCards',
    kind: 'Local-first flashcard system',
    status: 'In development · not yet public',
    summary:
      'A flashcard app that keeps your decks and study history on your own device and works fully offline. It runs in the browser, written in Rust, with a real SQLite database stored locally.',
    stack: ['Rust · Dioxus', 'SQLite (WebAssembly) · OPFS', 'Installable web app'],
    links: [{ label: 'Read the case study', href: '/work/dopeflashcards/' }],
  },
];

export interface Experience {
  title: string;
  scope: string;
  body: string;
  areas: string[];
}

/** Private codebases: described at a high level; no client names, screens or data. */
export const EXPERIENCE: Experience[] = [
  {
    title: 'Commercial operations software',
    scope: 'Built end to end',
    body:
      'Business software for day-to-day operations, where permissions, inventory, financial rules, integrations and reporting are interconnected and a change in one area affects several others.',
    areas: ['Inventory', 'Service orders', 'Financial workflows', 'Permissions', 'Integrations', 'Reporting'],
  },
  {
    title: 'Healthcare software',
    scope: 'Built from the ground up',
    body:
      'Software for healthcare operations, with attention to record integrity and to workflows that have to stay consistent as several people work on the same information.',
    areas: ['Record integrity', 'Operational workflows', 'Access control'],
  },
  {
    title: 'Application security',
    scope: 'Authorized testing',
    body:
      'Authorized testing of web applications and APIs, tracing findings back to the code that caused them and fixing validation, authorization and state handling rather than the symptom.',
    areas: ['Authentication', 'Access control', 'Business logic', 'Remediation'],
  },
];

export interface LabEntry {
  slug: string;
  name: string;
  project: string;
  summary: string;
  origin: string;
  source: ProjectLink;
  /** Listed in the homepage lab (the black hole is the hero, not a lab entry). */
  featured: boolean;
}

export const LAB: LabEntry[] = [
  {
    slug: 'black-hole',
    name: 'Black hole renderer',
    project: 'This site',
    featured: false,
    summary:
      'Per-pixel integration of light paths around a non-rotating black hole, with a procedural accretion disk, lensed starfield and HDR bloom. It is the renderer behind this page.',
    origin: 'Written for this site.',
    source: { label: 'Source code', href: 'https://github.com/phpont/phpont.github.io' },
  },
  {
    slug: 'lorenz-attractor',
    name: 'Lorenz attractor',
    project: 'DopeChaos',
    featured: true,
    summary: 'A numerical exploration of chaotic dynamical systems, starting with the Lorenz attractor.',
    origin: 'Original in Rust (DopeChaos). The trajectory on this page is the same fixed-step RK4 integration, ported to TypeScript.',
    source: { label: 'Source repository', href: 'https://github.com/phpont/DopeChaos' },
  },
  {
    slug: 'mandelbulb',
    name: 'Mandelbulb',
    project: '3d_fractal_rust',
    featured: true,
    summary: 'A study of three-dimensional fractal geometry using distance estimation and GPU ray marching.',
    origin: 'Original in Rust, wgpu and WGSL. Rendered here by a GLSL port of the same distance estimator.',
    source: { label: 'Source repository', href: 'https://github.com/phpont/3d_fractal_rust' },
  },
];
