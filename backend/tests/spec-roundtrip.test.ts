import assert from 'node:assert/strict';
import test from 'node:test';
import { exportToSpec } from '../src/services/exporter';
import { parsePlaywrightSpec } from '../src/services/importer';
import type { Step } from '../src/types/step';

test('round-trips every anchored UI action including waitForSelector', () => {
  const source: Step[] = [
    { action: 'goto', value: 'https://example.test/' },
    { action: 'click', selector: "page.getByRole('button', { name: 'Go' })" },
    { action: 'hover', selector: "page.getByRole('button', { name: 'Menu' })" },
    { action: 'doubleClick', selector: "page.getByText('Row 1')" },
    { action: 'check', selector: "page.getByLabel('Remember me')" },
    { action: 'uncheck', selector: "page.getByLabel('Newsletter')" },
    { action: 'dragTo', selector: "page.getByText('Card')", value: "page.getByTestId('done')" },
    { action: 'fill', selector: "page.getByLabel('Email')", value: 'user@example.test' },
    { action: 'press', selector: "page.getByLabel('Email')", value: 'Enter' },
    { action: 'keyboardPress', value: 'Escape' },
    { action: 'selectOption', selector: "page.getByLabel('Country')", value: 'DE' },
    { action: 'assertVisible', selector: "page.getByText('Welcome')" },
    { action: 'assertHidden', selector: "page.getByText('Loading')" },
    { action: 'assertText', selector: "page.getByRole('heading')", expected: 'Dashboard', options: { exact: true } },
    { action: 'assertValue', selector: "page.getByLabel('Email')", expected: 'user@example.test' },
    { action: 'assertURL', expected: '/dashboard', options: { exact: false } },
    { action: 'assertTitle', expected: 'Dashboard', options: { exact: true } },
    { action: 'assertChecked', selector: "page.getByLabel('Remember me')" },
    { action: 'assertCount', selector: "page.locator('li')", expected: '3' },
    { action: 'waitForSelector', selector: "page.locator('#ready')", options: { timeout: 5000 } }
  ];

  const spec = exportToSpec(source, { testName: 'all anchored actions' });
  const parsed = parsePlaywrightSpec(spec);

  assert.deepEqual(parsed.steps, source);
  assert.deepEqual(parsed.skipped, []);
});

test('imports hand-written waitFor() calls instead of dropping them', () => {
  const code = `import { test } from '@playwright/test';
test('hand written', async ({ page }) => {
  await page.goto("https://example.test/");
  await page.locator('#ready').waitFor();
  await page.locator('#ready').waitFor({ timeout: 5000 });
});`;

  const parsed = parsePlaywrightSpec(code);

  assert.deepEqual(parsed.steps, [
    { action: 'goto', value: 'https://example.test/' },
    { action: 'waitForSelector', selector: "page.locator('#ready')" },
    { action: 'waitForSelector', selector: "page.locator('#ready')", options: { timeout: 5000 } }
  ]);
  assert.deepEqual(parsed.skipped, []);
});

test('reports unimportable lines with a reason instead of silently dropping them', () => {
  const code = `import { test, expect } from '@playwright/test';
import { LoginPage } from './pages/login';

test('legacy pom spec', async ({ page }) => {
  const login = new LoginPage(page);
  await page.goto("https://example.test/");
  await login.signIn('user', 'pass');
  await page.locator('button').evaluate((el) => el.click());
  for (const item of ['a', 'b']) {
    await login.pick(item);
  }
});`;

  const parsed = parsePlaywrightSpec(code);

  assert.deepEqual(parsed.steps, [{ action: 'goto', value: 'https://example.test/' }]);
  const reasons = parsed.skipped.map((entry) => entry.reason);
  assert.ok(reasons.includes('pom_method'));
  assert.ok(reasons.includes('unsupported_api'));
  assert.ok(reasons.includes('control_flow'));

  const pomLine = parsed.skipped.find((entry) => entry.reason === 'pom_method');
  assert.ok(pomLine);
  assert.match(pomLine.code, /login\.signIn/);
  assert.equal(pomLine.line, 7);
});

test('does not report exporter helper scaffolding as skipped', () => {
  const source: Step[] = [
    { action: 'goto', value: 'https://example.test/' },
    {
      action: 'httpRequest',
      http: {
        method: 'GET',
        url: 'https://api.example.test/health',
        assertions: [{ type: 'statusEquals', expected: 200 }]
      }
    }
  ];

  const parsed = parsePlaywrightSpec(exportToSpec(source, { testName: 'http helper' }));

  assert.deepEqual(parsed.steps, source);
  assert.deepEqual(parsed.skipped, []);
});

test('imports calls that are wrapped over several lines', () => {
  const code = `import { test, expect } from '@playwright/test';
test('multiline', async ({ page }) => {
  await page.goto('https://example.test/');
  await page.getByRole('button', {
    name: 'Save'
  }).click();
  await expect(
    page.getByText('Saved')
  ).toBeVisible();
  await page.getByLabel('Email').fill(
    'user@example.test'
  );
});`;

  const parsed = parsePlaywrightSpec(code);

  assert.deepEqual(parsed.steps, [
    { action: 'goto', value: 'https://example.test/' },
    { action: 'click', selector: "page.getByRole('button', { name: 'Save' })" },
    { action: 'assertVisible', selector: "page.getByText('Saved')" },
    { action: 'fill', selector: "page.getByLabel('Email')", value: 'user@example.test' }
  ]);
  assert.deepEqual(parsed.skipped, []);
});

test('imports hand-written hover, double click, check and drag calls', () => {
  const code = `import { test } from '@playwright/test';
test('interactions', async ({ page }) => {
  await page.goto('https://example.test/');
  await page.getByRole('button', { name: 'Menu' }).hover();
  await page.getByText('Row 1').dblclick();
  await page.getByText('Row 2').doubleClick();
  await page.getByLabel('Remember me').check();
  await page.getByLabel('Newsletter').uncheck();
  await page.getByText('Card').dragTo(page.getByTestId('done'));
});`;

  const parsed = parsePlaywrightSpec(code);

  assert.deepEqual(parsed.steps, [
    { action: 'goto', value: 'https://example.test/' },
    { action: 'hover', selector: "page.getByRole('button', { name: 'Menu' })" },
    { action: 'doubleClick', selector: "page.getByText('Row 1')" },
    { action: 'doubleClick', selector: "page.getByText('Row 2')" },
    { action: 'check', selector: "page.getByLabel('Remember me')" },
    { action: 'uncheck', selector: "page.getByLabel('Newsletter')" },
    { action: 'dragTo', selector: "page.getByText('Card')", value: "page.getByTestId('done')" }
  ]);
  assert.deepEqual(parsed.skipped, []);
});

test('reports an unfinished multi-line statement instead of importing it partially', () => {
  const code = `import { test } from '@playwright/test';
test('broken', async ({ page }) => {
  await page.goto('https://example.test/');
  await page.getByRole('button', {
    name: 'Save'`;

  const parsed = parsePlaywrightSpec(code);

  assert.deepEqual(parsed.steps, [{ action: 'goto', value: 'https://example.test/' }]);
  assert.deepEqual(parsed.skipped, [{ line: 4, code: "await page.getByRole('button', {", reason: 'multiline_continuation' }]);
});

test('classifies page object classes, instances and chained calls', () => {
  const code = `import { test } from '@playwright/test';

class LoginPage {
  constructor(private page: Page) {}
  async signIn(user: string, pass: string) {
    await this.page.fill('#user', user);
    await this.page.fill('#pass', pass);
    await this.page.click('button');
  }
}

test('pom spec', async ({ page }) => {
  const login = new LoginPage(page);
  await page.goto('https://example.test/');
  await login.signIn('user', 'pass');
  await login.form.submit();
});`;

  const parsed = parsePlaywrightSpec(code);

  assert.deepEqual(parsed.steps, [{ action: 'goto', value: 'https://example.test/' }]);
  assert.deepEqual(
    parsed.skipped.map(({ line, reason }) => ({ line, reason })),
    [
      { line: 3, reason: 'pom_class' },
      { line: 13, reason: 'pom_class' },
      { line: 15, reason: 'pom_method' },
      { line: 16, reason: 'pom_method' }
    ]
  );
  assert.ok(parsed.skipped.every((entry) => !entry.code.includes('this.page')));
});
