import type { Step } from '../types/step';
import type { ValidationReport } from './validator';

export type ValidationOutcome = 'valid' | 'unverified' | 'invalid';

/**
 * A report where every step was skipped means the page was never reached,
 * so it must not be presented as a verified check.
 */
export function classifyValidationReport(report: ValidationReport): ValidationOutcome {
  if (!report.valid) return 'invalid';
  const onlySkipped = report.results.length > 0 && report.results.every((result) => result.status === 'skipped');
  return onlySkipped ? 'unverified' : 'valid';
}

export function applyRepairFixes(
  steps: Step[],
  fixes: Array<{ index: number; selector: string }>
): { steps: Step[]; repairedSteps: number[] } {
  const selectorsByIndex = new Map(fixes.map((fix) => [fix.index, fix.selector]));
  const repairedSteps: number[] = [];
  const nextSteps = steps.map((step, index) => {
    const selector = selectorsByIndex.get(index);
    if (!selector) return step;
    repairedSteps.push(index);
    return { ...step, selector };
  });
  return { steps: nextSteps, repairedSteps };
}
