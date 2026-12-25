import { Prisma } from '@prisma/client';
import prisma from '../prisma';
import { enqueueTestRun } from '../queue/batch-sequencer';
import { resolveProjectDefaultEnvironmentId } from '../utils/run-environment';
import type { Step } from '../types/step';
import { planAutoRepair } from './auto-repair-plan';
import { resolveAuthStateForExecution } from './auth-state';
import type { AuthStorageState } from './auth-state-storage';
import { applyRepairFixes, classifyValidationReport } from './knowledge-verification';
import { areStepsEqual, recordStepRevision, saveTestSteps } from './step-revision';
import { resolveValidationVariables, type ValidationVariables } from './validation-variables';
import { runValidationInSubprocess } from './validation-runner';
import type { StepValidationResult, ValidationReport } from './validator';
import sampleDocument from '../data/knowledge.sample.json';

export type KnowledgeSource = {
  kind: 'built-in-sample' | 'project' | 'preview';
  file: string;
};

export type KnowledgeIssue = {
  code: string;
  stepIndex?: number;
  detail?: string;
};

export type KnowledgeStep = {
  action?: string;
  selector?: string;
  value?: string;
  expected?: string;
  sql?: string;
  saveAs?: string;
  http?: {
    method?: string;
    url?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
};

export type KnowledgeFeature = {
  id: string;
  name: string;
  description?: string;
  aliases?: string[];
  template?: {
    url?: string;
    requiresAuth?: boolean;
    steps?: KnowledgeStep[];
  };
};

export type KnowledgePage = {
  id: string;
  name: string;
  description?: string;
  url?: string;
  requiresAuth?: boolean;
  aliases?: string[];
  features?: KnowledgeFeature[];
};

export type KnowledgeDocument = {
  name: string;
  version?: string;
  description?: string;
  defaultProjectName?: string;
  defaultEnvironmentName?: string;
  globalAssertionRules?: string[];
  pages?: KnowledgePage[];
};

export type KnowledgeValidation = {
  valid: boolean;
  issues: KnowledgeIssue[];
};

export type SerializedKnowledgeFeature = {
  id: string;
  name: string;
  description: string;
  aliases: string[];
  requiresAuth?: boolean;
  template: {
    url?: string;
    requiresAuth?: boolean;
    steps: KnowledgeStep[];
  };
  validation: KnowledgeValidation;
};

export type SerializedKnowledgePage = {
  id: string;
  name: string;
  description: string;
  url: string;
  requiresAuth: boolean;
  aliases: string[];
  features: SerializedKnowledgeFeature[];
  validation: KnowledgeValidation;
};

export type KnowledgeListItem = {
  id: string;
  name: string;
  version: string;
  description: string;
  pages: number;
  features: number;
  issueCount: number;
  createdAt: string;
  updatedAt: string;
};

export type KnowledgeListResponse = {
  items: KnowledgeListItem[];
};

export type KnowledgeResponse = {
  id: string | null;
  source: KnowledgeSource;
  document: KnowledgeDocument;
  knowledge: {
    name: string;
    version: string;
    description: string;
    defaultProjectName: string;
    defaultEnvironmentName: string;
    globalAssertionRules: string[];
    pages: SerializedKnowledgePage[];
  };
  summary: {
    pages: number;
    features: number;
    validPages: number;
    validFeatures: number;
    invalidFeatures: number;
    issueCount: number;
  };
};

export class KnowledgeDocumentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KnowledgeDocumentError';
  }
}

export class KnowledgeFeatureNotFoundError extends Error {
  constructor(message = 'Knowledge feature not found') {
    super(message);
    this.name = 'KnowledgeFeatureNotFoundError';
  }
}

export class KnowledgeNotFoundError extends Error {
  constructor(message = 'Knowledge base not found') {
    super(message);
    this.name = 'KnowledgeNotFoundError';
  }
}

export class KnowledgeConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KnowledgeConflictError';
  }
}

export class KnowledgeFeatureInvalidError extends Error {
  issues: KnowledgeIssue[];

  constructor(issues: KnowledgeIssue[]) {
    super('Knowledge feature template has validation issues');
    this.name = 'KnowledgeFeatureInvalidError';
    this.issues = issues;
  }
}

export type KnowledgeTrialRunInput = {
  knowledgeId?: unknown;
  pageId?: unknown;
  featureId?: unknown;
  environmentId?: unknown;
};

export type KnowledgeTrialRunResult = {
  testRunId: string;
  testId: string;
  status: string;
};

export type KnowledgeCheckRef = {
  knowledgeId: string;
  knowledgeName: string;
  knowledgeVersion: string;
  pageId: string;
  featureId: string;
  featureName: string;
};

export type KnowledgeMaterializeInput = {
  pageId?: unknown;
  featureIds?: unknown;
  environmentId?: unknown;
  overwrite?: unknown;
  verify?: unknown;
};

export type KnowledgeVerificationIssue = {
  index: number;
  status: StepValidationResult['status'];
  selector?: string;
  suggestion?: string;
  error?: string;
};

export type KnowledgeCheckVerification = {
  status: 'valid' | 'repaired' | 'issues' | 'unverified' | 'failed';
  valid: boolean;
  repairedSteps?: number[];
  issues?: KnowledgeVerificationIssue[];
  detail?: string;
};

export type MaterializeKnowledgeVerificationSummary = {
  valid: number;
  repaired: number;
  issues: number;
  unverified: number;
  failed: number;
};

export type MaterializedKnowledgeCheck = {
  pageId: string;
  pageName: string;
  featureId: string;
  featureName: string;
  testId: string | null;
  status: 'created' | 'updated' | 'skipped';
  issues?: KnowledgeIssue[];
  verification?: KnowledgeCheckVerification;
};

export type MaterializeKnowledgeResult = {
  items: MaterializedKnowledgeCheck[];
  summary: { created: number; updated: number; skipped: number };
  verification?: MaterializeKnowledgeVerificationSummary;
};

export type KnowledgeCheckSummary = {
  testId: string;
  name: string;
  url: string;
  environmentId: string | null;
  pageId: string;
  featureId: string;
  featureName: string;
  lastRun: {
    id: string;
    status: string;
    startedAt: string;
    finishedAt: string | null;
    durationMs: number | null;
  } | null;
};

export type KnowledgeBatchTrialItem = {
  pageId: string;
  pageName: string;
  featureId: string;
  featureName: string;
  testId: string | null;
  testRunId: string | null;
  status: 'started' | 'skipped';
  issues?: KnowledgeIssue[];
  detail?: string;
};

export type KnowledgeBatchTrialResult = {
  items: KnowledgeBatchTrialItem[];
  summary: { started: number; skipped: number };
};

export type KnowledgeVersionSummary = {
  id: string;
  name: string;
  version: string;
  pages: number;
  features: number;
  createdBy: string | null;
  createdAt: string;
};

export type KnowledgeVersionDetail = KnowledgeVersionSummary & {
  document: KnowledgeDocument;
};

export type KnowledgeFieldChange = { field: string; from: string; to: string };

export type KnowledgeVersionDiff = {
  from: { id: string | null; label: string; version: string; createdAt: string | null };
  to: { id: string | null; label: string; version: string; createdAt: string | null };
  meta: KnowledgeFieldChange[];
  pages: {
    added: Array<{ id: string; name: string }>;
    removed: Array<{ id: string; name: string }>;
    changed: Array<{ id: string; name: string; fields: KnowledgeFieldChange[] }>;
  };
  features: {
    added: Array<{ pageId: string; pageName: string; id: string; name: string }>;
    removed: Array<{ pageId: string; pageName: string; id: string; name: string }>;
    changed: Array<{ pageId: string; pageName: string; id: string; name: string; fields: KnowledgeFieldChange[] }>;
  };
  summary: {
    pagesAdded: number;
    pagesRemoved: number;
    pagesChanged: number;
    featuresAdded: number;
    featuresRemoved: number;
    featuresChanged: number;
  };
};

const SAMPLE_FILE = 'knowledge.sample.json';
const MAX_PAGES = 100;
const MAX_FEATURES_PER_PAGE = 100;
const MAX_STEPS_PER_FEATURE = 500;

const SUPPORTED_ACTIONS = new Set([
  'goto',
  'click',
  'hover',
  'doubleClick',
  'check',
  'uncheck',
  'dragTo',
  'fill',
  'press',
  'keyboardPress',
  'selectOption',
  'assertVisible',
  'assertHidden',
  'assertText',
  'assertValue',
  'assertURL',
  'assertTitle',
  'assertChecked',
  'assertCount',
  'waitForSelector',
  'executeSql',
  'assertDatabaseResult',
  'generateData',
  'captureValue',
  'httpRequest'
]);

const SELECTOR_REQUIRED_ACTIONS = new Set([
  'click',
  'hover',
  'doubleClick',
  'check',
  'uncheck',
  'dragTo',
  'fill',
  'press',
  'selectOption',
  'assertVisible',
  'assertHidden',
  'assertText',
  'assertValue',
  'assertChecked',
  'assertCount',
  'waitForSelector'
]);

const VALUE_REQUIRED_ACTIONS = new Set([
  'goto',
  'dragTo',
  'fill',
  'press',
  'keyboardPress',
  'selectOption'
]);

const EXPECTED_REQUIRED_ACTIONS = new Set([
  'assertText',
  'assertValue',
  'assertURL',
  'assertTitle',
  'assertCount'
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readOptionalString(record: Record<string, unknown>, key: string, label: string): string | undefined {
  const value = record[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new KnowledgeDocumentError(`${label} must be a string`);
  return value;
}

function readOptionalBoolean(record: Record<string, unknown>, key: string, label: string): boolean | undefined {
  const value = record[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'boolean') throw new KnowledgeDocumentError(`${label} must be a boolean`);
  return value;
}

function readStringArray(record: Record<string, unknown>, key: string, label: string): string[] | undefined {
  const value = record[key];
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new KnowledgeDocumentError(`${label} must be an array of strings`);
  }
  return value.map((item) => item as string);
}

function cloneJson<T>(value: T, label: string): T {
  try {
    return JSON.parse(JSON.stringify(value)) as T;
  } catch {
    throw new KnowledgeDocumentError(`${label} must be JSON serializable`);
  }
}

function normalizeStep(input: unknown): KnowledgeStep {
  if (!isRecord(input)) throw new KnowledgeDocumentError('Every knowledge step must be an object');
  const step = cloneJson(input, 'Knowledge step');
  if (typeof step.action !== 'string') step.action = '';
  if (step.http !== undefined && step.http !== null && !isRecord(step.http)) {
    throw new KnowledgeDocumentError('Knowledge step http must be an object');
  }
  return step as KnowledgeStep;
}

function normalizeFeature(input: unknown): KnowledgeFeature {
  if (!isRecord(input)) throw new KnowledgeDocumentError('Every knowledge feature must be an object');
  const templateInput = input.template;
  if (templateInput !== undefined && templateInput !== null && !isRecord(templateInput)) {
    throw new KnowledgeDocumentError('Knowledge feature template must be an object');
  }
  const stepsInput = isRecord(templateInput) ? templateInput.steps : undefined;
  if (stepsInput !== undefined && stepsInput !== null && !Array.isArray(stepsInput)) {
    throw new KnowledgeDocumentError('Knowledge feature steps must be an array');
  }
  if (Array.isArray(stepsInput) && stepsInput.length > MAX_STEPS_PER_FEATURE) {
    throw new KnowledgeDocumentError(`Knowledge feature cannot contain more than ${MAX_STEPS_PER_FEATURE} steps`);
  }
  const url = isRecord(templateInput) ? readOptionalString(templateInput, 'url', 'Feature template url') : undefined;
  const requiresAuth = isRecord(templateInput)
    ? readOptionalBoolean(templateInput, 'requiresAuth', 'Feature template requiresAuth')
    : undefined;

  return {
    id: readOptionalString(input, 'id', 'Feature id') ?? '',
    name: readOptionalString(input, 'name', 'Feature name') ?? '',
    description: readOptionalString(input, 'description', 'Feature description') ?? '',
    aliases: readStringArray(input, 'aliases', 'Feature aliases') ?? [],
    ...(templateInput
      ? {
          template: {
            ...(url !== undefined ? { url } : {}),
            ...(requiresAuth !== undefined ? { requiresAuth } : {}),
            steps: (Array.isArray(stepsInput) ? stepsInput : []).map(normalizeStep)
          }
        }
      : {})
  };
}

function normalizePage(input: unknown): KnowledgePage {
  if (!isRecord(input)) throw new KnowledgeDocumentError('Every knowledge page must be an object');
  const featuresInput = input.features;
  if (featuresInput !== undefined && featuresInput !== null && !Array.isArray(featuresInput)) {
    throw new KnowledgeDocumentError('Knowledge page features must be an array');
  }
  if (Array.isArray(featuresInput) && featuresInput.length > MAX_FEATURES_PER_PAGE) {
    throw new KnowledgeDocumentError(`Knowledge page cannot contain more than ${MAX_FEATURES_PER_PAGE} features`);
  }
  return {
    id: readOptionalString(input, 'id', 'Page id') ?? '',
    name: readOptionalString(input, 'name', 'Page name') ?? '',
    description: readOptionalString(input, 'description', 'Page description') ?? '',
    url: readOptionalString(input, 'url', 'Page url') ?? '',
    requiresAuth: readOptionalBoolean(input, 'requiresAuth', 'Page requiresAuth') ?? false,
    aliases: readStringArray(input, 'aliases', 'Page aliases') ?? [],
    features: (Array.isArray(featuresInput) ? featuresInput : []).map(normalizeFeature)
  };
}

export function normalizeKnowledgeDocument(input: unknown): KnowledgeDocument {
  if (!isRecord(input)) throw new KnowledgeDocumentError('Knowledge document must be an object');
  const pagesInput = input.pages;
  if (pagesInput !== undefined && pagesInput !== null && !Array.isArray(pagesInput)) {
    throw new KnowledgeDocumentError('Knowledge document pages must be an array');
  }
  if (Array.isArray(pagesInput) && pagesInput.length > MAX_PAGES) {
    throw new KnowledgeDocumentError(`Knowledge document cannot contain more than ${MAX_PAGES} pages`);
  }
  return {
    name: readOptionalString(input, 'name', 'Knowledge name') ?? '',
    version: readOptionalString(input, 'version', 'Knowledge version') ?? '',
    description: readOptionalString(input, 'description', 'Knowledge description') ?? '',
    defaultProjectName: readOptionalString(input, 'defaultProjectName', 'defaultProjectName') ?? '',
    defaultEnvironmentName: readOptionalString(input, 'defaultEnvironmentName', 'defaultEnvironmentName') ?? '',
    globalAssertionRules: (readStringArray(input, 'globalAssertionRules', 'globalAssertionRules') ?? [])
      .map((rule) => rule.trim())
      .filter(Boolean),
    pages: (Array.isArray(pagesInput) ? pagesInput : []).map(normalizePage)
  };
}

function filled(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function hasHardcodedOrigin(value: unknown): boolean {
  if (!filled(value)) return false;
  const text = String(value).trim();
  return /^https?:\/\//i.test(text) && !text.includes('{{BASE_URL}}');
}

function validateStep(step: KnowledgeStep, index: number): KnowledgeIssue[] {
  const issues: KnowledgeIssue[] = [];
  const action = typeof step.action === 'string' ? step.action : '';
  if (!SUPPORTED_ACTIONS.has(action)) {
    issues.push({ code: 'unsupported_action', stepIndex: index, detail: action || '—' });
    return issues;
  }
  if (SELECTOR_REQUIRED_ACTIONS.has(action) && !filled(step.selector)) {
    issues.push({ code: 'missing_selector', stepIndex: index });
  }
  if (action === 'captureValue' && step.captureSource !== 'url' && !filled(step.selector)) {
    issues.push({ code: 'missing_selector', stepIndex: index });
  }
  if (VALUE_REQUIRED_ACTIONS.has(action) && !filled(step.value)) {
    issues.push({ code: 'missing_value', stepIndex: index });
  }
  if (EXPECTED_REQUIRED_ACTIONS.has(action) && !filled(step.expected)) {
    issues.push({ code: 'missing_expected', stepIndex: index });
  }
  if ((action === 'executeSql' || action === 'assertDatabaseResult') && !filled(step.sql)) {
    issues.push({ code: 'missing_sql', stepIndex: index });
  }
  if (action === 'httpRequest' && (!step.http || !filled(step.http.method) || !filled(step.http.url))) {
    issues.push({ code: 'missing_http', stepIndex: index });
  }
  if ((action === 'generateData' || action === 'captureValue') && !filled(step.saveAs)) {
    issues.push({ code: 'missing_save_as', stepIndex: index });
  }
  if (action === 'goto' && hasHardcodedOrigin(step.value)) {
    issues.push({ code: 'hardcoded_origin', stepIndex: index });
  }
  return issues;
}

function validateFeature(feature: KnowledgeFeature): KnowledgeIssue[] {
  const issues: KnowledgeIssue[] = [];
  const steps = Array.isArray(feature.template?.steps) ? feature.template.steps : [];
  if (steps.length === 0) issues.push({ code: 'missing_steps' });
  if (hasHardcodedOrigin(feature.template?.url)) issues.push({ code: 'hardcoded_origin' });
  steps.forEach((step, index) => {
    issues.push(...validateStep(step, index));
  });
  return issues;
}

function countIds(values: Array<string | undefined>) {
  const counts = new Map<string, number>();
  values.forEach((value) => {
    if (typeof value !== 'string' || value.length === 0) return;
    counts.set(value, (counts.get(value) ?? 0) + 1);
  });
  return counts;
}

export function buildKnowledgeResponse(
  document: KnowledgeDocument,
  source: KnowledgeSource,
  id: string | null = null
): KnowledgeResponse {
  const pages = Array.isArray(document.pages) ? document.pages : [];
  const pageIdCounts = countIds(pages.map((page) => page.id));
  const featureIdCounts = countIds(pages.flatMap((page) => (page.features ?? []).map((feature) => feature.id)));

  let featureTotal = 0;
  let validFeatureTotal = 0;
  let validPageTotal = 0;
  let issueTotal = 0;

  const serializedPages: SerializedKnowledgePage[] = pages.map((page) => {
    const pageIssues: KnowledgeIssue[] = [];
    if (!filled(page.url)) pageIssues.push({ code: 'missing_url' });
    else if (hasHardcodedOrigin(page.url)) pageIssues.push({ code: 'hardcoded_origin' });
    if ((pageIdCounts.get(page.id) ?? 0) > 1) pageIssues.push({ code: 'duplicate_id', detail: page.id });

    const features: SerializedKnowledgeFeature[] = (page.features ?? []).map((feature) => {
      const duplicateIssues: KnowledgeIssue[] = (featureIdCounts.get(feature.id) ?? 0) > 1
        ? [{ code: 'duplicate_id', detail: feature.id }]
        : [];
      const issues = [...duplicateIssues, ...validateFeature(feature)];
      const valid = issues.length === 0;
      featureTotal += 1;
      if (valid) validFeatureTotal += 1;
      issueTotal += issues.length;
      return {
        id: feature.id,
        name: feature.name,
        description: feature.description ?? '',
        aliases: Array.isArray(feature.aliases) ? feature.aliases : [],
        ...(typeof feature.template?.requiresAuth === 'boolean' ? { requiresAuth: feature.template.requiresAuth } : {}),
        template: {
          ...(feature.template?.url ? { url: feature.template.url } : {}),
          ...(typeof feature.template?.requiresAuth === 'boolean' ? { requiresAuth: feature.template.requiresAuth } : {}),
          steps: Array.isArray(feature.template?.steps) ? feature.template.steps : []
        },
        validation: { valid, issues }
      };
    });

    const valid = pageIssues.length === 0 && features.every((feature) => feature.validation.valid);
    if (valid) validPageTotal += 1;
    issueTotal += pageIssues.length;

    return {
      id: page.id,
      name: page.name,
      description: page.description ?? '',
      url: page.url ?? '',
      requiresAuth: Boolean(page.requiresAuth),
      aliases: Array.isArray(page.aliases) ? page.aliases : [],
      features,
      validation: { valid, issues: pageIssues }
    };
  });

  return {
    id,
    source,
    document,
    knowledge: {
      name: document.name,
      version: document.version || '1.0.0',
      description: document.description ?? '',
      defaultProjectName: document.defaultProjectName ?? '',
      defaultEnvironmentName: document.defaultEnvironmentName ?? '',
      globalAssertionRules: Array.isArray(document.globalAssertionRules) ? document.globalAssertionRules : [],
      pages: serializedPages
    },
    summary: {
      pages: serializedPages.length,
      features: featureTotal,
      validPages: validPageTotal,
      validFeatures: validFeatureTotal,
      invalidFeatures: featureTotal - validFeatureTotal,
      issueCount: issueTotal
    }
  };
}

let normalizedSample: KnowledgeDocument | null = null;

function sampleKnowledgeDocument(): KnowledgeDocument {
  if (!normalizedSample) {
    normalizedSample = normalizeKnowledgeDocument(sampleDocument);
  }
  return normalizedSample;
}

function sampleResponse(): KnowledgeResponse {
  return buildKnowledgeResponse(sampleKnowledgeDocument(), { kind: 'built-in-sample', file: SAMPLE_FILE });
}

export function getSampleKnowledge(): KnowledgeResponse {
  return sampleResponse();
}

function storedKnowledgeDocument(record: { name: string; document: Prisma.JsonValue }): KnowledgeDocument {
  const document = normalizeKnowledgeDocument(record.document);
  return { ...document, name: record.name || document.name };
}

function requireKnowledgeName(document: KnowledgeDocument): string {
  const name = document.name.trim();
  if (!name) throw new KnowledgeDocumentError('Knowledge name is required');
  return name;
}

async function uniqueKnowledgeName(projectId: string, baseName: string): Promise<string> {
  const existing = await prisma.projectKnowledge.findMany({ where: { projectId }, select: { name: true } });
  const taken = new Set(existing.map((item) => item.name));
  if (!taken.has(baseName)) return baseName;
  let index = 2;
  while (taken.has(`${baseName} (${index})`)) index += 1;
  return `${baseName} (${index})`;
}

export async function listKnowledge(projectId: string): Promise<KnowledgeListResponse> {
  const records = await prisma.projectKnowledge.findMany({
    where: { projectId },
    orderBy: { createdAt: 'asc' }
  });
  const items = records.map((record): KnowledgeListItem => {
    const document = storedKnowledgeDocument(record);
    const response = buildKnowledgeResponse(document, { kind: 'project', file: 'database' }, record.id);
    return {
      id: record.id,
      name: record.name,
      version: response.knowledge.version,
      description: response.knowledge.description,
      pages: response.summary.pages,
      features: response.summary.features,
      issueCount: response.summary.issueCount,
      createdAt: record.createdAt.toISOString(),
      updatedAt: record.updatedAt.toISOString()
    };
  });
  return { items };
}

export async function getKnowledge(projectId: string, knowledgeId?: string): Promise<KnowledgeResponse> {
  const stored = knowledgeId
    ? await prisma.projectKnowledge.findFirst({ where: { id: knowledgeId, projectId } })
    : await prisma.projectKnowledge.findFirst({ where: { projectId }, orderBy: { createdAt: 'asc' } });
  if (knowledgeId && !stored) throw new KnowledgeNotFoundError();
  if (!stored) return sampleResponse();
  const document = storedKnowledgeDocument(stored);
  return buildKnowledgeResponse(document, { kind: 'project', file: 'database' }, stored.id);
}

export function previewKnowledge(input: unknown): KnowledgeResponse {
  const document = normalizeKnowledgeDocument(input);
  return buildKnowledgeResponse(document, { kind: 'preview', file: '' });
}

export async function createKnowledge(projectId: string, input: unknown, createdBy?: string): Promise<KnowledgeResponse> {
  const normalized = normalizeKnowledgeDocument(input);
  const requestedName = requireKnowledgeName(normalized);
  const name = await uniqueKnowledgeName(projectId, requestedName);
  const document: KnowledgeDocument = { ...normalized, name };
  try {
    const record = await prisma.projectKnowledge.create({
      data: { projectId, name, document: document as unknown as Prisma.InputJsonValue }
    });
    await recordKnowledgeVersion(record.id, projectId, name, document, createdBy);
    return buildKnowledgeResponse(document, { kind: 'project', file: 'database' }, record.id);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new KnowledgeConflictError(`A knowledge base named "${name}" already exists`);
    }
    throw error;
  }
}

export async function saveKnowledge(
  projectId: string,
  knowledgeId: string,
  input: unknown,
  createdBy?: string
): Promise<KnowledgeResponse> {
  const existing = await prisma.projectKnowledge.findFirst({
    where: { id: knowledgeId, projectId },
    select: { id: true }
  });
  if (!existing) throw new KnowledgeNotFoundError();
  const normalized = normalizeKnowledgeDocument(input);
  const name = requireKnowledgeName(normalized);
  const conflict = await prisma.projectKnowledge.findFirst({
    where: { projectId, name, id: { not: knowledgeId } },
    select: { id: true }
  });
  if (conflict) throw new KnowledgeConflictError(`A knowledge base named "${name}" already exists`);
  const document: KnowledgeDocument = { ...normalized, name };
  try {
    await prisma.projectKnowledge.update({
      where: { id: knowledgeId },
      data: { name, document: document as unknown as Prisma.InputJsonValue }
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new KnowledgeConflictError(`A knowledge base named "${name}" already exists`);
    }
    throw error;
  }
  await recordKnowledgeVersion(knowledgeId, projectId, name, document, createdBy);
  return buildKnowledgeResponse(document, { kind: 'project', file: 'database' }, knowledgeId);
}

export async function resetKnowledge(
  projectId: string,
  knowledgeId: string,
  createdBy?: string
): Promise<KnowledgeResponse> {
  const existing = await prisma.projectKnowledge.findFirst({
    where: { id: knowledgeId, projectId },
    select: { id: true, name: true }
  });
  if (!existing) throw new KnowledgeNotFoundError();
  const document: KnowledgeDocument = { ...normalizeKnowledgeDocument(sampleDocument), name: existing.name };
  await prisma.projectKnowledge.update({
    where: { id: knowledgeId },
    data: { name: existing.name, document: document as unknown as Prisma.InputJsonValue }
  });
  await recordKnowledgeVersion(knowledgeId, projectId, existing.name, document, createdBy);
  return buildKnowledgeResponse(document, { kind: 'project', file: 'database' }, knowledgeId);
}

export async function deleteKnowledge(projectId: string, knowledgeId: string): Promise<{ deleted: boolean; knowledgeId: string }> {
  const result = await prisma.projectKnowledge.deleteMany({ where: { id: knowledgeId, projectId } });
  if (result.count === 0) throw new KnowledgeNotFoundError();
  return { deleted: true, knowledgeId };
}

const TRIAL_RETENTION_MS = 24 * 60 * 60 * 1000;

export async function startKnowledgeTrialRun(
  projectId: string,
  input: KnowledgeTrialRunInput
): Promise<KnowledgeTrialRunResult> {
  const pageId = typeof input.pageId === 'string' ? input.pageId.trim() : '';
  const featureId = typeof input.featureId === 'string' ? input.featureId.trim() : '';
  if (!pageId || !featureId) {
    throw new KnowledgeDocumentError('pageId and featureId are required');
  }

  const knowledgeId = typeof input.knowledgeId === 'string' && input.knowledgeId.trim()
    ? input.knowledgeId.trim()
    : undefined;
  const response = await getKnowledge(projectId, knowledgeId);
  const page = response.knowledge.pages.find((item) => item.id === pageId);
  const feature = page?.features.find((item) => item.id === featureId);
  if (!page || !feature) {
    throw new KnowledgeFeatureNotFoundError();
  }
  if (feature.validation.issues.length > 0) {
    throw new KnowledgeFeatureInvalidError(feature.validation.issues);
  }
  const steps = feature.template.steps;
  if (steps.length === 0) {
    throw new KnowledgeFeatureInvalidError([{ code: 'missing_steps' }]);
  }

  const environmentId = await resolveKnowledgeEnvironmentId(projectId, input.environmentId);

  return createTrialRun(projectId, page, feature, environmentId);
}

async function createTrialRun(
  projectId: string,
  page: SerializedKnowledgePage,
  feature: SerializedKnowledgeFeature,
  environmentId: string | null
): Promise<KnowledgeTrialRunResult> {
  const steps = feature.template.steps;
  const firstGoto = steps.find((step) => step.action === 'goto' && filled(step.value));
  const url =
    (filled(feature.template.url) ? String(feature.template.url).trim() : '') ||
    (filled(page.url) ? page.url.trim() : '') ||
    (firstGoto && filled(firstGoto.value) ? String(firstGoto.value).trim() : '') ||
    '{{BASE_URL}}';
  const requiresAuth =
    typeof feature.template.requiresAuth === 'boolean' ? feature.template.requiresAuth : page.requiresAuth;

  await prisma.test.deleteMany({
    where: { projectId, isTrial: true, createdAt: { lt: new Date(Date.now() - TRIAL_RETENTION_MS) } }
  });

  const test = await prisma.test.create({
    data: {
      name: `知识库试跑 · ${page.name || page.id} / ${feature.name || feature.id}`,
      url,
      steps: steps as unknown as Prisma.InputJsonValue,
      useProjectAuthentication: Boolean(requiresAuth),
      environmentId,
      isTrial: true,
      projectId
    }
  });

  const run = await prisma.testRun.create({
    data: { testId: test.id, status: 'PENDING', environmentId }
  });

  try {
    await enqueueTestRun({ id: run.id, testId: test.id, environmentId });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not enqueue trial run';
    await prisma.testRun.updateMany({
      where: { id: run.id, status: 'PENDING' },
      data: {
        status: 'FAILED',
        error: `Failed to enqueue trial run: ${message}`.slice(0, 4000),
        durationMs: 0,
        finishedAt: new Date()
      }
    });
    throw error;
  }

  return { testRunId: run.id, testId: test.id, status: run.status };
}

function normalizeEnvironmentId(input: unknown): string | null {
  return typeof input === 'string' && input.trim() ? input.trim() : null;
}

async function assertProjectEnvironment(projectId: string, environmentId: string | null) {
  if (!environmentId) return;
  const environment = await prisma.environment.findUnique({
    where: { id: environmentId },
    select: { projectId: true }
  });
  if (!environment || environment.projectId !== projectId) {
    throw new KnowledgeFeatureNotFoundError('Environment not found');
  }
}

async function resolveKnowledgeEnvironmentId(projectId: string, input: unknown): Promise<string | null> {
  const requested = normalizeEnvironmentId(input);
  await assertProjectEnvironment(projectId, requested);
  return requested ?? resolveProjectDefaultEnvironmentId(projectId);
}

async function requireKnowledgeRecord(projectId: string, knowledgeId: string) {
  const record = await prisma.projectKnowledge.findFirst({
    where: { id: knowledgeId, projectId },
    select: { id: true, name: true, document: true }
  });
  if (!record) throw new KnowledgeNotFoundError();
  return record;
}

function knowledgeResponseFromRecord(record: { id: string; name: string; document: Prisma.JsonValue }) {
  const document = storedKnowledgeDocument(record);
  return buildKnowledgeResponse(document, { kind: 'project', file: 'database' }, record.id);
}

function resolveKnowledgeTargets(
  response: KnowledgeResponse,
  pageIdInput: unknown,
  featureIdsInput: unknown
): Array<{ page: SerializedKnowledgePage; feature: SerializedKnowledgeFeature }> {
  const pageId = typeof pageIdInput === 'string' ? pageIdInput.trim() : '';
  const featureIds = new Set(
    Array.isArray(featureIdsInput)
      ? featureIdsInput.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean)
      : []
  );
  const pages = pageId
    ? response.knowledge.pages.filter((page) => page.id === pageId)
    : response.knowledge.pages;
  const targets: Array<{ page: SerializedKnowledgePage; feature: SerializedKnowledgeFeature }> = [];
  pages.forEach((page) => {
    page.features.forEach((feature) => {
      if (featureIds.size === 0 || featureIds.has(feature.id)) targets.push({ page, feature });
    });
  });
  return targets;
}

function featureExecutionUrl(page: SerializedKnowledgePage, feature: SerializedKnowledgeFeature): string {
  const firstGoto = feature.template.steps.find((step) => step.action === 'goto' && filled(step.value));
  return (
    (filled(feature.template.url) ? String(feature.template.url).trim() : '') ||
    (filled(page.url) ? page.url.trim() : '') ||
    (firstGoto && filled(firstGoto.value) ? String(firstGoto.value).trim() : '') ||
    '{{BASE_URL}}'
  );
}

function readKnowledgeRef(value: Prisma.JsonValue): KnowledgeCheckRef | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.knowledgeId !== 'string' || typeof record.pageId !== 'string' || typeof record.featureId !== 'string') {
    return null;
  }
  return {
    knowledgeId: record.knowledgeId,
    knowledgeName: typeof record.knowledgeName === 'string' ? record.knowledgeName : '',
    knowledgeVersion: typeof record.knowledgeVersion === 'string' ? record.knowledgeVersion : '',
    pageId: record.pageId,
    featureId: record.featureId,
    featureName: typeof record.featureName === 'string' ? record.featureName : ''
  };
}

function uniqueCheckName(base: string, taken: Set<string>) {
  if (!taken.has(base)) return base;
  let index = 2;
  while (taken.has(`${base} (${index})`)) index += 1;
  return `${base} (${index})`;
}

const MAX_VERIFICATION_ISSUES = 20;

function summarizeVerificationIssues(results: StepValidationResult[]): KnowledgeVerificationIssue[] {
  return results
    .filter((result) => result.status === 'not_found' || result.status === 'ambiguous' || result.status === 'action_failed')
    .slice(0, MAX_VERIFICATION_ISSUES)
    .map((result) => ({
      index: result.index,
      status: result.status,
      ...(typeof result.selector === 'string' ? { selector: result.selector } : {}),
      ...(typeof result.suggestion === 'string' ? { suggestion: result.suggestion } : {}),
      ...(typeof result.error === 'string' ? { error: result.error.slice(0, 500) } : {})
    }));
}

/**
 * Validates a freshly materialized check and writes back a unique locator suggestion when one exists.
 * Failures are reported per check instead of failing the whole materialization.
 */
export async function verifyMaterializedCheck(input: {
  testId: string;
  url: string;
  steps: Step[];
  variables: ValidationVariables;
  storageState?: AuthStorageState;
}): Promise<KnowledgeCheckVerification> {
  let report: ValidationReport;
  try {
    report = await runValidationInSubprocess(input.url, input.steps, undefined, input.storageState, input.variables);
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'Step validation could not run.';
    return { status: 'failed', valid: false, detail: detail.slice(0, 500) };
  }

  const outcome = classifyValidationReport(report);
  if (outcome === 'valid') return { status: 'valid', valid: true };
  if (outcome === 'unverified') {
    return {
      status: 'unverified',
      valid: false,
      detail: 'Every step was skipped because the run variables could not be resolved.'
    };
  }

  const plan = planAutoRepair(report.results, input.steps);
  if (plan.kind === 'repair') {
    const repaired = applyRepairFixes(input.steps, plan.fixes);
    await saveTestSteps({ testId: input.testId, steps: repaired.steps, source: 'knowledge_verify' });
    // Rewriting a locator is not proof that it works: re-run the repaired steps once so the
    // "repaired" status only claims success when the rewritten check actually validates.
    let confirmation: ValidationReport | null = null;
    try {
      confirmation = await runValidationInSubprocess(
        input.url,
        repaired.steps,
        undefined,
        input.storageState,
        input.variables
      );
    } catch {
      confirmation = null;
    }
    const confirmedValid = confirmation !== null && classifyValidationReport(confirmation) === 'valid';
    const remainingIssues = confirmation
      ? summarizeVerificationIssues(confirmation.results)
      : summarizeVerificationIssues(
          report.results.filter((result) => !repaired.repairedSteps.includes(result.index))
        );
    return {
      status: 'repaired',
      valid: confirmedValid,
      repairedSteps: repaired.repairedSteps,
      ...(confirmedValid ? {} : { issues: remainingIssues })
    };
  }

  return { status: 'issues', valid: false, issues: summarizeVerificationIssues(report.results) };
}

export async function materializeKnowledgeChecks(
  projectId: string,
  knowledgeId: string,
  input: KnowledgeMaterializeInput
): Promise<MaterializeKnowledgeResult> {
  const record = await requireKnowledgeRecord(projectId, knowledgeId);
  const response = knowledgeResponseFromRecord(record);
  const targets = resolveKnowledgeTargets(response, input.pageId, input.featureIds);
  if (targets.length === 0) {
    throw new KnowledgeDocumentError('Select at least one knowledge feature');
  }
  const environmentId = await resolveKnowledgeEnvironmentId(projectId, input.environmentId);
  const overwrite = input.overwrite === true;
  const verify = input.verify === true;

  let verificationVariables: ValidationVariables | null = null;
  const authStateCache = new Map<boolean, { state?: AuthStorageState; error?: string }>();

  const verifyCheck = async (
    testId: string,
    url: string,
    steps: Step[],
    useProjectAuthentication: boolean
  ): Promise<KnowledgeCheckVerification | undefined> => {
    if (!verify) return undefined;
    if (!verificationVariables) {
      try {
        verificationVariables = await resolveValidationVariables(projectId, environmentId);
      } catch (error) {
        const detail = error instanceof Error ? error.message : 'Run variables could not be loaded.';
        return { status: 'failed', valid: false, detail: detail.slice(0, 500) };
      }
    }
    let auth = authStateCache.get(useProjectAuthentication);
    if (!auth) {
      try {
        auth = {
          state: await resolveAuthStateForExecution({ projectId, environmentId, useProjectAuthentication })
        };
      } catch (error) {
        auth = { error: error instanceof Error ? error.message : 'Authentication state could not be loaded.' };
      }
      authStateCache.set(useProjectAuthentication, auth);
    }
    if (auth.error) return { status: 'failed', valid: false, detail: auth.error.slice(0, 500) };
    return verifyMaterializedCheck({
      testId,
      url,
      steps,
      variables: verificationVariables,
      storageState: auth.state
    });
  };

  const existingTests = await prisma.test.findMany({
    where: { projectId, isTrial: false },
    select: { id: true, name: true, knowledgeRef: true, steps: true }
  });
  const byRef = new Map<string, { id: string; name: string; steps: Prisma.JsonValue }>();
  const takenNames = new Set<string>();
  existingTests.forEach((test) => {
    takenNames.add(test.name);
    const ref = readKnowledgeRef(test.knowledgeRef);
    if (ref) byRef.set(`${ref.knowledgeId}/${ref.pageId}/${ref.featureId}`, { id: test.id, name: test.name, steps: test.steps });
  });

  const items: MaterializedKnowledgeCheck[] = [];
  for (const { page, feature } of targets) {
    const base = {
      pageId: page.id,
      pageName: page.name || page.id,
      featureId: feature.id,
      featureName: feature.name || feature.id
    };
    if (feature.validation.issues.length > 0) {
      items.push({ ...base, testId: null, status: 'skipped', issues: feature.validation.issues });
      continue;
    }
    const steps = feature.template.steps;
    const url = featureExecutionUrl(page, feature);
    const requiresAuth =
      typeof feature.template.requiresAuth === 'boolean' ? feature.template.requiresAuth : page.requiresAuth;
    const knowledgeRef: KnowledgeCheckRef = {
      knowledgeId,
      knowledgeName: record.name,
      knowledgeVersion: response.knowledge.version,
      pageId: page.id,
      featureId: feature.id,
      featureName: feature.name || feature.id
    };
    const existing = byRef.get(`${knowledgeId}/${page.id}/${feature.id}`);
    if (existing) {
      if (!overwrite) {
        items.push({ ...base, testId: existing.id, status: 'skipped', issues: [{ code: 'check_exists' }] });
        continue;
      }
      const stepsChanged = !areStepsEqual(existing.steps, steps);
      await prisma.$transaction(async (tx) => {
        await tx.test.update({
          where: { id: existing.id },
          data: {
            url,
            useProjectAuthentication: Boolean(requiresAuth),
            knowledgeRef: knowledgeRef as unknown as Prisma.InputJsonValue,
            ...(environmentId ? { environmentId } : {})
          }
        });
        // Re-materializing an unchanged template must not consume a revision slot.
        if (stepsChanged) {
          await recordStepRevision(tx, {
            testId: existing.id,
            steps: steps as unknown as Step[],
            source: 'knowledge_materialize'
          });
        }
      });
      const verification = await verifyCheck(
        existing.id,
        url,
        steps as unknown as Step[],
        Boolean(requiresAuth)
      );
      items.push({ ...base, testId: existing.id, status: 'updated', ...(verification ? { verification } : {}) });
      continue;
    }
    const name = uniqueCheckName(`${base.pageName} / ${base.featureName}`, takenNames);
    takenNames.add(name);
    const created = await prisma.test.create({
      data: {
        name,
        url,
        steps: steps as unknown as Prisma.InputJsonValue,
        useProjectAuthentication: Boolean(requiresAuth),
        environmentId,
        isTrial: false,
        knowledgeRef: knowledgeRef as unknown as Prisma.InputJsonValue,
        projectId
      }
    });
    byRef.set(`${knowledgeId}/${page.id}/${feature.id}`, { id: created.id, name: created.name, steps: created.steps });
    const verification = await verifyCheck(
      created.id,
      url,
      steps as unknown as Step[],
      Boolean(requiresAuth)
    );
    items.push({ ...base, testId: created.id, status: 'created', ...(verification ? { verification } : {}) });
  }

  return {
    items,
    summary: {
      created: items.filter((item) => item.status === 'created').length,
      updated: items.filter((item) => item.status === 'updated').length,
      skipped: items.filter((item) => item.status === 'skipped').length
    },
    ...(verify
      ? {
          verification: {
            valid: items.filter((item) => item.verification?.status === 'valid').length,
            repaired: items.filter((item) => item.verification?.status === 'repaired').length,
            issues: items.filter((item) => item.verification?.status === 'issues').length,
            unverified: items.filter((item) => item.verification?.status === 'unverified').length,
            failed: items.filter((item) => item.verification?.status === 'failed').length
          }
        }
      : {})
  };
}

export async function listKnowledgeChecks(
  projectId: string,
  knowledgeId: string
): Promise<{ items: KnowledgeCheckSummary[] }> {
  await requireKnowledgeRecord(projectId, knowledgeId);
  const tests = await prisma.test.findMany({
    where: { projectId, isTrial: false },
    select: {
      id: true,
      name: true,
      url: true,
      environmentId: true,
      knowledgeRef: true,
      runs: {
        orderBy: { startedAt: 'desc' },
        take: 1,
        select: { id: true, status: true, startedAt: true, finishedAt: true, durationMs: true }
      }
    },
    orderBy: { createdAt: 'asc' }
  });
  const items: KnowledgeCheckSummary[] = [];
  tests.forEach((test) => {
    const ref = readKnowledgeRef(test.knowledgeRef);
    if (!ref || ref.knowledgeId !== knowledgeId) return;
    const lastRun = test.runs[0];
    items.push({
      testId: test.id,
      name: test.name,
      url: test.url,
      environmentId: test.environmentId,
      pageId: ref.pageId,
      featureId: ref.featureId,
      featureName: ref.featureName,
      lastRun: lastRun
        ? {
            id: lastRun.id,
            status: lastRun.status,
            startedAt: lastRun.startedAt.toISOString(),
            finishedAt: lastRun.finishedAt ? lastRun.finishedAt.toISOString() : null,
            durationMs: lastRun.durationMs ?? null
          }
        : null
    });
  });
  return { items };
}

export async function startKnowledgeBatchTrialRun(
  projectId: string,
  knowledgeId: string,
  input: KnowledgeMaterializeInput
): Promise<KnowledgeBatchTrialResult> {
  const record = await requireKnowledgeRecord(projectId, knowledgeId);
  const response = knowledgeResponseFromRecord(record);
  const targets = resolveKnowledgeTargets(response, input.pageId, input.featureIds);
  if (targets.length === 0) {
    throw new KnowledgeDocumentError('Select at least one knowledge feature');
  }
  const environmentId = await resolveKnowledgeEnvironmentId(projectId, input.environmentId);

  const items: KnowledgeBatchTrialItem[] = [];
  for (const { page, feature } of targets) {
    const base = {
      pageId: page.id,
      pageName: page.name || page.id,
      featureId: feature.id,
      featureName: feature.name || feature.id
    };
    if (feature.validation.issues.length > 0) {
      items.push({ ...base, testId: null, testRunId: null, status: 'skipped', issues: feature.validation.issues });
      continue;
    }
    try {
      const result = await createTrialRun(projectId, page, feature, environmentId);
      items.push({ ...base, testId: result.testId, testRunId: result.testRunId, status: 'started' });
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Could not start the trial run';
      items.push({ ...base, testId: null, testRunId: null, status: 'skipped', detail: detail.slice(0, 500) });
    }
  }

  return {
    items,
    summary: {
      started: items.filter((item) => item.status === 'started').length,
      skipped: items.filter((item) => item.status === 'skipped').length
    }
  };
}

const MAX_KNOWLEDGE_VERSIONS = 30;

async function recordKnowledgeVersion(
  knowledgeId: string,
  projectId: string,
  name: string,
  document: KnowledgeDocument,
  createdBy?: string
): Promise<void> {
  const pages = Array.isArray(document.pages) ? document.pages.length : 0;
  const features = (Array.isArray(document.pages) ? document.pages : [])
    .reduce((total, page) => total + (Array.isArray(page.features) ? page.features.length : 0), 0);
  await prisma.projectKnowledgeVersion.create({
    data: {
      knowledgeId,
      projectId,
      name,
      version: document.version ?? '',
      pages,
      features,
      document: document as unknown as Prisma.InputJsonValue,
      ...(createdBy ? { createdBy } : {})
    }
  });
  const stale = await prisma.projectKnowledgeVersion.findMany({
    where: { knowledgeId },
    orderBy: { createdAt: 'desc' },
    skip: MAX_KNOWLEDGE_VERSIONS,
    select: { id: true }
  });
  if (stale.length > 0) {
    await prisma.projectKnowledgeVersion.deleteMany({ where: { id: { in: stale.map((item) => item.id) } } });
  }
}

export async function listKnowledgeVersions(
  projectId: string,
  knowledgeId: string
): Promise<{ items: KnowledgeVersionSummary[]; retention: number }> {
  await requireKnowledgeRecord(projectId, knowledgeId);
  const versions = await prisma.projectKnowledgeVersion.findMany({
    where: { knowledgeId, projectId },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      name: true,
      version: true,
      pages: true,
      features: true,
      createdBy: true,
      createdAt: true
    }
  });
  return {
    items: versions.map((item) => ({
      id: item.id,
      name: item.name,
      version: item.version,
      pages: item.pages,
      features: item.features,
      createdBy: item.createdBy,
      createdAt: item.createdAt.toISOString()
    })),
    retention: MAX_KNOWLEDGE_VERSIONS
  };
}

async function requireKnowledgeVersion(projectId: string, knowledgeId: string, versionId: string) {
  const version = await prisma.projectKnowledgeVersion.findFirst({
    where: { id: versionId, knowledgeId, projectId }
  });
  if (!version) throw new KnowledgeNotFoundError('Knowledge version not found');
  return version;
}

export async function getKnowledgeVersion(
  projectId: string,
  knowledgeId: string,
  versionId: string
): Promise<KnowledgeVersionDetail> {
  const version = await requireKnowledgeVersion(projectId, knowledgeId, versionId);
  return {
    id: version.id,
    name: version.name,
    version: version.version,
    pages: version.pages,
    features: version.features,
    createdBy: version.createdBy,
    createdAt: version.createdAt.toISOString(),
    document: normalizeKnowledgeDocument(version.document)
  };
}

function compareText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === undefined || value === null) return '';
  return JSON.stringify(value);
}

function diffFields(
  from: Record<string, unknown>,
  to: Record<string, unknown>,
  fields: Array<{ field: string; label: string; normalize?: (value: unknown) => string }>
): KnowledgeFieldChange[] {
  const changes: KnowledgeFieldChange[] = [];
  fields.forEach(({ field, normalize }) => {
    const fromValue = normalize ? normalize(from[field]) : compareText(from[field]);
    const toValue = normalize ? normalize(to[field]) : compareText(to[field]);
    if (fromValue !== toValue) changes.push({ field, from: fromValue, to: toValue });
  });
  return changes;
}

const textValue = (value: unknown) => compareText(value);
const booleanValue = (value: unknown) => (value === true ? 'true' : 'false');
const listValue = (value: unknown) => (Array.isArray(value) ? value.map((item) => String(item)).join(', ') : '');
const stepsValue = (value: unknown) => {
  const steps = Array.isArray(value) ? value : [];
  return JSON.stringify(steps);
};

function buildKnowledgeDiff(
  fromDocument: KnowledgeDocument,
  from: KnowledgeVersionDiff['from'],
  toDocument: KnowledgeDocument,
  to: KnowledgeVersionDiff['to']
): KnowledgeVersionDiff {
  const fromPages = Array.isArray(fromDocument.pages) ? fromDocument.pages : [];
  const toPages = Array.isArray(toDocument.pages) ? toDocument.pages : [];
  const fromPageMap = new Map(fromPages.map((page) => [page.id, page]));
  const toPageMap = new Map(toPages.map((page) => [page.id, page]));

  const addedPages = toPages.filter((page) => !fromPageMap.has(page.id));
  const removedPages = fromPages.filter((page) => !toPageMap.has(page.id));
  const changedPages: KnowledgeVersionDiff['pages']['changed'] = [];
  toPages.forEach((page) => {
    const previous = fromPageMap.get(page.id);
    if (!previous) return;
    const fields = diffFields(
      previous as unknown as Record<string, unknown>,
      page as unknown as Record<string, unknown>,
      [
        { field: 'name', label: 'name', normalize: textValue },
        { field: 'description', label: 'description', normalize: textValue },
        { field: 'url', label: 'url', normalize: textValue },
        { field: 'requiresAuth', label: 'requiresAuth', normalize: booleanValue },
        { field: 'aliases', label: 'aliases', normalize: listValue }
      ]
    );
    if (fields.length > 0) changedPages.push({ id: page.id, name: page.name, fields });
  });

  const collectFeatures = (pages: KnowledgePage[], pageNames: Map<string, string>) => {
    const map = new Map<string, { pageId: string; pageName: string; feature: KnowledgeFeature }>();
    pages.forEach((page) => {
      (page.features ?? []).forEach((feature) => {
        map.set(`${page.id}/${feature.id}`, {
          pageId: page.id,
          pageName: pageNames.get(page.id) ?? page.name,
          feature
        });
      });
    });
    return map;
  };
  const fromFeatures = collectFeatures(fromPages, new Map(fromPages.map((page) => [page.id, page.name])));
  const toFeatures = collectFeatures(toPages, new Map(toPages.map((page) => [page.id, page.name])));

  const addedFeatures = [...toFeatures.entries()]
    .filter(([key]) => !fromFeatures.has(key))
    .map(([, value]) => ({ pageId: value.pageId, pageName: value.pageName, id: value.feature.id, name: value.feature.name }));
  const removedFeatures = [...fromFeatures.entries()]
    .filter(([key]) => !toFeatures.has(key))
    .map(([, value]) => ({ pageId: value.pageId, pageName: value.pageName, id: value.feature.id, name: value.feature.name }));
  const changedFeatures: KnowledgeVersionDiff['features']['changed'] = [];
  toFeatures.forEach((value, key) => {
    const previous = fromFeatures.get(key);
    if (!previous) return;
    const previousTemplate = previous.feature.template ?? {};
    const nextTemplate = value.feature.template ?? {};
    const fields = diffFields(
      {
        ...previous.feature,
        requiresAuth: typeof previousTemplate.requiresAuth === 'boolean' ? previousTemplate.requiresAuth : undefined,
        templateUrl: previousTemplate.url,
        steps: previousTemplate.steps
      } as Record<string, unknown>,
      {
        ...value.feature,
        requiresAuth: typeof nextTemplate.requiresAuth === 'boolean' ? nextTemplate.requiresAuth : undefined,
        templateUrl: nextTemplate.url,
        steps: nextTemplate.steps
      } as Record<string, unknown>,
      [
        { field: 'name', label: 'name', normalize: textValue },
        { field: 'description', label: 'description', normalize: textValue },
        { field: 'aliases', label: 'aliases', normalize: listValue },
        { field: 'requiresAuth', label: 'requiresAuth', normalize: booleanValue },
        { field: 'templateUrl', label: 'templateUrl', normalize: textValue },
        { field: 'steps', label: 'steps', normalize: stepsValue }
      ]
    );
    if (fields.length > 0) {
      changedFeatures.push({
        pageId: value.pageId,
        pageName: value.pageName,
        id: value.feature.id,
        name: value.feature.name,
        fields
      });
    }
  });

  const meta = diffFields(
    fromDocument as unknown as Record<string, unknown>,
    toDocument as unknown as Record<string, unknown>,
    [
      { field: 'name', label: 'name', normalize: textValue },
      { field: 'version', label: 'version', normalize: textValue },
      { field: 'description', label: 'description', normalize: textValue },
      { field: 'defaultProjectName', label: 'defaultProjectName', normalize: textValue },
      { field: 'defaultEnvironmentName', label: 'defaultEnvironmentName', normalize: textValue },
      { field: 'globalAssertionRules', label: 'globalAssertionRules', normalize: listValue }
    ]
  );

  return {
    from,
    to,
    meta,
    pages: { added: addedPages.map((page) => ({ id: page.id, name: page.name })), removed: removedPages.map((page) => ({ id: page.id, name: page.name })), changed: changedPages },
    features: { added: addedFeatures, removed: removedFeatures, changed: changedFeatures },
    summary: {
      pagesAdded: addedPages.length,
      pagesRemoved: removedPages.length,
      pagesChanged: changedPages.length,
      featuresAdded: addedFeatures.length,
      featuresRemoved: removedFeatures.length,
      featuresChanged: changedFeatures.length
    }
  };
}

export async function diffKnowledgeVersions(
  projectId: string,
  knowledgeId: string,
  versionId: string,
  against?: string
): Promise<KnowledgeVersionDiff> {
  const record = await requireKnowledgeRecord(projectId, knowledgeId);
  const version = await requireKnowledgeVersion(projectId, knowledgeId, versionId);
  const fromDocument = normalizeKnowledgeDocument(version.document);
  const from = {
    id: version.id,
    label: `${version.name} · ${version.version || '—'}`,
    version: version.version,
    createdAt: version.createdAt.toISOString()
  };

  if (against && against !== 'current') {
    const other = await requireKnowledgeVersion(projectId, knowledgeId, against);
    return buildKnowledgeDiff(fromDocument, from, normalizeKnowledgeDocument(other.document), {
      id: other.id,
      label: `${other.name} · ${other.version || '—'}`,
      version: other.version,
      createdAt: other.createdAt.toISOString()
    });
  }

  const current = storedKnowledgeDocument(record);
  return buildKnowledgeDiff(fromDocument, from, current, {
    id: null,
    label: current.name,
    version: current.version ?? '',
    createdAt: null
  });
}

export async function restoreKnowledgeVersion(
  projectId: string,
  knowledgeId: string,
  versionId: string,
  createdBy?: string
): Promise<KnowledgeResponse> {
  const record = await requireKnowledgeRecord(projectId, knowledgeId);
  const version = await requireKnowledgeVersion(projectId, knowledgeId, versionId);
  const document: KnowledgeDocument = { ...normalizeKnowledgeDocument(version.document), name: record.name };
  await prisma.projectKnowledge.update({
    where: { id: record.id },
    data: { name: record.name, document: document as unknown as Prisma.InputJsonValue }
  });
  await recordKnowledgeVersion(record.id, projectId, record.name, document, createdBy);
  return buildKnowledgeResponse(document, { kind: 'project', file: 'database' }, record.id);
}
