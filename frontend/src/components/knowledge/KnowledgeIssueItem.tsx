import { Space, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import type { KnowledgeIssue } from '../../types';

const { Text } = Typography;

export default function KnowledgeIssueItem({ issue }: { issue: KnowledgeIssue }) {
  const { t } = useTranslation();
  const message = t(`knowledge.issue.${issue.code}`, {
    detail: issue.detail ?? '',
    BASE_URL: '{{BASE_URL}}',
    defaultValue: issue.code
  });

  return (
    <Space size={6} wrap>
      {typeof issue.stepIndex === 'number' ? (
        <Text type="secondary">{t('knowledge.atStep', { index: issue.stepIndex + 1 })}</Text>
      ) : null}
      <span>{message}</span>
    </Space>
  );
}
