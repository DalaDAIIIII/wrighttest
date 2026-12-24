import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Drawer, Popconfirm, Space, Tag, Typography, message } from 'antd';
import { useTranslation } from 'react-i18next';
import { EmptyState, ErrorState, LoadingState, StatusBadge } from '../../design-system';
import { diffKnowledgeVersion, listKnowledgeVersions, restoreKnowledgeVersion } from '../../api/client';
import type { KnowledgeResponse, KnowledgeVersionDiff, KnowledgeVersionSummary } from '../../types';

const { Text } = Typography;

function short(value: string, limit = 160) {
  if (value.length <= limit) return value;
  return `${value.slice(0, limit)}…`;
}

interface Props {
  open: boolean;
  projectId: string;
  knowledgeId: string;
  onClose: () => void;
  onRestored: (response: KnowledgeResponse) => void;
}

export default function KnowledgeVersionsDrawer({ open, projectId, knowledgeId, onClose, onRestored }: Props) {
  const { t } = useTranslation();
  const [versions, setVersions] = useState<KnowledgeVersionSummary[]>([]);
  const [retention, setRetention] = useState(30);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [diff, setDiff] = useState<KnowledgeVersionDiff | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const response = await listKnowledgeVersions(projectId, knowledgeId);
      setVersions(response.items);
      setRetention(response.retention);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [projectId, knowledgeId]);

  useEffect(() => {
    if (!open) return;
    setActiveId(null);
    setDiff(null);
    void load();
  }, [open, load]);

  const openDiff = async (versionId: string) => {
    if (activeId === versionId) {
      setActiveId(null);
      setDiff(null);
      return;
    }
    setActiveId(versionId);
    setDiff(null);
    setDiffLoading(true);
    try {
      setDiff(await diffKnowledgeVersion(projectId, knowledgeId, versionId, 'current'));
    } catch {
      message.error(t('knowledge.versionsDiffFailed'));
      setActiveId(null);
    } finally {
      setDiffLoading(false);
    }
  };

  const restore = async (versionId: string) => {
    setRestoringId(versionId);
    try {
      const response = await restoreKnowledgeVersion(projectId, knowledgeId, versionId);
      message.success(t('knowledge.restoreSuccess'));
      onRestored(response);
      setActiveId(null);
      setDiff(null);
      await load();
    } catch {
      message.error(t('knowledge.restoreFailed'));
    } finally {
      setRestoringId(null);
    }
  };

  const renderFieldChanges = (fields: KnowledgeVersionDiff['meta']) => (
    <div className="wt-knowledge-diff-fields">
      {fields.map((field) => (
        <div key={field.field} className="wt-knowledge-diff-field">
          <Text code>{field.field}</Text>
          <Text type="secondary" className="wt-knowledge-diff-value">{short(field.from) || '—'}</Text>
          <span className="wt-knowledge-diff-arrow">→</span>
          <Text className="wt-knowledge-diff-value">{short(field.to) || '—'}</Text>
        </div>
      ))}
    </div>
  );

  return (
    <Drawer
      open={open}
      title={t('knowledge.versionsTitle')}
      onClose={onClose}
      size="min(820px, 100vw)"
      destroyOnHidden
    >
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        <Alert type="info" showIcon message={t('knowledge.versionsHint', { count: retention })} />

        {loading ? (
          <LoadingState label={t('common.loading')} rows={4} />
        ) : failed ? (
          <ErrorState
            title={t('knowledge.versionsLoadFailed')}
            retryLabel={t('common.tryAgain')}
            onRetry={() => void load()}
          />
        ) : versions.length === 0 ? (
          <EmptyState title={t('knowledge.versionsEmpty')} description={t('knowledge.versionsEmptyDescription')} />
        ) : (
          <div className="wt-knowledge-version-list">
            {versions.map((version) => (
              <div key={version.id} className="wt-knowledge-version-row">
                <div className="wt-knowledge-version-row__main">
                  <Space size={8} wrap>
                    <Text strong>{version.version || '—'}</Text>
                    <Text>{version.name}</Text>
                    <Tag>{t('knowledge.versionPagesFeatures', { pages: version.pages, features: version.features })}</Tag>
                  </Space>
                  <Text type="secondary">{new Date(version.createdAt).toLocaleString()}</Text>
                </div>
                <Space size={4} wrap>
                  <Button type="link" size="small" onClick={() => void openDiff(version.id)}>
                    {activeId === version.id ? t('knowledge.hideDiff') : t('knowledge.viewDiff')}
                  </Button>
                  <Popconfirm
                    title={t('knowledge.restoreConfirmTitle')}
                    description={t('knowledge.restoreConfirmDescription')}
                    okText={t('knowledge.restoreVersion')}
                    cancelText={t('common.cancel')}
                    onConfirm={() => void restore(version.id)}
                  >
                    <Button type="link" size="small" danger loading={restoringId === version.id}>
                      {t('knowledge.restoreVersion')}
                    </Button>
                  </Popconfirm>
                </Space>

                {activeId === version.id ? (
                  <div className="wt-knowledge-diff">
                    {diffLoading ? (
                      <Text type="secondary">{t('common.loading')}</Text>
                    ) : diff ? (
                      <Space direction="vertical" size="small" style={{ width: '100%' }}>
                        <Space size={8} wrap>
                          <Text strong>{t('knowledge.diffAgainstCurrent')}</Text>
                          <StatusBadge
                            tone={
                              diff.summary.featuresChanged + diff.summary.pagesChanged > 0
                                ? 'warning'
                                : 'success'
                            }
                            label={t('knowledge.diffSummary', {
                              pagesAdded: diff.summary.pagesAdded,
                              pagesRemoved: diff.summary.pagesRemoved,
                              pagesChanged: diff.summary.pagesChanged,
                              featuresAdded: diff.summary.featuresAdded,
                              featuresRemoved: diff.summary.featuresRemoved,
                              featuresChanged: diff.summary.featuresChanged
                            })}
                          />
                        </Space>

                        {diff.meta.length > 0 ? (
                          <div>
                            <Text strong>{t('knowledge.diffMeta')}</Text>
                            {renderFieldChanges(diff.meta)}
                          </div>
                        ) : null}

                        {diff.pages.added.length + diff.pages.removed.length + diff.pages.changed.length > 0 ? (
                          <div>
                            <Text strong>{t('knowledge.diffPages')}</Text>
                            <ul className="wt-knowledge-diff-list">
                              {diff.pages.added.map((page) => (
                                <li key={`page-add-${page.id}`}>
                                  <Tag color="green">+</Tag>
                                  <Text>{page.name}</Text>
                                </li>
                              ))}
                              {diff.pages.removed.map((page) => (
                                <li key={`page-del-${page.id}`}>
                                  <Tag color="red">-</Tag>
                                  <Text delete>{page.name}</Text>
                                </li>
                              ))}
                              {diff.pages.changed.map((page) => (
                                <li key={`page-chg-${page.id}`}>
                                  <Tag color="gold">~</Tag>
                                  <Text>{page.name}</Text>
                                  {renderFieldChanges(page.fields)}
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null}

                        {diff.features.added.length + diff.features.removed.length + diff.features.changed.length > 0 ? (
                          <div>
                            <Text strong>{t('knowledge.diffFeatures')}</Text>
                            <ul className="wt-knowledge-diff-list">
                              {diff.features.added.map((feature) => (
                                <li key={`feature-add-${feature.pageId}-${feature.id}`}>
                                  <Tag color="green">+</Tag>
                                  <Text>{feature.pageName} / {feature.name}</Text>
                                </li>
                              ))}
                              {diff.features.removed.map((feature) => (
                                <li key={`feature-del-${feature.pageId}-${feature.id}`}>
                                  <Tag color="red">-</Tag>
                                  <Text delete>{feature.pageName} / {feature.name}</Text>
                                </li>
                              ))}
                              {diff.features.changed.map((feature) => (
                                <li key={`feature-chg-${feature.pageId}-${feature.id}`}>
                                  <Tag color="gold">~</Tag>
                                  <Text>{feature.pageName} / {feature.name}</Text>
                                  {renderFieldChanges(feature.fields)}
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null}

                        {diff.meta.length === 0
                          && diff.pages.added.length + diff.pages.removed.length + diff.pages.changed.length === 0
                          && diff.features.added.length + diff.features.removed.length + diff.features.changed.length === 0 ? (
                          <Text type="secondary">{t('knowledge.diffEmpty')}</Text>
                        ) : null}
                      </Space>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </Space>
    </Drawer>
  );
}
