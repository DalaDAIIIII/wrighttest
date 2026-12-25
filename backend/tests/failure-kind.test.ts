import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyFailureKind, describeFailureCause, resolveFailureKind } from '../src/services/failure-kind';

test('a selector that resolved nothing is a not_found failure', () => {
  assert.equal(
    classifyFailureKind(
      'click failed: selector not found for step 2. Tried: page.getByRole(\'button\') => 0; page.getByTestId(\'save\') => 0'
    ),
    'not_found'
  );
});

test('a selector matching multiple elements is an ambiguous failure', () => {
  assert.equal(
    classifyFailureKind(
      'click failed: selector ambiguous for step 2. "page.getByRole(\'button\')" matched 3 elements. Tried: page.getByRole(\'button\') => 3'
    ),
    'ambiguous'
  );
});

test('a resolved element whose action failed is an action failure', () => {
  assert.equal(
    classifyFailureKind(
      'click failed for step 1. Unique selector found: page.getByRole(\'button\', { name: \'Save\' }). locator.click: Timeout 10000ms exceeded.'
    ),
    'action_failed'
  );
});

test('an assertion mismatch is not a locator failure', () => {
  assert.equal(
    classifyFailureKind(
      "expect.toBeVisible: Timeout 10000ms exceeded. locator resolved to hidden <div>"
    ),
    'other'
  );
});

test('a variable resolution error is not a locator failure', () => {
  assert.equal(classifyFailureKind('Variable {{EMAIL}} is required but was not provided'), 'other');
});

test('missing and empty errors fall back to other', () => {
  assert.equal(classifyFailureKind(null), 'other');
  assert.equal(classifyFailureKind(undefined), 'other');
  assert.equal(classifyFailureKind('   '), 'other');
});

test('the recorded step classification wins over the run level error', () => {
  assert.equal(
    resolveFailureKind([{ status: 'failed', failureKind: 'ambiguous', error: 'matched 3 elements' }], 'net::ERR_FAILED'),
    'ambiguous'
  );
});

test('runs stored before the classification existed fall back to their error text', () => {
  assert.equal(
    resolveFailureKind([{ status: 'failed', error: 'click failed: selector not found for step 2. Tried: a => 0' }], null),
    'not_found'
  );
  assert.equal(resolveFailureKind([], 'click failed: selector ambiguous for step 1'), 'ambiguous');
  assert.equal(resolveFailureKind([], 'net::ERR_NAME_NOT_RESOLVED'), 'other');
});

test('only classified failures get a human readable cause', () => {
  assert.match(describeFailureCause('action_failed') ?? '', /product defect/);
  assert.match(describeFailureCause('not_found') ?? '', /matched no element/);
  assert.match(describeFailureCause('ambiguous') ?? '', /several elements/);
  assert.equal(describeFailureCause('other'), null);
});
