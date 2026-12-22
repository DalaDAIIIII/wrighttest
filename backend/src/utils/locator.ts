import type { Locator, Page } from 'playwright';

const LOCATOR_METHODS = ['getByRole', 'getByLabel', 'getByText', 'getByPlaceholder', 'getByTestId', 'getByTitle', 'getByAltText', 'locator'] as const;
const CHAIN_METHODS = ['first', 'last', 'nth', 'filter'] as const;

const MALFORMED_PAGE_LOCATOR_PREFIX = /^page\d+\./;

type LocatorPrimitive = string | number | boolean | RegExp | null;
type LocatorOptions = Record<string, LocatorPrimitive>;

function skipQuoted(source: string, start: number): number {
  const quote = source[start];
  let i = start + 1;
  while (i < source.length) {
    if (source[i] === '\\') { i += 2; continue; }
    if (source[i] === quote) return i + 1;
    i += 1;
  }
  throw new Error(`Unterminated string literal in locator: "${source.slice(start, start + 60)}"`);
}

function skipRegex(source: string, start: number): number {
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

function splitTopLevel(source: string, separator: string): string[] {
  const parts: string[] = [];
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

function unquote(token: string): string {
  if (skipQuoted(token, 0) !== token.length) {
    throw new Error(`Unsupported locator argument: "${token.slice(0, 60)}"`);
  }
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

function parseRegexToken(token: string): RegExp {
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

function parseValue(raw: string): LocatorPrimitive | LocatorOptions {
  const token = raw.trim();
  if (!token) throw new Error('Locator expression contains an empty argument');
  if (token[0] === '\'' || token[0] === '"') return unquote(token);
  if (token[0] === '/') return parseRegexToken(token);
  if (token === 'true') return true;
  if (token === 'false') return false;
  if (token === 'null') return null;
  if (/^-?\d+(?:\.\d+)?$/.test(token)) return Number(token);
  if (token[0] === '{' && token[token.length - 1] === '}') {
    const options: LocatorOptions = {};
    for (const pair of splitTopLevel(token.slice(1, -1), ',')) {
      if (!pair.trim()) continue;
      const colonParts = splitTopLevel(pair, ':');
      if (colonParts.length < 2) throw new Error(`Malformed locator option: "${pair.slice(0, 60)}"`);
      const rawKey = colonParts[0].trim();
      const key = /^['"]/.test(rawKey) ? unquote(rawKey) : rawKey;
      if (!/^[A-Za-z_$][\w$]*$/.test(key)) throw new Error(`Malformed locator option name: "${key.slice(0, 40)}"`);
      options[key] = parseValue(pair.slice(colonParts[0].length + 1)) as LocatorPrimitive;
    }
    return options;
  }
  throw new Error(`Unsupported locator argument: "${token.slice(0, 60)}"`);
}

function parseCall(source: string): { name: string; argsSource: string; rest: string } {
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

function normalizedSelector(selector: string) {
  return selector.trim().replace(/;+\s*$/, '');
}

type LocatorMethod = (typeof LOCATOR_METHODS)[number];
type ChainMethod = (typeof CHAIN_METHODS)[number];
type LocatorArgument = LocatorPrimitive | LocatorOptions;

function parseArguments(argsSource: string): LocatorArgument[] {
  const trimmed = argsSource.trim();
  if (!trimmed) return [];
  return splitTopLevel(trimmed, ',')
    .filter((part) => part.trim() !== '')
    .map((part) => parseValue(part));
}

function assertArgumentCount(args: LocatorArgument[], max: number, method: string) {
  if (args.length > max) throw new Error(`Locator "${method}" accepts at most ${max} argument(s).`);
}

function asSelectorArgument(args: LocatorArgument[], method: string): string | RegExp {
  const value = args[0];
  if (typeof value === 'string' || value instanceof RegExp) return value;
  throw new Error(`Locator "${method}" requires a string or regular expression as its first argument.`);
}

function asOptionsArgument(args: LocatorArgument[], method: string): LocatorOptions {
  const value = args[1];
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || value instanceof RegExp || Array.isArray(value)) {
    throw new Error(`Locator "${method}" requires an options object as its second argument.`);
  }
  return value as LocatorOptions;
}

function buildRootLocator(page: Page, method: LocatorMethod, args: LocatorArgument[]): Locator {
  assertArgumentCount(args, 2, method);
  const target = asSelectorArgument(args, method);
  const options = asOptionsArgument(args, method);
  const extraOptions = options as unknown as Parameters<Page['getByLabel']>[1];

  switch (method) {
    case 'getByRole': {
      if (typeof target !== 'string') throw new Error('Locator "getByRole" requires a string role as its first argument.');
      return page.getByRole(target as Parameters<Page['getByRole']>[0], options as unknown as Parameters<Page['getByRole']>[1]);
    }
    case 'getByLabel':
      return page.getByLabel(target, extraOptions);
    case 'getByText':
      return page.getByText(target, extraOptions);
    case 'getByPlaceholder':
      return page.getByPlaceholder(target, extraOptions);
    case 'getByTitle':
      return page.getByTitle(target, extraOptions);
    case 'getByAltText':
      return page.getByAltText(target, extraOptions);
    case 'getByTestId':
      if (Object.keys(options).length > 0) throw new Error('Locator "getByTestId" does not accept options.');
      return page.getByTestId(target);
    case 'locator':
      if (typeof target !== 'string') throw new Error('Locator "locator" requires a string selector as its first argument.');
      return page.locator(target, options as unknown as Parameters<Page['locator']>[1]);
  }
}

function applyChain(locator: Locator, method: ChainMethod, args: LocatorArgument[]): Locator {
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
      return locator.filter(filterOptions as unknown as Parameters<Locator['filter']>[0]);
    }
  }
}

type ParsedLocator = {
  method: LocatorMethod;
  args: LocatorArgument[];
  chains: Array<{ method: ChainMethod; args: LocatorArgument[] }>;
};

function parseLocatorExpression(normalized: string): ParsedLocator {
  const rejected = `Unsafe locator rejected: "${normalized.slice(0, 50)}"`;
  let rest = normalized.slice('page.'.length);
  const head = parseCall(rest);
  if (!LOCATOR_METHODS.includes(head.name as LocatorMethod)) throw new Error(rejected);

  const chains: ParsedLocator['chains'] = [];
  rest = head.rest;
  while (rest.startsWith('.')) {
    const chain = parseCall(rest.slice(1));
    if (!CHAIN_METHODS.includes(chain.name as ChainMethod)) throw new Error(rejected);
    chains.push({ method: chain.name as ChainMethod, args: parseArguments(chain.argsSource) });
    rest = chain.rest;
  }
  if (rest.trim() !== '') throw new Error(`Unsupported locator expression: "${normalized.slice(0, 80)}"`);

  return { method: head.name as LocatorMethod, args: parseArguments(head.argsSource), chains };
}

export function isSafeLocator(selector: string): boolean {
  const normalized = normalizedSelector(selector);
  if (!normalized.startsWith('page.')) return false;
  try {
    parseLocatorExpression(normalized);
    return true;
  } catch {
    return false;
  }
}

export function resolveLocator(page: Page, selector: string): Locator {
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
