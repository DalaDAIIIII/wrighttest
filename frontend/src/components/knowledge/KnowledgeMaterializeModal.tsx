import { useEffect, useState } from 'react';
import { Alert, Button, Checkbox, Modal, Select, Space, Tag, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { StatusBadge } from '../../design-system';
import { materializeKnowledgeChecks } from '../../api/client';
import type { Environment, KnowledgeMaterializeResult, KnowledgePageModel } from '../../types';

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
  onOpenCheck: (testId: string) => void;
  onCompleted: () => void;
}

export default function KnowledgeMaterializeModal({
  open,
  projectId,
  knowledgeId,
  page,
  initialFeatureIds,
  environments,
  defaultEnvironmentId,
  onClose,
  onOpenCheck,
  onCompleted
}: Props) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<string[]>([]);
  const [environmentId, setEnvironmentId] = useState<string | undefined>(defaultEnvironmentId);
  const [overwrite, setOverwrite] = useState(false);
  const [verify, setVerify] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<KnowledgeMaterializeResult | null>(null);

  useEffect(() => {
    if (!open) return;
    const valid = new Set((page?.features ?? []).filter((feature) => feature.validation.valid).map((feature) => feature.id));
    const preset = initialFeatureIds.filter((id) => valid.has(id));
    setSelected(preset.length > 0 ? preset : [...valid]);
    setEnvironmentId(defaultEnvironmentId);
    setOverwrite(false);
    setVerify(true);
    setSubmitting(false);
    setError(null);
    setResult(null);
  }, [open, page, initialFeatureIds, defaultEnvironmentId]);

  const options = (page?.features ?? []).map((feature) => ({
    value: feature.id,
    disabled: !feature.validation.valid,
    label: feature.validation.valid ? feature.name : `${feature.name} · ${t('knowledge.invalid')}`
  }));

  const submit = async () => {
    if (!page || selected.length === 0) {
      setError(t('knowledge.generateSelectRequired'));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const response = await materializeKnowledgeChecks(projectId, knowledgeId, {
        pageId: page.id,
        featureIds: selected,
        ...(environmentId ? { environmentId } : {}),
        overwrite,
        verify
      });
      setResult(response);
      onCompleted();
    } catch (requestError) {
      const detail = requestError && typeof requestError === 'object' && 'response' in requestError
        ? (requestError as { response?: { data?: { error?: unknown } } }).response?.data?.error
        : undefined;
      setError(typeof detail === 'string' && detail.trim() ? detail : t('knowledge.generateFailed'));
    } finally {
      setSubmitting(false);
    }
  };

  const footer = result ? (
    <Button type="primary" onClick={onClose}>{t('knowledge.generateDone')}</Button>
  ) : (
    <Space wrap>
      <Button onClick={onClose} disabled={submitting}>{t('common.cancel')}</Button>
      <Button type="primary" loading={submitting} disabled={selected.length === 0} onClick={() => void submit()}>
        {t('knowledge.generateSubmit')}
      </Button>
    </Space>
  );

  return (
    <Modal
      open={open}
      title={t('knowledge.generateTitle', { name: page?.name ?? '' })}
      onCancel={onClose}
      footer={footer}
      width="min(720px, 100vw)"
      destroyOnHidden
    >
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        {error ? <Alert type="error" showIcon message={error} /> : null}

        {result ? (
          <>
            <Alert
              type={result.summary.skipped > 0 ? 'warning' : 'success'}
              showIcon
              message={t('knowledge.generateSummary', {
                created: result.summary.created,
                updated: result.summary.updated,
                skipped: result.summary.skipped
              })}
            />
            {result.verification ? (
              <Alert
                type={result.verification.failed + result.verification.issues > 0 ? 'warning' : 'info'}
                showIcon
                message={t('knowledge.generateVerifySummary', {
                  valid: result.verification.valid,
                  repaired: result.verification.repaired,
                  issues: result.verification.issues,
                  unverified: result.verification.unverified,
                  failed: result.verification.failed
                })}
              />
            ) : null}
            <div className="wt-knowledge-materialize-result">
              {result.items.map((item) => (
                <div key={`${item.pageId}/${item.featureId}`} className="wt-knowledge-materialize-row">
                  <Space size={8} wrap>
                    <Text strong>{item.featureName}</Text>
                    <Tag color={item.status === 'created' ? 'green' : item.status === 'updated' ? 'blue' : 'default'}>
                      {t(
                        item.status === 'created'
                          ? 'knowledge.generateStatusCreated'
                          : item.status === 'updated'
                            ? 'knowledge.generateStatusUpdated'
                            : 'knowledge.generateStatusSkipped'
                      )}
                    </Tag>
                    {item.verification ? (
                      <Tag
                        color={
                          item.verification.status === 'valid'
                            ? 'green'
                            : item.verification.status === 'repaired'
                              ? 'blue'
                              : item.verification.status === 'issues'
                                ? 'orange'
                                : item.verification.status === 'failed'
                                  ? 'red'
                                  : 'default'
                        }
                      >
                        {t(
                          item.verification.status === 'valid'
                            ? 'knowledge.verifyStatusValid'
                            : item.verification.status === 'repaired'
                              ? 'knowledge.verifyStatusRepaired'
                              : item.verification.status === 'issues'
                                ? 'knowledge.verifyStatusIssues'
                                : item.verification.status === 'failed'
                                  ? 'knowledge.verifyStatusFailed'
                                  : 'knowledge.verifyStatusUnverified'
                        )}
                      </Tag>
                    ) : null}
                  </Space>
                  {item.status === 'skipped' && item.issues?.length ? (
                    <Text type="secondary">
                      {item.issues.map((issue) => t(`knowledge.issue.${issue.code}`, { defaultValue: issue.code })).join(' · ')}
                    </Text>
                  ) : null}
                  {item.verification?.repairedSteps?.length ? (
                    <Text type="secondary">
                      {t('knowledge.verifyRepairedSteps', { count: item.verification.repairedSteps.length })}
                    </Text>
                  ) : null}
                  {item.verification?.issues?.length ? (
                    <Text type="secondary">
                      {t('knowledge.verifyIssuesCount', { count: item.verification.issues.length })}
                    </Text>
                  ) : null}
                  {item.verification?.status === 'repaired' && !item.verification.valid ? (
                    <Text type="warning">{t('knowledge.verifyRepairedUnconfirmed')}</Text>
                  ) : null}
                  {item.testId && item.status !== 'skipped' ? (
                    <Button type="link" size="small" onClick={() => onOpenCheck(item.testId as string)}>
                      {t('knowledge.openCheck')}
                    </Button>
                  ) : null}
                </div>
              ))}
            </div>
          </>
        ) : (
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

            <div className="wt-knowledge-field">
              <Text type="secondary">{t('knowledge.generateOverwrite')}</Text>
              <Checkbox checked={overwrite} onChange={(event) => setOverwrite(event.target.checked)}>
                {t('knowledge.generateOverwriteHint')}
              </Checkbox>
            </div>

            <div className="wt-knowledge-field">
              <Checkbox checked={verify} onChange={(event) => setVerify(event.target.checked)}>
                {t('knowledge.generateVerify')}
              </Checkbox>
              <Text type="secondary">{t('knowledge.generateVerifyHint')}</Text>
            </div>

            <Alert type="info" showIcon message={t('knowledge.generateHint')} />
            {selected.length === 0 ? (
              <StatusBadge tone="warning" label={t('knowledge.generateSelectRequired')} />
            ) : null}
          </>
        )}
      </Space>
    </Modal>
  );
}
