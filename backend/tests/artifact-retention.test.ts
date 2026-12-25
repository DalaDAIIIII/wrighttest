import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  deleteRunFiles,
  parseArtifactFilename,
  resolveProjectRetentionDays,
  sweepExpiredRuns,
  sweepOrphanArtifacts
} from '../src/services/artifact-retention';

type ArtifactDirs = { root: string; screenshots: string; traces: string };

async function createArtifactDirs(): Promise<ArtifactDirs> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'wrighttest-retention-'));
  const screenshots = path.join(root, 'screenshots');
  const traces = path.join(root, 'traces');
  await mkdir(screenshots, { recursive: true });
  await mkdir(traces, { recursive: true });
  process.env.SCREENSHOTS_DIR = screenshots;
  process.env.TRACES_DIR = traces;
  return { root, screenshots, traces };
}

function fakeClient(runs: unknown[], existingIds: string[] = []) {
  const deletedRunIds: string[] = [];

  return {
    client: {
      testRun: {
        findMany: async (args: { where?: { id?: { in: string[] } } }) => {
          if (args.where?.id?.in) {
            const existing = new Set(existingIds);
            return args.where.id.in.filter((id) => existing.has(id)).map((id) => ({ id }));
          }
          return runs;
        },
        deleteMany: async (args: { where: { id: { in: string[] } } }) => {
          deletedRunIds.push(...args.where.id.in);
          return { count: args.where.id.in.length };
        },
        count: async () => runs.length
      },
      testRunBatch: { deleteMany: async () => ({ count: 0 }) },
      project: { findMany: async () => [] }
    },
    deletedRunIds
  };
}

test('parseArtifactFilename only recognises worker artifact names', () => {
  assert.deepEqual(parseArtifactFilename('run123_step1.png'), { kind: 'screenshot', runId: 'run123' });
  assert.deepEqual(parseArtifactFilename('run123_step7_failed.png'), { kind: 'screenshot', runId: 'run123' });
  assert.deepEqual(parseArtifactFilename('run123.zip'), { kind: 'trace', runId: 'run123' });
  assert.deepEqual(parseArtifactFilename('validation-4a3b.zip'), { kind: 'validationTrace', runId: null });
  assert.equal(parseArtifactFilename('notes.txt'), null);
  assert.equal(parseArtifactFilename('run123_step1.jpg'), null);
});

test('resolveProjectRetentionDays prefers the project value and treats 0 as keep forever', () => {
  const previous = process.env.RUN_RETENTION_DAYS;
  try {
    process.env.RUN_RETENTION_DAYS = '30';
    assert.equal(resolveProjectRetentionDays(7), 7);
    assert.equal(resolveProjectRetentionDays(0), 0);
    assert.equal(resolveProjectRetentionDays(null), 30);
    assert.equal(resolveProjectRetentionDays(undefined), 30);

    delete process.env.RUN_RETENTION_DAYS;
    assert.equal(resolveProjectRetentionDays(null), 0);
  } finally {
    if (previous === undefined) delete process.env.RUN_RETENTION_DAYS;
    else process.env.RUN_RETENTION_DAYS = previous;
  }
});

test('sweepExpiredRuns removes run artifacts before the run rows', async () => {
  const dirs = await createArtifactDirs();
  try {
    await writeFile(path.join(dirs.screenshots, 'run-old_step1.png'), 'shot');
    await writeFile(path.join(dirs.traces, 'run-old.zip'), 'trace!');

    const { client, deletedRunIds } = fakeClient([
      { id: 'run-old', status: 'PASSED', screenshots: ['run-old_step1.png'], tracePath: 'run-old.zip' }
    ]);

    const result = await sweepExpiredRuns({ retentionDays: 7 }, client as never);

    assert.equal(result.deletedRuns, 1);
    assert.equal(result.deletedFiles, 2);
    assert.equal(result.freedBytes, 'shot'.length + 'trace!'.length);
    assert.deepEqual(deletedRunIds, ['run-old']);
    assert.deepEqual(await readdir(dirs.screenshots), []);
    assert.deepEqual(await readdir(dirs.traces), []);
  } finally {
    await rm(dirs.root, { recursive: true, force: true });
  }
});

test('sweepExpiredRuns previews without touching files or rows', async () => {
  const dirs = await createArtifactDirs();
  try {
    await writeFile(path.join(dirs.screenshots, 'run-old_step1.png'), 'shot');

    const { client, deletedRunIds } = fakeClient([
      { id: 'run-old', status: 'FAILED', screenshots: ['run-old_step1.png'], tracePath: null }
    ]);

    const result = await sweepExpiredRuns({ retentionDays: 7, dryRun: true }, client as never);

    assert.equal(result.dryRun, true);
    assert.equal(result.deletedFiles, 1);
    assert.deepEqual(deletedRunIds, []);
    assert.deepEqual(await readdir(dirs.screenshots), ['run-old_step1.png']);
  } finally {
    await rm(dirs.root, { recursive: true, force: true });
  }
});

test('sweepExpiredRuns rejects a non-positive window', async () => {
  const dirs = await createArtifactDirs();
  try {
    const { client } = fakeClient([]);
    await assert.rejects(sweepExpiredRuns({ retentionDays: 0 }, client as never), /positive integer/);
  } finally {
    await rm(dirs.root, { recursive: true, force: true });
  }
});

test('sweepOrphanArtifacts drops files whose run no longer exists and old validation traces', async () => {
  const dirs = await createArtifactDirs();
  try {
    await writeFile(path.join(dirs.screenshots, 'run-kept_step1.png'), 'kept');
    await writeFile(path.join(dirs.screenshots, 'run-gone_step2.png'), 'gone');
    await writeFile(path.join(dirs.traces, 'run-gone.zip'), 'gone');
    await writeFile(path.join(dirs.traces, 'validation-abc.zip'), 'stale');
    await writeFile(path.join(dirs.traces, 'unrelated.txt'), 'keep me');

    const { client } = fakeClient([], ['run-kept']);
    const result = await sweepOrphanArtifacts({ validationTraceMaxAgeMs: 0 }, client as never);

    assert.equal(result.deletedFiles, 3);
    assert.deepEqual(await readdir(dirs.screenshots), ['run-kept_step1.png']);
    assert.deepEqual(await readdir(dirs.traces), ['unrelated.txt']);
  } finally {
    await rm(dirs.root, { recursive: true, force: true });
  }
});

test('deleteRunFiles ignores paths that are not bare filenames', async () => {
  const dirs = await createArtifactDirs();
  try {
    await writeFile(path.join(dirs.root, 'outside.png'), 'secret');

    const result = await deleteRunFiles({ screenshots: ['../outside.png'], tracePath: null });

    assert.equal(result.deletedFiles, 0);
    assert.ok((await readdir(dirs.root)).includes('outside.png'));
  } finally {
    await rm(dirs.root, { recursive: true, force: true });
  }
});
