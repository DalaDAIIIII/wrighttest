import assert from 'node:assert/strict';
import test from 'node:test';
import prisma from '../src/prisma';
import redis from '../src/redis';
import {
  isRepairableRunState,
  shouldScheduleAutoRepair
} from '../src/services/auto-repair-guard';

const baseInput = {
  projectEnabled: true,
  status: 'FAILED',
  runMode: 'NORMAL',
  suiteRunId: null,
  batchId: null,
  autoRepairCount: 0,
  failureKind: 'not_found' as const
};

test('a plain failed check with a missing locator heals itself', () => {
  assert.equal(shouldScheduleAutoRepair(baseInput), true);
});

test('an ambiguous locator also heals itself', () => {
  assert.equal(shouldScheduleAutoRepair({ ...baseInput, failureKind: 'ambiguous' }), true);
});

test('an action failure stays manual because it is not a locator defect', () => {
  assert.equal(shouldScheduleAutoRepair({ ...baseInput, failureKind: 'action_failed' }), false);
});

test('an unclassified failure stays manual', () => {
  assert.equal(shouldScheduleAutoRepair({ ...baseInput, failureKind: 'other' }), false);
  assert.equal(shouldScheduleAutoRepair({ ...baseInput, failureKind: null }), false);
});

test('a project that disabled automatic repair is respected', () => {
  assert.equal(shouldScheduleAutoRepair({ ...baseInput, projectEnabled: false }), false);
});

test('passed runs and authentication refreshes never heal themselves', () => {
  assert.equal(shouldScheduleAutoRepair({ ...baseInput, status: 'PASSED' }), false);
  assert.equal(shouldScheduleAutoRepair({ ...baseInput, runMode: 'AUTH_REFRESH' }), false);
});

test('suite and batch children stay manual', () => {
  assert.equal(shouldScheduleAutoRepair({ ...baseInput, suiteRunId: 'suite-run-1' }), false);
  assert.equal(shouldScheduleAutoRepair({ ...baseInput, batchId: 'batch-1' }), false);
});

test('the repair chain stops at the attempt limit', () => {
  assert.equal(shouldScheduleAutoRepair({ ...baseInput, autoRepairCount: 1 }), true);
  assert.equal(shouldScheduleAutoRepair({ ...baseInput, autoRepairCount: 2 }), false);
});

test('the run state gate matches the full decision minus the project and failure lookup', () => {
  assert.equal(isRepairableRunState(baseInput), true);
  assert.equal(isRepairableRunState({ ...baseInput, batchId: 'batch-1' }), false);
  assert.equal(isRepairableRunState({ ...baseInput, autoRepairCount: 2 }), false);
});

test.after(async () => {
  redis.disconnect();
  await prisma.$disconnect().catch(() => undefined);
});
