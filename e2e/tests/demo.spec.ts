import type { APIRequestContext, Page, Response } from '@playwright/test';
import { apiBaseUrl, expect, test } from './support/workspace';

const apiOrigin = new URL(apiBaseUrl).origin;

type ProblemSource = 'console' | 'pageerror' | 'http' | 'requestfailed';

type DetectedProblem = {
  source: ProblemSource;
  detail: string;
};

const ignoredConsolePatterns = [
  /Download the React DevTools/i,
  /ResizeObserver loop/i,
  /Failed to load resource/i,
  /\[vite\]/i
];

const ignoredUrlPatterns = [
  /\/favicon\.ico/i,
  /\/health/i,
  /\/@vite\//i,
  /\/node_modules\//i,
  /\.(?:png|jpe?g|gif|svg|ico|woff2?|ttf|map|css)$/i
];

function shouldIgnoreUrl(url: string) {
  if (url.startsWith('ws:') || url.startsWith('wss:')) return true;
  try {
    if (new URL(url).origin !== apiOrigin) return true;
  } catch {
    return true;
  }
  return ignoredUrlPatterns.some((pattern) => pattern.test(url));
}

function isExpectedAuthProbe(response: Response) {
  if (response.status() !== 401) return false;
  try {
    return new URL(response.url()).pathname === '/auth/me';
  } catch {
    return false;
  }
}

function monitorPageProblems(page: Page) {
  const problems: DetectedProblem[] = [];

  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (ignoredConsolePatterns.some((pattern) => pattern.test(text))) return;
    problems.push({ source: 'console', detail: text });
  });

  page.on('pageerror', (error) => {
    problems.push({ source: 'pageerror', detail: error.stack ?? error.message });
  });

  page.on('response', (response) => {
    if (response.status() < 400) return;
    if (isExpectedAuthProbe(response)) return;
    const url = response.url();
    if (shouldIgnoreUrl(url)) return;
    problems.push({
      source: 'http',
      detail: `${response.status()} ${response.request().method()} ${url}`
    });
  });

  page.on('requestfailed', (request) => {
    const failure = request.failure()?.errorText ?? 'unknown failure';
    if (failure.includes('ERR_ABORTED')) return;
    const url = request.url();
    if (shouldIgnoreUrl(url)) return;
    problems.push({ source: 'requestfailed', detail: `${request.method()} ${url} -> ${failure}` });
  });

  return problems;
}

function formatProblems(problems: DetectedProblem[]) {
  if (problems.length === 0) return 'no console, network, or page problems detected';
  return `detected ${problems.length} runtime problem(s):\n${problems
    .map((problem) => `- [${problem.source}] ${problem.detail}`)
    .join('\n')}`;
}

async function expectNoHorizontalOverflow(page: Page, label: string) {
  const size = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth
  }));
  expect(
    size.content,
    `${label} should not overflow horizontally (content ${size.content}px > viewport ${size.viewport}px)`
  ).toBeLessThanOrEqual(size.viewport);
}

async function waitForRunStatus(api: APIRequestContext, runId: string, timeoutMs: number) {
  const deadline = Date.now() + timeoutMs;
  let status = 'PENDING';
  while (Date.now() < deadline) {
    const response = await api.get(`/runs/${runId}`);
    expect(response.ok(), `GET /runs/${runId} should succeed`).toBeTruthy();
    status = ((await response.json()) as { status: string }).status;
    if (status !== 'PENDING' && status !== 'RUNNING') return status;
    await new Promise((resolve) => setTimeout(resolve, 3_000));
  }
  return status;
}

test('demo: complex project, check, edit, run, and result flow surfaces console, network, visual, and data regressions', async ({ page, workspace }) => {
  test.setTimeout(180_000);
  const problems = monitorPageProblems(page);
  const projectName = `Demo project ${Date.now()}`;
  let checkName = `Demo check ${Date.now()}`;
  const demoPage = 'data:text/html,<title>WrightTest Demo</title><main id="app">Demo ready</main>';
  let projectId: string | undefined;

  try {
    // 未登录访问受保护路由时应重定向到登录页。
    await page.goto('/projects');
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', /.+/);

    // 使用真实凭据登录并进入 Dashboard。
    await page.getByLabel('Email').fill(workspace.owner.email);
    await page.getByLabel('Password').fill(workspace.owner.password);
    await page.getByLabel('Password').press('Enter');
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
    await expectNoHorizontalOverflow(page, 'dashboard at 1440px');

    // 在 Projects 页创建项目，并确认后端已持久化。
    await page.getByRole('link', { name: 'Projects' }).click();
    await expect(page).toHaveURL(/\/projects$/);
    await page.getByRole('button', { name: 'New Project' }).first().click();
    const projectDialog = page.locator('.ant-modal').filter({ hasText: 'New Project' });
    await projectDialog.getByLabel('Project name').fill(projectName);
    await projectDialog.getByRole('button', { name: 'Create' }).click();

    const projectLink = page.getByRole('link', { name: projectName });
    await expect(projectLink).toBeVisible();
    const projectHref = await projectLink.getAttribute('href');
    projectId = projectHref?.match(/\/projects\/([^/]+)/)?.[1];
    expect(projectId, 'project link should expose the project id').toBeTruthy();

    const projectsResponse = await workspace.adminApi.get('/projects');
    expect(projectsResponse.ok()).toBeTruthy();
    const projects = await projectsResponse.json() as Array<{ id: string; name: string }>;
    expect(projects.some((project) => project.id === projectId && project.name === projectName)).toBeTruthy();

    // 打开项目并从 Checks 页新建检查。
    await projectLink.click();
    await expect(page).toHaveURL(new RegExp(`/projects/${projectId}/checks$`));
    await page.getByRole('button', { name: 'New Check' }).click();
    await expect(page).toHaveURL(new RegExp(`/projects/${projectId}/tests/new$`));
    await expect(page.getByRole('heading', { name: 'New Check' })).toBeVisible();

    await page.getByLabel('Check name').fill(checkName);
    await page.getByLabel('Start URL').fill(demoPage);
    await page.getByPlaceholder('https://example.com', { exact: true }).fill(demoPage);

    // 追加一个标题断言步骤，覆盖步骤编辑器与条件字段渲染。
    await page.getByRole('button', { name: 'Add step' }).click();
    const secondStep = page.locator('.wt-editor-step-card').nth(1);
    await expect(secondStep).toBeVisible();
    await secondStep.locator('.ant-select').first().click();
    await page.locator('.ant-select-item-option').filter({ hasText: 'Assert title' }).last().click();
    await page.getByPlaceholder('Dashboard | WrightTest').fill('WrightTest Demo');

    await expect(page.getByText('2 steps', { exact: true })).toBeVisible();
    await expect(page.getByText('1 assertion', { exact: true })).toBeVisible();

    // 保存后回到检查列表，校验持久化的步骤与断言。
    await page.getByRole('button', { name: 'Create check' }).click();
    await expect(page).toHaveURL(new RegExp(`/projects/${projectId}/checks$`), { timeout: 60_000 });
    await expect(page.getByRole('link', { name: checkName })).toBeVisible();

    const checksResponse = await workspace.adminApi.get(`/projects/${projectId}/tests`);
    expect(checksResponse.ok()).toBeTruthy();
    const checks = await checksResponse.json() as Array<{
      id: string;
      name: string;
      steps: Array<{ action: string; expected?: string }>;
    }>;
    const createdCheck = checks.find((check) => check.name === checkName);
    expect(createdCheck, 'created check should be persisted').toBeTruthy();
    expect(createdCheck!.steps.map((step) => step.action)).toEqual(['goto', 'assertTitle']);
    expect(createdCheck!.steps[1].expected).toBe('WrightTest Demo');

    // 重新打开并重命名检查，覆盖编辑态保存路径。
    await page.getByRole('link', { name: checkName }).click();
    await expect(page.getByRole('heading', { name: 'Edit Check' })).toBeVisible();
    await expect(page.getByLabel('Check name')).toHaveValue(checkName);
    const renamedCheck = `${checkName} v2`;
    await page.getByLabel('Check name').fill(renamedCheck);
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page).toHaveURL(new RegExp(`/projects/${projectId}/checks$`), { timeout: 60_000 });
    await expect(page.getByRole('link', { name: renamedCheck })).toBeVisible();
    checkName = renamedCheck;

    // 在编辑器中运行检查，等待运行详情页打开。
    await page.getByRole('link', { name: checkName }).click();
    await expect(page.getByRole('heading', { name: 'Edit Check' })).toBeVisible();
    await page.getByRole('button', { name: 'Run check' }).click();
    await expect(page).toHaveURL(/\/runs\/[^/]+$/, { timeout: 60_000 });
    const runId = page.url().split('/').pop()!;
    await expect(page.getByRole('heading', { name: 'Run details' })).toBeVisible();

    // 仅当配置了真实 worker（E2E_INTEGRATION=1）时断言执行结果，否则只确认任务已入队。
    const expectRealExecution = process.env.E2E_INTEGRATION === '1';
    const terminalStatus = await waitForRunStatus(
      workspace.adminApi,
      runId,
      expectRealExecution ? 90_000 : 30_000
    );
    if (expectRealExecution) {
      expect(terminalStatus, 'the real worker should finish the demo check').toBe('PASSED');
      await page.reload();
      await expect(page.getByText('Passed', { exact: true }).first()).toBeVisible();
      await expect(page.getByText('Step results')).toBeVisible();
      await expectNoHorizontalOverflow(page, 'run details at 1440px');
    } else {
      expect(['PENDING', 'RUNNING', 'PASSED', 'FAILED'], 'run should be queued or finished').toContain(terminalStatus);
    }

    // 回到检查列表，确认运行记录已写入。
    await page.goto(`/projects/${projectId}/checks`);
    await expect(page.getByRole('link', { name: checkName })).toBeVisible();

    // 项目成员与设置页应可访问，并在窄视口下不横向溢出。
    const projectNav = page.locator('.wt-shell-navigation').first();
    await projectNav.getByRole('link', { name: 'Members' }).click();
    await expect(page.getByText('Project members', { exact: true })).toBeVisible();
    await projectNav.getByRole('link', { name: 'Settings' }).click();
    await expect(page.getByText('Project settings', { exact: true })).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await expectNoHorizontalOverflow(page, 'project settings at 390px');

    // 回到全局列表，避免清理项目时页面继续请求被删除的资源。
    await page.goto('/projects');
    await expect(page.getByRole('heading', { name: 'Projects', level: 2 })).toBeVisible();
  } finally {
    if (projectId) {
      await workspace.adminApi.delete(`/projects/${projectId}`).catch(() => undefined);
    }
  }

  await page.waitForTimeout(500);
  expect(problems, formatProblems(problems)).toEqual([]);
});
