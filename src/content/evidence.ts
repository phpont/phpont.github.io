/**
 * Single source of truth for public claims. Every entry was checked against
 * GitHub (read-only API) on VERIFIED_AT. Statuses describe the state observed
 * at that date; they are not live data and the visitor's browser never calls
 * the GitHub API.
 */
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
  hackerone: 'https://hackerone.com/gudangsolto',
} as const;

export type ContributionStatus = 'merged' | 'open';

export interface Contribution {
  slug: string;
  project: string;
  repo: string;
  title: string;
  pr: { number: number; url: string; openedAt: string; mergedAt?: string };
  issue?: { label: string; url: string };
  status: ContributionStatus;
  /** Status detail as observed on VERIFIED_AT. */
  statusNote: string;
  area: string;
  summary: string;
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
    summary:
      'Fixed false-positive type mismatches in array repeat expressions whose initializer diverges, aligning rust-analyzer with how rustc applies the never-type coercion.',
    problem: [
      'An array repeat expression such as `[expr; N]` could report a type mismatch when the initializer diverged (its type is `!`) and the element type still had to be inferred from later context.',
      'The cause was that `infer_expr` constrained the fresh inference variable for the element type to `!` too early, before the surrounding code could determine the real element type.',
    ],
    change: [
      'Switched this inference path to the existing `infer_expr_suptype_coerce_never` helper, so a diverging initializer is coerced instead of fixing the element type to `!`.',
      'The pull request documents the matching rustc behavior: `check_expr_repeat` checks the element against a fresh variable through `check_expr_has_type_or_error`, which applies a `NeverToAny` adjustment before the subtype check.',
      'Added a minimal regression test next to the existing never-type reinference tests in `hir-ty`.',
    ],
    validation: ['`cargo test -p hir-ty`', '`cargo clippy -p hir-ty --all-targets`', '`cargo lint`', '`cargo test`'],
    files: ['crates/hir-ty/src/infer/expr.rs', 'crates/hir-ty/src/tests/never_type.rs'],
    diff: { additions: 20, deletions: 1 },
  },
  {
    slug: 'rust-compiler',
    project: 'Rust compiler',
    repo: 'rust-lang/rust',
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
    summary:
      'Proposed fix for CDB debuginfo tests on Windows that failed because the generated executable could not find its auxiliary DLL.',
    problem: [
      'While investigating rust-lang/rust#134469 on `x86_64-pc-windows-msvc`, the CDB variant of `issue-13213.rs` failed while loading the debuggee, not while initializing CDB.',
      'The auxiliary dylib directory was missing from the runtime search path, so the executable exited with `0xc0000135` because `issue_13213_aux.dll` could not be found.',
    ],
    change: [
      'Pass `aux_output_dir_name()` through compiletest’s existing `aux_path` mechanism, so `compose_and_run` adds the auxiliary dylib directory to the runtime search path.',
      'With the path in place the CDB variant runs, so the proposal removes the old `ignore-cdb` directive from the test.',
    ],
    validation: [
      '`./x test tests/debuginfo/issue-13213.rs --force-rerun` on x86_64-pc-windows-msvc',
      '`./x test src/tools/compiletest --force-rerun`',
    ],
    files: ['src/tools/compiletest/src/runtest/debuginfo.rs', 'tests/debuginfo/issue-13213.rs'],
    diff: { additions: 3, deletions: 3 },
  },
  {
    slug: 'vector',
    project: 'Vector',
    repo: 'vectordotdev/vector',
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
    summary:
      'Proposed change that keeps incremental histogram state in the Prometheus remote write sink bounded by the number of configured buckets instead of the number of received samples.',
    problem: [
      'The `prometheus_remote_write` sink normalized incremental histogram distributions by retaining their raw samples. On a continuously updated series every increment copied the accumulated samples, and encoding scanned them again to build buckets.',
      'The work per update kept growing even though the exported histogram has a fixed set of buckets.',
    ],
    change: [
      'For finite bucket boundaries, track bucket counts, total count and sum directly, so retained state is bounded by the configured buckets.',
      'Other metric types and unsupported bucket configurations continue through the existing `MetricSet` path.',
      'Kept the change inside the remote write sink. Converting distributions before shared normalization looked simpler but changed behavior when raw and aggregated histograms alternated on a series and when floating-point addition order mattered.',
      'The separate histogram state has its own expiration, and the fast path still invokes `MetricSet` cleanup so inactive series expire.',
    ],
    validation: [
      'Unit tests in the sink’s test module.',
      'Local synthetic load: four `demo_logs` sources feeding one histogram series through `log_to_metric`, sent to a local HTTP receiver, plus a separate run against VictoriaMetrics.',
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
      'Turns an Android phone into a Windows camera over the local network: hardware H.264 encoding on the phone, RTP over the LAN, native decoding and D3D11 rendering on Windows, published as a virtual camera. No account, telemetry or cloud relay.',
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
    status: 'In development · M1 on main, M2 in review',
    summary:
      'An offline-first study system where Rust owns the domain and the web UI. SQLite compiled to WebAssembly persists data through OPFS in a dedicated worker, with a Web Lock giving one browsing context ownership of the database.',
    stack: ['Rust · Dioxus', 'SQLite WASM · OPFS', 'Web/PWA · Playwright'],
    links: [
      { label: 'Read the case study', href: '/work/dopeflashcards/' },
      { label: 'Source code', href: 'https://github.com/phpont/DopeFlashCards' },
    ],
  },
];

export interface Experience {
  title: string;
  scope: string;
  body: string;
  areas: string[];
}

/**
 * Professional work on private codebases. Described at a high level only;
 * client names, screens, architecture and data stay private until the
 * owner authorizes a named case study.
 */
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
  summary: string;
  origin: string;
  source: ProjectLink;
}

export const LAB: LabEntry[] = [
  {
    slug: 'black-hole',
    name: 'Black hole renderer',
    summary:
      'Per-pixel integration of light paths around a non-rotating black hole, with a procedural accretion disk, lensed starfield and HDR bloom. It is the renderer behind this page.',
    origin: 'Written for this site.',
    source: { label: 'Source code', href: 'https://github.com/phpont/phpont.github.io' },
  },
  {
    slug: 'lorenz-attractor',
    name: 'Lorenz attractor',
    summary:
      'The Lorenz system integrated with fixed-step fourth-order Runge–Kutta, with bounded σ, ρ, β and time step. The trajectory you see is the computed one.',
    origin: 'Ported to TypeScript from the Rust core of DopeChaos.',
    source: { label: 'DopeChaos source', href: 'https://github.com/phpont/DopeChaos' },
  },
  {
    slug: 'mandelbulb',
    name: 'Mandelbulb',
    summary:
      'Sphere-traced Mandelbulb using the standard distance estimator, with bounded power and iteration counts and resolution that adapts to frame time.',
    origin: 'Ported to GLSL from the WGSL shader of a Rust/wgpu viewer.',
    source: { label: 'Mandelbulb viewer source', href: 'https://github.com/phpont/3d_fractal_rust' },
  },
];
