import assert from 'node:assert/strict';
import test from 'node:test';
import type { Page } from 'playwright';
import { isSafeLocator, resolveLocator } from '../src/utils/locator';

type FakeLocator = {
  method: string;
  args: unknown[];
  parent: FakeLocator | null;
  first: () => FakeLocator;
  last: () => FakeLocator;
  nth: (index: number) => FakeLocator;
  filter: (options: unknown) => FakeLocator;
};

function fakeLocator(method: string, args: unknown[], parent: FakeLocator | null = null): FakeLocator {
  const self: FakeLocator = {
    method,
    args,
    parent,
    first: () => fakeLocator('first', [], self),
    last: () => fakeLocator('last', [], self),
    nth: (index: number) => fakeLocator('nth', [index], self),
    filter: (options: unknown) => fakeLocator('filter', [options], self)
  };
  return self;
}

function fakePage(calls: Array<{ method: string; args: unknown[] }>): Page {
  const record = (method: string) => (...args: unknown[]) => {
    calls.push({ method, args });
    return fakeLocator(method, args);
  };
  return {
    getByRole: record('getByRole'),
    getByLabel: record('getByLabel'),
    getByText: record('getByText'),
    getByPlaceholder: record('getByPlaceholder'),
    getByTestId: record('getByTestId'),
    getByTitle: record('getByTitle'),
    getByAltText: record('getByAltText'),
    locator: record('locator')
  } as unknown as Page;
}

function resolve(selector: string) {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  const locator = resolveLocator(fakePage(calls), selector) as unknown as FakeLocator;
  const chain: string[] = [];
  let current: FakeLocator | null = locator;
  while (current) {
    chain.unshift(current.method);
    current = current.parent;
  }
  return { calls, locator, chain };
}

test('resolves getByRole with a name option', () => {
  const { locator, calls } = resolve("page.getByRole('heading', { name: 'Top hiring employers' })");
  assert.equal(calls.length, 1);
  assert.equal(locator.method, 'getByRole');
  assert.deepEqual(locator.args, ['heading', { name: 'Top hiring employers' }]);
});

test('keeps quoted text and option values intact', () => {
  const { locator } = resolve('page.getByText("Don\'t stop", { exact: true })');
  assert.deepEqual(locator.args, ["Don't stop", { exact: true }]);

  const nested = resolve("page.getByRole('button', { name: 'Save, then close', exact: false })").locator;
  assert.deepEqual(nested.args, ['button', { name: 'Save, then close', exact: false }]);
});

test('parses regular expression arguments with flags', () => {
  const { locator } = resolve('page.getByText(/^Save$/i)');
  const pattern = locator.args[0] as RegExp;
  assert.ok(pattern instanceof RegExp);
  assert.equal(pattern.source, '^Save$');
  assert.equal(pattern.flags, 'i');
});

test('parses regular expressions containing character classes and escaped slashes', () => {
  const { locator } = resolve('page.getByText(/a[/]b\\/c/)');
  assert.equal((locator.args[0] as RegExp).source, 'a[/]b\\/c');
});

test('applies chained locator methods in order', () => {
  const { locator, chain } = resolve("page.locator('.row').nth(1).filter({ hasText: 'x' })");
  assert.deepEqual(chain, ['locator', 'nth', 'filter']);
  assert.equal(locator.method, 'filter');
  assert.deepEqual(locator.args, [{ hasText: 'x' }]);
});

test('passes plain CSS selectors straight to page.locator', () => {
  const { calls } = resolve('#submit');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'locator');
  assert.deepEqual(calls[0].args, ['#submit']);
});

test('tolerates whitespace and a trailing semicolon', () => {
  const { locator } = resolve("  page.getByTestId('submit')  ; ");
  assert.equal(locator.method, 'getByTestId');
  assert.deepEqual(locator.args, ['submit']);
});

test('rejects locators that are not built from the allowed methods', () => {
  assert.equal(isSafeLocator("page.evaluate('1 + 1')"), false);
  assert.throws(() => resolve("page.evaluate('1 + 1')"), /Unsafe locator rejected/);
  assert.equal(isSafeLocator('loginPage.open()'), false);
});

test('rejects prototype access used for code execution', () => {
  const attack = "page.locator('#a').constructor.constructor('return process')()";
  assert.equal(isSafeLocator(attack), false);
  assert.throws(() => resolve(attack), /Unsafe locator rejected|Unsupported locator/);
});

test('rejects page1 style locator prefixes', () => {
  assert.throws(() => resolve("page1.getByRole('link')"), /Malformed locator rejected/);
});

test('rejects executable argument expressions instead of evaluating them', () => {
  assert.throws(() => resolve('page.locator(document.title)'), /Unsupported locator argument/);
  assert.throws(() => resolve("page.locator('a').nth(1 + 1)"), /Unsupported locator argument/);
});
