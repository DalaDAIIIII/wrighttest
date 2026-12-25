import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Card, Col, Collapse, Drawer, Dropdown, Input, Modal, Popconfirm, Row, Select, Space, Tag, Tooltip, Typography, message } from 'antd';
import type { MenuProps } from 'antd';
import { DeleteOutlined, DownloadOutlined, EditOutlined, ExperimentOutlined, FileAddOutlined, HistoryOutlined, MoreOutlined, PlayCircleOutlined, PlusOutlined, SaveOutlined, SearchOutlined, SyncOutlined, UndoOutlined, UploadOutlined } from '@ant-design/icons';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router-dom';
import {
  createKnowledge,
  deleteKnowledge,
  getDatabaseConnections,
  getEnvironments,
  getKnowledge,
  getKnowledgeRecheck,
  getProjectVariables,
  getRun,
  getSampleKnowledge,
  listKnowledge,
  listKnowledgeChecks,
  resetKnowledge,
  saveKnowledge,
  startKnowledgeRecheck,
  startKnowledgeTrialRun,
  validateKnowledge,
  type ProjectVariable
} from '../api/client';
import KnowledgeEditor from '../components/knowledge/KnowledgeEditor';
import KnowledgeInspectionModal from '../components/knowledge/KnowledgeInspectionModal';
import KnowledgeIssueItem from '../components/knowledge/KnowledgeIssueItem';
import KnowledgeMaterializeModal from '../components/knowledge/KnowledgeMaterializeModal';
import KnowledgeTrialModal from '../components/knowledge/KnowledgeTrialModal';
import KnowledgeVersionsDrawer from '../components/knowledge/KnowledgeVersionsDrawer';
import { EmptyState, ErrorState, LoadingState, PageHeader, SectionCard, StatCard, StatusBadge } from '../design-system';
import { useProjectShell } from '../shell/ProjectShellContext';
import type {
  DatabaseConnection,
  Environment,
  KnowledgeCheckSummary,
  KnowledgeDocument,
  KnowledgeFeature,
  KnowledgeListItem,
  KnowledgePageModel,
  KnowledgeResponse,
  Step,
  TestRun
} from '../types';

const { Text } = Typography;

const EMPTY_FEATURE_IDS: string[] = [];

type FeatureTarget = { pageId: string; featureIds: string[] };

const ACTION_COLORS: Record<string, string> = {
  goto: 'blue',
  click: 'geekblue',
  hover: 'geekblue',
  doubleClick: 'geekblue',
  check: 'geekblue',
  uncheck: 'geekblue',
  dragTo: 'geekblue',
  fill: 'purple',
  press: 'purple',
  keyboardPress: 'purple',
  selectOption: 'purple',
  assertVisible: 'green',
  assertHidden: 'green',
  assertText: 'green',
  assertValue: 'green',
  assertURL: 'green',
  assertTitle: 'green',
  assertChecked: 'green',
  assertCount: 'green',
  waitForSelector: 'cyan',
  executeSql: 'orange',
  assertDatabaseResult: 'orange',
  generateData: 'gold',
  captureValue: 'gold',
  httpRequest: 'magenta'
};

function actionColor(action: string) {
  return ACTION_COLORS[action] ?? 'default';
}

function exportFilename(name: string) {
  const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  return slug ? `knowledge-${slug}.json` : 'knowledge.json';
}

function nextKnowledgeName(taken: string[], base: string) {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  let index = 2;
  while (used.has(`${base} ${index}`)) index += 1;
  return `${base} ${index}`;
}

function errorDetail(error: unknown, fallback: string) {
  if (error && typeof error === 'object' && 'response' in error) {
    const data = (error as { response?: { data?: { error?: unknown } } }).response?.data;
    if (typeof data?.error === 'string' && data.error.trim()) return data.error;
  }
  return fallback;
}

type TrialState = {
  pageId: string;
  featureId: string;
  featureName: string;
  steps: Step[];
  environmentId?: string;
  starting: boolean;
  error: string | null;
  runId: string | null;
  run: TestRun | null;
};

function renderWithVariables(text: string) {
  return text.split(/(\{\{\s*[\w.-]+\s*\}\})/g).filter(Boolean).map((part, index) => (
    part.startsWith('{{') && part.endsWith('}}')
      ? <mark key={index} className="wt-knowledge-var">{part}</mark>
      : <span key={index}>{part}</span>
  ));
}

function StepItem({ index, step }: { index: number; step: Step }) {
  const { t } = useTranslation();
  const rows: Array<{ key: string; label: string; value: string }> = [];
  if (step.selector) rows.push({ key: 'selector', label: t('knowledge.selector'), value: step.selector });
  if (step.value) rows.push({ key: 'value', label: t('knowledge.value'), value: step.value });
  if (step.expected) rows.push({ key: 'expected', label: t('knowledge.expected'), value: step.expected });
  if (step.sql) rows.push({ key: 'sql', label: t('knowledge.sql'), value: step.sql });
  if (step.http) rows.push({ key: 'http', label: t('knowledge.request'), value: `${step.http.method} ${step.http.url}` });
  if (step.saveAs) rows.push({ key: 'saveAs', label: t('knowledge.saveAs'), value: step.saveAs });

  return (
    <li className="wt-knowledge-step">
      <span className="wt-knowledge-step__index" aria-hidden="true">{index + 1}</span>
      <div className="wt-knowledge-step__body">
        <div className="wt-knowledge-step__head">
          <Tag color={actionColor(step.action)}>{step.action}</Tag>
        </div>
        {rows.length > 0 ? (
          <div className="wt-knowledge-step__details">
            {rows.map((row) => (
              <div key={row.key} className="wt-knowledge-step__row">
                <span className="wt-knowledge-step__label">{row.label}</span>
                <code className="wt-knowledge-step__value">{renderWithVariables(row.value)}</code>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </li>
  );
}

export default function KnowledgePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { projectId } = useParams<{ projectId: string }>();
  const { project } = useProjectShell();
  const canEdit = project.currentUserRole !== 'VIEWER';
  const [list, setList] = useState<KnowledgeListItem[]>([]);
  const [data, setData] = useState<KnowledgeResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [search, setSearch] = useState('');
  const [pageFilter, setPageFilter] = useState('all');
  const [activePageId, setActivePageId] = useState<string | null>(null);
  const [expandedFeatures, setExpandedFeatures] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<KnowledgeDocument | null>(null);
  const [validation, setValidation] = useState<KnowledgeResponse | null>(null);
  const [validating, setValidating] = useState(false);
  const [validationError, setValidationError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [projectVariables, setProjectVariables] = useState<ProjectVariable[]>([]);
  const [databaseConnections, setDatabaseConnections] = useState<DatabaseConnection[]>([]);
  const [environments, setEnvironments] = useState<Environment[]>([]);
  const [trial, setTrial] = useState<TrialState | null>(null);
  const [checks, setChecks] = useState<KnowledgeCheckSummary[]>([]);
  const [recheck, setRecheck] = useState<{ jobId: string; completed: number; total: number; running: boolean } | null>(null);
  const [recheckStarting, setRecheckStarting] = useState(false);
  const [materializeTarget, setMaterializeTarget] = useState<FeatureTarget | null>(null);
  const [inspectionTarget, setInspectionTarget] = useState<FeatureTarget | null>(null);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [importPreview, setImportPreview] = useState<KnowledgeResponse | null>(null);
  const [importFileName, setImportFileName] = useState('');
  const [validatingImport, setValidatingImport] = useState(false);
  const [importing, setImporting] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteInput, setDeleteInput] = useState('');
  const importInputRef = useRef<HTMLInputElement>(null);
  const loadVersion = useRef(0);
  const validationVersion = useRef(0);

  const load = useCallback(async (preferredId?: string | null) => {
    if (!projectId) return;
    const version = ++loadVersion.current;
    setLoading(true);
    setFailed(false);
    try {
      const result = await listKnowledge(projectId);
      const targetId = preferredId && result.items.some((item) => item.id === preferredId)
        ? preferredId
        : result.items[0]?.id ?? null;
      const next = targetId ? await getKnowledge(projectId, targetId) : await getSampleKnowledge(projectId);
      if (version === loadVersion.current) {
        setList(result.items);
        setData(next);
      }
    } catch {
      if (version === loadVersion.current) setFailed(true);
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  }, [projectId]);

  useEffect(() => { void load(); }, [load]);

  const refreshChecks = useCallback(async () => {
    if (!projectId || !data?.id) {
      setChecks([]);
      return;
    }
    try {
      const result = await listKnowledgeChecks(projectId, data.id);
      setChecks(result.items);
    } catch {
      setChecks([]);
    }
  }, [projectId, data?.id]);

  useEffect(() => { void refreshChecks(); }, [refreshChecks]);

  useEffect(() => {
    if (!projectId) return;
    void getEnvironments(projectId).then(setEnvironments).catch(() => undefined);
  }, [projectId]);

  useEffect(() => {
    setList([]);
    setEditing(false);
    setDraft(null);
    setValidation(null);
    setValidating(false);
    setValidationError(false);
    setEnvironments([]);
    setTrial(null);
    setChecks([]);
    setRecheck(null);
    setRecheckStarting(false);
    setMaterializeTarget(null);
    setInspectionTarget(null);
    setVersionsOpen(false);
    setImportPreview(null);
    setResetOpen(false);
    setDeleteOpen(false);
    setDeleteInput('');
  }, [projectId]);

  useEffect(() => {
    const runId = trial?.runId;
    if (!runId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const run = await getRun(runId);
        if (cancelled) return;
        setTrial((current) => (current && current.runId === runId ? { ...current, run } : current));
        if (run.status === 'PENDING' || run.status === 'RUNNING') {
          timer = setTimeout(() => { void poll(); }, 1500);
        }
      } catch {
        if (cancelled) return;
        setTrial((current) => (
          current && current.runId === runId
            ? { ...current, error: t('knowledge.trialLoadFailed') }
            : current
        ));
      }
    };
    void poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [trial?.runId, t]);

  const handleStartRecheck = async () => {
    if (!projectId || !data?.id) return;
    setRecheckStarting(true);
    try {
      const started = await startKnowledgeRecheck(projectId, data.id, {});
      if (started.checkCount === 0) {
        message.info(t('knowledge.recheckNothing'));
        return;
      }
      setRecheck({ jobId: started.jobId, completed: 0, total: started.checkCount, running: true });
    } catch {
      message.error(t('knowledge.recheckFailed'));
    } finally {
      setRecheckStarting(false);
    }
  };

  useEffect(() => {
    const jobId = recheck?.jobId;
    const knowledgeId = data?.id;
    if (!jobId || !projectId || !knowledgeId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const status = await getKnowledgeRecheck(projectId, knowledgeId, jobId);
        if (cancelled) return;
        if (status.state === 'completed') {
          setRecheck(null);
          const summary = status.result;
          message.success(t('knowledge.recheckDone', {
            valid: summary?.valid ?? 0,
            repaired: summary?.repaired ?? 0,
            issues: summary?.issues ?? 0
          }));
          await refreshChecks();
          return;
        }
        if (status.state === 'failed') {
          setRecheck(null);
          message.error(status.error ?? t('knowledge.recheckFailed'));
          return;
        }
        setRecheck((current) => current && current.jobId === jobId
          ? { ...current, completed: status.completed, total: status.total || current.total }
          : current);
        timer = setTimeout(() => { void poll(); }, 2000);
      } catch {
        if (!cancelled) {
          setRecheck(null);
          message.error(t('knowledge.recheckFailed'));
        }
      }
    };
    void poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [recheck?.jobId, projectId, data?.id, refreshChecks, t]);

  useEffect(() => {
    const version = ++validationVersion.current;
    if (!editing || !draft || !projectId) return;
    setValidating(true);
    const timer = window.setTimeout(() => {
      void validateKnowledge(projectId, draft)
        .then((next) => {
          if (version !== validationVersion.current) return;
          setValidation(next);
          setValidationError(false);
        })
        .catch(() => {
          if (version !== validationVersion.current) return;
          setValidationError(true);
        })
        .finally(() => {
          if (version === validationVersion.current) setValidating(false);
        });
    }, 600);
    return () => window.clearTimeout(timer);
  }, [draft, editing, projectId]);

  const pages = data?.knowledge.pages ?? [];

  const filteredPages = useMemo(() => {
    const query = search.trim().toLowerCase();
    const matches = (...values: Array<string | undefined>) =>
      values.some((value) => Boolean(value && value.toLowerCase().includes(query)));

    return pages
      .filter((page) => pageFilter === 'all' || page.id === pageFilter)
      .map((page): KnowledgePageModel | null => {
        if (!query) return page;
        if (matches(page.name, page.id, page.description, page.url, ...page.aliases)) return page;
        const features = page.features.filter((feature) =>
          matches(feature.name, feature.id, feature.description, ...feature.aliases)
        );
        return features.length > 0 ? { ...page, features } : null;
      })
      .filter((page): page is KnowledgePageModel => page !== null);
  }, [pages, pageFilter, search]);

  const activePage = pages.find((page) => page.id === activePageId) ?? null;

  const checksByFeature = useMemo(() => {
    const map = new Map<string, KnowledgeCheckSummary[]>();
    checks.forEach((check) => {
      const key = `${check.pageId}/${check.featureId}`;
      const bucket = map.get(key);
      if (bucket) bucket.push(check);
      else map.set(key, [check]);
    });
    return map;
  }, [checks]);

  const materializePage = pages.find((page) => page.id === materializeTarget?.pageId) ?? null;
  const inspectionPage = pages.find((page) => page.id === inspectionTarget?.pageId) ?? null;

  const defaultEnvironmentId = useMemo(() => {
    const name = data?.knowledge.defaultEnvironmentName;
    if (!name) return undefined;
    return environments.find((env) => env.name === name)?.id;
  }, [data?.knowledge.defaultEnvironmentName, environments]);

  const openPage = (page: KnowledgePageModel) => {
    setActivePageId(page.id);
    setExpandedFeatures(page.features.length > 0 ? ['feature-0'] : []);
  };

  const refreshList = async () => {
    if (!projectId) return;
    const result = await listKnowledge(projectId);
    setList(result.items);
  };

  const beginEditing = (source: KnowledgeResponse) => {
    if (!projectId) return;
    setActivePageId(null);
    setDraft(JSON.parse(JSON.stringify(source.document)) as KnowledgeDocument);
    setValidation(null);
    setValidating(false);
    setValidationError(false);
    setEditing(true);
    void getProjectVariables(projectId).then(setProjectVariables).catch(() => undefined);
    void getDatabaseConnections(projectId).then(setDatabaseConnections).catch(() => undefined);
  };

  const startEditing = () => {
    if (data) beginEditing(data);
  };

  const handleSwitch = async (knowledgeId: string) => {
    if (!projectId) return;
    setLoading(true);
    try {
      const next = await getKnowledge(projectId, knowledgeId);
      setData(next);
      setActivePageId(null);
      setSearch('');
      setPageFilter('all');
    } catch {
      message.error(t('knowledge.loadFailed'));
    } finally {
      setLoading(false);
    }
  };

  const handleCreate = async () => {
    if (!projectId) return;
    setCreating(true);
    try {
      const created = await createKnowledge(projectId, {
        name: nextKnowledgeName(list.map((item) => item.name), t('knowledge.newDefaultName')),
        version: '1.0.0',
        description: '',
        defaultProjectName: '',
        defaultEnvironmentName: '',
        globalAssertionRules: [],
        pages: []
      });
      await refreshList();
      setData(created);
      setSearch('');
      setPageFilter('all');
      beginEditing(created);
    } catch (error) {
      message.error(errorDetail(error, t('knowledge.createFailed')));
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async () => {
    if (!projectId || !data?.id) return;
    setDeleting(true);
    try {
      await deleteKnowledge(projectId, data.id);
      setActivePageId(null);
      setDeleteOpen(false);
      setDeleteInput('');
      message.success(t('knowledge.deleted'));
      await load();
    } catch {
      message.error(t('knowledge.deleteFailed'));
    } finally {
      setDeleting(false);
    }
  };

  const handleCancel = () => {
    setEditing(false);
    setDraft(null);
    setValidation(null);
    setValidating(false);
    setValidationError(false);
  };

  const handleSave = async () => {
    if (!projectId || !draft) return;
    const name = draft.name.trim();
    if (!name) {
      message.error(t('knowledge.nameRequired'));
      return;
    }
    if (list.some((item) => item.id !== data?.id && item.name === name)) {
      message.error(t('knowledge.nameExists'));
      return;
    }
    setSaving(true);
    try {
      const next = data?.id
        ? await saveKnowledge(projectId, data.id, draft)
        : await createKnowledge(projectId, draft);
      setData(next);
      await refreshList();
      setEditing(false);
      setDraft(null);
      setValidation(null);
      setValidating(false);
      setValidationError(false);
      message.success(t('knowledge.saved'));
    } catch (error) {
      message.error(errorDetail(error, t('knowledge.saveFailed')));
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    if (!projectId || !data?.id) return;
    try {
      const next = await resetKnowledge(projectId, data.id);
      setData(next);
      await refreshList();
      setActivePageId(null);
      setResetOpen(false);
      message.success(t('knowledge.resetSuccess'));
    } catch {
      message.error(t('knowledge.resetFailed'));
    }
  };

  const handleExport = () => {
    if (!data) return;
    const blob = new Blob([JSON.stringify(data.document, null, 2)], { type: 'application/json;charset=utf-8' });
    const href = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = href;
    anchor.download = exportFilename(data.knowledge.name);
    anchor.click();
    URL.revokeObjectURL(href);
  };

  const handleImportFile = async (file: File) => {
    if (!projectId) return;
    setValidatingImport(true);
    try {
      const parsed = JSON.parse(await file.text()) as unknown;
      const preview = await validateKnowledge(projectId, parsed as KnowledgeDocument);
      if (!preview?.document) throw new Error('invalid knowledge document');
      setImportFileName(file.name);
      setImportPreview(preview);
    } catch {
      message.error(t('knowledge.importInvalid'));
    } finally {
      setValidatingImport(false);
    }
  };

  const confirmImport = async () => {
    if (!projectId || !importPreview) return;
    setImporting(true);
    try {
      const next = await createKnowledge(projectId, importPreview.document);
      setData(next);
      await refreshList();
      setActivePageId(null);
      setSearch('');
      setPageFilter('all');
      setImportPreview(null);
      message.success(t('knowledge.importSuccess'));
    } catch {
      message.error(t('knowledge.importFailed'));
    } finally {
      setImporting(false);
    }
  };

  const openTrial = (page: KnowledgePageModel, feature: KnowledgeFeature) => {
    const defaultEnvName = data?.knowledge.defaultEnvironmentName;
    const environmentId = defaultEnvName
      ? environments.find((env) => env.name === defaultEnvName)?.id
      : undefined;
    setTrial({
      pageId: page.id,
      featureId: feature.id,
      featureName: feature.name,
      steps: feature.template.steps,
      environmentId,
      starting: false,
      error: null,
      runId: null,
      run: null
    });
  };

  const handleStartTrial = async () => {
    if (!projectId || !trial) return;
    const { pageId, featureId, environmentId } = trial;
    setTrial((current) => (current ? { ...current, starting: true, error: null } : current));
    try {
      const result = await startKnowledgeTrialRun(projectId, {
        ...(data?.id ? { knowledgeId: data.id } : {}),
        pageId,
        featureId,
        ...(environmentId ? { environmentId } : {})
      });
      setTrial((current) => (
        current && current.pageId === pageId && current.featureId === featureId
          ? { ...current, starting: false, runId: result.testRunId }
          : current
      ));
    } catch (error) {
      setTrial((current) => (
        current && current.pageId === pageId && current.featureId === featureId
          ? { ...current, starting: false, error: errorDetail(error, t('knowledge.trialStartFailed')) }
          : current
      ));
    }
  };

  if (loading && !data) {
    return <LoadingState label={t('common.loading')} rows={5} />;
  }

  if (failed && !data) {
    return (
      <ErrorState
        title={t('knowledge.loadFailed')}
        retryLabel={t('common.tryAgain')}
        onRetry={() => void load()}
      />
    );
  }

  if (!data) return null;

  const issueCount = validation?.summary.issueCount ?? 0;
  const isDirty = Boolean(editing && draft && JSON.stringify(draft) !== JSON.stringify(data.document));
  const ownsKnowledge = Boolean(data.id);
  const deleteNameConfirmed = deleteInput.trim() === data.knowledge.name;

  const moreMenuItems: MenuProps['items'] = [
    ...(canEdit ? [{
      key: 'import',
      icon: <UploadOutlined />,
      label: validatingImport ? t('knowledge.importing') : t('knowledge.import'),
      disabled: validatingImport
    }] : []),
    { key: 'export', icon: <DownloadOutlined />, label: t('knowledge.export') },
    ...(ownsKnowledge ? [
      { key: 'versions', icon: <HistoryOutlined />, label: t('knowledge.versions') }
    ] : []),
    ...(ownsKnowledge && canEdit ? [
      { type: 'divider' as const },
      { key: 'reset', icon: <UndoOutlined />, label: t('knowledge.resetSample') }
    ] : []),
    ...(ownsKnowledge && canEdit ? [
      { type: 'divider' as const },
      { key: 'delete', icon: <DeleteOutlined />, danger: true, label: t('knowledge.delete') }
    ] : [])
  ];

  const handleMoreMenuClick: MenuProps['onClick'] = ({ key }) => {
    if (key === 'import') importInputRef.current?.click();
    else if (key === 'export') handleExport();
    else if (key === 'versions') setVersionsOpen(true);
    else if (key === 'reset') setResetOpen(true);
    else if (key === 'delete') {
      setDeleteInput('');
      setDeleteOpen(true);
    }
  };

  const headerActions = editing ? (
    <Space wrap>
      {validating ? (
        <Text type="secondary">{t('knowledge.validating')}</Text>
      ) : validation ? (
        <StatusBadge
          tone={issueCount > 0 ? 'danger' : 'success'}
          label={issueCount > 0 ? t('knowledge.issueCount', { count: issueCount }) : t('knowledge.valid')}
        />
      ) : null}
      {isDirty ? (
        <Popconfirm
          title={t('knowledge.discardConfirmTitle')}
          okText={t('knowledge.discardConfirm')}
          cancelText={t('common.cancel')}
          onConfirm={handleCancel}
        >
          <Button disabled={saving}>{t('common.cancel')}</Button>
        </Popconfirm>
      ) : (
        <Button disabled={saving} onClick={handleCancel}>{t('common.cancel')}</Button>
      )}
      <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={() => void handleSave()}>
        {t('knowledge.save')}
      </Button>
    </Space>
  ) : (
    <>
      <Space size={4} wrap>
        {list.length > 0 ? (
          <Select
            className="wt-knowledge-switcher"
            value={data.id ?? undefined}
            placeholder={t('knowledge.switcherLabel')}
            aria-label={t('knowledge.switcherLabel')}
            options={list.map((item) => ({
              value: item.id,
              label: item.issueCount > 0
                ? `${item.name} · ${t('knowledge.issueCount', { count: item.issueCount })}`
                : item.name
            }))}
            onChange={(value: string) => void handleSwitch(value)}
          />
        ) : null}
        {canEdit ? (
          <Tooltip title={t('knowledge.edit')}>
            <Button
              type="text"
              icon={<EditOutlined />}
              aria-label={t('knowledge.edit')}
              onClick={startEditing}
            />
          </Tooltip>
        ) : null}
      </Space>
      <Space size={8} wrap>
        {canEdit ? (
          <Button type="primary" icon={<PlusOutlined />} loading={creating} onClick={() => void handleCreate()}>
            {t('knowledge.new')}
          </Button>
        ) : null}
        <Dropdown trigger={['click']} menu={{ items: moreMenuItems, onClick: handleMoreMenuClick }}>
          <Button icon={<MoreOutlined />} aria-label={t('knowledge.moreActions')}>
            {t('knowledge.moreActions')}
          </Button>
        </Dropdown>
        <input
          ref={importInputRef}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void handleImportFile(file);
          }}
        />
      </Space>
    </>
  );

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <PageHeader
        title={editing ? t('knowledge.editTitle') : t('knowledge.title')}
        description={t('knowledge.subtitle')}
        actions={headerActions}
      />

      {editing && draft ? (
        <>
          {validationError ? <Alert type="warning" showIcon message={t('knowledge.validationFailed')} /> : null}
          <KnowledgeEditor
            value={draft}
            onChange={setDraft}
            validation={validation}
            projectVariables={projectVariables}
            databaseConnections={databaseConnections}
            projectId={projectId ?? ''}
          />
        </>
      ) : (
        <>
          {data.source.kind === 'built-in-sample' ? (
            <Alert type="info" showIcon message={t('knowledge.sampleNotice')} />
          ) : null}

          <Row gutter={[16, 16]}>
            <Col xs={12} md={6}><StatCard title={t('knowledge.summaryPages')} value={data.summary.pages} /></Col>
            <Col xs={12} md={6}><StatCard title={t('knowledge.summaryFeatures')} value={data.summary.features} /></Col>
            <Col xs={12} md={6}><StatCard title={t('knowledge.summaryValid')} value={`${data.summary.validFeatures}/${data.summary.features}`} /></Col>
            <Col xs={12} md={6}><StatCard title={t('knowledge.summaryIssues')} value={data.summary.issueCount} /></Col>
          </Row>

          <SectionCard
            title={t('knowledge.modulesTitle')}
            description={t('knowledge.overview', { name: data.knowledge.name, version: data.knowledge.version })}
          >
            <Space direction="vertical" size="middle" style={{ width: '100%' }}>
              <Space wrap size={[16, 8]}>
                <span>
                  <Text type="secondary">{t('knowledge.defaultProject')}</Text>{' '}
                  <Text>{data.knowledge.defaultProjectName || '—'}</Text>
                </span>
                <span>
                  <Text type="secondary">{t('knowledge.defaultEnvironment')}</Text>{' '}
                  <Text>{data.knowledge.defaultEnvironmentName || '—'}</Text>
                </span>
              </Space>

              <Space wrap className="wt-knowledge-toolbar">
                <Input
                  className="wt-knowledge-search"
                  allowClear
                  prefix={<SearchOutlined />}
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder={t('knowledge.searchPlaceholder')}
                  aria-label={t('knowledge.searchPlaceholder')}
                />
                <Select
                  className="wt-knowledge-filter"
                  value={pageFilter}
                  onChange={setPageFilter}
                  aria-label={t('knowledge.allModules')}
                  options={[
                    { value: 'all', label: t('knowledge.allModules') },
                    ...pages.map((page) => ({ value: page.id, label: page.name }))
                  ]}
                />
              </Space>

              {filteredPages.length === 0 ? (
                <EmptyState
                  title={t('knowledge.noResults')}
                  description={t('knowledge.noResultsDescription')}
                />
              ) : (
                <div className="wt-knowledge-grid">
                  {filteredPages.map((page) => (
                    <Card
                      key={page.id}
                      hoverable
                      className="wt-knowledge-card"
                      onClick={() => openPage(page)}
                      title={(
                        <Space size={8} wrap>
                          <span>{page.name}</span>
                          <Text code type="secondary">{page.id}</Text>
                        </Space>
                      )}
                      extra={(
                        <StatusBadge
                          tone={page.validation.valid ? 'success' : 'danger'}
                          label={t(page.validation.valid ? 'knowledge.valid' : 'knowledge.invalid')}
                        />
                      )}
                    >
                      {page.description ? <Text type="secondary">{page.description}</Text> : null}
                      <div className="wt-knowledge-card__url">
                        <Text type="secondary">{t('knowledge.url')}</Text>{' '}
                        <Text code>{page.url}</Text>
                      </div>
                      <Space size={[6, 6]} wrap>
                        <Tag color={page.requiresAuth ? 'orange' : 'default'}>
                          {t(page.requiresAuth ? 'knowledge.requiresAuth' : 'knowledge.anonymous')}
                        </Tag>
                        <Tag>{t('knowledge.featureCount', { count: page.features.length })}</Tag>
                      </Space>
                      {page.aliases.length > 0 ? (
                        <div className="wt-knowledge-card__aliases">
                          <Text type="secondary">{t('knowledge.aliases')}</Text>
                          <Space size={[4, 4]} wrap>
                            {page.aliases.map((alias) => <Tag key={alias}>{alias}</Tag>)}
                          </Space>
                        </div>
                      ) : null}
                      <div className="wt-knowledge-card__features">
                        <Text type="secondary">{t('knowledge.features')}</Text>
                        {page.features.map((feature) => (
                          <div key={feature.id} className="wt-knowledge-card__feature">
                            <span>{feature.name}</span>
                            <StatusBadge
                              tone={feature.validation.valid ? 'success' : 'danger'}
                              label={t(feature.validation.valid ? 'knowledge.valid' : 'knowledge.invalid')}
                            />
                          </div>
                        ))}
                      </div>
                      <div className="wt-knowledge-card__footer">
                        <Button type="link" className="wt-knowledge-card__action">
                          {t('knowledge.viewDetails')}
                        </Button>
                      </div>
                    </Card>
                  ))}
                </div>
              )}
            </Space>
          </SectionCard>

          {data.knowledge.globalAssertionRules.length > 0 ? (
            <SectionCard title={t('knowledge.globalRules')}>
              <ul className="wt-knowledge-rules">
                {data.knowledge.globalAssertionRules.map((rule, index) => <li key={index}>{rule}</li>)}
              </ul>
            </SectionCard>
          ) : null}

          <Drawer
            title={activePage ? t('knowledge.drawerTitle', { name: activePage.name }) : undefined}
            open={Boolean(activePage)}
            onClose={() => setActivePageId(null)}
            size="min(720px, 100vw)"
            destroyOnHidden
            extra={activePage && ownsKnowledge && canEdit ? (
              <Space size={4} wrap>
                <Tooltip title={t('knowledge.generateChecksHint')}>
                  <Button
                    size="small"
                    icon={<FileAddOutlined />}
                    onClick={() => setMaterializeTarget({ pageId: activePage.id, featureIds: EMPTY_FEATURE_IDS })}
                  >
                    {t('knowledge.generateChecks')}
                  </Button>
                </Tooltip>
                <Tooltip title={t('knowledge.inspectionHint')}>
                  <Button
                    size="small"
                    icon={<ExperimentOutlined />}
                    onClick={() => setInspectionTarget({ pageId: activePage.id, featureIds: EMPTY_FEATURE_IDS })}
                  >
                    {t('knowledge.batchTrial')}
                  </Button>
                </Tooltip>
                {checks.length > 0 ? (
                  <Tooltip title={t('knowledge.recheckHint')}>
                    <Button
                      size="small"
                      icon={<SyncOutlined />}
                      loading={recheckStarting || Boolean(recheck?.running)}
                      onClick={() => void handleStartRecheck()}
                    >
                      {recheck?.running
                        ? t('knowledge.recheckProgress', { done: recheck.completed, total: recheck.total })
                        : t('knowledge.recheck')}
                    </Button>
                  </Tooltip>
                ) : null}
              </Space>
            ) : null}
          >
            {activePage ? (
              <Space direction="vertical" size="middle" style={{ width: '100%' }}>
                {activePage.description ? <Text type="secondary">{activePage.description}</Text> : null}
                <Space size={[6, 6]} wrap>
                  <StatusBadge
                    tone={activePage.validation.valid ? 'success' : 'danger'}
                    label={t(activePage.validation.valid ? 'knowledge.valid' : 'knowledge.invalid')}
                  />
                  <Tag color={activePage.requiresAuth ? 'orange' : 'default'}>
                    {t(activePage.requiresAuth ? 'knowledge.requiresAuth' : 'knowledge.anonymous')}
                  </Tag>
                  <Tag>{t('knowledge.featureCount', { count: activePage.features.length })}</Tag>
                </Space>
                <div className="wt-knowledge-inline">
                  <Text type="secondary">{t('knowledge.url')}</Text>
                  <Text code>{activePage.url}</Text>
                </div>
                {activePage.aliases.length > 0 ? (
                  <div className="wt-knowledge-inline">
                    <Text type="secondary">{t('knowledge.aliases')}</Text>
                    <Space size={[4, 4]} wrap>
                      {activePage.aliases.map((alias) => <Tag key={alias}>{alias}</Tag>)}
                    </Space>
                  </div>
                ) : null}

                {activePage.validation.issues.length > 0 ? (
                  <Alert
                    type="warning"
                    showIcon
                    message={t('knowledge.issuesTitle')}
                    description={(
                      <ul className="wt-knowledge-issue-list">
                        {activePage.validation.issues.map((issue, index) => (
                          <li key={index}><KnowledgeIssueItem issue={issue} /></li>
                        ))}
                      </ul>
                    )}
                  />
                ) : null}

                <Collapse
                  className="wt-knowledge-collapse"
                  activeKey={expandedFeatures}
                  onChange={(keys) => setExpandedFeatures(Array.isArray(keys) ? keys : [keys])}
                  items={activePage.features.map((feature, index) => {
                    const linkedChecks = checksByFeature.get(`${activePage.id}/${feature.id}`) ?? [];
                    const latestCheckRun = linkedChecks[0]?.lastRun ?? null;
                    return {
                    key: `feature-${index}`,
                    label: (
                      <Space size={8} wrap>
                        <Text strong>{feature.name}</Text>
                        <StatusBadge
                          tone={feature.validation.valid ? 'success' : 'danger'}
                          label={t(feature.validation.valid ? 'knowledge.valid' : 'knowledge.invalid')}
                        />
                        {linkedChecks.length > 0 ? (
                          <Tooltip title={linkedChecks.map((check) => check.name).join(' · ')}>
                            <Tag color={latestCheckRun?.status === 'PASSED' ? 'green' : latestCheckRun?.status === 'FAILED' ? 'red' : 'blue'}>
                              {t('knowledge.generatedCheck')}
                            </Tag>
                          </Tooltip>
                        ) : null}
                      </Space>
                    ),
                    extra: (
                      <Space size={4} onClick={(event) => event.stopPropagation()}>
                        <Text type="secondary">{t('knowledge.stepCount', { count: feature.template.steps.length })}</Text>
                        {canEdit ? (
                          <>
                            <Tooltip title={feature.validation.valid ? undefined : t('knowledge.trialInvalidTooltip')}>
                              <Button
                                size="small"
                                type="link"
                                icon={<PlayCircleOutlined />}
                                disabled={!feature.validation.valid}
                                onClick={() => openTrial(activePage, feature)}
                              >
                                {t('knowledge.trialRun')}
                              </Button>
                            </Tooltip>
                            <Tooltip
                              title={
                                !ownsKnowledge
                                  ? t('knowledge.generateSampleDisabled')
                                  : feature.validation.valid
                                    ? t('knowledge.generateChecksHint')
                                    : t('knowledge.trialInvalidTooltip')
                              }
                            >
                              <Button
                                size="small"
                                type="link"
                                icon={<FileAddOutlined />}
                                disabled={!feature.validation.valid || !ownsKnowledge}
                                onClick={() => setMaterializeTarget({ pageId: activePage.id, featureIds: [feature.id] })}
                              >
                                {t('knowledge.generateChecks')}
                              </Button>
                            </Tooltip>
                          </>
                        ) : null}
                      </Space>
                    ),
                    children: (
                      <div className="wt-knowledge-feature">
                        {feature.description ? <Text type="secondary">{feature.description}</Text> : null}
                        {feature.aliases.length > 0 ? (
                          <div className="wt-knowledge-inline">
                            <Text type="secondary">{t('knowledge.aliases')}</Text>
                            <Space size={[4, 4]} wrap>
                              {feature.aliases.map((alias) => <Tag key={alias}>{alias}</Tag>)}
                            </Space>
                          </div>
                        ) : null}
                        {feature.template.url ? (
                          <div className="wt-knowledge-inline">
                            <Text type="secondary">{t('knowledge.templateUrl')}</Text>
                            <Text code>{feature.template.url}</Text>
                          </div>
                        ) : null}
                        {feature.validation.issues.length > 0 ? (
                          <Alert
                            type="warning"
                            showIcon
                            message={t('knowledge.issuesTitle')}
                            description={(
                              <ul className="wt-knowledge-issue-list">
                                {feature.validation.issues.map((issue, issueIndex) => (
                                  <li key={issueIndex}><KnowledgeIssueItem issue={issue} /></li>
                                ))}
                              </ul>
                            )}
                          />
                        ) : null}
                        {feature.template.steps.length === 0 ? (
                          <Text type="secondary">{t('knowledge.emptySteps')}</Text>
                        ) : (
                          <ol className="wt-knowledge-steps">
                            {feature.template.steps.map((step, stepIndex) => (
                              <StepItem key={stepIndex} index={stepIndex} step={step} />
                            ))}
                          </ol>
                        )}
                      </div>
                    )
                    };
                  })}
                />
              </Space>
            ) : null}
          </Drawer>
        </>
      )}

      <Modal
        open={Boolean(importPreview)}
        title={t('knowledge.importConfirmTitle')}
        okText={t('knowledge.importConfirm')}
        cancelText={t('common.cancel')}
        confirmLoading={importing}
        onOk={() => void confirmImport()}
        onCancel={() => {
          if (!importing) setImportPreview(null);
        }}
        destroyOnHidden
      >
        {importPreview ? (
          <Space direction="vertical" size="middle" style={{ width: '100%' }}>
            <Alert
              type="warning"
              showIcon
              message={t('knowledge.importConfirmDescription', {
                file: importFileName,
                pages: importPreview.summary.pages,
                features: importPreview.summary.features,
                issues: importPreview.summary.issueCount
              })}
            />
            <Text>{t('knowledge.overview', { name: importPreview.knowledge.name, version: importPreview.knowledge.version })}</Text>
          </Space>
        ) : null}
      </Modal>

      <Modal
        open={resetOpen}
        title={t('knowledge.resetConfirmTitle')}
        okText={t('knowledge.resetConfirm')}
        cancelText={t('common.cancel')}
        onOk={() => void handleReset()}
        onCancel={() => setResetOpen(false)}
        destroyOnHidden
      >
        <Text>{t('knowledge.resetConfirmDescription')}</Text>
      </Modal>

      <Modal
        open={deleteOpen}
        title={t('knowledge.deleteConfirmTitle')}
        okText={t('knowledge.deleteConfirm')}
        cancelText={t('common.cancel')}
        okButtonProps={{ danger: true, disabled: !deleteNameConfirmed }}
        confirmLoading={deleting}
        onOk={() => void handleDelete()}
        onCancel={() => {
          if (!deleting) {
            setDeleteOpen(false);
            setDeleteInput('');
          }
        }}
        destroyOnHidden
      >
        <Space direction="vertical" size="middle" style={{ width: '100%' }}>
          <Alert type="warning" showIcon message={t('knowledge.deleteConfirmDescription')} />
          <div>
            <Text>{t('knowledge.deleteTypeToConfirm', { name: data.knowledge.name })}</Text>
            <Input
              style={{ marginTop: 8 }}
              value={deleteInput}
              onChange={(event) => setDeleteInput(event.target.value)}
              placeholder={data.knowledge.name}
              aria-label={t('knowledge.deleteTypeToConfirm', { name: data.knowledge.name })}
              onPressEnter={() => {
                if (deleteNameConfirmed) void handleDelete();
              }}
            />
          </div>
        </Space>
      </Modal>

      <KnowledgeTrialModal
        open={Boolean(trial)}
        featureName={trial?.featureName ?? ''}
        steps={trial?.steps ?? []}
        environments={environments}
        environmentId={trial?.environmentId}
        onEnvironmentChange={(value) => setTrial((current) => (current ? { ...current, environmentId: value } : current))}
        starting={trial?.starting ?? false}
        error={trial?.error ?? null}
        run={trial?.run ?? null}
        onStart={() => void handleStartTrial()}
        onClose={() => setTrial(null)}
        onOpenResult={() => {
          if (!trial?.runId) return;
          const runId = trial.runId;
          setTrial(null);
          navigate(`/runs/${runId}`);
        }}
      />

      <KnowledgeMaterializeModal
        open={Boolean(materializeTarget)}
        projectId={projectId ?? ''}
        knowledgeId={data.id ?? ''}
        page={materializePage}
        initialFeatureIds={materializeTarget?.featureIds ?? EMPTY_FEATURE_IDS}
        environments={environments}
        defaultEnvironmentId={defaultEnvironmentId}
        onClose={() => setMaterializeTarget(null)}
        onOpenCheck={(testId) => {
          setMaterializeTarget(null);
          navigate(`/tests/${testId}/edit`);
        }}
        onCompleted={() => { void refreshChecks(); }}
      />

      <KnowledgeInspectionModal
        open={Boolean(inspectionTarget)}
        projectId={projectId ?? ''}
        knowledgeId={data.id ?? ''}
        page={inspectionPage}
        initialFeatureIds={inspectionTarget?.featureIds ?? EMPTY_FEATURE_IDS}
        environments={environments}
        defaultEnvironmentId={defaultEnvironmentId}
        onClose={() => setInspectionTarget(null)}
        onOpenRun={(runId) => {
          setInspectionTarget(null);
          navigate(`/runs/${runId}`);
        }}
      />

      {data.id ? (
        <KnowledgeVersionsDrawer
          open={versionsOpen}
          projectId={projectId ?? ''}
          knowledgeId={data.id}
          onClose={() => setVersionsOpen(false)}
          onRestored={(next) => {
            setData(next);
            void refreshChecks();
            void refreshList();
          }}
        />
      ) : null}
    </Space>
  );
}
