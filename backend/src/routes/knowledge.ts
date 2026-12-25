import type { FastifyInstance } from 'fastify';
import {
  KnowledgeConflictError,
  KnowledgeDocumentError,
  KnowledgeFeatureInvalidError,
  KnowledgeFeatureNotFoundError,
  KnowledgeNotFoundError,
  createKnowledge,
  deleteKnowledge,
  diffKnowledgeVersions,
  getKnowledge,
  getKnowledgeVersion,
  getSampleKnowledge,
  listKnowledge,
  listKnowledgeChecks,
  listKnowledgeVersions,
  materializeKnowledgeChecks,
  previewKnowledge,
  resetKnowledge,
  restoreKnowledgeVersion,
  saveKnowledge,
  startKnowledgeBatchTrialRun,
  startKnowledgeTrialRun
} from '../services/knowledge';
import {
  getKnowledgeRecheckStatus,
  startKnowledgeRecheck
} from '../services/knowledge-recheck';
import { getAuthUser, getProjectAccessStatusCode, requireProjectRole } from '../utils/project-access';

function errorStatus(error: unknown) {
  if (error instanceof KnowledgeDocumentError || error instanceof KnowledgeFeatureInvalidError) return 400;
  if (error instanceof KnowledgeNotFoundError || error instanceof KnowledgeFeatureNotFoundError) return 404;
  if (error instanceof KnowledgeConflictError) return 409;
  return getProjectAccessStatusCode(error);
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Forbidden';
}

export async function knowledgeRoutes(fastify: FastifyInstance) {
  fastify.get<{ Params: { projectId: string } }>('/projects/:projectId/knowledge', async (req, reply) => {
    try {
      const { userId } = getAuthUser(req);
      await requireProjectRole(req.params.projectId, userId, ['OWNER', 'EDITOR', 'VIEWER']);
      return await listKnowledge(req.params.projectId);
    } catch (error) {
      return reply.status(errorStatus(error)).send({ error: errorMessage(error) });
    }
  });

  fastify.get<{ Params: { projectId: string } }>('/projects/:projectId/knowledge/sample', async (req, reply) => {
    try {
      const { userId } = getAuthUser(req);
      await requireProjectRole(req.params.projectId, userId, ['OWNER', 'EDITOR', 'VIEWER']);
      return getSampleKnowledge();
    } catch (error) {
      return reply.status(errorStatus(error)).send({ error: errorMessage(error) });
    }
  });

  fastify.post<{ Params: { projectId: string }; Body: { document?: unknown } }>(
    '/projects/:projectId/knowledge/validate',
    async (req, reply) => {
      try {
        const { userId } = getAuthUser(req);
        await requireProjectRole(req.params.projectId, userId, ['OWNER', 'EDITOR']);
        return previewKnowledge(req.body?.document);
      } catch (error) {
        return reply.status(errorStatus(error)).send({ error: errorMessage(error) });
      }
    }
  );

  fastify.post<{
    Params: { projectId: string };
    Body: { knowledgeId?: unknown; pageId?: unknown; featureId?: unknown; environmentId?: unknown };
  }>('/projects/:projectId/knowledge/trial-run', async (req, reply) => {
    try {
      const { userId } = getAuthUser(req);
      await requireProjectRole(req.params.projectId, userId, ['OWNER', 'EDITOR']);
      const result = await startKnowledgeTrialRun(req.params.projectId, req.body ?? {});
      return reply.status(202).send(result);
    } catch (error) {
      const payload: Record<string, unknown> = { error: errorMessage(error) };
      if (error instanceof KnowledgeFeatureInvalidError) payload.issues = error.issues;
      return reply.status(errorStatus(error)).send(payload);
    }
  });

  fastify.post<{
    Params: { projectId: string; knowledgeId: string };
    Body: { environmentId?: unknown };
  }>('/projects/:projectId/knowledge/:knowledgeId/recheck', async (req, reply) => {
    try {
      const { userId } = getAuthUser(req);
      await requireProjectRole(req.params.projectId, userId, ['OWNER', 'EDITOR']);
      return reply.status(202).send(
        await startKnowledgeRecheck(req.params.projectId, req.params.knowledgeId, req.body ?? {})
      );
    } catch (error) {
      return reply.status(errorStatus(error)).send({ error: errorMessage(error) });
    }
  });

  fastify.get<{ Params: { projectId: string; knowledgeId: string; jobId: string } }>(
    '/projects/:projectId/knowledge/:knowledgeId/recheck/:jobId',
    async (req, reply) => {
      try {
        const { userId } = getAuthUser(req);
        await requireProjectRole(req.params.projectId, userId, ['OWNER', 'EDITOR', 'VIEWER']);
        const status = await getKnowledgeRecheckStatus(
          req.params.projectId,
          req.params.knowledgeId,
          req.params.jobId
        );
        if (!status) return reply.status(404).send({ error: 'Recheck job not found' });
        return status;
      } catch (error) {
        return reply.status(errorStatus(error)).send({ error: errorMessage(error) });
      }
    }
  );

  fastify.get<{ Params: { projectId: string; knowledgeId: string } }>(
    '/projects/:projectId/knowledge/:knowledgeId/checks',
    async (req, reply) => {
      try {
        const { userId } = getAuthUser(req);
        await requireProjectRole(req.params.projectId, userId, ['OWNER', 'EDITOR', 'VIEWER']);
        return await listKnowledgeChecks(req.params.projectId, req.params.knowledgeId);
      } catch (error) {
        return reply.status(errorStatus(error)).send({ error: errorMessage(error) });
      }
    }
  );

  fastify.post<{
    Params: { projectId: string; knowledgeId: string };
    Body: { pageId?: unknown; featureIds?: unknown; environmentId?: unknown; overwrite?: unknown; verify?: unknown };
  }>('/projects/:projectId/knowledge/:knowledgeId/materialize', async (req, reply) => {
    try {
      const { userId } = getAuthUser(req);
      await requireProjectRole(req.params.projectId, userId, ['OWNER', 'EDITOR']);
      return await materializeKnowledgeChecks(req.params.projectId, req.params.knowledgeId, req.body ?? {});
    } catch (error) {
      const payload: Record<string, unknown> = { error: errorMessage(error) };
      if (error instanceof KnowledgeFeatureInvalidError) payload.issues = error.issues;
      return reply.status(errorStatus(error)).send(payload);
    }
  });

  fastify.post<{
    Params: { projectId: string; knowledgeId: string };
    Body: { pageId?: unknown; featureIds?: unknown; environmentId?: unknown };
  }>('/projects/:projectId/knowledge/:knowledgeId/trial-runs', async (req, reply) => {
    try {
      const { userId } = getAuthUser(req);
      await requireProjectRole(req.params.projectId, userId, ['OWNER', 'EDITOR']);
      return reply.status(202).send(
        await startKnowledgeBatchTrialRun(req.params.projectId, req.params.knowledgeId, req.body ?? {})
      );
    } catch (error) {
      const payload: Record<string, unknown> = { error: errorMessage(error) };
      if (error instanceof KnowledgeFeatureInvalidError) payload.issues = error.issues;
      return reply.status(errorStatus(error)).send(payload);
    }
  });

  fastify.get<{ Params: { projectId: string; knowledgeId: string } }>(
    '/projects/:projectId/knowledge/:knowledgeId/versions',
    async (req, reply) => {
      try {
        const { userId } = getAuthUser(req);
        await requireProjectRole(req.params.projectId, userId, ['OWNER', 'EDITOR', 'VIEWER']);
        return await listKnowledgeVersions(req.params.projectId, req.params.knowledgeId);
      } catch (error) {
        return reply.status(errorStatus(error)).send({ error: errorMessage(error) });
      }
    }
  );

  fastify.get<{ Params: { projectId: string; knowledgeId: string; versionId: string } }>(
    '/projects/:projectId/knowledge/:knowledgeId/versions/:versionId',
    async (req, reply) => {
      try {
        const { userId } = getAuthUser(req);
        await requireProjectRole(req.params.projectId, userId, ['OWNER', 'EDITOR', 'VIEWER']);
        return await getKnowledgeVersion(req.params.projectId, req.params.knowledgeId, req.params.versionId);
      } catch (error) {
        return reply.status(errorStatus(error)).send({ error: errorMessage(error) });
      }
    }
  );

  fastify.get<{
    Params: { projectId: string; knowledgeId: string; versionId: string };
    Querystring: { against?: string };
  }>('/projects/:projectId/knowledge/:knowledgeId/versions/:versionId/diff', async (req, reply) => {
    try {
      const { userId } = getAuthUser(req);
      await requireProjectRole(req.params.projectId, userId, ['OWNER', 'EDITOR', 'VIEWER']);
      return await diffKnowledgeVersions(
        req.params.projectId,
        req.params.knowledgeId,
        req.params.versionId,
        req.query?.against
      );
    } catch (error) {
      return reply.status(errorStatus(error)).send({ error: errorMessage(error) });
    }
  });

  fastify.post<{ Params: { projectId: string; knowledgeId: string; versionId: string } }>(
    '/projects/:projectId/knowledge/:knowledgeId/versions/:versionId/restore',
    async (req, reply) => {
      try {
        const { userId } = getAuthUser(req);
        await requireProjectRole(req.params.projectId, userId, ['OWNER', 'EDITOR']);
        return await restoreKnowledgeVersion(
          req.params.projectId,
          req.params.knowledgeId,
          req.params.versionId,
          userId
        );
      } catch (error) {
        return reply.status(errorStatus(error)).send({ error: errorMessage(error) });
      }
    }
  );

  fastify.post<{ Params: { projectId: string }; Body: { document?: unknown } }>(
    '/projects/:projectId/knowledge',
    async (req, reply) => {
      try {
        const { userId } = getAuthUser(req);
        await requireProjectRole(req.params.projectId, userId, ['OWNER', 'EDITOR']);
        return reply.status(201).send(await createKnowledge(req.params.projectId, req.body?.document, userId));
      } catch (error) {
        return reply.status(errorStatus(error)).send({ error: errorMessage(error) });
      }
    }
  );

  fastify.get<{ Params: { projectId: string; knowledgeId: string } }>(
    '/projects/:projectId/knowledge/:knowledgeId',
    async (req, reply) => {
      try {
        const { userId } = getAuthUser(req);
        await requireProjectRole(req.params.projectId, userId, ['OWNER', 'EDITOR', 'VIEWER']);
        return await getKnowledge(req.params.projectId, req.params.knowledgeId);
      } catch (error) {
        return reply.status(errorStatus(error)).send({ error: errorMessage(error) });
      }
    }
  );

  fastify.put<{ Params: { projectId: string; knowledgeId: string }; Body: { document?: unknown } }>(
    '/projects/:projectId/knowledge/:knowledgeId',
    async (req, reply) => {
      try {
        const { userId } = getAuthUser(req);
        await requireProjectRole(req.params.projectId, userId, ['OWNER', 'EDITOR']);
        return await saveKnowledge(req.params.projectId, req.params.knowledgeId, req.body?.document, userId);
      } catch (error) {
        return reply.status(errorStatus(error)).send({ error: errorMessage(error) });
      }
    }
  );

  fastify.post<{ Params: { projectId: string; knowledgeId: string } }>(
    '/projects/:projectId/knowledge/:knowledgeId/reset',
    async (req, reply) => {
      try {
        const { userId } = getAuthUser(req);
        await requireProjectRole(req.params.projectId, userId, ['OWNER', 'EDITOR']);
        return await resetKnowledge(req.params.projectId, req.params.knowledgeId, userId);
      } catch (error) {
        return reply.status(errorStatus(error)).send({ error: errorMessage(error) });
      }
    }
  );

  fastify.delete<{ Params: { projectId: string; knowledgeId: string } }>(
    '/projects/:projectId/knowledge/:knowledgeId',
    async (req, reply) => {
      try {
        const { userId } = getAuthUser(req);
        await requireProjectRole(req.params.projectId, userId, ['OWNER', 'EDITOR']);
        return await deleteKnowledge(req.params.projectId, req.params.knowledgeId);
      } catch (error) {
        return reply.status(errorStatus(error)).send({ error: errorMessage(error) });
      }
    }
  );
}
