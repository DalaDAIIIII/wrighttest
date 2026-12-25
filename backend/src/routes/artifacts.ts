import { FastifyInstance } from 'fastify';
import { z } from 'zod';
import prisma from '../prisma';
import {
  getProjectArtifactUsage,
  resolveProjectRetentionDays,
  sweepExpiredRuns,
  sweepOrphanArtifacts
} from '../services/artifact-retention';
import { getAuthUser, getProjectAccessStatusCode, requireProjectRole } from '../utils/project-access';

const SweepSchema = z.object({
  // Explicit window in days; omitted means "use the project setting, then the server default".
  days: z.number().int().min(1).max(3650).optional(),
  dryRun: z.boolean().optional(),
  // Preview or run only the unreachable-file pass, leaving run history untouched.
  orphansOnly: z.boolean().optional()
});

export async function artifactRoutes(fastify: FastifyInstance) {
  fastify.get<{ Params: { id: string } }>('/projects/:id/artifacts/usage', async (req, reply) => {
    const { userId } = getAuthUser(req);
    try {
      await requireProjectRole(req.params.id, userId, ['OWNER', 'EDITOR', 'VIEWER']);
    } catch (error) {
      return reply.status(getProjectAccessStatusCode(error)).send({ error: error instanceof Error ? error.message : 'Forbidden' });
    }

    const project = await prisma.project.findUnique({
      where: { id: req.params.id },
      select: { id: true, runRetentionDays: true }
    });
    if (!project) return reply.status(404).send({ error: 'Project not found' });

    return {
      project: await getProjectArtifactUsage(project.id),
      retentionDays: resolveProjectRetentionDays(project.runRetentionDays),
      runRetentionDays: project.runRetentionDays
    };
  });

  fastify.post<{ Params: { id: string } }>('/projects/:id/artifacts/sweep', async (req, reply) => {
    const body = SweepSchema.safeParse(req.body ?? {});
    if (!body.success) {
      return reply.status(400).send({ error: body.error.flatten() });
    }

    const { userId } = getAuthUser(req);
    try {
      await requireProjectRole(req.params.id, userId, ['OWNER', 'EDITOR']);
    } catch (error) {
      return reply.status(getProjectAccessStatusCode(error)).send({ error: error instanceof Error ? error.message : 'Forbidden' });
    }

    const project = await prisma.project.findUnique({
      where: { id: req.params.id },
      select: { id: true, runRetentionDays: true }
    });
    if (!project) return reply.status(404).send({ error: 'Project not found' });

    const dryRun = body.data.dryRun === true;
    const retentionDays = body.data.days ?? resolveProjectRetentionDays(project.runRetentionDays);
    const orphansOnly = body.data.orphansOnly === true;
    const orphans = await sweepOrphanArtifacts({ dryRun });

    let expired = null;
    if (!orphansOnly && retentionDays > 0) {
      expired = await sweepExpiredRuns({ projectId: project.id, retentionDays, dryRun });
    }

    return {
      dryRun,
      retentionDays,
      // Nothing to expire when the project keeps runs forever and no window was requested.
      retentionDisabled: retentionDays <= 0,
      orphans,
      expired,
      usage: await getProjectArtifactUsage(project.id)
    };
  });
}
