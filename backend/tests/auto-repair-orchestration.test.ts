import assert from 'node:assert/strict';
import test from 'node:test';
import Fastify from 'fastify';
import type { Prisma } from '@prisma/client';
import prisma from '../src/prisma';
import redis from '../src/redis';
import { autoRepairQueue, testQueue } from '../src/queue/queue';
import { attemptAutoRepair } from '../src/services/auto-repair';
import { scheduleAutoRepairForRun } from '../src/services/auto-repair-guard';
import { testRoutes } from '../src/routes/tests';

async function createProjectAccess(role: 'OWNER' | 'EDITOR' | 'VIEWER' = 'OWNER') {
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const user = await prisma.user.create({
    data: { email: `auto-repair-${role.toLowerCase()}-${suffix}@example.test`, passwordHash: 'not-used' }
  });
  const project = await prisma.project.create({ data: { name: `Auto repair ${suffix}` } });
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

async function cleanup(projectId: string, userId: string) {
  await prisma.project.delete({ where: { id: projectId } }).catch(() => undefined);
  await prisma.user.delete({ where: { id: userId } }).catch(() => undefined);
}

test('automatic repair stops once the attempt limit is reached', async () => {
  const { user, project } = await createProjectAccess();
  try {
    const check = await createCheck(project.id);
    await prisma.testRun.create({ data: { testId: check.id, status: 'FAILED', autoRepairCount: 2 } });

    const outcome = await attemptAutoRepair(check.id);
    assert.equal(outcome.status, 'max_attempts_reached');
    assert.equal(outcome.attempts, 2);
    assert.equal(await prisma.testRun.count({ where: { testId: check.id } }), 1, 'a capped repair must not queue a run');
  } finally {
    await cleanup(project.id, user.id);
  }
});

test('automatic repair refuses to start while a run is still in progress', async () => {
  const { user, project } = await createProjectAccess();
  try {
    const check = await createCheck(project.id);
    await prisma.testRun.create({ data: { testId: check.id, status: 'RUNNING' } });

    const outcome = await attemptAutoRepair(check.id);
    assert.equal(outcome.status, 'busy');
  } finally {
    await cleanup(project.id, user.id);
  }
});

test('automatic repair reports an already passing check instead of rewriting it', async () => {
  const { user, project } = await createProjectAccess();
  try {
    const check = await createCheck(project.id, {
      steps: [{ action: 'click', selector: 'page.getByRole("button", { name: "Save" })' }]
    });
    const run = await prisma.testRun.create({ data: { testId: check.id, status: 'PASSED' } });

    const outcome = await attemptAutoRepair(check.id);
    assert.equal(outcome.status, 'already_passed');
    assert.equal(outcome.testRunId, run.id);

    const stored = await prisma.test.findUnique({ where: { id: check.id }, select: { steps: true } });
    assert.deepEqual(stored?.steps, check.steps);
  } finally {
    await cleanup(project.id, user.id);
  }
});

test('automatic repair refuses a data-driven check when no data case was selected', async () => {
  const { user, project } = await createProjectAccess();
  try {
    const check = await createCheck(project.id, {
      testData: [{ name: 'Happy path', enabled: true, variables: { EMAIL: 'qa@example.test' } }]
    });
    await prisma.testRun.create({ data: { testId: check.id, status: 'FAILED' } });

    const outcome = await attemptAutoRepair(check.id);
    assert.equal(outcome.status, 'data_case_required');
  } finally {
    await cleanup(project.id, user.id);
  }
});

test('automatic repair reports a validation failure instead of claiming a locator problem', async () => {
  const { user, project } = await createProjectAccess();
  try {
    const environment = await prisma.environment.create({
      data: { projectId: project.id, name: 'Staging', variables: {} }
    });
    const check = await createCheck(project.id, {
      useProjectAuthentication: true,
      steps: [{ action: 'click', selector: 'page.getByRole("button", { name: "Save" })' }]
    });
    await prisma.projectAuthState.create({
      data: {
        projectId: project.id,
        environmentId: environment.id,
        authCheckId: check.id,
        enabled: true,
        storageKey: null,
        status: 'UNAVAILABLE'
      }
    });
    await prisma.testRun.create({ data: { testId: check.id, status: 'FAILED' } });

    const outcome = await attemptAutoRepair(check.id, { environmentId: environment.id });
    assert.equal(outcome.status, 'validation_failed');
    assert.ok(outcome.detail && outcome.detail.length > 0, 'a validation failure must explain itself');

    const stored = await prisma.test.findUnique({ where: { id: check.id }, select: { steps: true } });
    assert.deepEqual(stored?.steps, check.steps, 'a failed validation must not rewrite steps');
  } finally {
    await cleanup(project.id, user.id);
  }
});

test('automatic repair is de-duplicated across processes instead of in process memory', async () => {
  const { user, project } = await createProjectAccess();
  try {
    const environment = await prisma.environment.create({
      data: { projectId: project.id, name: 'Staging', variables: {} }
    });
    const check = await createCheck(project.id, {
      useProjectAuthentication: true,
      steps: [{ action: 'click', selector: 'page.getByRole("button", { name: "Save" })' }]
    });
    await prisma.projectAuthState.create({
      data: {
        projectId: project.id,
        environmentId: environment.id,
        authCheckId: check.id,
        enabled: true,
        storageKey: null,
        status: 'UNAVAILABLE'
      }
    });
    await prisma.testRun.create({ data: { testId: check.id, status: 'FAILED' } });

    const options = { environmentId: environment.id };
    const [first, second] = await Promise.all([
      attemptAutoRepair(check.id, options),
      attemptAutoRepair(check.id, options)
    ]);
    assert.deepEqual(
      [first.status, second.status].sort(),
      ['busy', 'validation_failed'],
      'a concurrent attempt for the same check must be refused while the first one is running'
    );

    const retry = await attemptAutoRepair(check.id, options);
    assert.equal(retry.status, 'validation_failed', 'the lock must be released when the attempt ends');
  } finally {
    await cleanup(project.id, user.id);
  }
});

test('the auto-repair route requires editor access and rejects unknown checks', async () => {
  const owner = await createProjectAccess('OWNER');
  const viewer = await createProjectAccess('VIEWER');
  const app = Fastify();
  app.addHook('preHandler', async (request, reply) => {
    const header = request.headers['x-test-user-id'];
    if (typeof header !== 'string' || !header) return reply.status(401).send({ error: 'Unauthorized' });
    request.user = { userId: header, email: `${header}@example.test` };
  });
  await app.register(testRoutes);

  try {
    // The viewer owns its own project, so a 403 here is a role failure rather than a membership failure.
    const viewerCheck = await createCheck(viewer.project.id);
    await prisma.testRun.create({ data: { testId: viewerCheck.id, status: 'FAILED', autoRepairCount: 2 } });
    const denied = await app.inject({
      method: 'POST',
      url: `/tests/${viewerCheck.id}/auto-repair`,
      headers: { 'x-test-user-id': viewer.user.id },
      payload: {}
    });
    assert.equal(denied.statusCode, 403, denied.body);

    const missing = await app.inject({
      method: 'POST',
      url: '/tests/does-not-exist/auto-repair',
      headers: { 'x-test-user-id': owner.user.id },
      payload: {}
    });
    assert.equal(missing.statusCode, 404, missing.body);

    const ownerCheck = await createCheck(owner.project.id);
    await prisma.testRun.create({ data: { testId: ownerCheck.id, status: 'FAILED', autoRepairCount: 2 } });
    const capped = await app.inject({
      method: 'POST',
      url: `/tests/${ownerCheck.id}/auto-repair`,
      headers: { 'x-test-user-id': owner.user.id },
      payload: { maxAttempts: 2 }
    });
    assert.equal(capped.statusCode, 200, capped.body);
    assert.equal((capped.json() as { status: string }).status, 'max_attempts_reached');
  } finally {
    await app.close();
    await cleanup(owner.project.id, owner.user.id);
    await cleanup(viewer.project.id, viewer.user.id);
  }
});

test('the auto-repair route rejects an environment from another project', async () => {
  const owner = await createProjectAccess('OWNER');
  const other = await createProjectAccess('OWNER');
  const app = Fastify();
  app.addHook('preHandler', async (request) => {
    request.user = { userId: owner.user.id, email: owner.user.email };
  });
  await app.register(testRoutes);

  try {
    const check = await createCheck(owner.project.id);
    const foreignEnvironment = await prisma.environment.create({
      data: { projectId: other.project.id, name: 'Foreign', variables: {} }
    });

    const response = await app.inject({
      method: 'POST',
      url: `/tests/${check.id}/auto-repair`,
      payload: { environmentId: foreignEnvironment.id }
    });
    assert.equal(response.statusCode, 404, response.body);
  } finally {
    await app.close();
    await cleanup(owner.project.id, owner.user.id);
    await cleanup(other.project.id, other.user.id);
  }
});

test('automatic repair is not scheduled for knowledge trial checks', async () => {
  const { user, project } = await createProjectAccess();
  const locatorFailure = [
    { index: 0, action: 'click', target: 'Save', status: 'failed', durationMs: 1, error: 'click failed: selector not found for step 1.' }
  ];
  try {
    const trialCheck = await createCheck(project.id, { isTrial: true });
    const trialRun = await prisma.testRun.create({
      data: { testId: trialCheck.id, status: 'FAILED', stepResults: locatorFailure as Prisma.InputJsonValue }
    });
    assert.equal(
      await scheduleAutoRepairForRun(trialRun),
      false,
      'a trial check must not consume a repair job'
    );
    assert.equal(await autoRepairQueue.getJob(trialRun.id), undefined);

    const check = await createCheck(project.id);
    const run = await prisma.testRun.create({
      data: { testId: check.id, status: 'FAILED', stepResults: locatorFailure as Prisma.InputJsonValue }
    });
    assert.equal(await scheduleAutoRepairForRun(run), true, 'a saved check with a lost locator is still repaired');
    assert.ok(await autoRepairQueue.getJob(run.id));
  } finally {
    await autoRepairQueue.obliterate({ force: true }).catch(() => undefined);
    await cleanup(project.id, user.id);
  }
});

test.after(async () => {
  await testQueue.drain().catch(() => undefined);
  await testQueue.close().catch(() => undefined);
  await autoRepairQueue.obliterate({ force: true }).catch(() => undefined);
  await autoRepairQueue.close().catch(() => undefined);
  redis.disconnect();
  await prisma.$disconnect().catch(() => undefined);
});
