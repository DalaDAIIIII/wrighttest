import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Fastify from 'fastify';
import prisma from '../src/prisma';
import redis from '../src/redis';
import { testQueue } from '../src/queue/queue';
import { artifactRoutes } from '../src/routes/artifacts';
import { runRoutes } from '../src/routes/runs';

async function buildApp(routes: (app: ReturnType<typeof Fastify>) => Promise<void>, userId: string, email: string) {
  const app = Fastify();
  app.addHook('preHandler', async (req) => { req.user = { userId, email }; });
  await app.register(routes as never);
  return app;
}

const DAY_MS = 24 * 60 * 60 * 1000;

test('artifact routes report usage, clean expired runs, and delete single runs', async () => {
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const previousScreenshots = process.env.SCREENSHOTS_DIR;
  const previousTraces = process.env.TRACES_DIR;
  const root = await mkdtemp(path.join(os.tmpdir(), 'wrighttest-artifact-routes-'));
  const screenshotsDir = path.join(root, 'screenshots');
  const tracesDir = path.join(root, 'traces');
  process.env.SCREENSHOTS_DIR = screenshotsDir;
  process.env.TRACES_DIR = tracesDir;

  const owner = await prisma.user.create({ data: { email: `artifacts-owner-${suffix}@example.com`, passwordHash: 'not-used' } });
  const viewer = await prisma.user.create({ data: { email: `artifacts-viewer-${suffix}@example.com`, passwordHash: 'not-used' } });
  const project = await prisma.project.create({ data: { name: `Artifact routes ${suffix}`, runRetentionDays: 7 } });

  try {
    await mkdir(screenshotsDir, { recursive: true });
    await mkdir(tracesDir, { recursive: true });
    await prisma.projectMember.createMany({
      data: [
        { projectId: project.id, userId: owner.id, email: owner.email, role: 'OWNER', status: 'ACTIVE' },
        { projectId: project.id, userId: viewer.id, email: viewer.email, role: 'VIEWER', status: 'ACTIVE' }
      ]
    });

    const check = await prisma.test.create({
      data: { name: `Artifact check ${suffix}`, url: 'https://example.com', steps: [], projectId: project.id }
    });

    const oldPassed = await prisma.testRun.create({
      data: {
        testId: check.id,
        status: 'PASSED',
        startedAt: new Date(Date.now() - 10 * DAY_MS)
      }
    });
    // Failed runs keep artifacts twice as long, so a 10 day old failure must survive a 7 day window.
    const oldFailed = await prisma.testRun.create({
      data: {
        testId: check.id,
        status: 'FAILED',
        startedAt: new Date(Date.now() - 10 * DAY_MS)
      }
    });
    const recentPassed = await prisma.testRun.create({
      data: {
        testId: check.id,
        status: 'PASSED',
        startedAt: new Date()
      }
    });
    const pending = await prisma.testRun.create({
      data: { testId: check.id, status: 'PENDING', startedAt: new Date() }
    });

    // Artifact names follow the worker convention `<runId>_step<n>.png` and `<runId>.zip`.
    const oldPassedShot = `${oldPassed.id}_step1.png`;
    const oldPassedTrace = `${oldPassed.id}.zip`;
    const oldFailedShot = `${oldFailed.id}_step1_failed.png`;
    const recentPassedShot = `${recentPassed.id}_step1.png`;
    const orphanShot = 'run-that-no-longer-exists_step1.png';

    await prisma.testRun.update({
      where: { id: oldPassed.id },
      data: { screenshots: [oldPassedShot], tracePath: oldPassedTrace }
    });
    await prisma.testRun.update({ where: { id: oldFailed.id }, data: { screenshots: [oldFailedShot] } });
    await prisma.testRun.update({ where: { id: recentPassed.id }, data: { screenshots: [recentPassedShot] } });

    await writeFile(path.join(screenshotsDir, oldPassedShot), 'old-shot');
    await writeFile(path.join(tracesDir, oldPassedTrace), 'old-trace');
    await writeFile(path.join(screenshotsDir, oldFailedShot), 'failed-shot');
    await writeFile(path.join(screenshotsDir, recentPassedShot), 'recent-shot');
    await writeFile(path.join(screenshotsDir, orphanShot), 'orphan-shot');

    const ownerApp = await buildApp(artifactRoutes, owner.id, owner.email);
    const viewerApp = await buildApp(artifactRoutes, viewer.id, viewer.email);
    const ownerRunApp = await buildApp(runRoutes, owner.id, owner.email);

    const usage = await viewerApp.inject({ method: 'GET', url: `/projects/${project.id}/artifacts/usage` });
    assert.equal(usage.statusCode, 200, usage.body);
    const usageBody = usage.json() as { project: { runs: number; screenshots: { files: number } }; retentionDays: number };
    assert.equal(usageBody.project.runs, 4);
    assert.equal(usageBody.project.screenshots.files, 3);
    assert.equal(usageBody.retentionDays, 7);

    const viewerSweep = await viewerApp.inject({ method: 'POST', url: `/projects/${project.id}/artifacts/sweep`, payload: { dryRun: true } });
    assert.equal(viewerSweep.statusCode, 403);

    const preview = await ownerApp.inject({ method: 'POST', url: `/projects/${project.id}/artifacts/sweep`, payload: { dryRun: true } });
    assert.equal(preview.statusCode, 200, preview.body);
    const previewBody = preview.json() as { expired: { deletedRuns: number; deletedFiles: number }; orphans: { deletedFiles: number } };
    assert.equal(previewBody.expired.deletedRuns, 1);
    assert.equal(previewBody.expired.deletedFiles, 2);
    assert.equal(previewBody.orphans.deletedFiles, 1, 'the preview also counts unreachable files');
    assert.equal(await prisma.testRun.count({ where: { testId: check.id } }), 4);

    const sweep = await ownerApp.inject({ method: 'POST', url: `/projects/${project.id}/artifacts/sweep`, payload: {} });
    assert.equal(sweep.statusCode, 200, sweep.body);
    const sweepBody = sweep.json() as { expired: { deletedRuns: number }; usage: { runs: number } };
    assert.equal(sweepBody.expired.deletedRuns, 1);
    assert.equal(sweepBody.usage.runs, 3);
    assert.deepEqual(await readdir(tracesDir), []);
    // The real sweep also drops the file whose run no longer exists.
    assert.deepEqual((await readdir(screenshotsDir)).sort(), [oldFailedShot, recentPassedShot].sort());

    const deletePending = await ownerRunApp.inject({ method: 'DELETE', url: `/runs/${pending.id}` });
    assert.equal(deletePending.statusCode, 409, deletePending.body);

    const deleteOne = await ownerRunApp.inject({ method: 'DELETE', url: `/runs/${recentPassed.id}` });
    assert.equal(deleteOne.statusCode, 200, deleteOne.body);
    assert.equal((deleteOne.json() as { deletedFiles: number }).deletedFiles, 1);
    assert.equal(await prisma.testRun.count({ where: { id: recentPassed.id } }), 0);
    assert.deepEqual(await readdir(screenshotsDir), [oldFailedShot]);

    const deleteRest = await ownerRunApp.inject({ method: 'DELETE', url: `/tests/${check.id}/runs?keep=0` });
    assert.equal(deleteRest.statusCode, 200, deleteRest.body);
    const deleteRestBody = deleteRest.json() as { deleted: number; skipped: number };
    assert.equal(deleteRestBody.deleted, 1, 'only finished runs are deleted');
    assert.equal(deleteRestBody.skipped, 1, 'the pending run is left alone');
    assert.equal(await prisma.testRun.count({ where: { testId: check.id } }), 1);
    assert.deepEqual(await readdir(screenshotsDir), []);

    await writeFile(path.join(screenshotsDir, orphanShot), 'late orphan');
    const orphans = await ownerApp.inject({ method: 'POST', url: `/projects/${project.id}/artifacts/sweep`, payload: { orphansOnly: true } });
    assert.equal(orphans.statusCode, 200, orphans.body);
    const orphansBody = orphans.json() as { orphans: { deletedFiles: number }; expired: null };
    assert.equal(orphansBody.orphans.deletedFiles, 1);
    assert.equal(orphansBody.expired, null);
    assert.deepEqual(await readdir(screenshotsDir), []);

    await ownerApp.close();
    await viewerApp.close();
    await ownerRunApp.close();
    assert.equal(await prisma.testRun.count({ where: { id: oldPassed.id } }), 0);
    assert.equal(await prisma.testRun.count({ where: { id: oldFailed.id } }), 0);
  } finally {
    await prisma.project.deleteMany({ where: { id: project.id } });
    await prisma.user.deleteMany({ where: { id: { in: [owner.id, viewer.id] } } });
    await rm(root, { recursive: true, force: true });
    // runRoutes pulls in the BullMQ queue, which keeps the process alive unless it is closed.
    await testQueue.close().catch(() => undefined);
    redis.disconnect();
    if (previousScreenshots === undefined) delete process.env.SCREENSHOTS_DIR;
    else process.env.SCREENSHOTS_DIR = previousScreenshots;
    if (previousTraces === undefined) delete process.env.TRACES_DIR;
    else process.env.TRACES_DIR = previousTraces;
  }
});
