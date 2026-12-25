/**
 * Classification of a failed step, derived from the error text the run worker already produces.
 *
 * - "selector not found for step N": no candidate resolved to an element.
 * - "selector ambiguous for step N": the selector or a candidate matched multiple elements.
 * - "Unique selector found: <selector>": the element resolved, but the interaction itself failed.
 * Everything else (assertion mismatch, variable resolution, browser or network errors) is "other".
 */
export type FailureKind = 'not_found' | 'ambiguous' | 'action_failed' | 'other';

const FAILURE_MESSAGE_PATTERNS: Array<{ kind: FailureKind; pattern: RegExp }> = [
  { kind: 'not_found', pattern: /selector not found for step \d+/i },
  { kind: 'ambiguous', pattern: /selector ambiguous for step \d+/i },
  { kind: 'action_failed', pattern: /unique selector found:/i }
];

export function classifyFailureKind(error: string | null | undefined): FailureKind {
  const message = typeof error === 'string' ? error.trim() : '';
  if (!message) return 'other';
  for (const { kind, pattern } of FAILURE_MESSAGE_PATTERNS) {
    if (pattern.test(message)) return kind;
  }
  return 'other';
}

/** Read the classification recorded on the failing step, falling back to the run level error text. */
export function resolveFailureKind(stepResults: unknown, error: string | null | undefined): FailureKind {
  if (Array.isArray(stepResults)) {
    for (let index = stepResults.length - 1; index >= 0; index -= 1) {
      const entry = stepResults[index];
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const record = entry as Record<string, unknown>;
      if (record.status !== 'failed') continue;
      const kind = record.failureKind;
      if (typeof kind === 'string') return kind as FailureKind;
      return classifyFailureKind(typeof record.error === 'string' ? record.error : null);
    }
  }
  return classifyFailureKind(error ?? null);
}

/** Human readable verdict used in failure notifications. */
export function describeFailureCause(kind: FailureKind): string | null {
  switch (kind) {
    case 'action_failed':
      return 'The element was found but the action failed, so this looks like a product defect rather than a broken locator.';
    case 'not_found':
      return 'The locator matched no element, so the page or the selector changed.';
    case 'ambiguous':
      return 'The locator matched several elements, so the selector is not specific enough.';
    default:
      return null;
  }
}
