import assert from 'node:assert/strict';
import test from 'node:test';
import { pickEffectiveEnvironmentId, pickSuiteEnvironmentId } from '../src/utils/run-environment';

test('an explicit environment wins over the check and project defaults', () => {
  assert.equal(
    pickEffectiveEnvironmentId({
      requestedEnvironmentId: 'env-requested',
      testEnvironmentId: 'env-check',
      projectDefaultEnvironmentId: 'env-project'
    }),
    'env-requested'
  );
});

test('the check environment wins over the project default', () => {
  assert.equal(
    pickEffectiveEnvironmentId({
      testEnvironmentId: 'env-check',
      projectDefaultEnvironmentId: 'env-project'
    }),
    'env-check'
  );
});

test('the project default is used when nothing else is bound', () => {
  assert.equal(
    pickEffectiveEnvironmentId({ projectDefaultEnvironmentId: 'env-project' }),
    'env-project'
  );
});

test('empty values are ignored', () => {
  assert.equal(
    pickEffectiveEnvironmentId({ requestedEnvironmentId: '', testEnvironmentId: null, projectDefaultEnvironmentId: '' }),
    null
  );
});

test('no environment stays unset when the project has no default', () => {
  assert.equal(pickEffectiveEnvironmentId({}), null);
});

test('an explicit suite environment wins even when the checks disagree', () => {
  assert.equal(
    pickSuiteEnvironmentId({
      requestedEnvironmentId: 'env-requested',
      checkEnvironmentIds: ['env-a', 'env-b'],
      projectDefaultEnvironmentId: 'env-project'
    }),
    'env-requested'
  );
});

test('a suite uses the environment every bound check agrees on before the project default', () => {
  assert.equal(
    pickSuiteEnvironmentId({
      checkEnvironmentIds: ['env-shared', 'env-shared', null],
      projectDefaultEnvironmentId: 'env-project'
    }),
    'env-shared'
  );
});

test('a suite falls back to the project default when its checks disagree', () => {
  assert.equal(
    pickSuiteEnvironmentId({
      checkEnvironmentIds: ['env-a', 'env-b'],
      projectDefaultEnvironmentId: 'env-project'
    }),
    'env-project'
  );
});

test('a suite stays unset when its checks disagree and the project has no default', () => {
  assert.equal(pickSuiteEnvironmentId({ checkEnvironmentIds: ['env-a', 'env-b'] }), null);
});

test('a suite ignores unbound checks when resolving the shared environment', () => {
  assert.equal(
    pickSuiteEnvironmentId({ checkEnvironmentIds: [null, undefined, 'env-shared'] }),
    'env-shared'
  );
});
