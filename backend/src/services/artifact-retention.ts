import fs from 'node:fs/promises';
import path from 'node:path';
import prisma from '../prisma';

const DAY_MS = 24 * 60 * 60 * 1000;
// Failed runs keep their artifacts twice as long: the failure context is what people come back for.
const FAILED_RUN_RETENTION_MULTIPLIER = 2;
const DEFAULT_SWEEP_LIMIT = 500;
const MAX_SWEEP_LIMIT = 5000;
const RUN_ID_LOOKUP_CHUNK = 400;
// Validation traces are one-off downloads behind a 5 minute link; nothing references them afterwards.
const VALIDATION_TRACE_MAX_AGE_MS = DAY_MS;
const DEFAULT_SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000;

export type ArtifactClient = Pick<typeof prisma, 'project' | 'testRun' | 'testRunBatch'>;

export type ArtifactFileUsage = { files: number; bytes: number };

export type ArtifactUsage = {
  runs: number;
  screenshots: ArtifactFileUsage;
  traces: ArtifactFileUsage;
  validationTraces: ArtifactFileUsage;
  totalBytes: number;
};

export type SweepResult = {
  dryRun: boolean;
  cutoff: string | null;
  scannedRuns: number;
  deletedRuns: number;
  deletedFiles: number;
  freedBytes: number;
  errors: string[];
};

export type ArtifactFilename =
  | { kind: 'screenshot'; runId: string }
  | { kind: 'trace'; runId: string }
  | { kind: 'validationTrace'; runId: null };

const emptyUsage = (): ArtifactFileUsage => ({ files: 0, bytes: 0 });

// Resolved per call so tests and relocated deployments can point the sweep at another directory.
function screenshotsDir() {
  return path.resolve(process.env.SCREENSHOTS_DIR || './screenshots');
}

function tracesDir() {
  return path.resolve(process.env.TRACES_DIR || './traces');
}

function emptySweepResult(dryRun: boolean, cutoff: Date | null): SweepResult {
  return {
    dryRun,
    cutoff: cutoff ? cutoff.toISOString() : null,
    scannedRuns: 0,
    deletedRuns: 0,
    deletedFiles: 0,
    freedBytes: 0,
    errors: []
  };
}

function addUsage(target: ArtifactFileUsage, bytes: number) {
  target.files += 1;
  target.bytes += bytes;
}

function safeFilename(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  if (value !== path.basename(value) || value === '.' || value === '..') return null;
  return value;
}

/**
 * Artifacts written by the worker are named `<runId>_step<n>.png` and `<runId>.zip`.
 * Anything that does not follow the pattern is left alone so unrelated files survive a sweep.
 */
export function parseArtifactFilename(filename: string): ArtifactFilename | null {
  if (filename.startsWith('validation-') && filename.endsWith('.zip')) {
    return { kind: 'validationTrace', runId: null };
  }

  const screenshot = /^(.+)_step\d+(_failed)?\.png$/.exec(filename);
  if (screenshot) return { kind: 'screenshot', runId: screenshot[1] };

  const trace = /^(.+)\.zip$/.exec(filename);
  if (trace) return { kind: 'trace', runId: trace[1] };

  return null;
}

async function listFiles(dir: string): Promise<{ name: string; bytes: number; modifiedAt: number }[]> {
  let entries: string[];
  try {
    entries = await fs.readdir(dir);
  } catch {
    return [];
  }

  const files: { name: string; bytes: number; modifiedAt: number }[] = [];
  for (const name of entries) {
    try {
      const stat = await fs.stat(path.join(dir, name));
      if (stat.isFile()) files.push({ name, bytes: stat.size, modifiedAt: stat.mtimeMs });
    } catch {
      // A file can disappear between readdir and stat; it is gone either way.
    }
  }
  return files;
}

async function removeArtifactFile(dir: string, filename: string): Promise<{ removed: boolean; bytes: number }> {
  const name = safeFilename(filename);
  if (!name) return { removed: false, bytes: 0 };

  const target = path.join(dir, name);
  try {
    const stat = await fs.stat(target);
    await fs.rm(target, { force: true });
    return { removed: true, bytes: stat.size };
  } catch {
    return { removed: false, bytes: 0 };
  }
}

function runArtifactFilenames(run: { screenshots?: unknown; tracePath?: string | null }) {
  const screenshots = Array.isArray(run.screenshots)
    ? run.screenshots.map(safeFilename).filter((name): name is string => Boolean(name))
    : [];
  const trace = safeFilename(run.tracePath);
  return { screenshots, trace };
}

/** Removes the screenshots and trace of one run from disk. The run row itself is left to the caller. */
export async function deleteRunFiles(run: { screenshots?: unknown; tracePath?: string | null }) {
  const { screenshots, trace } = runArtifactFilenames(run);
  let deletedFiles = 0;
  let freedBytes = 0;

  for (const filename of screenshots) {
    const result = await removeArtifactFile(screenshotsDir(), filename);
    if (result.removed) {
      deletedFiles += 1;
      freedBytes += result.bytes;
    }
  }

  if (trace) {
    const result = await removeArtifactFile(tracesDir(), trace);
    if (result.removed) {
      deletedFiles += 1;
      freedBytes += result.bytes;
    }
  }

  return { deletedFiles, freedBytes };
}

export async function getProjectArtifactUsage(
  projectId: string,
  client: ArtifactClient = prisma
): Promise<ArtifactUsage> {
  const runs = await client.testRun.findMany({
    where: { test: { projectId } },
    select: { id: true }
  });
  const runIds = new Set(runs.map((run) => run.id));

  const usage: ArtifactUsage = {
    runs: runIds.size,
    screenshots: emptyUsage(),
    traces: emptyUsage(),
    validationTraces: emptyUsage(),
    totalBytes: 0
  };

  const files = [...await listFiles(screenshotsDir()), ...await listFiles(tracesDir())];
  for (const file of files) {
    const parsed = parseArtifactFilename(file.name);
    if (!parsed || parsed.kind === 'validationTrace') continue;
    if (!runIds.has(parsed.runId)) continue;

    if (parsed.kind === 'screenshot') {
      addUsage(usage.screenshots, file.bytes);
    } else {
      addUsage(usage.traces, file.bytes);
    }
    usage.totalBytes += file.bytes;
  }

  return usage;
}

export async function getInstanceArtifactUsage(client: ArtifactClient = prisma): Promise<ArtifactUsage> {
  const usage: ArtifactUsage = {
    runs: await client.testRun.count(),
    screenshots: emptyUsage(),
    traces: emptyUsage(),
    validationTraces: emptyUsage(),
    totalBytes: 0
  };

  const files = [...await listFiles(screenshotsDir()), ...await listFiles(tracesDir())];
  for (const file of files) {
    const parsed = parseArtifactFilename(file.name);
    if (!parsed) continue;

    switch (parsed.kind) {
      case 'screenshot':
        addUsage(usage.screenshots, file.bytes);
        break;
      case 'trace':
        addUsage(usage.traces, file.bytes);
        break;
      default:
        addUsage(usage.validationTraces, file.bytes);
    }
    usage.totalBytes += file.bytes;
  }

  return usage;
}

/**
 * Resolves the retention window for a project. A project value wins, null falls back to the
 * server-wide RUN_RETENTION_DAYS, and 0 (or unset) keeps everything forever.
 */
export function resolveProjectRetentionDays(projectValue: number | null | undefined): number {
  const explicit = typeof projectValue === 'number' && Number.isFinite(projectValue) ? Math.trunc(projectValue) : null;
  if (explicit !== null) return explicit >= 0 ? explicit : 0;

  const fallback = Number(process.env.RUN_RETENTION_DAYS ?? '');
  if (!Number.isFinite(fallback) || fallback <= 0) return 0;
  return Math.trunc(fallback);
}

export async function sweepExpiredRuns(
  options: { projectId?: string; retentionDays: number; dryRun?: boolean; limit?: number },
  client: ArtifactClient = prisma
): Promise<SweepResult> {
  const retentionDays = Math.trunc(options.retentionDays);
  if (!Number.isFinite(retentionDays) || retentionDays <= 0) {
    throw new Error('retentionDays must be a positive integer');
  }

  const dryRun = options.dryRun === true;
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? DEFAULT_SWEEP_LIMIT), 1), MAX_SWEEP_LIMIT);
  const scope = options.projectId ? { test: { projectId: options.projectId } } : {};
  const cutoff = new Date(Date.now() - retentionDays * DAY_MS);
  const failedCutoff = new Date(Date.now() - retentionDays * FAILED_RUN_RETENTION_MULTIPLIER * DAY_MS);

  const runs = await client.testRun.findMany({
    where: {
      ...scope,
      OR: [
        { status: 'PASSED', startedAt: { lt: cutoff } },
        { status: 'FAILED', startedAt: { lt: failedCutoff } }
      ]
    },
    select: { id: true, status: true, screenshots: true, tracePath: true },
    orderBy: { startedAt: 'asc' },
    take: limit
  });

  const result = emptySweepResult(dryRun, cutoff);
  result.scannedRuns = runs.length;

  const deletedIds: string[] = [];
  for (const run of runs) {
    const { screenshots, trace } = runArtifactFilenames(run);
    const files = [
      ...screenshots.map((filename) => ({ dir: screenshotsDir(), filename })),
      ...(trace ? [{ dir: tracesDir(), filename: trace }] : [])
    ];

    try {
      if (dryRun) {
        for (const file of files) {
          try {
            const stat = await fs.stat(path.join(file.dir, file.filename));
            result.deletedFiles += 1;
            result.freedBytes += stat.size;
          } catch {
            // Missing files are simply not counted in the preview.
          }
        }
      } else {
        const removal = await deleteRunFiles(run);
        result.deletedFiles += removal.deletedFiles;
        result.freedBytes += removal.freedBytes;
      }
      deletedIds.push(run.id);
    } catch (error) {
      result.errors.push(`${run.id}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (!dryRun && deletedIds.length > 0) {
    const deleted = await client.testRun.deleteMany({ where: { id: { in: deletedIds } } });
    result.deletedRuns = deleted.count;
    // A batch row without runs only renders an empty batch page, so drop those together with the runs.
    await client.testRunBatch
      .deleteMany({
        where: {
          runs: { none: {} },
          ...(options.projectId ? { test: { projectId: options.projectId } } : {})
        }
      })
      .catch((error) => {
        result.errors.push(`batches: ${error instanceof Error ? error.message : String(error)}`);
      });
  } else if (dryRun) {
    result.deletedRuns = deletedIds.length;
  }

  return result;
}

export async function sweepOrphanArtifacts(
  options: { dryRun?: boolean; limit?: number; validationTraceMaxAgeMs?: number } = {},
  client: ArtifactClient = prisma
): Promise<SweepResult> {
  const dryRun = options.dryRun === true;
  const limit = Math.min(Math.max(Math.trunc(options.limit ?? MAX_SWEEP_LIMIT), 1), MAX_SWEEP_LIMIT);
  const validationCutoff = Date.now() - (options.validationTraceMaxAgeMs ?? VALIDATION_TRACE_MAX_AGE_MS);
  const result = emptySweepResult(dryRun, null);

  const candidates: { dir: string; filename: string; bytes: number }[] = [];
  const runIds = new Set<string>();

  for (const [dir, entries] of [
    [screenshotsDir(), await listFiles(screenshotsDir())],
    [tracesDir(), await listFiles(tracesDir())]
  ] as const) {
    for (const entry of entries) {
      const parsed = parseArtifactFilename(entry.name);
      if (!parsed) continue;

      if (parsed.kind === 'validationTrace') {
        if (entry.modifiedAt < validationCutoff) {
          candidates.push({ dir, filename: entry.name, bytes: entry.bytes });
        }
        continue;
      }

      runIds.add(parsed.runId);
      candidates.push({ dir, filename: entry.name, bytes: entry.bytes });
    }
  }

  const existingRunIds = new Set<string>();
  const ids = [...runIds];
  for (let index = 0; index < ids.length; index += RUN_ID_LOOKUP_CHUNK) {
    const chunk = ids.slice(index, index + RUN_ID_LOOKUP_CHUNK);
    const rows = await client.testRun.findMany({ where: { id: { in: chunk } }, select: { id: true } });
    for (const row of rows) existingRunIds.add(row.id);
  }

  result.scannedRuns = ids.length;

  let handled = 0;
  for (const candidate of candidates) {
    if (handled >= limit) break;

    const parsed = parseArtifactFilename(candidate.filename);
    const isOrphan = parsed?.kind === 'validationTrace' || (parsed?.runId ? !existingRunIds.has(parsed.runId) : false);
    if (!isOrphan) continue;

    handled += 1;
    if (dryRun) {
      result.deletedFiles += 1;
      result.freedBytes += candidate.bytes;
      continue;
    }

    const removal = await removeArtifactFile(candidate.dir, candidate.filename);
    if (removal.removed) {
      result.deletedFiles += 1;
      result.freedBytes += removal.bytes;
    }
  }

  return result;
}

/**
 * Background pass: unreachable files are always safe to drop, while expired run history only
 * follows a project (or server-wide) retention window.
 */
export async function runArtifactRetentionSweep(client: ArtifactClient = prisma) {
  const orphans = await sweepOrphanArtifacts({}, client);
  const projects = await client.project.findMany({ select: { id: true, runRetentionDays: true } });

  const expired: { projectId: string; result: SweepResult }[] = [];
  for (const project of projects) {
    const retentionDays = resolveProjectRetentionDays(project.runRetentionDays);
    if (retentionDays <= 0) continue;
    const result = await sweepExpiredRuns({ projectId: project.id, retentionDays }, client);
    expired.push({ projectId: project.id, result });
  }

  return { orphans, expired };
}

let retentionTimer: ReturnType<typeof setInterval> | null = null;
let sweeping = false;

export function startArtifactRetentionScheduler(
  client: ArtifactClient = prisma,
  intervalMs = DEFAULT_SWEEP_INTERVAL_MS
) {
  if (retentionTimer) return;

  retentionTimer = setInterval(() => {
    if (sweeping) return;
    sweeping = true;
    void runArtifactRetentionSweep(client)
      .catch((error) => console.error('[Artifacts] Retention sweep failed:', error))
      .finally(() => {
        sweeping = false;
      });
  }, intervalMs);
  retentionTimer.unref?.();
}

export function stopArtifactRetentionScheduler() {
  if (retentionTimer) clearInterval(retentionTimer);
  retentionTimer = null;
  sweeping = false;
}
