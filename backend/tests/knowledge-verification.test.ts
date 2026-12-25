import assert from 'node:assert/strict';
import test from 'node:test';
import { applyRepairFixes, classifyValidationReport } from '../src/services/knowledge-verification';
import type { Step } from '../src/types/step';

const steps: Step[] = [
  { action: 'goto', value: 'https://example.test/' },
  { action: 'click', selector: "page.getByRole('button', { name: 'Save' })" },
  { action: 'fill', selector: "page.getByLabel('Email')", value: 'qa@example.test' }
];

test('a report with resolved steps is verified', () => {
  assert.equal(
    classifyValidationReport({
      valid: true,
      results: [
        { index: 0, status: 'skipped' },
        { index: 1, status: 'ok', resolvedCount: 1 }
      ]
    }),
    'valid'
  );
});

test('a report where every step was skipped is not verified', () => {
  assert.equal(
    classifyValidationReport({
      valid: true,
      results: [
        { index: 0, status: 'skipped' },
        { index: 1, status: 'skipped' }
      ]
    }),
    'unverified'
  );
});

test('a failing report is invalid', () => {
  assert.equal(
    classifyValidationReport({
      valid: false,
      results: [
        { index: 0, status: 'skipped' },
        { index: 1, status: 'not_found', resolvedCount: 0, suggestion: "page.getByTestId('save')" }
      ]
    }),
    'invalid'
  );
});

test('repair fixes rewrite only the suggested steps', () => {
  const repaired = applyRepairFixes(steps, [
    { index: 1, selector: "page.getByTestId('save')" },
    { index: 2, selector: "page.getByTestId('email')" }
  ]);

  assert.deepEqual(repaired.repairedSteps, [1, 2]);
  assert.deepEqual(repaired.steps, [
    { action: 'goto', value: 'https://example.test/' },
    { action: 'click', selector: "page.getByTestId('save')" },
    { action: 'fill', selector: "page.getByTestId('email')", value: 'qa@example.test' }
  ]);
});

test('no fixes leave the steps untouched', () => {
  const repaired = applyRepairFixes(steps, []);

  assert.deepEqual(repaired.repairedSteps, []);
  assert.deepEqual(repaired.steps, steps);
});
