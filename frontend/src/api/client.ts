import axios from 'axios';
import type {
  DashboardResponse,
  Environment,
  DatabaseConnection,
  DatabaseProvider,
  DatabaseAccessMode,
  NotificationChannel,
  NotificationChannelType,
  Project,
  ProjectMember,
  ProjectAuthProfile,
  ProjectWorkspace,
  ProjectSummary,
  Schedule,
  ScheduleHistoryResponse,
  Suite,
  SuiteRun,
  Step,
  StepRevision,
  Test,
  TestRun,
  TestRunBatch,
  RunsResponse,
  ValidationReport,
  AutoRepairOutcome,
  KnowledgeDocument,
  KnowledgeListResponse,
  KnowledgeResponse,
  KnowledgeCheckSummary,
  KnowledgeMaterializeResult,
  KnowledgeBatchTrialResult,
  KnowledgeVersionSummary,
  KnowledgeVersionDetail,
  KnowledgeVersionDiff
} from '../types';
import { BACKEND_URL } from '../utils/runtimeConfig';

export type TestPayload = {
  name: string;
  url: string;
  steps: Step[];
  testData?: Test['testData'];
  device?: string | null;
  environmentId?: string | null;
  useProjectAuthentication?: boolean;
};

export type LanguagePackSummary = {
  locale: string;
  displayName: string;
  isBuiltIn: boolean;
  hasCustomPack: boolean;
  translated: number;
  total: number;
  stale: number;
  status: 'built-in' | 'installed' | 'needs-review';
};

export type LanguagePackage = {
  format: 'wrighttest-locale';
  version: 1;
  locale: string;
  messages: Record<string, { source: string; translation: string; sourceHash?: string }>;
};

export type LanguageImportPreview = {
  locale: string;
  displayName: string;
  translated: number;
  total: number;
  missing: number;
  stale: number;
  staleKeys: string[];
  unknown: number;
  unknownKeys: string[];
  invalidParameters: string[];
};

export type PersonalApiToken = {
  id: string;
  name: string;
  tokenPrefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
};

export type CreatedPersonalApiToken = PersonalApiToken & { token: string };

export const getPersonalApiTokens = () =>
  api.get<PersonalApiToken[]>('/auth/api-tokens').then((response) => response.data);

export const createPersonalApiToken = (data: { name: string; expiresInDays?: number }) =>
  api.post<CreatedPersonalApiToken>('/auth/api-tokens', data).then((response) => response.data);

export const revokePersonalApiToken = (id: string) =>
  api.delete(`/auth/api-tokens/${encodeURIComponent(id)}`);

export const api = axios.create({
  baseURL: BACKEND_URL
});

export const getLanguageSettings = () =>
  api.get<{ activeLocale: string; packs: LanguagePackSummary[] }>('/instance/locales').then((r) => r.data);

export const getLanguageTemplate = (locale: string) =>
  api.get<LanguagePackage>(`/instance/locales/template/${encodeURIComponent(locale)}`).then((r) => r.data);

export const exportLanguagePack = (locale: string) =>
  api.get<LanguagePackage>(`/instance/locales/${encodeURIComponent(locale)}/export`).then((r) => r.data);

export const validateLanguagePack = (file: LanguagePackage) =>
  api.post<LanguageImportPreview>('/instance/locales/validate', file).then((r) => r.data);

export const applyLanguagePack = (file: LanguagePackage) =>
  api.put<LanguageImportPreview>(`/instance/locales/${encodeURIComponent(file.locale)}/apply`, file).then((r) => r.data);

export const setInstanceLocale = (locale: string) =>
  api.patch<{ activeLocale: string }>('/instance/settings/language', { locale }).then((r) => r.data);

export const deleteLanguagePack = (locale: string) =>
  api.delete<{ ok: boolean; activeLocale: string }>(`/instance/locales/${encodeURIComponent(locale)}`)
    .then((r) => r.data);

export const getProjects = () =>
  api.get<ProjectSummary[]>('/projects').then((r) => r.data);

export const getDashboard = (days: number, projectId?: string) =>
  api
    .get<DashboardResponse>('/dashboard', {
      params: { days, ...(projectId ? { projectId } : {}) }
    })
    .then((r) => r.data);

export const getRuns = (days: number, projectId?: string, limit = 100) =>
  api
    .get<RunsResponse>('/runs', {
      params: { days, limit, ...(projectId ? { projectId } : {}) }
    })
    .then((r) => r.data);

export const getRunHistory = (
  filters: {
    days: number;
    limit: number;
    projectId?: string;
    status?: 'all' | 'passed' | 'failed';
    trigger?: 'all' | 'manual' | 'schedule';
  }
) =>
  api
    .get<RunsResponse>('/runs', {
      params: {
        days: filters.days,
        limit: filters.limit,
        ...(filters.projectId ? { projectId: filters.projectId } : {}),
        ...(filters.status ? { status: filters.status } : {}),
        ...(filters.trigger ? { trigger: filters.trigger } : {})
      }
    })
    .then((r) => r.data);

export const createProject = (name: string) =>
  api.post<Project>('/projects', { name }).then((r) => r.data);

export const deleteProject = (id: string) =>
  api.delete(`/projects/${id}`);

export const updateProject = (
  id: string,
  data: {
    name?: string;
    defaultEnvironmentId?: string | null;
    autoRepairOnFailure?: boolean;
    runRetentionDays?: number | null;
  }
) => api.patch<Project>(`/projects/${id}`, data).then((r) => r.data);

export const getProject = (id: string) =>
  api.get<ProjectWorkspace>(`/projects/${id}`).then((r) => r.data);

export const getProjectMembers = (projectId: string) =>
  api.get<ProjectMember[]>(`/projects/${projectId}/members`).then((r) => r.data);

export const checkUserExists = (email: string) =>
  api.get<{ exists: boolean }>('/users/exists', {
    params: { email }
  }).then((r) => r.data);

export const addProjectMember = (
  projectId: string,
  data: { email: string; password?: string; role: ProjectMember['role'] }
) => api.post<ProjectMember>(`/projects/${projectId}/members`, data).then((r) => r.data);

export const updateProjectMember = (
  projectId: string,
  memberId: string,
  data: { role: ProjectMember['role'] }
) => api.patch<ProjectMember>(`/projects/${projectId}/members/${memberId}`, data).then((r) => r.data);

export const deleteProjectMember = (projectId: string, memberId: string) =>
  api.delete(`/projects/${projectId}/members/${memberId}`);

export const getDevices = () =>
  api.get<{ label: string; value: string }[]>('/devices').then((r) => r.data);

export const getSuites = (projectId: string) =>
  api.get<Suite[]>(`/projects/${projectId}/suites`).then((r) => r.data);

export const createSuite = (
  projectId: string,
  data: { name: string; testIds: string[]; executionMode?: Suite['executionMode']; executionConfig?: Suite['executionConfig'] }
) => api.post<Suite>(`/projects/${projectId}/suites`, data).then((r) => r.data);

export const updateSuite = (
  id: string,
  data: Partial<{ name: string; testIds: string[]; executionMode: Suite['executionMode']; executionConfig: Suite['executionConfig'] }>
) => api.patch<Suite>(`/suites/${id}`, data).then((r) => r.data);

export const deleteSuite = (id: string) =>
  api.delete(`/suites/${id}`);

export const runSuite = (id: string, environmentId?: string) =>
  api.post<{ suiteId: string; suiteRunId: string; queued: number; jobs: { testRunId: string; testId: string }[] }>(
    `/suites/${id}/run`,
    environmentId ? { environmentId } : {}
  ).then((r) => r.data);

export const getSuiteRun = (id: string) => api.get<SuiteRun>(`/suite-runs/${encodeURIComponent(id)}`).then((r) => r.data);
export const cancelSuiteRun = (id: string) => api.post<{ id: string; status: SuiteRun['status'] }>(`/suite-runs/${encodeURIComponent(id)}/cancel`).then((r) => r.data);

export const getSchedules = (projectId: string) =>
  api.get<Schedule[]>(`/projects/${projectId}/schedules`).then((r) => r.data);

export const getScheduleHistory = (scheduleId: string, page = 1, limit = 20) =>
  api.get<ScheduleHistoryResponse>(`/schedules/${scheduleId}/history`, {
    params: { page, limit }
  }).then((r) => r.data);

export const createSchedule = (
  projectId: string,
  data: {
    name: string;
    cron: string;
    suiteId?: string;
    testId?: string;
    environmentId?: string;
    enabled: boolean;
  }
) => api.post<Schedule>(`/projects/${projectId}/schedules`, data).then((r) => r.data);

export const updateSchedule = (
  id: string,
  data: Partial<{
    name: string;
    cron: string;
    suiteId: string | null;
    testId: string | null;
    environmentId: string | null;
    enabled: boolean;
  }>
) => api.patch<Schedule>(`/schedules/${id}`, data).then((r) => r.data);

export const deleteSchedule = (id: string) =>
  api.delete(`/schedules/${id}`);

export const getEnvironments = (projectId: string) =>
  api.get<Environment[]>(`/projects/${projectId}/environments`).then((r) => r.data);

export const createEnvironment = (projectId: string, data: { name: string; variables: Record<string, string> }) =>
  api.post<Environment>(`/projects/${projectId}/environments`, data).then((r) => r.data);

export const updateEnvironment = (
  id: string,
  data: Partial<{ name: string; variables: Record<string, string> }>
) => api.patch<Environment>(`/environments/${id}`, data).then((r) => r.data);

export const deleteEnvironment = (id: string) =>
  api.delete(`/environments/${id}`);

export const getDatabaseConnections = (projectId: string) =>
  api.get<DatabaseConnection[]>(`/projects/${projectId}/connections`).then((r) => r.data);

export type DatabaseConnectionInput = {
  name: string;
  provider: DatabaseProvider;
  host: string;
  port: number;
  database: string;
  username: string;
  password: string;
  ssl: boolean;
  accessMode: DatabaseAccessMode;
};

export const createDatabaseConnection = (projectId: string, data: DatabaseConnectionInput) =>
  api.post<DatabaseConnection>(`/projects/${projectId}/connections`, data).then((r) => r.data);

export const updateDatabaseConnection = (id: string, data: Partial<DatabaseConnectionInput>) =>
  api.patch<DatabaseConnection>(`/connections/${id}`, data).then((r) => r.data);

export const deleteDatabaseConnection = (id: string) => api.delete(`/connections/${id}`);

export const testDatabaseConnection = (id: string) =>
  api.post<{ status: 'CONNECTED' | 'FAILED'; checkedAt: string; error?: string }>(`/connections/${id}/test`).then((r) => r.data);

export type ProjectVariable = {
  id: string; projectId: string; name: string;
  type: 'string' | 'number' | 'boolean' | 'json' | 'null';
  value?: unknown; secret: boolean; configured: boolean; description: string;
  createdAt: string; updatedAt: string;
};
export type ProjectVariableInput = Pick<ProjectVariable, 'name' | 'type' | 'secret' | 'description'> & { value?: unknown };
export const getProjectVariables = (projectId: string) => api.get<ProjectVariable[]>(`/projects/${projectId}/variables`).then((r) => r.data);
export const createProjectVariable = (projectId: string, data: ProjectVariableInput) => api.post<ProjectVariable>(`/projects/${projectId}/variables`, data).then((r) => r.data);
export const updateProjectVariable = (id: string, data: Partial<ProjectVariableInput>) => api.patch<ProjectVariable>(`/variables/${id}`, data).then((r) => r.data);
export const deleteProjectVariable = (id: string) => api.delete(`/variables/${id}`);

export const getProjectAuthProfiles = (projectId: string) =>
  api.get<ProjectAuthProfile[]>(`/projects/${projectId}/authentication`).then((r) => r.data);

export const configureProjectAuthProfile = (
  projectId: string,
  environmentId: string,
  data: { authCheckId: string; enabled: boolean }
) => api.put<ProjectAuthProfile>(`/projects/${projectId}/authentication/${environmentId}`, data).then((r) => r.data);

export const refreshProjectAuthentication = (projectId: string, environmentId: string) =>
  api.post<{ authStateId: string; testRunId: string; jobId?: string; status: 'REFRESHING' }>(
    `/projects/${projectId}/authentication/${environmentId}/refresh`
  ).then((r) => r.data);

export const deleteProjectAuthProfile = (projectId: string, environmentId: string) =>
  api.delete(`/projects/${projectId}/authentication/${environmentId}`);

export const getChannels = (projectId: string) =>
  api.get<NotificationChannel[]>(`/projects/${projectId}/channels`).then((r) => r.data);

export const createChannel = (
  projectId: string,
  data: {
    type: NotificationChannelType;
    name: string;
    config: Record<string, string>;
    onFailed: boolean;
    onRecovered?: boolean;
    onPassed: boolean;
    enabled?: boolean;
  }
) => api.post<NotificationChannel>(`/projects/${projectId}/channels`, data).then((r) => r.data);

export const updateChannel = (
  id: string,
  data: Partial<{
    name: string;
    config: Record<string, string>;
    onFailed: boolean;
    onRecovered: boolean;
    onPassed: boolean;
    enabled: boolean;
  }>
) => api.patch<NotificationChannel>(`/channels/${id}`, data).then((r) => r.data);

export const deleteChannel = (id: string) =>
  api.delete(`/channels/${id}`);

export const testChannel = (id: string) =>
  api.post<{ ok: boolean }>(`/channels/${id}/test`).then((r) => r.data);

export const testChannelDraft = (
  projectId: string,
  data: {
    type: NotificationChannelType;
    name: string;
    config: Record<string, string>;
  }
) => api.post<{ ok: boolean }>(`/projects/${projectId}/channels/test`, data).then((r) => r.data);

export const createTest = (
  projectId: string,
  data: TestPayload
) => api.post<Test>(`/projects/${projectId}/tests`, data).then((r) => r.data);

export const updateTest = (id: string, data: Partial<TestPayload>) =>
  api.patch<Test>(`/tests/${id}`, data).then((r) => r.data);

export const getTest = (id: string) =>
  api.get<Test>(`/tests/${id}`).then((r) => r.data);

export const deleteTest = (id: string) =>
  api.delete(`/tests/${id}`);

export type SpecImportSkipReason = 'pom_method' | 'pom_class' | 'multiline_continuation' | 'control_flow' | 'unsupported_api';

export type SpecImportSkip = {
  line: number;
  code: string;
  reason: SpecImportSkipReason;
};

export const importTestSpec = (projectId: string, code: string, name?: string) =>
  api
    .post<{ test: Test; parsedSteps: number; skipped: SpecImportSkip[] }>(`/projects/${projectId}/import`, { code, name })
    .then((r) => r.data);

export const runTest = (testId: string, dataCaseIndex?: number) =>
  api
    .post<{ testRunId: string; jobId?: string; status: string }>(
      `/tests/${testId}/run`,
      dataCaseIndex === undefined ? {} : { dataCaseIndex }
    )
    .then((r) => r.data);

export const runTestWithEnvironment = (testId: string, environmentId?: string, dataCaseIndex?: number) =>
  api
    .post<{ testRunId: string; jobId?: string; status: string }>(`/tests/${testId}/run`, {
      ...(environmentId ? { environmentId } : {}),
      ...(dataCaseIndex === undefined ? {} : { dataCaseIndex })
    })
    .then((r) => r.data);

export const runAllEnabledTestCases = (testId: string, environmentId?: string) =>
  api
    .post<{
      batchId: string;
      testId: string;
      totalCases: number;
      queued: number;
      runs: Array<{
        id: string;
        testRunId: string;
        jobId?: string;
        dataCaseName: string;
        dataCaseIndex: number;
        batchOrder: number;
      }>;
    }>(`/tests/${testId}/runs/all-cases`, {
      ...(environmentId ? { environmentId } : {})
    })
    .then((r) => r.data);

export const triggerWebhook = (payload: {
  testId?: string;
  projectId?: string;
  environmentId?: string;
}) => api.post<{ queued: number; jobs: { testRunId: string; testId: string }[] }>(
  '/webhooks/trigger',
  payload
).then((r) => r.data);

export const getRun = (runId: string) =>
  api.get<TestRun>(`/runs/${runId}`).then((r) => r.data);

export const getRunBatch = (batchId: string) =>
  api.get<TestRunBatch>(`/run-batches/${batchId}`).then((r) => r.data);

export const getTestRuns = (testId: string) =>
  api.get<TestRun[]>(`/tests/${testId}/runs`).then((r) => r.data);

export const deleteRun = (runId: string) =>
  api.delete<{ deleted: boolean; deletedFiles: number; freedBytes: number }>(`/runs/${runId}`).then((r) => r.data);

export const deleteTestRuns = (testId: string, keep = 20) =>
  api.delete<{ deleted: number; deletedFiles: number; freedBytes: number; kept: number; skipped: number }>(
    `/tests/${testId}/runs`,
    { params: { keep } }
  ).then((r) => r.data);

export type ArtifactUsage = {
  runs: number;
  screenshots: { files: number; bytes: number };
  traces: { files: number; bytes: number };
  validationTraces: { files: number; bytes: number };
  totalBytes: number;
};

export type ArtifactSweepResult = {
  dryRun: boolean;
  cutoff: string | null;
  scannedRuns: number;
  deletedRuns: number;
  deletedFiles: number;
  freedBytes: number;
  errors: string[];
};

export const getProjectArtifactUsage = (projectId: string) =>
  api.get<{ project: ArtifactUsage; retentionDays: number; runRetentionDays: number | null }>(
    `/projects/${projectId}/artifacts/usage`
  ).then((r) => r.data);

export const sweepProjectArtifacts = (
  projectId: string,
  data: { days?: number; dryRun?: boolean; orphansOnly?: boolean } = {}
) => api.post<{
  dryRun: boolean;
  retentionDays: number;
  retentionDisabled: boolean;
  orphans: ArtifactSweepResult;
  expired: ArtifactSweepResult | null;
  usage: ArtifactUsage;
}>(`/projects/${projectId}/artifacts/sweep`, data).then((r) => r.data);

export const validateTestSteps = (
  projectId: string,
  url: string,
  steps: Step[],
  device?: string | null,
  environmentId?: string,
  useProjectAuthentication = true
) =>
  api.post<ValidationReport>('/tests/validate', {
    projectId,
    url,
    steps,
    device: device || undefined,
    environmentId,
    useProjectAuthentication
  }).then((r) => r.data);

export const autoRepairCheck = (testId: string, environmentId?: string | null, maxAttempts?: number) =>
  api.post<AutoRepairOutcome>(`/tests/${testId}/auto-repair`, {
    ...(environmentId ? { environmentId } : {}),
    ...(maxAttempts === undefined ? {} : { maxAttempts })
  }).then((r) => r.data);

export const getTestStepRevisions = (testId: string) =>
  api.get<{ currentRevision: number; revisions: StepRevision[] }>(`/tests/${testId}/revisions`).then((r) => r.data);

export const restoreTestStepRevision = (testId: string, revision: number) =>
  api.post<{ status: 'restored'; restoredFrom: number; revision: number; steps: Step[] }>(
    `/tests/${testId}/revisions/${revision}/restore`
  ).then((r) => r.data);

export const startRecording = (
  url: string,
  projectId: string,
  environmentId?: string,
  device?: string,
  useProjectAuthentication = false
) =>
  api.post<{ sessionId: string; status: string }>('/recordings/start', {
    url,
    projectId,
    environmentId,
    device,
    useProjectAuthentication
  }).then((r) => r.data);

export const stopRecording = (sessionId: string) =>
  api.post<{ steps: Step[] }>(`/recordings/${sessionId}/stop`).then((r) => r.data);

export const listKnowledge = (projectId: string) =>
  api.get<KnowledgeListResponse>(`/projects/${projectId}/knowledge`).then((r) => r.data);

export const getKnowledge = (projectId: string, knowledgeId: string) =>
  api.get<KnowledgeResponse>(`/projects/${projectId}/knowledge/${knowledgeId}`).then((r) => r.data);

export const getSampleKnowledge = (projectId: string) =>
  api.get<KnowledgeResponse>(`/projects/${projectId}/knowledge/sample`).then((r) => r.data);

export const validateKnowledge = (projectId: string, document: KnowledgeDocument) =>
  api.post<KnowledgeResponse>(`/projects/${projectId}/knowledge/validate`, { document }).then((r) => r.data);

export const createKnowledge = (projectId: string, document: KnowledgeDocument) =>
  api.post<KnowledgeResponse>(`/projects/${projectId}/knowledge`, { document }).then((r) => r.data);

export const saveKnowledge = (projectId: string, knowledgeId: string, document: KnowledgeDocument) =>
  api.put<KnowledgeResponse>(`/projects/${projectId}/knowledge/${knowledgeId}`, { document }).then((r) => r.data);

export const resetKnowledge = (projectId: string, knowledgeId: string) =>
  api.post<KnowledgeResponse>(`/projects/${projectId}/knowledge/${knowledgeId}/reset`).then((r) => r.data);

export const deleteKnowledge = (projectId: string, knowledgeId: string) =>
  api.delete<{ deleted: boolean; knowledgeId: string }>(`/projects/${projectId}/knowledge/${knowledgeId}`).then((r) => r.data);

export const listKnowledgeChecks = (projectId: string, knowledgeId: string) =>
  api.get<{ items: KnowledgeCheckSummary[] }>(`/projects/${projectId}/knowledge/${knowledgeId}/checks`).then((r) => r.data);

export const materializeKnowledgeChecks = (
  projectId: string,
  knowledgeId: string,
  data: { pageId?: string; featureIds?: string[]; environmentId?: string; overwrite?: boolean; verify?: boolean }
) =>
  api.post<KnowledgeMaterializeResult>(`/projects/${projectId}/knowledge/${knowledgeId}/materialize`, data).then((r) => r.data);

export const startKnowledgeBatchTrial = (
  projectId: string,
  knowledgeId: string,
  data: { pageId?: string; featureIds?: string[]; environmentId?: string }
) =>
  api.post<KnowledgeBatchTrialResult>(`/projects/${projectId}/knowledge/${knowledgeId}/trial-runs`, data).then((r) => r.data);

export type KnowledgeRecheckStatus = {
  state: 'waiting' | 'active' | 'completed' | 'failed' | 'delayed' | 'unknown';
  completed: number;
  total: number;
  result?: {
    total: number;
    valid: number;
    repaired: number;
    issues: number;
    unverified: number;
    failed: number;
  };
  error?: string;
};

export const startKnowledgeRecheck = (
  projectId: string,
  knowledgeId: string,
  data: { environmentId?: string }
) =>
  api
    .post<{ jobId: string; checkCount: number }>(`/projects/${projectId}/knowledge/${knowledgeId}/recheck`, data)
    .then((r) => r.data);

export const getKnowledgeRecheck = (projectId: string, knowledgeId: string, jobId: string) =>
  api
    .get<KnowledgeRecheckStatus>(`/projects/${projectId}/knowledge/${knowledgeId}/recheck/${jobId}`)
    .then((r) => r.data);

export const listKnowledgeVersions = (projectId: string, knowledgeId: string) =>
  api
    .get<{ items: KnowledgeVersionSummary[]; retention: number }>(
      `/projects/${projectId}/knowledge/${knowledgeId}/versions`
    )
    .then((r) => r.data);

export const getKnowledgeVersion = (projectId: string, knowledgeId: string, versionId: string) =>
  api
    .get<KnowledgeVersionDetail>(`/projects/${projectId}/knowledge/${knowledgeId}/versions/${versionId}`)
    .then((r) => r.data);

export const diffKnowledgeVersion = (
  projectId: string,
  knowledgeId: string,
  versionId: string,
  against?: string
) =>
  api
    .get<KnowledgeVersionDiff>(`/projects/${projectId}/knowledge/${knowledgeId}/versions/${versionId}/diff`, {
      params: against ? { against } : undefined
    })
    .then((r) => r.data);

export const restoreKnowledgeVersion = (projectId: string, knowledgeId: string, versionId: string) =>
  api
    .post<KnowledgeResponse>(`/projects/${projectId}/knowledge/${knowledgeId}/versions/${versionId}/restore`)
    .then((r) => r.data);

export const startKnowledgeTrialRun = (
  projectId: string,
  data: { knowledgeId?: string; pageId: string; featureId: string; environmentId?: string }
) =>
  api.post<{ testRunId: string; testId: string; status: string }>(
    `/projects/${projectId}/knowledge/trial-run`,
    data
  ).then((r) => r.data);
