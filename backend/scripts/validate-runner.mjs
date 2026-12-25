import { chromium, devices } from 'playwright';

// Keep this in sync with backend/src/utils/locator.ts. Both must parse the same subset.
const ALLOWED_LOCATOR_METHODS = ['getByRole', 'getByLabel', 'getByText', 'getByPlaceholder', 'getByTestId', 'getByTitle', 'getByAltText', 'locator'];
const ALLOWED_CHAIN_METHODS = ['first', 'last', 'nth', 'filter'];

const PLAYWRIGHT_ERROR_HINTS = [
  {
    pattern: /intercepts pointer events/i,
    message: 'The target is blocked by another element or overlay intercepting pointer events.'
  },
  {
    pattern: /strict mode violation/i,
    message: 'The locator matched multiple elements in strict mode.'
  },
  {
    pattern: /element is not visible/i,
    message: 'The target element is not visible.'
  },
  {
    pattern: /outside of the viewport/i,
    message: 'The target element is outside of the viewport.'
  },
  {
    pattern: /element is disabled/i,
    message: 'The target element is disabled.'
  },
  {
    pattern: /detached from the DOM|frame was detached/i,
    message: 'The target element was detached before the action completed.'
  }
];

const MALFORMED_PAGE_LOCATOR_PREFIX = /^page\d+\./;
const PRIMARY_SELECTOR_WAIT_MS = 2000;
const AUTHENTICATED_SELECTOR_WAIT_MS = 5000;
const ASSERT_COUNT_WAIT_MS = 5000;
const SELECTOR_POLL_INTERVAL_MS = 100;

function skipQuoted(source, start) {
  const quote = source[start];
  let i = start + 1;
  while (i < source.length) {
    if (source[i] === '\\') { i += 2; continue; }
    if (source[i] === quote) return i + 1;
    i += 1;
  }
  throw new Error(`Unterminated string literal in locator: "${source.slice(start, start + 60)}"`);
}

function skipRegex(source, start) {
  let i = start + 1;
  let inClass = false;
  while (i < source.length) {
    if (source[i] === '\\') { i += 2; continue; }
    if (source[i] === '[') inClass = true;
    else if (source[i] === ']') inClass = false;
    else if (source[i] === '/' && !inClass) {
      i += 1;
      while (i < source.length && /[a-z]/i.test(source[i])) i += 1;
      return i;
    }
    i += 1;
  }
  throw new Error(`Unterminated regular expression in locator: "${source.slice(start, start + 60)}"`);
}

function splitTopLevel(source, separator) {
  const parts = [];
  let depth = 0;
  let start = 0;
  let previous = '';
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '\'' || ch === '"') { i = skipQuoted(source, i); previous = ch; continue; }
    if (ch === '/' && (previous === '' || '(:,{'.includes(previous))) { i = skipRegex(source, i); previous = '/'; continue; }
    if (ch === '{' || ch === '[' || ch === '(') depth += 1;
    if (ch === '}' || ch === ']' || ch === ')') depth -= 1;
    if (depth === 0 && ch === separator) {
      parts.push(source.slice(start, i));
      start = i + 1;
      previous = '';
      i += 1;
      continue;
    }
    if (!/\s/.test(ch)) previous = ch;
    i += 1;
  }
  if (depth !== 0) throw new Error(`Unbalanced brackets in locator: "${source.slice(0, 80)}"`);
  parts.push(source.slice(start));
  return parts;
}

function unquote(token) {
  if (skipQuoted(token, 0) !== token.length) throw new Error(`Unsupported locator argument: "${token.slice(0, 60)}"`);
  let out = '';
  for (let i = 1; i < token.length - 1; i += 1) {
    if (token[i] === '\\') {
      i += 1;
      const escaped = token[i];
      out += escaped === 'n' ? '\n' : escaped === 't' ? '\t' : escaped === 'r' ? '\r' : escaped;
    } else {
      out += token[i];
    }
  }
  return out;
}

function parseRegexToken(token) {
  let i = 1;
  let inClass = false;
  let closing = -1;
  while (i < token.length) {
    const ch = token[i];
    if (ch === '\\') { i += 2; continue; }
    if (ch === '[') inClass = true;
    else if (ch === ']') inClass = false;
    else if (ch === '/' && !inClass) { closing = i; break; }
    i += 1;
  }
  if (closing < 0) throw new Error(`Unterminated regular expression in locator: "${token.slice(0, 60)}"`);
  const flags = token.slice(closing + 1);
  if (!/^[dgimsuy]*$/.test(flags) || closing + 1 + flags.length !== token.length) {
    throw new Error(`Unsupported locator argument: "${token.slice(0, 60)}"`);
  }
  return new RegExp(token.slice(1, closing), flags);
}

function parseValue(raw) {
  const token = raw.trim();
  if (!token) throw new Error('Locator expression contains an empty argument');
  if (token[0] === '\'' || token[0] === '"') return unquote(token);
  if (token[0] === '/') return parseRegexToken(token);
  if (token === 'true') return true;
  if (token === 'false') return false;
  if (token === 'null') return null;
  if (/^-?\d+(?:\.\d+)?$/.test(token)) return Number(token);
  if (token[0] === '{' && token[token.length - 1] === '}') {
    const options = {};
    for (const pair of splitTopLevel(token.slice(1, -1), ',')) {
      if (!pair.trim()) continue;
      const colonParts = splitTopLevel(pair, ':');
      if (colonParts.length < 2) throw new Error(`Malformed locator option: "${pair.slice(0, 60)}"`);
      const rawKey = colonParts[0].trim();
      const key = /^['"]/.test(rawKey) ? unquote(rawKey) : rawKey;
      if (!/^[A-Za-z_$][\w$]*$/.test(key)) throw new Error(`Malformed locator option name: "${key.slice(0, 40)}"`);
      options[key] = parseValue(pair.slice(colonParts[0].length + 1));
    }
    return options;
  }
  throw new Error(`Unsupported locator argument: "${token.slice(0, 60)}"`);
}

function parseCall(source) {
  const head = /^([A-Za-z_$][\w$]*)\s*\(/.exec(source);
  if (!head) throw new Error(`Unsupported locator expression: "${source.slice(0, 80)}"`);
  let depth = 0;
  let previous = '';
  let i = head[0].length - 1;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '\'' || ch === '"') { i = skipQuoted(source, i); previous = ch; continue; }
    if (ch === '/' && (previous === '' || '(:,{'.includes(previous))) { i = skipRegex(source, i); previous = '/'; continue; }
    if (ch === '(' || ch === '{' || ch === '[') depth += 1;
    if (ch === ')' || ch === '}' || ch === ']') {
      depth -= 1;
      if (depth === 0) {
        return { name: head[1], argsSource: source.slice(head[0].length, i), rest: source.slice(i + 1) };
      }
    }
    if (!/\s/.test(ch)) previous = ch;
    i += 1;
  }
  throw new Error(`Unterminated locator call: "${source.slice(0, 80)}"`);
}

function normalizedSelector(selector) {
  return selector.trim().replace(/;+\s*$/, '');
}

function parseArguments(argsSource) {
  const trimmed = argsSource.trim();
  if (!trimmed) return [];
  return splitTopLevel(trimmed, ',')
    .filter((part) => part.trim() !== '')
    .map((part) => parseValue(part));
}

function assertArgumentCount(args, max, method) {
  if (args.length > max) throw new Error(`Locator "${method}" accepts at most ${max} argument(s).`);
}

function asSelectorArgument(args, method) {
  const value = args[0];
  if (typeof value === 'string' || value instanceof RegExp) return value;
  throw new Error(`Locator "${method}" requires a string or regular expression as its first argument.`);
}

function asOptionsArgument(args, method) {
  const value = args[1];
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || value instanceof RegExp || Array.isArray(value)) {
    throw new Error(`Locator "${method}" requires an options object as its second argument.`);
  }
  return value;
}

function buildRootLocator(page, method, args) {
  assertArgumentCount(args, 2, method);
  const target = asSelectorArgument(args, method);
  const options = asOptionsArgument(args, method);
  switch (method) {
    case 'getByRole':
      if (typeof target !== 'string') throw new Error('Locator "getByRole" requires a string role as its first argument.');
      return page.getByRole(target, options);
    case 'getByLabel':
      return page.getByLabel(target, options);
    case 'getByText':
      return page.getByText(target, options);
    case 'getByPlaceholder':
      return page.getByPlaceholder(target, options);
    case 'getByTitle':
      return page.getByTitle(target, options);
    case 'getByAltText':
      return page.getByAltText(target, options);
    case 'getByTestId':
      if (Object.keys(options).length > 0) throw new Error('Locator "getByTestId" does not accept options.');
      return page.getByTestId(target);
    case 'locator':
      if (typeof target !== 'string') throw new Error('Locator "locator" requires a string selector as its first argument.');
      return page.locator(target, options);
    default:
      throw new Error(`Unsafe locator rejected: "${method}"`);
  }
}

function applyChain(locator, method, args) {
  switch (method) {
    case 'first':
    case 'last':
      assertArgumentCount(args, 0, method);
      return method === 'first' ? locator.first() : locator.last();
    case 'nth': {
      assertArgumentCount(args, 1, method);
      const index = args[0];
      if (typeof index !== 'number' || !Number.isInteger(index) || index < 0) {
        throw new Error('Locator "nth" requires a non-negative integer index.');
      }
      return locator.nth(index);
    }
    case 'filter': {
      assertArgumentCount(args, 1, method);
      const filterOptions = args[0];
      if (args.length !== 1 || !filterOptions || typeof filterOptions !== 'object' || filterOptions instanceof RegExp || Array.isArray(filterOptions)) {
        throw new Error('Locator "filter" requires an options object.');
      }
      return locator.filter(filterOptions);
    }
    default:
      throw new Error(`Unsafe locator rejected: "${method}"`);
  }
}

function parseLocatorExpression(normalized) {
  const rejected = `Unsafe locator rejected: "${normalized.slice(0, 50)}"`;
  let rest = normalized.slice('page.'.length);
  const head = parseCall(rest);
  if (!ALLOWED_LOCATOR_METHODS.includes(head.name)) throw new Error(rejected);

  const chains = [];
  rest = head.rest;
  while (rest.startsWith('.')) {
    const chain = parseCall(rest.slice(1));
    if (!ALLOWED_CHAIN_METHODS.includes(chain.name)) throw new Error(rejected);
    chains.push({ method: chain.name, args: parseArguments(chain.argsSource) });
    rest = chain.rest;
  }
  if (rest.trim() !== '') throw new Error(`Unsupported locator expression: "${normalized.slice(0, 80)}"`);

  return { method: head.name, args: parseArguments(head.argsSource), chains };
}

function isSafeLocator(selector) {
  const normalized = normalizedSelector(selector);
  if (!normalized.startsWith('page.')) return false;
  try {
    parseLocatorExpression(normalized);
    return true;
  } catch {
    return false;
  }
}

function resolveLocator(page, selector) {
  const normalized = normalizedSelector(selector);
  if (MALFORMED_PAGE_LOCATOR_PREFIX.test(normalized)) {
    throw new Error(
      `Malformed locator rejected: "${normalized.slice(0, 80)}". Use "page." for Playwright locators, not "page1." or other variants.`
    );
  }

  if (!normalized.startsWith('page.')) {
    return page.locator(normalized);
  }

  const parsed = parseLocatorExpression(normalized);
  let locator = buildRootLocator(page, parsed.method, parsed.args);
  for (const chain of parsed.chains) {
    locator = applyChain(locator, chain.method, chain.args);
  }
  return locator;
}

async function waitForUniqueSelector(page, selector, timeoutMs = PRIMARY_SELECTOR_WAIT_MS) {
  const startedAt = Date.now();
  let lastCount = 0;

  while (Date.now() - startedAt <= timeoutMs) {
    try {
      lastCount = await resolveLocator(page, selector).count();
      if (lastCount === 1) return 1;
    } catch {
      lastCount = 0;
    }

    await page.waitForTimeout(SELECTOR_POLL_INTERVAL_MS);
  }

  return lastCount;
}

function hasUnresolvedVariables(value) {
  return typeof value === 'string' && value.includes('{{');
}

function resolveBrowserUrl(rawUrl) {
  const internalUrl = process.env.FRONTEND_INTERNAL_URL;
  if (!internalUrl) return rawUrl;

  try {
    const parsed = new URL(rawUrl);
    const isLocalhost = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    if (!isLocalhost) return rawUrl;

    const internal = new URL(internalUrl);
    internal.pathname = parsed.pathname;
    internal.search = parsed.search;
    internal.hash = parsed.hash;
    return internal.toString();
  } catch {
    return rawUrl;
  }
}

function resolveDeviceConfig(device) {
  if (!device) return {};
  if (device in devices) return devices[device];
  return {};
}

function escapeQuoted(value) {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function quote(value) {
  return `'${escapeQuoted(value)}'`;
}

function extractQuotedArgument(source, key) {
  const match = source.match(new RegExp(`${key}\\s*:\\s*(['"\`])([\\s\\S]*?)\\1`));
  return match?.[2] ?? null;
}

function extractFirstQuoted(source) {
  const match = source.match(/(['"`])([\s\S]*?)\1/);
  return match?.[2] ?? null;
}

function extractRoleName(selector) {
  const match = selector.match(
    /^page\.getByRole\(\s*(['"`])([^'"`]+)\1\s*,\s*\{[\s\S]*?name\s*:\s*(['"`])([\s\S]*?)\3/
  );
  if (!match) return null;
  return {
    role: match[2],
    name: match[4]
  };
}

function extractGetByText(selector) {
  const match = selector.match(/^page\.getByText\(\s*(['"`])([\s\S]*?)\1/);
  return match?.[2] ?? null;
}

function deriveSelectorCandidates(selector) {
  const normalized = selector.trim();
  const candidates = [];

  const role = extractRoleName(normalized);
  if (role?.name) {
    candidates.push(`page.getByText(${quote(role.name)})`);

    if (role.role === 'link') {
      candidates.push(`page.locator('a', { hasText: ${quote(role.name)} })`);
    }

    if (role.role === 'button') {
      candidates.push(`page.locator('button', { hasText: ${quote(role.name)} })`);
    }

    if (role.role === 'option') {
      candidates.push(`page.locator('option', { hasText: ${quote(role.name)} })`);
    }
  }

  const text = extractGetByText(normalized);
  if (text) {
    candidates.push(`page.locator('text=${text.replace(/'/g, "\\'")}')`);
    candidates.push(`page.getByText(${quote(text)})`);
  }

  const labelText = extractQuotedArgument(normalized, 'name');
  if (!role && labelText) {
    candidates.push(`page.getByText(${quote(labelText)})`);
  }

  return [...new Set(candidates.filter(Boolean))];
}

function dedupe(values) {
  return [...new Set(values.filter(Boolean))];
}

function summarizePlaywrightError(error) {
  const message = error instanceof Error ? error.message : String(error ?? 'Unknown error');
  const lines = message
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  const summary = lines[0] ?? message;
  const hint = lines
    .map((line) => PLAYWRIGHT_ERROR_HINTS.find((entry) => entry.pattern.test(line))?.message)
    .find(Boolean);

  return hint ? `${summary} Likely cause: ${hint}` : summary;
}

function stripLeadingScope(selector) {
  return selector.replace(
    /^(?:main|nav|header|footer|form|section|article|aside|dialog|\[role="navigation"\]|\[role="main"\])\s+/,
    ''
  );
}

function scopedVariants(selector) {
  const normalized = selector.trim();
  if (!normalized || normalized.startsWith('page.') || normalized.startsWith('//') || normalized.startsWith('(')) {
    return [];
  }

  const baseSelector = stripLeadingScope(normalized);
  const scopes = ['main', 'nav', 'header', 'footer', 'form', 'section', 'article', 'aside'];
  return scopes.map((scope) => `${scope} ${baseSelector}`);
}

function interpolateText(value, variables) {
  if (typeof value !== 'string') return value;
  return value.replace(/\{\{([^}]+)\}\}/g, (_, key) => variables[key.trim()] ?? `{{${key}}}`);
}

function interpolateStep(step, variables) {
  const interpolate = (value) => interpolateText(value, variables);

  return {
    ...step,
    selector: interpolate(step.selector),
    value: interpolate(step.value),
    expected: interpolate(step.expected)
  };
}

async function performValidationAction(page, step, selector) {
  if (step.action === 'keyboardPress') {
    await page.keyboard.press(step.value ?? '');
    return;
  }

  const locator = resolveLocator(page, selector);

  switch (step.action) {
    case 'click':
      await locator.click({ timeout: 10000 });
      await page.waitForLoadState('domcontentloaded').catch(() => undefined);
      return;
    case 'hover':
      await locator.hover({ timeout: 10000 });
      return;
    case 'doubleClick':
      await locator.dblclick({ timeout: 10000 });
      await page.waitForLoadState('domcontentloaded').catch(() => undefined);
      return;
    case 'check':
      await locator.check({ timeout: 10000 });
      await page.waitForLoadState('domcontentloaded').catch(() => undefined);
      return;
    case 'uncheck':
      await locator.uncheck({ timeout: 10000 });
      await page.waitForLoadState('domcontentloaded').catch(() => undefined);
      return;
    case 'dragTo':
      await locator.dragTo(resolveLocator(page, step.value ?? ''), { timeout: 10000 });
      await page.waitForLoadState('domcontentloaded').catch(() => undefined);
      return;
    case 'fill':
      await locator.fill(step.value ?? '', { timeout: 10000 });
      return;
    case 'press':
      await locator.press(step.value ?? '', { timeout: 10000 });
      await page.waitForLoadState('domcontentloaded').catch(() => undefined);
      return;
    case 'selectOption':
      await locator.selectOption(step.value ?? '', { timeout: 10000 });
      await page.waitForLoadState('domcontentloaded').catch(() => undefined);
      return;
    case 'waitForSelector':
      await locator.waitFor({ timeout: 10000 });
      return;
    default:
      return;
  }
}

async function validateSteps(url, steps, device, storageState, variables = {}) {
  const results = [];
  const resolvedUrl = interpolateText(url, variables);
  const canNavigateInitialUrl = !hasUnresolvedVariables(resolvedUrl);
  let pageKnown = canNavigateInitialUrl;

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    ...resolveDeviceConfig(device),
    ...(storageState ? { storageState } : {})
  });
  const page = await context.newPage();

  try {
    if (canNavigateInitialUrl) {
      await page.goto(resolveBrowserUrl(resolvedUrl), { waitUntil: 'domcontentloaded', timeout: 15000 });
    }

    for (const [index, step] of steps.entries()) {
      const normalizedStep = interpolateStep(step, variables);

      if (step.action === 'goto') {
        if (!normalizedStep.value || hasUnresolvedVariables(normalizedStep.value)) {
          pageKnown = false;
          results.push({
            index,
            status: 'skipped',
            selector: step.selector,
            error: 'Skipped until environment variables are resolved'
          });
          continue;
        }

        await page.goto(resolveBrowserUrl(normalizedStep.value), { waitUntil: 'domcontentloaded', timeout: 15000 });
        pageKnown = true;
        results.push({ index, status: 'skipped' });
        continue;
      }

      if (step.action === 'assertURL' || step.action === 'assertTitle') {
        if (normalizedStep.expected && hasUnresolvedVariables(normalizedStep.expected)) {
          results.push({ index, status: 'skipped', selector: step.selector });
          continue;
        }
        results.push({ index, status: 'skipped' });
        continue;
      }

      if (step.action === 'assertHidden') {
        results.push({ index, status: 'skipped', selector: step.selector });
        continue;
      }

      if (!pageKnown) {
        results.push({
          index,
          status: 'skipped',
          selector: step.selector,
          error: 'Skipped because the current page depends on unresolved variables'
        });
        continue;
      }

      if (step.action === 'assertCount') {
        if (!normalizedStep.expected || hasUnresolvedVariables(normalizedStep.expected)) {
          results.push({ index, status: 'skipped', selector: normalizedStep.selector });
          continue;
        }

        const expectedCount = Number(normalizedStep.expected);
        if (!Number.isInteger(expectedCount) || expectedCount < 0) {
          results.push({
            index,
            status: 'not_found',
            selector: normalizedStep.selector,
            resolvedCount: 0,
            error: 'assertCount requires a numeric expected value'
          });
          continue;
        }

        if (!normalizedStep.selector) {
          results.push({
            index,
            status: 'not_found',
            error: 'assertCount requires a selector'
          });
          continue;
        }

        let locator;
        try {
          locator = resolveLocator(page, normalizedStep.selector);
        } catch (error) {
          results.push({
            index,
            status: 'action_failed',
            selector: normalizedStep.selector,
            resolvedCount: 0,
            error: summarizePlaywrightError(error)
          });
          continue;
        }

        const startedAt = Date.now();
        let count = await locator.count().catch(() => 0);
        while (count !== expectedCount && Date.now() - startedAt < ASSERT_COUNT_WAIT_MS) {
          await page.waitForTimeout(SELECTOR_POLL_INTERVAL_MS);
          count = await locator.count().catch(() => 0);
        }

        if (count === expectedCount) {
          results.push({ index, status: 'ok', selector: normalizedStep.selector, resolvedCount: count });
        } else {
          results.push({
            index,
            status: count > expectedCount ? 'ambiguous' : 'not_found',
            selector: normalizedStep.selector,
            resolvedCount: count,
            error: `Expected ${expectedCount} elements, found ${count}`
          });
        }
        continue;
      }

      if (step.action === 'keyboardPress') {
        try {
          await performValidationAction(page, normalizedStep, '');
          results.push({ index, status: 'ok' });
        } catch (error) {
          results.push({
            index,
            status: 'action_failed',
            error: summarizePlaywrightError(error)
          });
        }
        continue;
      }

      if (!normalizedStep.selector) {
        results.push({ index, status: 'skipped' });
        continue;
      }

      const selector = normalizedStep.selector;

      if (hasUnresolvedVariables(selector)) {
        results.push({ index, status: 'skipped', selector });
        continue;
      }

      const candidates = dedupe([
        selector,
        ...(step.selectorCandidates ?? []),
        ...deriveSelectorCandidates(selector)
      ]);
      const scopedSuggestions = scopedVariants(selector);
      const counts = new Map();

      counts.set(
        selector,
        await waitForUniqueSelector(
          page,
          selector,
          storageState ? AUTHENTICATED_SELECTOR_WAIT_MS : PRIMARY_SELECTOR_WAIT_MS
        )
      );

      for (const candidate of dedupe([...candidates, ...scopedSuggestions])) {
        if (candidate === selector) continue;
        try {
          counts.set(candidate, await resolveLocator(page, candidate).count());
        } catch {
          counts.set(candidate, 0);
        }
      }

      const count = counts.get(selector) ?? 0;
      const hrefCandidate = candidates.find((candidate) => candidate.includes('[href='));
      const uniqueCandidate = candidates.find((candidate) => counts.get(candidate) === 1);
      const selectedCandidate = uniqueCandidate || selector;

      if (count === 1) {
        try {
          await performValidationAction(page, normalizedStep, selectedCandidate);
          results.push({ index, status: 'ok', selector, resolvedCount: count });
        } catch (error) {
          results.push({
            index,
            status: 'action_failed',
            selector,
            resolvedCount: count,
            error: summarizePlaywrightError(error)
          });
        }
        continue;
      }

      if (count === 0 && hrefCandidate) {
        const hrefCount = counts.get(hrefCandidate) ?? 0;
        if (hrefCount === 1) {
          try {
            await performValidationAction(page, normalizedStep, hrefCandidate);
            results.push({ index, status: 'ok', selector: hrefCandidate, resolvedCount: hrefCount });
          } catch (error) {
            results.push({
              index,
              status: 'action_failed',
              selector: hrefCandidate,
              resolvedCount: hrefCount,
              error: summarizePlaywrightError(error)
            });
          }
          continue;
        }
      }

      if (count === 0 && scopedSuggestions.length > 0) {
        const scopedUnique = scopedSuggestions.find((candidate) => counts.get(candidate) === 1);
        if (scopedUnique) {
          try {
            await performValidationAction(page, normalizedStep, scopedUnique);
            results.push({ index, status: 'ok', selector: scopedUnique, resolvedCount: 1 });
          } catch (error) {
            results.push({
              index,
              status: 'action_failed',
              selector: scopedUnique,
              resolvedCount: 1,
              error: summarizePlaywrightError(error)
            });
          }
          continue;
        }
      }

      if (count > 1 && uniqueCandidate) {
        try {
          await performValidationAction(page, normalizedStep, uniqueCandidate);
          results.push({
            index,
            status: 'ok',
            selector: uniqueCandidate,
            resolvedCount: 1
          });
        } catch (error) {
          results.push({
            index,
            status: 'action_failed',
            selector: uniqueCandidate,
            resolvedCount: 1,
            error: summarizePlaywrightError(error)
          });
        }
        continue;
      }

      if (count > 1) {
        results.push({
          index,
          status: 'ambiguous',
          selector,
          resolvedCount: count,
          suggestion: uniqueCandidate ?? candidates[0] ?? selector,
          error: `Found ${count} matching elements`
        });
      } else {
        results.push({
          index,
          status: 'not_found',
          selector,
          resolvedCount: 0,
          suggestion: candidates[0] ?? selector,
          error: 'No matching element found'
        });
      }
    }

    const valid = results.every((result) => result.status === 'ok' || result.status === 'skipped');
    return { valid, results };
  } finally {
    await context.close().catch(() => undefined);
    await browser.close().catch(() => undefined);
  }
}

async function readStdin() {
  let input = '';
  for await (const chunk of process.stdin) {
    input += chunk;
  }
  return input;
}

async function main() {
  const rawInput = await readStdin();
  const payload = JSON.parse(rawInput);
  const report = await validateSteps(payload.url, payload.steps ?? [], payload.device, payload.storageState, payload.variables ?? {});
  process.stdout.write(JSON.stringify(report));
}

void main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(message);
  process.exitCode = 1;
});
