import assert from 'node:assert/strict';
import test from 'node:test';
import { hasAssertionSteps, validateStepRequirements } from '../src/utils/step-validation';

test('fill step allows an empty string value so data cases can clear inputs', () => {
  assert.equal(
    validateStepRequirements({
      action: 'fill',
      selector: '#email',
      value: ''
    }),
    null
  );
});

test('fill step still requires the value field to be present', () => {
  assert.deepEqual(
    validateStepRequirements({
      action: 'fill',
      selector: '#email'
    }),
    {
      message: 'Value is required.',
      fields: {
        value: 'Value is required.'
      }
    }
  );
});

test('authentication checks can distinguish assertions from browser actions', () => {
  assert.equal(
    hasAssertionSteps([
      { action: 'goto', value: 'https://example.com/login' },
      { action: 'click', selector: 'button[type="submit"]' }
    ]),
    false
  );
  assert.equal(
    hasAssertionSteps([
      { action: 'goto', value: 'https://example.com/login' },
      { action: 'assertURL', expected: '/dashboard' }
    ]),
    true
  );
});

test('interaction steps require a target selector', () => {
  for (const action of ['hover', 'doubleClick', 'check', 'uncheck'] as const) {
    assert.equal(validateStepRequirements({ action, selector: '#target' }), null);
    assert.deepEqual(validateStepRequirements({ action }), {
      message: 'Target is required.',
      fields: { selector: 'Target is required.' }
    });
  }
});

test('dragTo step requires both the source and the drag target', () => {
  assert.equal(
    validateStepRequirements({ action: 'dragTo', selector: '#card', value: "page.getByTestId('done')" }),
    null
  );
  assert.deepEqual(validateStepRequirements({ action: 'dragTo', selector: '#card' }), {
    message: 'Drag target is required.',
    fields: { value: 'Drag target is required.' }
  });
});
