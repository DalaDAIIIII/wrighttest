import type { Prisma } from '@prisma/client';
import prisma from '../prisma';
import type { Step } from '../types/step';

export const STEP_REVISION_SOURCES = [
  'manual',
  'auto_repair',
  'knowledge_verify',
  'knowledge_materialize',
  'rollback'
] as const;

export type StepRevisionSource = (typeof STEP_REVISION_SOURCES)[number];

/** Rewrites are rare, so a small window is enough to undo an automatic change. */
export const MAX_STEP_REVISIONS = 20;

export type StepRevisionSummary = {
  id: string;
  revision: number;
  source: StepRevisionSource;
  createdAt: string;
  stepCount: number;
  steps: Step[];
  isCurrent: boolean;
};

export type RestoredStepRevision = {
  restoredFrom: number;
  revision: number;
  steps: Step[];
};

function readableSteps(value: Prisma.JsonValue): Step[] {
  return Array.isArray(value) ? (value as unknown as Step[]) : [];
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    return Object.keys(source)
      .sort()
      .reduce<Record<string, unknown>>((accumulator, key) => {
        accumulator[key] = canonicalize(source[key]);
        return accumulator;
      }, {});
  }
  return value;
}

/** Key order is irrelevant for a step rewrite, so compare a canonical form instead of raw JSON. */
export function areStepsEqual(left: unknown, right: unknown): boolean {
  return JSON.stringify(canonicalize(left)) === JSON.stringify(canonicalize(right));
}

/**
 * Writes new steps together with their revision record. Callers must pass the transaction that
 * performs the rest of the update so the steps and the audit row can never diverge.
 */
export async function recordStepRevision(
  tx: Prisma.TransactionClient,
  input: { testId: string; steps: Step[]; source: StepRevisionSource }
): Promise<number> {
  const updated = await tx.test.update({
    where: { id: input.testId },
    data: {
      steps: input.steps as unknown as Prisma.InputJsonValue,
      stepsRevision: { increment: 1 }
    },
    select: { stepsRevision: true }
  });
  const revision = updated.stepsRevision;

  await tx.stepRevision.create({
    data: {
      testId: input.testId,
      revision,
      source: input.source,
      steps: input.steps as unknown as Prisma.InputJsonValue
    }
  });

  await tx.stepRevision.deleteMany({
    where: { testId: input.testId, revision: { lte: revision - MAX_STEP_REVISIONS } }
  });

  return revision;
}

export async function saveTestSteps(input: {
  testId: string;
  steps: Step[];
  source: StepRevisionSource;
}): Promise<number> {
  return prisma.$transaction((tx) => recordStepRevision(tx, input));
}

export async function listStepRevisions(testId: string, currentRevision: number): Promise<StepRevisionSummary[]> {
  const revisions = await prisma.stepRevision.findMany({
    where: { testId },
    orderBy: { revision: 'desc' }
  });

  return revisions.map((revision) => {
    const steps = readableSteps(revision.steps);
    return {
      id: revision.id,
      revision: revision.revision,
      source: revision.source as StepRevisionSource,
      createdAt: revision.createdAt.toISOString(),
      stepCount: steps.length,
      steps,
      isCurrent: revision.revision === currentRevision
    };
  });
}

/** Restoring writes the snapshot back as a new revision so the rollback itself stays auditable. */
export async function restoreStepRevision(testId: string, revision: number): Promise<RestoredStepRevision | null> {
  const snapshot = await prisma.stepRevision.findUnique({
    where: { testId_revision: { testId, revision } }
  });
  if (!snapshot) return null;

  const steps = readableSteps(snapshot.steps);
  const nextRevision = await saveTestSteps({ testId, steps, source: 'rollback' });
  return { restoredFrom: revision, revision: nextRevision, steps };
}
