import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Checkbox, Modal, Select, Space, Tag, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { LoadingOutlined } from '@ant-design/icons';
import { StatusBadge } from '../../design-system';
import { getRun, startKnowledgeBatchTrial } from '../../api/client';
import type { Environment, KnowledgeBatchTrialItem, KnowledgePageModel, TestRun } from '../../types';

const { Text } = Typography;

interface Props {
  open: boolean;
  projectId: string;
  knowledgeId: string;
  page: KnowledgePageModel | null;
  initialFeatureIds: string[];
  environments: Environment[];
  defaultEnvironmentId?: string;
  onClose: () => void;
  onOpenRun: (runId: string) => void;
}

export default function KnowledgeInspectionModal({
  open,
  projectId,
  knowledgeId,
  page,
  initialFeatureIds,
  environments,
  defaultEnvironmentId,
  onClose,
  onOpenRun
}: Props) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<string[]>([]);
  const [environmentId, setEnvironmentId] = useState<string | undefined>(defaultEnvironmentId);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<KnowledgeBatchTrialItem[]>([]);
  const [runs, setRuns] = useState<Record<string, TestRun>>({});
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!open) {
      if (pollTimer.current) clearTimeout(pollTimer.current);
      return;
    }
    const valid = new Set((page?.features ?? []).filter((feature) => feature.validation.valid).map((feature) => feature.id));
    const preset = initialFeatureIds.filter((id) => valid.has(id));
    setSelected(preset.length > 0 ? preset : [...valid]);
    setEnvironmentId(defaultEnvironmentId);
    setStarting(false);
    setError(null);
    setItems([]);
    setRuns({});
  }, [open, page, initialFeatureIds, defaultEnvironmentId]);

  useEffect(() => () => {
    if (pollTimer.current) clearTimeout(pollTimer.current);
  }, []);

  useEffect(() => {
    if (!open || items.length === 0) return;
    const pending = items
      .filter((item) => item.testRunId)
      .map((item) => item.testRunId as string)
      .filter((runId) => {
        const run = runs[runId];
        return !run || run.status === 'PENDING' || run.status === 'RUNNING';
      });
    if (pending.length === 0) {
      if (pollTimer.current) clearTimeout(pollTimer.current);
      return;
    }
    pollTimer.current = setTimeout(() => {
      void Promise.all(
        pending.map(async (runId) => {
          try {
            const run = await getRun(runId);
            setRuns((current) => ({ ...current, [runId]: run }));
          } catch {
            // Keep the previous state; the next poll retries.
          }
        })
      );
    }, 1500);
    return () => {
      if (pollTimer.current) clearTimeout(pollTimer.current);
    };
  }, [open, items, runs]);

  const options = (page?.features ?? []).map((feature) => ({
    value: feature.id,
    disabled: !feature.validation.valid,
    label: feature.validation.valid ? feature.name : `${feature.name} · ${t('knowledge.invalid')}`
  }));

  const start = async () => {
    if (!page || selected.length === 0) {
      setError(t('knowledge.generateSelectRequired'));
      return;
    }
    setStarting(true);
    setError(null);
    try {
      const response = await startKnowledgeBatchTrial(projectId, knowledgeId, {
        pageId: page.id,
        featureIds: selected,
        ...(environmentId ? { environmentId } : {})
      });
      setItems(response.items);
    } catch {
      setError(t('knowledge.inspectionFailed'));
    } finally {
      setStarting(false);
    }
  };

  const started = items.length > 0;
  const finishedCount = items.filter((item) => {
    if (item.status === 'skipped') return true;
    const run = item.testRunId ? runs[item.testRunId] : undefined;
    return run ? run.status !== 'PENDING' && run.status !== 'RUNNING' : false;
  }).length;
  const passedCount = items.filter((item) => {
    const run = item.testRunId ? runs[item.testRunId] : undefined;
    return run?.status === 'PASSED';
  }).length;
  const failedCount = items.filter((item) => {
    const run = item.testRunId ? runs[item.testRunId] : undefined;
    return run?.status === 'FAILED';
  }).length;
  const allFinished = started && finishedCount === items.length;

  const footer = started ? (
    <Space wrap>
      {!allFinished ? <Text type="secondary">{t('knowledge.inspectionProgress', { done: finishedCount, total: items.length })}</Text> : null}
      <Button type="primary" onClick={onClose}>{t('common.close')}</Button>
    </Space>
  ) : (
    <Space wrap>
      <Button onClick={onClose} disabled={starting}>{t('common.cancel')}</Button>
      <Button type="primary" loading={starting} disabled={selected.length === 0} onClick={() => void start()}>
        {t('knowledge.inspectionStart')}
      </Button>
    </Space>
  );

  return (
    <Modal
      open={open}
      title={t('knowledge.inspectionTitle', { name: page?.name ?? '' })}
      onCancel={onClose}
      footer={footer}
      width="min(760px, 100vw)"
      destroyOnHidden
    >
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        {error ? <Alert type="error" showIcon message={error} /> : null}

        {!started ? (
          <>
            <Space direction="vertical" size={8} style={{ width: '100%' }}>
              <Text strong>{t('knowledge.generateFeatures')}</Text>
              <Checkbox.Group
                value={selected}
                onChange={(values) => setSelected(values.map((value) => String(value)))}
                style={{ width: '100%' }}
              >
                <Space direction="vertical" size={6} style={{ width: '100%' }}>
                  {options.map((option) => (
                    <Checkbox key={option.value} value={option.value} disabled={option.disabled}>
                      {option.label}
                    </Checkbox>
                  ))}
                </Space>
              </Checkbox.Group>
            </Space>

            <div className="wt-knowledge-field">
              <Text type="secondary">{t('knowledge.trialEnvironment')}</Text>
              <Select
                allowClear
                aria-label={t('knowledge.trialEnvironment')}
                placeholder={t('knowledge.trialNoEnvironment')}
                value={environmentId}
                onChange={(value?: string) => setEnvironmentId(value)}
                options={environments.map((env) => ({ value: env.id, label: env.name }))}
              />
            </div>

            <Alert type="info" showIcon message={t('knowledge.inspectionHint')} />
          </>
        ) : (
          <>
            <Space wrap size={[12, 8]}>
              <StatusBadge tone={allFinished ? (failedCount > 0 ? 'danger' : 'success') : 'info'} label={t('knowledge.inspectionSummary', { passed: passedCount, failed: failedCount, total: items.length })} />
              {!allFinished ? <LoadingOutlined /> : null}
            </Space>
            <div className="wt-knowledge-inspection-list">
              {items.map((item) => {
                const run = item.testRunId ? runs[item.testRunId] : undefined;
                const pending = item.status === 'started' && (!run || run.status === 'PENDING' || run.status === 'RUNNING');
                return (
                  <div key={`${item.pageId}/${item.featureId}`} className="wt-knowledge-inspection-row">
                    <div className="wt-knowledge-inspection-row__head">
                      <Text strong>{item.featureName}</Text>
                      {item.status === 'skipped' ? (
                        <Tag>{t('knowledge.generateStatusSkipped')}</Tag>
                      ) : pending ? (
                        <Space size={6}>
                          <Tag>{t('knowledge.trialRunning')}</Tag>
                          <LoadingOutlined />
                        </Space>
                      ) : run ? (
                        <StatusBadge
                          status={run.status}
                          label={t(run.status === 'PASSED' ? 'knowledge.trialPassed' : 'knowledge.trialFailed')}
                        />
                      ) : null}
                      {run?.durationMs != null ? (
                        <Text type="secondary">{(run.durationMs / 1000).toFixed(2)}s</Text>
                      ) : null}
                      {run ? (
                        <Button type="link" size="small" onClick={() => onOpenRun(run.id)}>
                          {t('knowledge.openRun')}
                        </Button>
                      ) : null}
                    </div>
                    {item.status === 'skipped' && (item.detail || item.issues?.length) ? (
                      <Text type="secondary" className="wt-knowledge-inspection-row__detail">
                        {item.detail
                          ?? (item.issues ?? [])
                            .map((issue) => t(`knowledge.issue.${issue.code}`, { defaultValue: issue.code }))
                            .join(' · ')}
                      </Text>
                    ) : null}
                    {run?.error ? (
                      <Text type="danger" className="wt-knowledge-inspection-row__detail">{run.error}</Text>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </Space>
    </Modal>
  );
}
