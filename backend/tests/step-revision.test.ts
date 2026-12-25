import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import type { Prisma } from '@prisma/client';
import prisma from '../src/prisma';
import redis from '../src/redis';
import { testQueue } from '../src/queue/queue';
import { testRoutes } from '../src/routes/tests';
import { MAX_STEP_REVISIONS, areStepsEqual, saveTestSteps } from '../src/services/step-revision';

type RevisionBody = {
  revision: number;
  source: string;
  stepCount: number;
  isCurrent: boolean;
  steps: unknown;
};

async function createProjectAccess(role: 'OWNER' | 'EDITOR' | 'VIEWER' = 'OWNER') {
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const user = await prisma.user.create({
    data: { email: `step-revision-${role.toLowerCase()}-${suffix}@example.test`, passwordHash: 'not-used' }
  });
  const project = await prisma.project.create({ data: { name: `Step revision ${suffix}` } });
  await prisma.projectMember.create({
    data: { projectId: project.id, userId: user.id, email: user.email, role, status: 'ACTIVE' }
  });
  return { user, project };
}

async function createCheck(projectId: string, overrides: Partial<Prisma.TestUncheckedCreateInput> = {}) {
  return prisma.test.create({
    data: {
      projectId,
      name: `Check ${Math.random().toString(16).slice(2)}`,
      url: 'https://example.test',
      steps: [],
      useProjectAuthentication: false,
      ...overrides
    }
  });
}

async function createApp() {
  const app = Fastify();
  app.addHook('preHandler', async (request, reply) => {
    const header = request.headers['x-test-user-id'];
    if (typeof header !== 'string' || !header) return reply.status(401).send({ error: 'Unauthorized' });
    request.user = { userId: header, email: `${header}@example.test` };
  });
  await app.register(testRoutes);
  return app;
}

async function cleanup(projectId: string, userId: string) {
  await prisma.project.delete({ where: { id: projectId } }).catch(() => undefined);
  await prisma.user.delete({ where: { id: userId } }).catch(() => undefined);
}

test('step comparison ignores object key order', () => {
  assert.equal(
    areStepsEqual([{ action: 'goto', value: 'https://example.test' }], [{ value: 'https://example.test', action: 'goto' }]),
    true
  );
  assert.equal(areStepsEqual([{ action: 'goto', value: '/' }], [{ action: 'goto', value: '/home' }]), false);
  assert.equal(areStepsEqual([], [{ action: 'goto', value: '/' }]), false);
});

test('a manual edit records a revision that can be rolled back', async () => {
  const { user, project } = await createProjectAccess('OWNER');
  const app = await createApp();
  const headers = { 'x-test-user-id': user.id };
  try {
    const check = await createCheck(project.id, { steps: [{ action: 'goto', value: 'https://example.test' }] });
    const firstEdit = [
      { action: 'goto', value: 'https://example.test' },
      { action: 'click', selector: 'page.getByRole("button", { name: "Save" })' }
    ];

    const patched = await app.inject({ method: 'PATCH', url: `/tests/${check.id}`, headers, payload: { steps: firstEdit } });
    assert.equal(patched.statusCode, 200, patched.body);
    assert.equal((patched.json() as { stepsRevision: number }).stepsRevision, 1);

    const history = await app.inject({ method: 'GET', url: `/tests/${check.id}/revisions`, headers });
    assert.equal(history.statusCode, 200, history.body);
    const historyBody = history.json() as { currentRevision: number; revisions: RevisionBody[] };
    assert.equal(historyBody.currentRevision, 1);
    assert.equal(historyBody.revisions.length, 1);
    assert.equal(historyBody.revisions[0].source, 'manual');
    assert.equal(historyBody.revisions[0].stepCount, 2);
    assert.equal(historyBody.revisions[0].isCurrent, true);

    const secondEdit = [...firstEdit, { action: 'assertText', selector: 'h1', expected: 'Done' }];
    const patchedAgain = await app.inject({ method: 'PATCH', url: `/tests/${check.id}`, headers, payload: { steps: secondEdit } });
    assert.equal(patchedAgain.statusCode, 200, patchedAgain.body);
    assert.equal((patchedAgain.json() as { stepsRevision: number }).stepsRevision, 2);

    const restored = await app.inject({ method: 'POST', url: `/tests/${check.id}/revisions/1/restore`, headers });
    assert.equal(restored.statusCode, 200, restored.body);
    const restoredBody = restored.json() as { status: string; restoredFrom: number; revision: number; steps: unknown };
    assert.equal(restoredBody.status, 'restored');
    assert.equal(restoredBody.restoredFrom, 1);
    assert.equal(restoredBody.revision, 3);

    const stored = await prisma.test.findUnique({
      where: { id: check.id },
      select: { steps: true, stepsRevision: true }
    });
    assert.deepEqual(stored?.steps, firstEdit);
    assert.equal(stored?.stepsRevision, 3);

    const latest = await app.inject({ method: 'GET', url: `/tests/${check.id}/revisions`, headers });
    const latestBody = latest.json() as { revisions: RevisionBody[] };
    assert.equal(latestBody.revisions.length, 3);
    assert.equal(latestBody.revisions[0].source, 'rollback');
    assert.equal(latestBody.revisions[0].isCurrent, true);
    assert.equal(latestBody.revisions[0].stepCount, firstEdit.length);
  } finally {
    await app.close();
    await cleanup(project.id, user.id);
  }
});

test('saving unchanged steps does not create another revision', async () => {
  const { user, project } = await createProjectAccess('OWNER');
  const app = await createApp();
  const headers = { 'x-test-user-id': user.id };
  try {
    const check = await createCheck(project.id, { steps: [{ action: 'goto', value: 'https://example.test' }] });

    const sameSteps = await app.inject({
      method: 'PATCH',
      url: `/tests/${check.id}`,
      headers,
      payload: { steps: [{ value: 'https://example.test', action: 'goto' }] }
    });
    assert.equal(sameSteps.statusCode, 200, sameSteps.body);
    assert.equal((sameSteps.json() as { stepsRevision: number }).stepsRevision, 0);
    assert.equal(await prisma.stepRevision.count({ where: { testId: check.id } }), 0);
  } finally {
    await app.close();
    await cleanup(project.id, user.id);
  }
});

test('the revision history keeps only the most recent entries', async () => {
  const { user, project } = await createProjectAccess('OWNER');
  try {
    const check = await createCheck(project.id);
    const total = MAX_STEP_REVISIONS + 3;
    for (let index = 0; index < total; index += 1) {
      await saveTestSteps({
        testId: check.id,
        steps: [{ action: 'goto', value: `https://example.test/${index}` }],
        source: 'manual'
      });
    }

    const revisions = await prisma.stepRevision.findMany({
      where: { testId: check.id },
      orderBy: { revision: 'asc' },
      select: { revision: true }
    });
    assert.equal(revisions.length, MAX_STEP_REVISIONS);
    assert.equal(revisions[0].revision, total - MAX_STEP_REVISIONS + 1);
    assert.equal(revisions[revisions.length - 1].revision, total);
  } finally {
    await cleanup(project.id, user.id);
  }
});

test('the revision routes enforce roles and reject unknown revisions', async () => {
  const owner = await createProjectAccess('OWNER');
  const viewer = await createProjectAccess('VIEWER');
  const app = await createApp();
  try {
    const viewerCheck = await createCheck(viewer.project.id);
    await saveTestSteps({
      testId: viewerCheck.id,
      steps: [{ action: 'goto', value: 'https://example.test' }],
      source: 'manual'
    });

    const viewerHistory = await app.inject({
      method: 'GET',
      url: `/tests/${viewerCheck.id}/revisions`,
      headers: { 'x-test-user-id': viewer.user.id }
    });
    assert.equal(viewerHistory.statusCode, 200, viewerHistory.body);

    const viewerRestore = await app.inject({
      method: 'POST',
      url: `/tests/${viewerCheck.id}/revisions/1/restore`,
      headers: { 'x-test-user-id': viewer.user.id }
    });
    assert.equal(viewerRestore.statusCode, 403, viewerRestore.body);

    const ownerCheck = await createCheck(owner.project.id);
    await saveTestSteps({
      testId: ownerCheck.id,
      steps: [{ action: 'goto', value: 'https://example.test' }],
      source: 'manual'
    });

    const missingRevision = await app.inject({
      method: 'POST',
      url: `/tests/${ownerCheck.id}/revisions/99/restore`,
      headers: { 'x-test-user-id': owner.user.id }
    });
    assert.equal(missingRevision.statusCode, 404, missingRevision.body);

    const invalidRevision = await app.inject({
      method: 'POST',
      url: `/tests/${ownerCheck.id}/revisions/abc/restore`,
      headers: { 'x-test-user-id': owner.user.id }
    });
    assert.equal(invalidRevision.statusCode, 400, invalidRevision.body);

    const unknownCheck = await app.inject({
      method: 'GET',
      url: '/tests/does-not-exist/revisions',
      headers: { 'x-test-user-id': owner.user.id }
    });
    assert.equal(unknownCheck.statusCode, 404, unknownCheck.body);
  } finally {
    await app.close();
    await cleanup(owner.project.id, owner.user.id);
    await cleanup(viewer.project.id, viewer.user.id);
  }
});

test.after(async () => {
  await testQueue.drain().catch(() => undefined);
  await testQueue.close().catch(() => undefined);
  redis.disconnect();
  await prisma.$disconnect().catch(() => undefined);
});
