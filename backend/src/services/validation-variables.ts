import prisma from '../prisma';
import { decryptProjectVariableValue } from './project-variable-crypto';

export type ValidationVariables = Record<string, string | number | boolean | null>;

function isScalar(value: unknown): value is string | number | boolean | null {
  return value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
}

/**
 * Collects the scalar variables a validation run can interpolate.
 * Environment variables override project variables, matching the runtime variable engine.
 * Non-scalar values and undecryptable secrets are skipped so validation still runs.
 */
export async function resolveValidationVariables(
  projectId: string,
  environmentId?: string | null
): Promise<ValidationVariables> {
  const [projectVariables, environment] = await Promise.all([
    prisma.projectVariable.findMany({
      where: { projectId },
      select: { name: true, value: true, secret: true }
    }),
    environmentId
      ? prisma.environment.findUnique({
          where: { id: environmentId },
          select: { projectId: true, variables: true }
        })
      : Promise.resolve(null)
  ]);

  const variables: ValidationVariables = {};
  for (const variable of projectVariables) {
    try {
      const value = variable.secret ? decryptProjectVariableValue(variable.value) : (JSON.parse(variable.value) as unknown);
      if (isScalar(value)) variables[variable.name] = value;
    } catch {
      // A secret that cannot be decrypted must not block validation of the remaining steps.
    }
  }

  if (environment && environment.projectId === projectId && environment.variables && typeof environment.variables === 'object') {
    for (const [name, value] of Object.entries(environment.variables as Record<string, unknown>)) {
      if (isScalar(value)) variables[name] = value;
    }
  }

  return variables;
}
