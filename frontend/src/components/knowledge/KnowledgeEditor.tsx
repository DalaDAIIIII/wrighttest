import { useState } from 'react';
import { Alert, Button, Card, Checkbox, Collapse, Input, Select, Space, Typography } from 'antd';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { useTranslation } from 'react-i18next';
import StepEditor from '../StepEditor';
import KnowledgeIssueItem from './KnowledgeIssueItem';
import { EmptyState, SectionCard, StatusBadge } from '../../design-system';
import type { DatabaseConnection, KnowledgeDocument, KnowledgeFeatureDocument, KnowledgePageDocument, KnowledgeResponse, Step } from '../../types';
import type { ProjectVariable } from '../../api/client';

const { Text } = Typography;

const EDITABLE_ACTIONS = new Set([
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

function uniqueId(prefix: string, used: Array<string | undefined>) {
  const taken = new Set(used.filter((id): id is string => typeof id === 'string' && id.length > 0));
  let index = used.length + 1;
  while (taken.has(`${prefix}-${index}`)) index += 1;
  return `${prefix}-${index}`;
}

interface Props {
  value: KnowledgeDocument;
  onChange: (next: KnowledgeDocument) => void;
  validation: KnowledgeResponse | null;
  projectVariables: ProjectVariable[];
  databaseConnections: DatabaseConnection[];
  projectId: string;
}

export default function KnowledgeEditor({ value, onChange, validation, projectVariables, databaseConnections, projectId }: Props) {
  const { t } = useTranslation();
  const [activePageKeys, setActivePageKeys] = useState<string[]>(() => ((value.pages?.length ?? 0) > 0 ? ['page-0'] : []));
  const pages = value.pages ?? [];
  const validationPages = validation && validation.knowledge.pages.length === pages.length ? validation.knowledge.pages : [];

  const updatePages = (updater: (current: KnowledgePageDocument[]) => KnowledgePageDocument[]) => {
    onChange({ ...value, pages: updater(pages) });
  };

  const updatePage = (pageIndex: number, updater: (page: KnowledgePageDocument) => KnowledgePageDocument) => {
    updatePages((current) => current.map((page, index) => (index === pageIndex ? updater(page) : page)));
  };

  const updateFeature = (
    pageIndex: number,
    featureIndex: number,
    updater: (feature: KnowledgeFeatureDocument) => KnowledgeFeatureDocument
  ) => {
    updatePage(pageIndex, (page) => ({
      ...page,
      features: (page.features ?? []).map((feature, index) => (index === featureIndex ? updater(feature) : feature))
    }));
  };

  const addPage = () => {
    const id = uniqueId('page', pages.map((page) => page.id));
    updatePages((current) => [
      ...current,
      { id, name: '', description: '', url: '{{BASE_URL}}/', requiresAuth: false, aliases: [], features: [] }
    ]);
    setActivePageKeys((current) => [...current, `page-${pages.length}`]);
  };

  const removePage = (pageIndex: number) => {
    updatePages((current) => current.filter((_, index) => index !== pageIndex));
    setActivePageKeys((current) => current.flatMap((key) => {
      if (!key.startsWith('page-')) return [key];
      const index = Number(key.slice('page-'.length));
      if (!Number.isInteger(index)) return [key];
      if (index === pageIndex) return [];
      return [index > pageIndex ? `page-${index - 1}` : key];
    }));
  };

  const addFeature = (pageIndex: number) => {
    const id = uniqueId('feature', pages.flatMap((page) => (page.features ?? []).map((feature) => feature.id)));
    updatePage(pageIndex, (page) => {
      const url = page.url ?? '';
      const step: Step = { action: 'goto', value: url || '{{BASE_URL}}' };
      return {
        ...page,
        features: [
          ...(page.features ?? []),
          { id, name: '', description: '', aliases: [], template: { ...(url ? { url } : {}), steps: [step] } }
        ]
      };
    });
  };

  const removeFeature = (pageIndex: number, featureIndex: number) => {
    updatePage(pageIndex, (page) => ({
      ...page,
      features: (page.features ?? []).filter((_, index) => index !== featureIndex)
    }));
  };

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <SectionCard title={t('knowledge.settingsTitle')}>
        <div className="wt-knowledge-form-grid">
          <div className="wt-knowledge-field">
            <Text type="secondary">{t('knowledge.name')}</Text>
            <Input
              aria-label={t('knowledge.name')}
              value={value.name}
              onChange={(event) => onChange({ ...value, name: event.target.value })}
            />
          </div>
          <div className="wt-knowledge-field">
            <Text type="secondary">{t('knowledge.version')}</Text>
            <Input
              aria-label={t('knowledge.version')}
              value={value.version ?? ''}
              onChange={(event) => onChange({ ...value, version: event.target.value })}
            />
          </div>
          <div className="wt-knowledge-field">
            <Text type="secondary">{t('knowledge.defaultProject')}</Text>
            <Input
              aria-label={t('knowledge.defaultProject')}
              value={value.defaultProjectName ?? ''}
              onChange={(event) => onChange({ ...value, defaultProjectName: event.target.value })}
            />
          </div>
          <div className="wt-knowledge-field">
            <Text type="secondary">{t('knowledge.defaultEnvironment')}</Text>
            <Input
              aria-label={t('knowledge.defaultEnvironment')}
              value={value.defaultEnvironmentName ?? ''}
              onChange={(event) => onChange({ ...value, defaultEnvironmentName: event.target.value })}
            />
          </div>
          <div className="wt-knowledge-field wt-knowledge-field--full">
            <Text type="secondary">{t('knowledge.description')}</Text>
            <Input.TextArea
              aria-label={t('knowledge.description')}
              autoSize={{ minRows: 2, maxRows: 4 }}
              value={value.description ?? ''}
              onChange={(event) => onChange({ ...value, description: event.target.value })}
            />
          </div>
          <div className="wt-knowledge-field wt-knowledge-field--full">
            <Text type="secondary">{t('knowledge.globalRules')}</Text>
            <Input.TextArea
              aria-label={t('knowledge.globalRules')}
              autoSize={{ minRows: 3, maxRows: 8 }}
              placeholder={t('knowledge.globalRulesPlaceholder')}
              value={(value.globalAssertionRules ?? []).join('\n')}
              onChange={(event) => onChange({ ...value, globalAssertionRules: event.target.value.split('\n') })}
            />
          </div>
        </div>
      </SectionCard>

      <SectionCard
        title={t('knowledge.pagesTitle')}
        extra={<Button icon={<PlusOutlined />} onClick={addPage}>{t('knowledge.addPage')}</Button>}
      >
        {pages.length === 0 ? (
          <EmptyState title={t('knowledge.noPages')} description={t('knowledge.noPagesDescription')} />
        ) : (
          <Collapse
            className="wt-knowledge-collapse"
            activeKey={activePageKeys}
            onChange={(keys) => setActivePageKeys(Array.isArray(keys) ? keys : [keys])}
            items={pages.map((page, pageIndex) => {
              const validatedPage = validationPages[pageIndex];
              const pageIssues = validatedPage?.validation.issues ?? [];
              const pageFeatures = page.features ?? [];
              const validatedFeatures = validatedPage && validatedPage.features.length === pageFeatures.length
                ? validatedPage.features
                : [];

              return {
                key: `page-${pageIndex}`,
                label: (
                  <Space size={8} wrap>
                    <Text strong>{page.name || t('knowledge.untitledPage')}</Text>
                    <Text code type="secondary">{page.id || '—'}</Text>
                    {validatedPage ? (
                      <StatusBadge
                        tone={validatedPage.validation.valid ? 'success' : 'danger'}
                        label={t(validatedPage.validation.valid ? 'knowledge.valid' : 'knowledge.invalid')}
                      />
                    ) : null}
                  </Space>
                ),
                extra: (
                  <Button
                    size="small"
                    type="text"
                    danger
                    icon={<DeleteOutlined />}
                    aria-label={t('knowledge.removePage')}
                    onClick={(event) => {
                      event.stopPropagation();
                      removePage(pageIndex);
                    }}
                  />
                ),
                children: (
                  <div className="wt-knowledge-editor-page">
                    <div className="wt-knowledge-form-grid">
                      <div className="wt-knowledge-field">
                        <Text type="secondary">{t('knowledge.id')}</Text>
                        <Input
                          aria-label={t('knowledge.id')}
                          placeholder={t('knowledge.idPlaceholder')}
                          value={page.id}
                          onChange={(event) => updatePage(pageIndex, (current) => ({ ...current, id: event.target.value }))}
                        />
                      </div>
                      <div className="wt-knowledge-field">
                        <Text type="secondary">{t('knowledge.name')}</Text>
                        <Input
                          aria-label={t('knowledge.name')}
                          value={page.name}
                          onChange={(event) => updatePage(pageIndex, (current) => ({ ...current, name: event.target.value }))}
                        />
                      </div>
                      <div className="wt-knowledge-field">
                        <Text type="secondary">{t('knowledge.url')}</Text>
                        <Input
                          aria-label={t('knowledge.url')}
                          placeholder={t('knowledge.urlPlaceholder')}
                          value={page.url ?? ''}
                          onChange={(event) => updatePage(pageIndex, (current) => ({ ...current, url: event.target.value }))}
                        />
                        <Text type="secondary" className="wt-knowledge-field__hint">{t('knowledge.urlHint')}</Text>
                      </div>
                      <div className="wt-knowledge-field">
                        <Text type="secondary">{t('knowledge.authRequirement')}</Text>
                        <Checkbox
                          checked={Boolean(page.requiresAuth)}
                          onChange={(event) => updatePage(pageIndex, (current) => ({ ...current, requiresAuth: event.target.checked }))}
                        >
                          {t('knowledge.requiresAuth')}
                        </Checkbox>
                      </div>
                      <div className="wt-knowledge-field">
                        <Text type="secondary">{t('knowledge.aliases')}</Text>
                        <Select
                          mode="tags"
                          aria-label={t('knowledge.aliases')}
                          placeholder={t('knowledge.aliasesPlaceholder')}
                          tokenSeparators={[',']}
                          value={page.aliases ?? []}
                          onChange={(aliases: string[]) => updatePage(pageIndex, (current) => ({ ...current, aliases }))}
                        />
                      </div>
                      <div className="wt-knowledge-field wt-knowledge-field--full">
                        <Text type="secondary">{t('knowledge.description')}</Text>
                        <Input.TextArea
                          aria-label={t('knowledge.description')}
                          autoSize={{ minRows: 2, maxRows: 4 }}
                          value={page.description ?? ''}
                          onChange={(event) => updatePage(pageIndex, (current) => ({ ...current, description: event.target.value }))}
                        />
                      </div>
                    </div>

                    {pageIssues.length > 0 ? (
                      <Alert
                        type="warning"
                        showIcon
                        message={t('knowledge.issuesTitle')}
                        description={(
                          <ul className="wt-knowledge-issue-list">
                            {pageIssues.map((issue, index) => (
                              <li key={index}><KnowledgeIssueItem issue={issue} /></li>
                            ))}
                          </ul>
                        )}
                      />
                    ) : null}

                    <div className="wt-knowledge-editor-features">
                      <div className="wt-knowledge-editor-feature-toolbar">
                        <Text strong>{t('knowledge.features')}</Text>
                        <Button size="small" icon={<PlusOutlined />} onClick={() => addFeature(pageIndex)}>
                          {t('knowledge.addFeature')}
                        </Button>
                      </div>

                      {pageFeatures.map((feature, featureIndex) => {
                        const validatedFeature = validatedFeatures[featureIndex];
                        const featureIssues = validatedFeature?.validation.issues ?? [];
                        const steps = feature.template?.steps ?? [];
                        const stepsAligned = Boolean(validatedFeature) && validatedFeature.template.steps.length === steps.length;
                        const stepIssues = steps.map((_, stepIndex) => {
                          if (!stepsAligned) return undefined;
                          const messages = featureIssues
                            .filter((issue) => issue.stepIndex === stepIndex)
                            .map((issue) => t(`knowledge.issue.${issue.code}`, { detail: issue.detail ?? '', BASE_URL: '{{BASE_URL}}', defaultValue: issue.code }));
                          return messages.length > 0 ? { message: messages.join(' ') } : undefined;
                        });
                        const canEditSteps = steps.every((step) => EDITABLE_ACTIONS.has(step.action));

                        return (
                          <Card
                            key={featureIndex}
                            size="small"
                            className="wt-knowledge-editor-feature"
                            title={(
                              <Space size={8} wrap>
                                <Text strong>{feature.name || t('knowledge.untitledFeature')}</Text>
                                <Text code type="secondary">{feature.id || '—'}</Text>
                                {validatedFeature ? (
                                  <StatusBadge
                                    tone={validatedFeature.validation.valid ? 'success' : 'danger'}
                                    label={t(validatedFeature.validation.valid ? 'knowledge.valid' : 'knowledge.invalid')}
                                  />
                                ) : null}
                              </Space>
                            )}
                            extra={(
                              <Button
                                size="small"
                                type="text"
                                danger
                                icon={<DeleteOutlined />}
                                aria-label={t('knowledge.removeFeature')}
                                onClick={() => removeFeature(pageIndex, featureIndex)}
                              />
                            )}
                          >
                            <Space direction="vertical" size="middle" style={{ width: '100%' }}>
                              <div className="wt-knowledge-form-grid">
                                <div className="wt-knowledge-field">
                                  <Text type="secondary">{t('knowledge.id')}</Text>
                                  <Input
                                    aria-label={t('knowledge.id')}
                                    placeholder={t('knowledge.idPlaceholder')}
                                    value={feature.id}
                                    onChange={(event) => updateFeature(pageIndex, featureIndex, (current) => ({ ...current, id: event.target.value }))}
                                  />
                                </div>
                                <div className="wt-knowledge-field">
                                  <Text type="secondary">{t('knowledge.name')}</Text>
                                  <Input
                                    aria-label={t('knowledge.name')}
                                    value={feature.name}
                                    onChange={(event) => updateFeature(pageIndex, featureIndex, (current) => ({ ...current, name: event.target.value }))}
                                  />
                                </div>
                                <div className="wt-knowledge-field">
                                  <Text type="secondary">{t('knowledge.templateUrl')}</Text>
                                  <Input
                                    aria-label={t('knowledge.templateUrl')}
                                    placeholder={t('knowledge.urlPlaceholder')}
                                    value={feature.template?.url ?? ''}
                                    onChange={(event) => updateFeature(pageIndex, featureIndex, (current) => ({
                                      ...current,
                                      template: { ...(current.template ?? {}), url: event.target.value }
                                    }))}
                                  />
                                </div>
                                <div className="wt-knowledge-field">
                                  <Text type="secondary">{t('knowledge.authRequirement')}</Text>
                                  <Select
                                    aria-label={t('knowledge.authRequirement')}
                                    value={feature.template?.requiresAuth === undefined ? 'inherit' : feature.template.requiresAuth ? 'true' : 'false'}
                                    options={[
                                      { value: 'inherit', label: t('knowledge.inheritAuth') },
                                      { value: 'true', label: t('knowledge.requiresAuth') },
                                      { value: 'false', label: t('knowledge.anonymous') }
                                    ]}
                                    onChange={(mode: string) => updateFeature(pageIndex, featureIndex, (current) => {
                                      const template = { ...(current.template ?? {}) };
                                      if (mode === 'inherit') delete template.requiresAuth;
                                      else template.requiresAuth = mode === 'true';
                                      return { ...current, template };
                                    })}
                                  />
                                </div>
                                <div className="wt-knowledge-field">
                                  <Text type="secondary">{t('knowledge.aliases')}</Text>
                                  <Select
                                    mode="tags"
                                    aria-label={t('knowledge.aliases')}
                                    placeholder={t('knowledge.aliasesPlaceholder')}
                                    tokenSeparators={[',']}
                                    value={feature.aliases ?? []}
                                    onChange={(aliases: string[]) => updateFeature(pageIndex, featureIndex, (current) => ({ ...current, aliases }))}
                                  />
                                </div>
                                <div className="wt-knowledge-field wt-knowledge-field--full">
                                  <Text type="secondary">{t('knowledge.description')}</Text>
                                  <Input.TextArea
                                    aria-label={t('knowledge.description')}
                                    autoSize={{ minRows: 2, maxRows: 4 }}
                                    value={feature.description ?? ''}
                                    onChange={(event) => updateFeature(pageIndex, featureIndex, (current) => ({ ...current, description: event.target.value }))}
                                  />
                                </div>
                              </div>

                              {featureIssues.length > 0 ? (
                                <Alert
                                  type="warning"
                                  showIcon
                                  message={t('knowledge.issuesTitle')}
                                  description={(
                                    <ul className="wt-knowledge-issue-list">
                                      {featureIssues.map((issue, index) => (
                                        <li key={index}><KnowledgeIssueItem issue={issue} /></li>
                                      ))}
                                    </ul>
                                  )}
                                />
                              ) : null}

                              {canEditSteps ? (
                                <StepEditor
                                  steps={steps}
                                  onChange={(nextSteps) => updateFeature(pageIndex, featureIndex, (current) => ({
                                    ...current,
                                    template: { ...(current.template ?? {}), steps: nextSteps }
                                  }))}
                                  stepIssues={stepIssues}
                                  projectVariables={projectVariables}
                                  databaseConnections={databaseConnections}
                                  projectId={projectId}
                                />
                              ) : (
                                <Alert type="warning" showIcon message={t('knowledge.unsupportedActions')} />
                              )}
                            </Space>
                          </Card>
                        );
                      })}
                    </div>
                  </div>
                )
              };
            })}
          />
        )}
      </SectionCard>
    </Space>
  );
}
