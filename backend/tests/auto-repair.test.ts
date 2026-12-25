import assert from 'node:assert/strict';
import test from 'node:test';
import { planAutoRepair } from '../src/services/auto-repair-plan';
import type { Step } from '../src/types/step';

const steps: Step[] = [
  { action: 'goto', value: 'https://example.test/' },
  { action: 'click', selector: "page.getByRole('button', { name: 'Save' })" },
  { action: 'fill', selector: "page.getByLabel('Email')", value: 'qa@example.test' }
];

test('unique suggestion on a missing locator produces a repair', () => {
  const plan = planAutoRepair(
    [{ index: 1, status: 'not_found', suggestion: "page.getByTestId('save')" }],
    steps
  );

  assert.deepEqual(plan, { kind: 'repair', fixes: [{ index: 1, selector: "page.getByTestId('save')" }] });
});

test('ambiguous locator with a suggestion is repairable', () => {
  const plan = planAutoRepair(
    [{ index: 2, status: 'ambiguous', resolvedCount: 3, suggestion: "page.getByLabel('Work email')" }],
    steps
  );

  assert.deepEqual(plan, { kind: 'repair', fixes: [{ index: 2, selector: "page.getByLabel('Work email')" }] });
});

test('a resolved element whose action failed is reported as a probable product defect', () => {
  const plan = planAutoRepair(
    [{ index: 1, status: 'action_failed', resolvedCount: 1, error: 'Element is not enabled' }],
    steps
  );

  assert.deepEqual(plan, { kind: 'likely_product_defect' });
});

test('a missing locator without a suggestion is not repairable', () => {
  const plan = planAutoRepair([{ index: 1, status: 'not_found', resolvedCount: 0 }], steps);

  assert.deepEqual(plan, { kind: 'no_suggestion' });
});

test('a suggestion identical to the current selector is not a repair', () => {
  const plan = planAutoRepair(
    [{ index: 1, status: 'not_found', resolvedCount: 0, suggestion: "page.getByRole('button', { name: 'Save' })" }],
    steps
  );

  assert.deepEqual(plan, { kind: 'no_suggestion' });
});

test('identical suggestions are skipped while real ones are still applied', () => {
  const plan = planAutoRepair(
    [
      { index: 1, status: 'not_found', suggestion: "page.getByRole('button', { name: 'Save' })" },
      { index: 2, status: 'not_found', suggestion: "page.getByTestId('email')" }
    ],
    steps
  );

  assert.deepEqual(plan, { kind: 'repair', fixes: [{ index: 2, selector: "page.getByTestId('email')" }] });
});

test('locator repairs take precedence over unrelated action failures', () => {
  const plan = planAutoRepair(
    [
      { index: 1, status: 'not_found', suggestion: "page.getByTestId('save')" },
      { index: 2, status: 'action_failed', resolvedCount: 1 }
    ],
    steps
  );

  assert.deepEqual(plan, { kind: 'repair', fixes: [{ index: 1, selector: "page.getByTestId('save')" }] });
});

test('suggestions for steps without a selector are ignored', () => {
  const plan = planAutoRepair(
    [{ index: 0, status: 'not_found', suggestion: 'https://example.test/other' }],
    steps
  );

  assert.deepEqual(plan, { kind: 'no_suggestion' });
});

test('an empty validation report yields no repair', () => {
  assert.deepEqual(planAutoRepair([], steps), { kind: 'no_suggestion' });
});
