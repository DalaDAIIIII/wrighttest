/**
 * Explicit request wins, then the check's own environment, then the project default.
 */
export function pickEffectiveEnvironmentId(input: {
  requestedEnvironmentId?: string | null;
  testEnvironmentId?: string | null;
  projectDefaultEnvironmentId?: string | null;
}): string | null {
  return input.requestedEnvironmentId || input.testEnvironmentId || input.projectDefaultEnvironmentId || null;
}

export async function resolveProjectDefaultEnvironmentId(projectId: string): Promise<string | null> {
  // Imported lazily so pure selection helpers stay testable without a database connection.
  const { default: prisma } = await import('../prisma');
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { defaultEnvironmentId: true }
  });
  return project?.defaultEnvironmentId ?? null;
}

export async function resolveEffectiveRunEnvironmentId(input: {
  projectId: string;
  requestedEnvironmentId?: string | null;
  testEnvironmentId?: string | null;
}): Promise<string | null> {
  const projectDefaultEnvironmentId = input.requestedEnvironmentId || input.testEnvironmentId
    ? null
    : await resolveProjectDefaultEnvironmentId(input.projectId);
  return pickEffectiveEnvironmentId({ ...input, projectDefaultEnvironmentId });
}

/**
 * A suite run uses one environment for all of its checks, so a per-check binding can only be
 * honoured when every selected check agrees on it. Explicit request wins, then that shared
 * environment, then the project default.
 */
export function pickSuiteEnvironmentId(input: {
  requestedEnvironmentId?: string | null;
  checkEnvironmentIds?: Array<string | null | undefined>;
  projectDefaultEnvironmentId?: string | null;
}): string | null {
  if (input.requestedEnvironmentId) return input.requestedEnvironmentId;
  const shared = new Set((input.checkEnvironmentIds ?? []).filter((id): id is string => Boolean(id)));
  if (shared.size === 1) return [...shared][0];
  return input.projectDefaultEnvironmentId || null;
}

export async function resolveSuiteEnvironmentId(input: {
  projectId: string;
  requestedEnvironmentId?: string | null;
  checkEnvironmentIds?: Array<string | null | undefined>;
}): Promise<string | null> {
  const shared = pickSuiteEnvironmentId({ ...input, projectDefaultEnvironmentId: null });
  if (shared) return shared;
  return pickSuiteEnvironmentId({
    ...input,
    projectDefaultEnvironmentId: await resolveProjectDefaultEnvironmentId(input.projectId)
  });
}
