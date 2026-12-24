import { Alert, Button, Modal, Select, Space, Tag, Typography } from 'antd';
import { LoadingOutlined } from '@ant-design/icons';
import { useTranslation } from 'react-i18next';
import { StatusBadge } from '../../design-system';
import type { Environment, Step, TestRun } from '../../types';

const { Text } = Typography;

type TrialStepRow = {
  index: number;
  action: string;
  status: 'passed' | 'failed' | 'pending';
  durationMs?: number | null;
  error?: string | null;
};

function buildRows(run: TestRun | null, steps: Step[]): TrialStepRow[] {
  if (run?.stepResults?.length) {
    return run.stepResults.map((result) => ({
      index: result.index,
      action: result.action,
      status: result.status,
      durationMs: result.durationMs,
      error: result.error
    }));
  }
  const currentStep = run?.currentStep ?? 0;
  return steps.map((step, index) => ({
    index,
    action: step.action,
    status:
      run?.status === 'FAILED' && currentStep === index + 1
        ? 'failed'
        : index + 1 < currentStep
          ? 'passed'
          : 'pending'
  }));
}

interface Props {
  open: boolean;
  featureName: string;
  steps: Step[];
  environments: Environment[];
  environmentId?: string;
  onEnvironmentChange: (value?: string) => void;
  starting: boolean;
  error: string | null;
  run: TestRun | null;
  onStart: () => void;
  onClose: () => void;
  onOpenResult: () => void;
}

export default function KnowledgeTrialModal({
  open,
  featureName,
  steps,
  environments,
  environmentId,
  onEnvironmentChange,
  starting,
  error,
  run,
  onStart,
  onClose,
  onOpenResult
}: Props) {
  const { t } = useTranslation();
  const started = Boolean(run);
  const rows = buildRows(run, steps);

  const statusText = (status: TestRun['status']) => {
    if (status === 'PENDING') return t('knowledge.trialPending');
    if (status === 'RUNNING') return t('knowledge.trialRunning');
    if (status === 'PASSED') return t('knowledge.trialPassed');
    return t('knowledge.trialFailed');
  };

  const footer = started ? (
    <Space wrap>
      <Button onClick={onOpenResult}>{t('knowledge.trialOpenResult')}</Button>
      <Button type="primary" onClick={onClose}>{t('common.close')}</Button>
    </Space>
  ) : (
    <Space wrap>
      <Button onClick={onClose} disabled={starting}>{t('common.cancel')}</Button>
      <Button type="primary" loading={starting} onClick={onStart}>{t('knowledge.trialStart')}</Button>
    </Space>
  );

  return (
    <Modal
      open={open}
      title={t('knowledge.trialTitle', { name: featureName })}
      onCancel={onClose}
      footer={footer}
      width="min(720px, 100vw)"
      destroyOnHidden
    >
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        {!started ? (
          <>
            <div className="wt-knowledge-field">
              <Text type="secondary">{t('knowledge.trialEnvironment')}</Text>
              <Select
                allowClear
                aria-label={t('knowledge.trialEnvironment')}
                placeholder={t('knowledge.trialNoEnvironment')}
                value={environmentId}
                onChange={(value?: string) => onEnvironmentChange(value)}
                options={environments.map((env) => ({ value: env.id, label: env.name }))}
              />
            </div>
            <Alert type="info" showIcon message={t('knowledge.trialHint')} />
          </>
        ) : null}

        {error ? <Alert type="error" showIcon message={error} /> : null}

        {run ? (
          <>
            <Space wrap size={[12, 8]}>
              <StatusBadge status={run.status} label={statusText(run.status)} />
              {run.status === 'PENDING' || run.status === 'RUNNING' ? <LoadingOutlined /> : null}
              {run.durationMs != null ? (
                <Text type="secondary">{t('common.duration')}: {(run.durationMs / 1000).toFixed(2)}s</Text>
              ) : null}
            </Space>
            {run.error ? (
              <Alert
                type="error"
                showIcon
                message={<span className="wt-knowledge-trial-error">{run.error}</span>}
              />
            ) : null}
            {rows.length > 0 ? (
              <div className="wt-knowledge-trial-steps">
                <Text strong>{t('knowledge.trialSteps')}</Text>
                <ol className="wt-knowledge-trial-step-list">
                  {rows.map((row) => (
                    <li key={row.index} className="wt-knowledge-trial-step">
                      <span className="wt-knowledge-trial-step__index" aria-hidden="true">{row.index + 1}</span>
                      <div className="wt-knowledge-trial-step__body">
                        <Space size={8} wrap>
                          <Tag>{row.action}</Tag>
                          <StatusBadge
                            status={row.status === 'passed' ? 'PASSED' : row.status === 'failed' ? 'FAILED' : 'PENDING'}
                            label={t(
                              row.status === 'passed'
                                ? 'common.passed'
                                : row.status === 'failed'
                                  ? 'common.failed'
                                  : 'knowledge.trialStepPending'
                            )}
                          />
                          {row.durationMs != null ? (
                            <Text type="secondary">{(row.durationMs / 1000).toFixed(2)}s</Text>
                          ) : null}
                        </Space>
                        {row.error ? (
                          <Text type="danger" className="wt-knowledge-trial-step__error">{row.error}</Text>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            ) : null}
          </>
        ) : null}
      </Space>
    </Modal>
  );
}
