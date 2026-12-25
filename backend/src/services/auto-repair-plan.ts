import type { Step } from '../types/step';
import type { StepValidationResult } from './validator';

export type RepairPlan =
  | { kind: 'repair'; fixes: Array<{ index: number; selector: string }> }
  | { kind: 'likely_product_defect' }
  | { kind: 'no_suggestion' };

/**
 * Only locator-shaped failures with a distinct unique suggestion are repairable.
 * A suggestion identical to the current selector is not a repair: it would rewrite the step
 * with the same value and rerun the same failure, for example when the run hit the wrong environment.
 * A resolved element whose action failed, or an assertion mismatch, is treated as a probable product defect.
 */
export function planAutoRepair(results: StepValidationResult[], steps: Step[]): RepairPlan {
  const fixes: Array<{ index: number; selector: string }> = [];

  for (const result of results) {
    if (result.status !== 'not_found' && result.status !== 'ambiguous') continue;
    const suggestion = typeof result.suggestion === 'string' ? result.suggestion.trim() : '';
    const step = steps[result.index];
    if (!suggestion || typeof step?.selector !== 'string') continue;
    if (suggestion === step.selector.trim()) continue;
    fixes.push({ index: result.index, selector: suggestion });
  }

  if (fixes.length > 0) return { kind: 'repair', fixes };

  const hasActionFailure = results.some((result) => result.status === 'action_failed');
  return hasActionFailure ? { kind: 'likely_product_defect' } : { kind: 'no_suggestion' };
}
