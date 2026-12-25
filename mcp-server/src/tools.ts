import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { jsonBody, redactStrings, WrightTestApi } from './api.js';
import { analyzeRequirement, type RequirementPage } from './requirement-analysis.js';

const StepSchema = z.object({
  action: z.enum(['goto', 'click', 'hover', 'doubleClick', 'check', 'uncheck', 'dragTo', 'fill', 'press', 'keyboardPress', 'selectOption', 'assertVisible', 'assertHidden', 'assertText', 'assertValue', 'assertURL', 'assertTitle', 'assertChecked', 'assertCount', 'waitForSelector', 'executeSql', 'assertDatabaseResult', 'generateData', 'captureValue', 'httpRequest']),
  generator: z.enum(['username', 'email', 'password', 'uuid', 'string', 'number', 'boolean', 'date', 'timestamp', 'pattern']).optional(),
  generatorOptions: z.record(z.string().max(64), z.union([z.string().max(512), z.number().finite(), z.boolean()])).refine((options) => Object.keys(options).length <= 20).optional(),
  saveAs: z.string().regex(/^[A-Z][A-Z0-9_]{0,99}$/).optional(),
  captureSource: z.enum(['text', 'input', 'attribute', 'url', 'count']).optional(),
  attributeName: z.string().max(256).optional(),
  secret: z.boolean().optional(),
  replace: z.boolean().optional(),
  selector: z.string().optional(),
  selectorCandidates: z.array(z.string()).optional(),
  elementText: z.string().optional(),
  elementTag: z.string().optional(),
  value: z.string().optional(),
  expected: z.string().optional(),
  databaseConnectionId: z.string().min(1).optional(),
  sql: z.string().max(20_000).optional(),
  parameters: z.record(z.string(), z.union([z.string().max(10_000), z.number().finite(), z.boolean(), z.null()])).optional(),
  assertion: z.object({ type: z.enum(['rowCountEquals', 'rowCountGreaterThan', 'empty', 'notEmpty', 'columnEquals', 'columnContains', 'columnNotNull', 'affectedRowsEquals']), expected: z.string().optional(), column: z.string().max(256).optional(), rowIndex: z.number().int().nonnegative().max(100).optional() }).optional(),
  waitForResult: z.object({ timeoutMs: z.number().int().min(250).max(30_000), pollIntervalMs: z.number().int().min(250).max(5_000) }).optional(),
  saveResultAs: z.string().regex(/^[A-Z][A-Z0-9_]{0,99}$/).optional(),
  saveResultType: z.enum(['column', 'rowCount', 'affectedRows']).optional(),
  saveRowIndex: z.number().int().nonnegative().max(100).optional(),
  saveColumn: z.string().max(256).optional(),
  captureRows: z.boolean().optional(),
  http: z.object({
    method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']), url: z.string().min(1).max(8192),
    headers: z.array(z.object({ key: z.string().max(256), value: z.string().max(10000), enabled: z.boolean(), secret: z.boolean().optional() })).max(100).optional(),
    queryParams: z.array(z.object({ key: z.string().max(256), value: z.string().max(10000), enabled: z.boolean() })).max(100).optional(),
    body: z.object({ type: z.enum(['none', 'json', 'text', 'form-urlencoded']), value: z.string().max(512000).optional(), fields: z.array(z.object({ key: z.string().max(256), value: z.string().max(10000), enabled: z.boolean() })).max(100).optional() }).optional(),
    timeoutMs: z.number().int().min(100).max(120000).optional(), followRedirects: z.boolean().optional(),
    auth: z.discriminatedUnion('type', [z.object({ type: z.literal('none') }), z.object({ type: z.literal('bearer'), token: z.string().max(10000) }), z.object({ type: z.literal('basic'), username: z.string().max(2000), password: z.string().max(10000) }), z.object({ type: z.literal('apiKey'), apiKeyName: z.string().min(1).max(256), apiKeyValue: z.string().max(10000), apiKeyLocation: z.literal('header') })]).optional(),
    assertions: z.array(z.record(z.string(), z.unknown())).max(100).optional(),
    capture: z.array(z.object({ source: z.enum(['jsonPath', 'responseHeader', 'status', 'responseTime', 'textBody']), path: z.string().max(256).optional(), headerName: z.string().max(256).optional(), saveAs: z.string().regex(/^[A-Z][A-Z0-9_]{0,99}$/), secret: z.boolean().optional(), replace: z.boolean().optional() })).max(100).optional()
  }).optional(),
  options: z.object({ exact: z.boolean().optional(), timeout: z.number().int().positive().optional(), nth: z.number().int().nonnegative().optional() }).optional()
});

const TestDataSchema = z.array(z.object({
  name: z.string().min(1).max(150),
  enabled: z.boolean(),
  variables: z.record(z.string(), z.union([
    z.string(),
    z.object({ kind: z.literal('literal'), value: z.unknown() }).strict(),
    z.object({ kind: z.literal('reference'), name: z.string().regex(/^[A-Z][A-Z0-9_]{0,99}$/), source: z.enum(['project', 'environment']).optional() }).strict(),
    z.object({ kind: z.literal('generated'), generator: z.enum(['username', 'email', 'password', 'uuid', 'string', 'number', 'boolean', 'date', 'timestamp', 'pattern']), options: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(), secret: z.boolean().optional() }).strict()
  ]))
})).max(100);

const CheckFields = {
  name: z.string().min(1).max(200),
  url: z.string().min(1),
  steps: z.array(StepSchema),
  testData: TestDataSchema,
  device: z.string().nullable(),
  environmentId: z.string().nullable(),
  useProjectAuthentication: z.boolean()
};

const UpdateCheckFields = {
  name: z.string().min(1).max(200).optional(),
  url: z.string().min(1).optional(),
  steps: z.array(StepSchema).optional(),
  testData: TestDataSchema.optional(),
  device: z.string().nullable().optional(),
  environmentId: z.string().nullable().optional(),
  useProjectAuthentication: z.boolean().optional()
};

type ProjectSummary = {
  id: string; name: string; createdAt?: string; updatedAt?: string; currentUserRole?: string;
  checksCount?: number; summary?: unknown; [key: string]: unknown;
};

type RunPayload = {
  id: string;
  status: string;
  startedAt?: string;
  finishedAt?: string | null;
  durationMs?: number | null;
  error?: string | null;
  currentStep?: number | null;
  totalSteps?: number | null;
  screenshots?: unknown;
  stepResults?: unknown;
  trace?: { available?: boolean; reason?: string; downloadUrl?: string; viewerUrl?: string };
  environment?: { variables?: unknown } | null;
  dataCaseVariables?: unknown;
  [key: string]: unknown;
};

const READ_ROLES = 'Owner, Editor, or Viewer';
const WRITE_ROLES = 'Owner or Editor';

function result(value: unknown) {
  const safeValue = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : { result: value };
  return { content: [{ type: 'text' as const, text: jsonBody(value) }], structuredContent: safeValue };
}

function fail(error: unknown) {
  const message = error instanceof Error ? error.message : 'WrightTest operation failed';
  return { content: [{ type: 'text' as const, text: message }], isError: true };
}

function projectView(project: ProjectSummary) {
  return {
    id: project.id,
    name: project.name,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    currentUserRole: project.currentUserRole,
    checksCount: project.checksCount,
    summary: project.summary
  };
}

function checkView(check: Record<string, unknown>) {
  return {
    id: check.id,
    projectId: check.projectId,
    name: check.name,
    url: check.url,
    device: check.device,
    environmentId: check.environmentId,
    useProjectAuthentication: check.useProjectAuthentication,
    steps: check.steps,
    createdAt: check.createdAt,
    updatedAt: check.updatedAt
  };
}

async function safeRunPayload(api: WrightTestApi, run: RunPayload) {
  const environmentVariables = run.environment?.variables;
  const dataCaseVariables = run.dataCaseVariables;
  const secretName = /(pass(word)?|secret|token|api[_-]?key|authorization|auth[_-]?code|verification[_-]?code|otp|cookie|credential|private[_-]?key)/i;
  const secrets = [environmentVariables, dataCaseVariables]
    .filter((value): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value)))
    .flatMap((variables) => Object.entries(variables)
      .filter(([name]) => secretName.test(name))
      .map(([, value]) => value)
      .filter((value): value is string => typeof value === 'string'));
  const isSensitiveVariableName = (value: unknown) => typeof value === 'string' && secretName.test(value);
  const rawStepResults = Array.isArray(run.stepResults) ? run.stepResults : [];
  const captureArtifactsOmitted = rawStepResults.some((step) => {
    if (!step || typeof step !== 'object' || Array.isArray(step)) return false;
    return Boolean((step as Record<string, unknown>).captured);
  }) || /omitted/i.test(run.trace?.reason ?? '');
  const hasGeneratedSecrets = rawStepResults.some((step) => {
    if (!step || typeof step !== 'object' || Array.isArray(step)) return false;
    const generated = (step as Record<string, unknown>).generated;
    const captured = (step as Record<string, unknown>).captured;
    const sensitiveName = (entry: unknown) => Boolean(entry && typeof entry === 'object' && !Array.isArray(entry) &&
      isSensitiveVariableName((entry as Record<string, unknown>).variableName));
    if (generated && typeof generated === 'object' && !Array.isArray(generated)) {
      const entry = generated as Record<string, unknown>;
      if (entry.secret === true || entry.generator === 'password' || sensitiveName(entry)) return true;
    }
    if (captured && typeof captured === 'object' && !Array.isArray(captured)) {
      const entry = captured as Record<string, unknown>;
      return entry.secret === true || sensitiveName(entry);
    }
    return false;
  });
  for (const step of rawStepResults) {
    if (!step || typeof step !== 'object' || Array.isArray(step)) continue;
    const record = step as Record<string, unknown>;
    const generated = record.generated;
    if (generated && typeof generated === 'object' && !Array.isArray(generated)) {
      const entry = generated as Record<string, unknown>;
      if (entry.secret === true && typeof entry.value === 'string' && entry.value.length > 0) secrets.push(entry.value);
    }
    const captured = record.captured;
    if (captured && typeof captured === 'object' && !Array.isArray(captured)) {
      const entry = captured as Record<string, unknown>;
      if ((entry.secret === true || isSensitiveVariableName(entry.variableName)) && typeof entry.value === 'string' && entry.value.length > 0) secrets.push(entry.value);
    }
  }
  const hasShortSecret = secrets.some((secret) => secret.length > 0 && secret.length < 3);
  const stepResults = rawStepResults.map((step) => {
    if (!step || typeof step !== 'object' || Array.isArray(step)) return null;
    const record = step as Record<string, unknown>;
    const generatedRecord = record.generated && typeof record.generated === 'object' && !Array.isArray(record.generated)
      ? record.generated as Record<string, unknown>
      : undefined;
    const capturedRecord = record.captured && typeof record.captured === 'object' && !Array.isArray(record.captured)
      ? record.captured as Record<string, unknown>
      : undefined;
    const httpRecord = record.http && typeof record.http === 'object' && !Array.isArray(record.http)
      ? record.http as Record<string, unknown>
      : undefined;
    const generatedSecret = generatedRecord && (
      generatedRecord.secret === true || generatedRecord.generator === 'password' ||
      (typeof generatedRecord.variableName === 'string' && /(pass(word)?|secret|token|api[_-]?key|authorization|auth[_-]?code|verification[_-]?code|otp|cookie|credential|private[_-]?key)/i.test(generatedRecord.variableName))
    );
    return {
      index: record.index,
      action: record.action,
      status: record.status,
      durationMs: record.durationMs,
      error: hasShortSecret ? undefined : record.error,
      database: record.database && typeof record.database === 'object' ? record.database : undefined,
      http: httpRecord ? {
        method: httpRecord.method,
        url: httpRecord.url,
        status: httpRecord.status,
        durationMs: httpRecord.durationMs,
        responseBytes: httpRecord.responseBytes,
        requestHeaderNames: httpRecord.requestHeaderNames,
        responseHeaderNames: httpRecord.responseHeaderNames,
        assertions: httpRecord.assertions,
        captures: httpRecord.captures
      } : undefined,
      generated: generatedRecord ? {
        variableName: generatedRecord.variableName,
        generator: generatedRecord.generator,
        secret: Boolean(generatedSecret),
        ...(generatedSecret ? {} : { value: generatedRecord.value })
      } : undefined
      ,captured: capturedRecord ? {
        variableName: capturedRecord.variableName,
        source: capturedRecord.source,
        type: capturedRecord.type,
        createdByStep: capturedRecord.createdByStep,
        secret: Boolean(capturedRecord.secret || (typeof capturedRecord.variableName === 'string' && /(pass(word)?|secret|token|api[_-]?key|authorization|auth[_-]?code|verification[_-]?code|otp|cookie|credential|private[_-]?key)/i.test(capturedRecord.variableName))),
        ...((capturedRecord.secret !== true && typeof capturedRecord.variableName === 'string' && !/(pass(word)?|secret|token|api[_-]?key|authorization|auth[_-]?code|verification[_-]?code|otp|cookie|credential|private[_-]?key)/i.test(capturedRecord.variableName)) ? { value: capturedRecord.value } : {})
      } : undefined
    };
  }).filter(Boolean);
  const safeDataCaseVariables = run.dataCaseVariables && typeof run.dataCaseVariables === 'object' && !Array.isArray(run.dataCaseVariables)
    ? Object.fromEntries(Object.entries(run.dataCaseVariables as Record<string, unknown>).map(([name, value]) => [
        name,
        secretName.test(name) ? '••••••' : value
      ]))
    : undefined;
  const screenshots = !hasGeneratedSecrets && !captureArtifactsOmitted && Array.isArray(run.screenshots)
    ? run.screenshots.filter((url): url is string => typeof url === 'string' && url.startsWith('/api/artifacts?ticket='))
      .map((url, index) => ({ name: `Screenshot ${index + 1}`, url: api.absoluteUrl(url) }))
    : [];
  const trace = hasGeneratedSecrets || captureArtifactsOmitted
    ? { available: false, reason: captureArtifactsOmitted ? 'Trace links are omitted for runs that may capture secret values.' : 'Trace links are omitted for runs containing generated secrets.' }
    : run.trace?.available
    ? {
        available: true,
        downloadUrl: run.trace.downloadUrl ? api.absoluteUrl(run.trace.downloadUrl) : undefined,
        viewerUrl: run.trace.viewerUrl ? api.absoluteUrl(run.trace.viewerUrl) : undefined
      }
    : { available: false, reason: run.trace?.reason };

  return redactStrings({
    id: run.id,
    status: run.status,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    durationMs: run.durationMs,
    currentStep: run.currentStep,
    totalSteps: run.totalSteps,
    error: hasShortSecret ? undefined : run.error,
    dataCaseName: run.dataCaseName,
    dataCaseVariables: safeDataCaseVariables,
    stepResults,
    screenshots,
    trace,
    ...(hasGeneratedSecrets || captureArtifactsOmitted ? { artifactsOmittedForSafety: true } : {})
  }, secrets);
}

type KnowledgeListPayload = { items?: Array<{ id: string; name: string }> };

type KnowledgePayload = {
  id?: string | null;
  knowledge?: { name?: string; pages?: RequirementPage[]; globalAssertionRules?: string[] };
  document?: { name?: string; pages?: RequirementPage[]; globalAssertionRules?: string[] };
};

/**
 * Requirements and templates share one resolution rule: an explicit ID wins, a name must match, and an
 * ambiguous project has to be disambiguated instead of silently picking the first knowledge base.
 */
async function resolveKnowledgeId(
  api: WrightTestApi,
  projectId: string,
  options: { knowledgeId?: string; knowledgeName?: string; whenMissing: 'error' | 'null' }
): Promise<string | null> {
  if (options.knowledgeId) return options.knowledgeId;
  const listed = await api.request<KnowledgeListPayload>(`/projects/${encodeURIComponent(projectId)}/knowledge`);
  const items = Array.isArray(listed.items) ? listed.items : [];
  if (items.length === 0) {
    if (options.whenMissing === 'error') {
      throw new Error('No knowledge base is saved in this project. Create or import one first.');
    }
    return null;
  }
  if (options.knowledgeName) {
    const wanted = options.knowledgeName;
    const match = items.find((item) => item.name === wanted)
      ?? items.find((item) => item.name.toLowerCase() === wanted.toLowerCase());
    if (!match) {
      const available = items.map((item) => item.name).join(', ') || 'none';
      throw new Error(`Knowledge base "${wanted}" not found. Available knowledge bases: ${available}`);
    }
    return match.id;
  }
  if (items.length > 1) {
    const available = items.map((item) => item.name).join(', ');
    throw new Error(`Multiple knowledge bases exist. Pass knowledgeId or knowledgeName. Available: ${available}`);
  }
  return items[0].id;
}

async function loadKnowledgeForRequirement(
  api: WrightTestApi,
  projectId: string,
  options: { knowledgeId?: string; knowledgeName?: string }
) {
  const knowledgeId = await resolveKnowledgeId(api, projectId, { ...options, whenMissing: 'null' });
  if (!knowledgeId) {
    return { knowledgeId: null, name: null, pages: [] as RequirementPage[], globalAssertionRules: [] as string[] };
  }
  const payload = await api.request<KnowledgePayload>(
    `/projects/${encodeURIComponent(projectId)}/knowledge/${encodeURIComponent(knowledgeId)}`
  );
  const pages = Array.isArray(payload.knowledge?.pages)
    ? payload.knowledge.pages
    : Array.isArray(payload.document?.pages) ? payload.document.pages : [];
  return {
    knowledgeId,
    name: payload.knowledge?.name ?? payload.document?.name ?? null,
    pages,
    globalAssertionRules: Array.isArray(payload.knowledge?.globalAssertionRules)
      ? payload.knowledge.globalAssertionRules
      : Array.isArray(payload.document?.globalAssertionRules) ? payload.document.globalAssertionRules : []
  };
}

async function loadKnowledgeChecks(api: WrightTestApi, projectId: string, knowledgeId: string) {
  const payload = await api.request<{ items?: Array<{ testId?: string; featureId?: string }> } | Array<{ testId?: string; featureId?: string }>>(
    `/projects/${encodeURIComponent(projectId)}/knowledge/${encodeURIComponent(knowledgeId)}/checks`
  );
  const items = Array.isArray(payload) ? payload : Array.isArray(payload.items) ? payload.items : [];
  return items
    .filter((item): item is { testId: string; featureId: string } =>
      typeof item?.testId === 'string' && typeof item?.featureId === 'string')
    .map((item) => ({ testId: item.testId, featureId: item.featureId }));
}

const RequirementAnalysisFields = {
  projectId: z.string().min(1),
  knowledgeId: z.string().min(1).optional(),
  knowledgeName: z.string().min(1).optional(),
  maxChecks: z.number().int().min(1).max(5).optional()
};

function analyzeForTools(input: {
  requirement: string;
  pages: RequirementPage[];
  knowledgeId: string | null;
  knowledgeName: string | null;
  globalAssertionRules: string[];
  existingChecks: Array<{ testId: string; featureId: string }>;
  maxChecks: number;
}) {
  const analysis = analyzeRequirement({
    requirement: input.requirement,
    pages: input.pages,
    existingChecks: input.existingChecks
  });
  const featureCount = input.pages.reduce((total, page) => total + (Array.isArray(page.features) ? page.features.length : 0), 0);
  const limitedMatches = analysis.matches.slice(0, input.maxChecks);
  const matchedButInvalid = analysis.matches.filter((match) => !match.valid).length;

  return {
    knowledge: input.knowledgeId
      ? {
          id: input.knowledgeId,
          name: input.knowledgeName,
          pages: input.pages.length,
          features: featureCount,
          globalAssertionRules: input.globalAssertionRules
        }
      : null,
    matches: limitedMatches.map((match) => ({
      ...match,
      nextAction: match.existingCheckId ? 'refresh_existing_check' : 'create_from_template'
    })),
    truncatedMatches: Math.max(0, analysis.matches.length - limitedMatches.length),
    invalidMatches: matchedButInvalid,
    uncoveredSegments: analysis.unmatchedSegments,
    coverage: { matchedSegments: analysis.matchedSegments, totalSegments: analysis.totalSegments },
    limits: { maxChecks: input.maxChecks },
    nextActions: [
      ...limitedMatches.map((match) =>
        match.existingCheckId
          ? `pass overwrite: true to refresh the existing check ${match.existingCheckId} for feature ${match.featureId}`
          : `create_from_template:${match.featureId}`),
      ...analysis.unmatchedSegments.slice(0, 3).map((segment) => `explore_with_browser: ${segment}`),
      ...(input.knowledgeId ? [] : ['import a knowledge base or pass knowledgeId to reuse templates'])
    ]
  };
}

export function registerWrightTestTools(server: McpServer, api: WrightTestApi) {
  server.registerTool('list_database_connections', {
    description: `List safe database connection metadata in a project. Passwords and encrypted credentials are never returned. Requires ${READ_ROLES}.`,
    inputSchema: { projectId: z.string().min(1) }
  }, async ({ projectId }) => {
    try { return result(await api.request(`/projects/${encodeURIComponent(projectId)}/connections`)); }
    catch (error) { return fail(error); }
  });

  server.registerTool('get_database_connection', {
    description: `Get safe metadata for a database connection. Passwords and encrypted credentials are never returned. Requires ${READ_ROLES}.`,
    inputSchema: { connectionId: z.string().min(1) }
  }, async ({ connectionId }) => {
    try { return result(await api.request(`/connections/${encodeURIComponent(connectionId)}`)); }
    catch (error) { return fail(error); }
  });

  server.registerTool('list_projects', {
    description: `List projects the authenticated user can access (${READ_ROLES}).`,
    inputSchema: {}
  }, async () => {
    try {
      const projects = await api.request<ProjectSummary[]>('/projects');
      return result(projects.map(projectView));
    } catch (error) { return fail(error); }
  });

  server.registerTool('get_project', {
    description: `Get a project summary. Requires ${READ_ROLES}.`,
    inputSchema: { projectId: z.string().min(1) }
  }, async ({ projectId }) => {
    try { return result(projectView(await api.request<ProjectSummary>(`/projects/${encodeURIComponent(projectId)}`))); }
    catch (error) { return fail(error); }
  });

  server.registerTool('create_project', {
    description: 'Create a project. WrightTest restricts this operation to the configured system administrator.',
    inputSchema: { name: z.string().min(1).max(100) }
  }, async ({ name }) => {
    try { return result(await api.request('/projects', { method: 'POST', body: jsonBody({ name }) })); }
    catch (error) { return fail(error); }
  });

  server.registerTool('update_project', {
    description: 'Rename a project. Requires project Owner role.',
    inputSchema: { projectId: z.string().min(1), name: z.string().min(1).max(100) }
  }, async ({ projectId, name }) => {
    try { return result(await api.request(`/projects/${encodeURIComponent(projectId)}`, { method: 'PATCH', body: jsonBody({ name }) })); }
    catch (error) { return fail(error); }
  });

  server.registerTool('list_project_variables', {
    description: `List project variable metadata. Secret values are never returned. Requires ${READ_ROLES}.`,
    inputSchema: { projectId: z.string().min(1) }
  }, async ({ projectId }) => {
    try { return result(await api.request(`/projects/${encodeURIComponent(projectId)}/variables`)); }
    catch (error) { return fail(error); }
  });

  server.registerTool('create_project_variable', {
    description: `Create a project variable. Secret values are write-only and only Owners can create them. Requires ${WRITE_ROLES}.`,
    inputSchema: {
      projectId: z.string().min(1),
      name: z.string().regex(/^[A-Z][A-Z0-9_]{0,99}$/),
      type: z.enum(['string', 'number', 'boolean', 'json', 'null']),
      value: z.unknown(), secret: z.boolean().optional(), description: z.string().max(500).optional()
    }
  }, async ({ projectId, ...payload }) => {
    try { return result(await api.request(`/projects/${encodeURIComponent(projectId)}/variables`, { method: 'POST', body: jsonBody(payload) })); }
    catch (error) { return fail(error); }
  });

  server.registerTool('update_project_variable', {
    description: `Update variable metadata/value. Existing secrets are never returned; only Owners can change secret values. Requires ${WRITE_ROLES}.`,
    inputSchema: {
      variableId: z.string().min(1),
      name: z.string().regex(/^[A-Z][A-Z0-9_]{0,99}$/).optional(),
      type: z.enum(['string', 'number', 'boolean', 'json', 'null']).optional(),
      value: z.unknown().optional(), secret: z.boolean().optional(), description: z.string().max(500).optional()
    }
  }, async ({ variableId, ...payload }) => {
    try { return result(await api.request(`/variables/${encodeURIComponent(variableId)}`, { method: 'PATCH', body: jsonBody(payload) })); }
    catch (error) { return fail(error); }
  });

  server.registerTool('delete_project_variable', {
    description: `Delete a project variable. Only Owners can delete secret variables. Requires ${WRITE_ROLES}.`,
    inputSchema: { variableId: z.string().min(1) }
  }, async ({ variableId }) => {
    try { await api.request(`/variables/${encodeURIComponent(variableId)}`, { method: 'DELETE' }); return result({ deleted: true, variableId }); }
    catch (error) { return fail(error); }
  });

  server.registerTool('list_project_knowledge', {
    description: `List knowledge bases in a project with version and summary metadata. Requires ${READ_ROLES}.`,
    inputSchema: { projectId: z.string().min(1) }
  }, async ({ projectId }) => {
    try { return result(await api.request(`/projects/${encodeURIComponent(projectId)}/knowledge`)); }
    catch (error) { return fail(error); }
  });

  server.registerTool('get_project_knowledge', {
    description: `Get one knowledge base with page modules, feature aliases, step templates, and global assertion rules. Pass knowledgeId or name when a project has multiple knowledge bases; returns the built-in sample when the project has none. Requires ${READ_ROLES}.`,
    inputSchema: {
      projectId: z.string().min(1),
      knowledgeId: z.string().min(1).optional(),
      name: z.string().min(1).optional()
    }
  }, async ({ projectId, knowledgeId, name }) => {
    try {
      const basePath = `/projects/${encodeURIComponent(projectId)}/knowledge`;
      if (knowledgeId) {
        return result(await api.request(`${basePath}/${encodeURIComponent(knowledgeId)}`));
      }
      const listed = await api.request<{ items?: Array<{ id: string; name: string }> }>(basePath);
      const items = Array.isArray(listed.items) ? listed.items : [];
      if (name) {
        const match = items.find((item) => item.name === name)
          ?? items.find((item) => item.name.toLowerCase() === name.toLowerCase());
        if (!match) {
          const available = items.map((item) => item.name).join(', ') || 'none';
          throw new Error(`Knowledge base "${name}" not found. Available knowledge bases: ${available}`);
        }
        return result(await api.request(`${basePath}/${encodeURIComponent(match.id)}`));
      }
      if (items.length === 0) {
        return result(await api.request(`${basePath}/sample`));
      }
      if (items.length > 1) {
        const available = items.map((item) => item.name).join(', ');
        throw new Error(`Multiple knowledge bases exist. Pass knowledgeId or name. Available: ${available}`);
      }
      return result(await api.request(`${basePath}/${encodeURIComponent(items[0].id)}`));
    } catch (error) { return fail(error); }
  });

  server.registerTool('create_checks_from_knowledge', {
    description: `Create project checks from knowledge-base feature templates and link them back to their source feature. Invalid templates are skipped; existing checks are only updated when overwrite is true. With verify=true every created or updated check is validated immediately and a unique locator suggestion is written back. Requires ${WRITE_ROLES}.`,
    inputSchema: {
      projectId: z.string().min(1),
      knowledgeId: z.string().min(1).optional(),
      knowledgeName: z.string().min(1).optional(),
      pageId: z.string().min(1).optional(),
      featureIds: z.array(z.string().min(1)).optional(),
      environmentId: z.string().min(1).optional(),
      overwrite: z.boolean().optional(),
      verify: z.boolean().optional()
    }
  }, async ({ projectId, knowledgeId, knowledgeName, ...payload }) => {
    try {
      const basePath = `/projects/${encodeURIComponent(projectId)}/knowledge`;
      let targetId = knowledgeId;
      if (!targetId) {
        const listed = await api.request<{ items?: Array<{ id: string; name: string }> }>(basePath);
        const items = Array.isArray(listed.items) ? listed.items : [];
        if (items.length === 0) {
          throw new Error('No knowledge base is saved in this project. Create or import one first.');
        }
        if (knowledgeName) {
          const match = items.find((item) => item.name === knowledgeName)
            ?? items.find((item) => item.name.toLowerCase() === knowledgeName.toLowerCase());
          if (!match) {
            const available = items.map((item) => item.name).join(', ');
            throw new Error(`Knowledge base "${knowledgeName}" not found. Available knowledge bases: ${available}`);
          }
          targetId = match.id;
        } else if (items.length > 1) {
          const available = items.map((item) => item.name).join(', ');
          throw new Error(`Multiple knowledge bases exist. Pass knowledgeId or knowledgeName. Available: ${available}`);
        } else {
          targetId = items[0].id;
        }
      }
      return result(await api.request(`${basePath}/${encodeURIComponent(targetId)}/materialize`, {
        method: 'POST',
        body: jsonBody(payload)
      }));
    } catch (error) { return fail(error); }
  });

  server.registerTool('analyze_requirement', {
    description: `Map a requirement, PRD excerpt, or page description onto the project knowledge base without creating or changing anything. Returns the matched page/feature templates with the terms that matched, the existing check generated from each feature, and the requirement segments no template covers, which therefore need browser exploration. Requires ${READ_ROLES}.`,
    inputSchema: {
      ...RequirementAnalysisFields,
      requirement: z.string().min(1).max(20000)
    }
  }, async ({ projectId, requirement, knowledgeId, knowledgeName, maxChecks }) => {
    try {
      const project = await api.request<ProjectSummary>(`/projects/${encodeURIComponent(projectId)}`);
      const knowledge = await loadKnowledgeForRequirement(api, projectId, { knowledgeId, knowledgeName });
      const existingChecks = knowledge.knowledgeId
        ? await loadKnowledgeChecks(api, projectId, knowledge.knowledgeId)
        : [];
      const analysis = analyzeForTools({
        requirement,
        pages: knowledge.pages,
        knowledgeId: knowledge.knowledgeId,
        knowledgeName: knowledge.name,
        globalAssertionRules: knowledge.globalAssertionRules,
        existingChecks,
        maxChecks: maxChecks ?? 5
      });
      return result({ project: projectView(project), ...analysis });
    } catch (error) { return fail(error); }
  });

  server.registerTool('generate_checks_from_requirement', {
    description: `Create checks from a requirement in one call. Resolves the knowledge base, matches the requirement text to feature templates when featureIds are not passed, materializes at most five checks, can verify each created or updated check immediately, and can group them into a Suite. Returns the analysis, the materialize summary, and the Suite. Requires ${WRITE_ROLES}.`,
    inputSchema: {
      ...RequirementAnalysisFields,
      requirement: z.string().min(1).max(20000).optional(),
      pageId: z.string().min(1).optional(),
      featureIds: z.array(z.string().min(1)).min(1).optional(),
      environmentId: z.string().min(1).optional(),
      overwrite: z.boolean().optional(),
      verify: z.boolean().optional(),
      createSuite: z.boolean().optional(),
      suiteName: z.string().min(1).max(100).optional()
    }
  }, async ({ projectId, requirement, knowledgeId, knowledgeName, pageId, featureIds, environmentId, overwrite, verify, createSuite, suiteName, maxChecks }) => {
    try {
      const maxCheckCount = maxChecks ?? 5;
      const knowledge = await loadKnowledgeForRequirement(api, projectId, { knowledgeId, knowledgeName });
      if (!knowledge.knowledgeId) {
        throw new Error('No knowledge base is saved in this project. Create or import one first.');
      }

      let analysis: ReturnType<typeof analyzeForTools> | null = null;
      let targetFeatureIds = featureIds ?? [];
      if (targetFeatureIds.length === 0) {
        if (!requirement) throw new Error('Pass a requirement or at least one featureId.');
        const existingChecks = await loadKnowledgeChecks(api, projectId, knowledge.knowledgeId);
        analysis = analyzeForTools({
          requirement,
          pages: knowledge.pages,
          knowledgeId: knowledge.knowledgeId,
          knowledgeName: knowledge.name,
          globalAssertionRules: knowledge.globalAssertionRules,
          existingChecks,
          maxChecks: maxCheckCount
        });
        targetFeatureIds = analysis.matches.filter((match) => match.valid).map((match) => match.featureId);
        targetFeatureIds = targetFeatureIds.filter((id, index) => targetFeatureIds.indexOf(id) === index).slice(0, maxCheckCount);
      }

      if (targetFeatureIds.length === 0) {
        return result({
          ...(analysis ? { analysis } : {}),
          featureIds: [],
          materialize: null,
          suite: null,
          note: 'No knowledge feature matched the requirement. Explore the page with browser tools, extend the knowledge base, or pass featureIds explicitly.'
        });
      }

      const materialized = await api.request<{
        items?: Array<Record<string, unknown>>;
        summary?: Record<string, unknown>;
        verification?: unknown;
      }>(`/projects/${encodeURIComponent(projectId)}/knowledge/${encodeURIComponent(knowledge.knowledgeId)}/materialize`, {
        method: 'POST',
        body: jsonBody({
          ...(pageId ? { pageId } : {}),
          featureIds: targetFeatureIds,
          ...(environmentId ? { environmentId } : {}),
          ...(overwrite === undefined ? {} : { overwrite }),
          ...(verify === undefined ? {} : { verify })
        })
      });

      const items = Array.isArray(materialized.items) ? materialized.items : [];
      const createdTestIds = items
        .filter((item) => (item.status === 'created' || item.status === 'updated') && typeof item.testId === 'string')
        .map((item) => item.testId as string);

      let suite: { id: unknown; name: string; checkIds: string[] } | null = null;
      if (createSuite && createdTestIds.length > 0) {
        const resolvedSuiteName = suiteName ?? `${knowledge.name ?? 'Requirement'} suite`;
        const created = await api.request<Record<string, unknown>>(`/projects/${encodeURIComponent(projectId)}/suites`, {
          method: 'POST',
          body: jsonBody({
            name: resolvedSuiteName,
            testIds: createdTestIds,
            executionMode: 'INDEPENDENT',
            executionConfig: { orderedTestIds: createdTestIds, mappings: [], dataCaseIndexes: {} }
          })
        });
        suite = { id: created.id, name: typeof created.name === 'string' ? created.name : resolvedSuiteName, checkIds: createdTestIds };
      }

      return result({
        ...(analysis ? { analysis } : {}),
        featureIds: targetFeatureIds,
        materialize: {
          summary: materialized.summary ?? null,
          items: items.map((item) => ({
            featureId: item.featureId,
            featureName: item.featureName,
            testId: item.testId,
            status: item.status,
            issueCodes: Array.isArray(item.issues)
              ? item.issues
                  .map((issue) => (issue && typeof issue === 'object' ? (issue as { code?: unknown }).code : undefined))
                  .filter((code): code is string => typeof code === 'string')
              : [],
            verificationStatus: item.verification && typeof item.verification === 'object'
              ? (item.verification as { status?: unknown }).status ?? null
              : null
          })),
          verification: materialized.verification ?? null
        },
        suite
      });
    } catch (error) { return fail(error); }
  });

  server.registerTool('list_checks', {
    description: `List checks in a project. Requires ${READ_ROLES}.`,
    inputSchema: { projectId: z.string().min(1) }
  }, async ({ projectId }) => {
    try {
      const checks = await api.request<Record<string, unknown>[]>(`/projects/${encodeURIComponent(projectId)}/tests`);
      return result(checks.map((check) => ({ id: check.id, projectId: check.projectId, name: check.name, url: check.url, device: check.device, environmentId: check.environmentId, stepsCount: Array.isArray(check.steps) ? check.steps.length : 0, runCount: check._count && typeof check._count === 'object' ? (check._count as Record<string, unknown>).runs : undefined })));
    } catch (error) { return fail(error); }
  });

  server.registerTool('get_check', {
    description: `Get a check and its browser-flow steps. Requires ${READ_ROLES}.`,
    inputSchema: { checkId: z.string().min(1) }
  }, async ({ checkId }) => {
    try { return result(checkView(await api.request<Record<string, unknown>>(`/tests/${encodeURIComponent(checkId)}`))); }
    catch (error) { return fail(error); }
  });

  server.registerTool('create_check', {
    description: `Create a browser check. Requires ${WRITE_ROLES}.`,
    inputSchema: { projectId: z.string().min(1), ...CheckFields, steps: z.array(StepSchema).optional(), testData: TestDataSchema.optional(), device: z.string().nullable().optional(), environmentId: z.string().nullable().optional(), useProjectAuthentication: z.boolean().optional() }
  }, async ({ projectId, ...payload }) => {
    try { return result(checkView(await api.request<Record<string, unknown>>(`/projects/${encodeURIComponent(projectId)}/tests`, { method: 'POST', body: jsonBody(payload) }))); }
    catch (error) { return fail(error); }
  });

  server.registerTool('update_check', {
    description: `Update a browser check. Requires ${WRITE_ROLES}.`,
    inputSchema: { checkId: z.string().min(1), ...UpdateCheckFields }
  }, async ({ checkId, ...payload }) => {
    try { return result(checkView(await api.request<Record<string, unknown>>(`/tests/${encodeURIComponent(checkId)}`, { method: 'PATCH', body: jsonBody(payload) }))); }
    catch (error) { return fail(error); }
  });

  server.registerTool('list_suites', {
    description: `List suites in a project. Requires ${READ_ROLES}.`,
    inputSchema: { projectId: z.string().min(1) }
  }, async ({ projectId }) => {
    try { return result(await api.request(`/projects/${encodeURIComponent(projectId)}/suites`)); }
    catch (error) { return fail(error); }
  });

  server.registerTool('create_suite', {
    description: `Create a suite with ordered checks, execution mode, explicit output mappings, and optional Test Data case selections. Requires ${WRITE_ROLES}.`,
    inputSchema: {
      projectId: z.string().min(1), name: z.string().min(1).max(100), checkIds: z.array(z.string().min(1)).min(1),
      executionMode: z.enum(['INDEPENDENT', 'SEQUENTIAL']).optional(),
      orderedCheckIds: z.array(z.string().min(1)).optional(),
      dataCaseIndexes: z.record(z.string(), z.number().int().nonnegative()).optional(),
      mappings: z.array(z.object({
        sourceTestId: z.string().min(1), outputVariable: z.string().regex(/^[A-Z][A-Z0-9_]{0,99}$/),
        targetTestId: z.string().min(1), targetVariable: z.string().regex(/^[A-Z][A-Z0-9_]{0,99}$/),
        required: z.boolean().default(true), expectedType: z.enum(['string', 'number', 'boolean', 'json', 'null']).optional()
      })).optional()
    }
  }, async ({ projectId, name, checkIds, executionMode, orderedCheckIds, dataCaseIndexes, mappings }) => {
    try {
      const testIds = orderedCheckIds ?? checkIds;
      return result(await api.request(`/projects/${encodeURIComponent(projectId)}/suites`, {
        method: 'POST', body: jsonBody({ name, testIds, executionMode: executionMode ?? 'INDEPENDENT', executionConfig: { orderedTestIds: testIds, mappings: mappings ?? [], dataCaseIndexes: dataCaseIndexes ?? {} } })
      }));
    }
    catch (error) { return fail(error); }
  });

  server.registerTool('add_check_to_suite', {
    description: `Add a check to an existing suite. Requires ${WRITE_ROLES}.`,
    inputSchema: { projectId: z.string().min(1), suiteId: z.string().min(1), checkId: z.string().min(1) }
  }, async ({ projectId, suiteId, checkId }) => {
    try {
      const suites = await api.request<{ id: string; testIds: unknown; executionConfig?: { orderedTestIds?: string[]; mappings?: unknown[]; dataCaseIndexes?: Record<string, number> } }[]>(`/projects/${encodeURIComponent(projectId)}/suites`);
      const suite = suites.find((item) => item.id === suiteId);
      if (!suite) throw new Error('Suite not found in project');
      const testIds = Array.isArray(suite.testIds) ? suite.testIds.filter((id): id is string => typeof id === 'string') : [];
      const orderedTestIds = [...new Set([...(suite.executionConfig?.orderedTestIds ?? testIds), checkId])];
      const updated = await api.request(`/suites/${encodeURIComponent(suiteId)}`, { method: 'PATCH', body: jsonBody({
        testIds: orderedTestIds,
        executionConfig: { orderedTestIds, mappings: suite.executionConfig?.mappings ?? [], dataCaseIndexes: suite.executionConfig?.dataCaseIndexes ?? {} }
      }) });
      return result(updated);
    } catch (error) { return fail(error); }
  });

  server.registerTool('run_check', {
    description: `Queue a check run and return immediately with its run ID. Requires ${WRITE_ROLES}. A data-driven check requires dataCaseIndex.`,
    inputSchema: { checkId: z.string().min(1), environmentId: z.string().optional(), dataCaseIndex: z.number().int().nonnegative().optional() }
  }, async ({ checkId, environmentId, dataCaseIndex }) => {
    try { return result(await api.request(`/tests/${encodeURIComponent(checkId)}/run`, { method: 'POST', body: jsonBody({ environmentId, dataCaseIndex }) })); }
    catch (error) { return fail(error); }
  });

  server.registerTool('auto_repair_check', {
    description: `Repair a failing check's locators on the backend and queue a new run. Requires ${WRITE_ROLES}. Only a not-found or ambiguous locator whose unique suggestion differs from the current selector is rewritten; an action that failed on a resolved element is reported as a likely product defect and the check is left unchanged. Returns repaired, already_passed, busy, no_suggestion, validation_failed, max_attempts_reached, likely_product_defect, or data_case_required.`,
    inputSchema: { checkId: z.string().min(1), environmentId: z.string().optional(), maxAttempts: z.number().int().min(1).max(5).optional() }
  }, async ({ checkId, environmentId, maxAttempts }) => {
    try {
      return result(await api.request(`/tests/${encodeURIComponent(checkId)}/auto-repair`, { method: 'POST', body: jsonBody({ environmentId, maxAttempts }) }));
    } catch (error) { return fail(error); }
  });

  server.registerTool('run_suite', {
    description: `Queue a suite run and return its suiteRunId immediately. Sequential suites use their saved explicit variable mappings and data case selections. Requires ${WRITE_ROLES}.`,
    inputSchema: { suiteId: z.string().min(1), environmentId: z.string().optional(), dataCaseIndexes: z.record(z.string(), z.number().int().nonnegative()).optional() }
  }, async ({ suiteId, environmentId, dataCaseIndexes }) => {
    try { return result(await api.request(`/suites/${encodeURIComponent(suiteId)}/run`, { method: 'POST', body: jsonBody({ environmentId, dataCaseIndexes }) })); }
    catch (error) { return fail(error); }
  });

  server.registerTool('get_suite_run', {
    description: `Get suite run state, ordered child check runs, safe handoff metadata, and errors. Variable values, including secrets, are never returned. Requires ${READ_ROLES}.`,
    inputSchema: { suiteRunId: z.string().min(1) }
  }, async ({ suiteRunId }) => {
    try { return result(await api.request(`/suite-runs/${encodeURIComponent(suiteRunId)}`)); }
    catch (error) { return fail(error); }
  });

  server.registerTool('cancel_suite_run', {
    description: `Cancel a pending or running suite. An already-running check may finish, but no subsequent sequential check will be started. Requires ${WRITE_ROLES}.`,
    inputSchema: { suiteRunId: z.string().min(1) }
  }, async ({ suiteRunId }) => {
    try { return result(await api.request(`/suite-runs/${encodeURIComponent(suiteRunId)}/cancel`, { method: 'POST', body: jsonBody({}) })); }
    catch (error) { return fail(error); }
  });

  server.registerTool('get_run_status', {
    description: `Get execution status without waiting for the browser run to finish. Requires ${READ_ROLES}.`,
    inputSchema: { runId: z.string().min(1) }
  }, async ({ runId }) => {
    try {
      const run = await api.request<RunPayload>(`/runs/${encodeURIComponent(runId)}`);
      const safeRun = await safeRunPayload(api, run);
      return result({ id: safeRun.id, status: safeRun.status, startedAt: safeRun.startedAt, finishedAt: safeRun.finishedAt, durationMs: safeRun.durationMs, currentStep: safeRun.currentStep, totalSteps: safeRun.totalSteps, error: safeRun.error });
    } catch (error) { return fail(error); }
  });

  server.registerTool('get_run_results', {
    description: `Get completed or in-progress step results and safe artifact links. Environment and authentication secrets are never included. Requires ${READ_ROLES}.`,
    inputSchema: { runId: z.string().min(1) }
  }, async ({ runId }) => {
    try { return result(await safeRunPayload(api, await api.request<RunPayload>(`/runs/${encodeURIComponent(runId)}`))); }
    catch (error) { return fail(error); }
  });
}
