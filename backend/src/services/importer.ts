import type { Step } from '../types/step';

function stripSemicolon(line: string) {
  return line.replace(/;$/, '').trim();
}

function unquote(value: string) {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return JSON.parse(trimmed.replace(/^'/, '"').replace(/'$/, '"'));
  }
  return trimmed;
}

function expressionToTemplate(expression: string): string {
  const normalized = expression
    .replace(/\s+/g, ' ')
    .replace(/String\(__wtRuntime\[\["']([A-Z][A-Z0-9_]*)["']\]\)/g, '{{$1}}')
    .replace(/String\(__wtRuntime\["([A-Z][A-Z0-9_]*)"\]\)/g, '{{$1}}')
    .replace(/escapeRegExp\((process\.env\.\w+\s*\?\?\s*'')\)/g, '$1')
    .replace(/escapeRegExp\((process\.env\.\w+\s*\?\?\s*"")\)/g, '$1')
    .replace(/escapeRegExp\((process\.env\.\w+)\)/g, '$1')
    .replace(/escapeRegExp\(env\((['"])(\w+)\1\)\)/g, 'process.env.$2')
    .replace(/env\((['"])(\w+)\1\)/g, 'process.env.$2')
    .replace(/escapeRegExp\((['"][^'"]*['"])\)/g, '$1');

  const parts = normalized
    .split(/\s+\+\s+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const envMatch = part.match(/^process\.env\.(\w+)(?:\s*\?\?\s*(?:''|""))?$/);
      if (envMatch) {
        return `{{${envMatch[1]}}}`;
      }

      if (
        (part.startsWith('"') && part.endsWith('"')) ||
        (part.startsWith("'") && part.endsWith("'"))
      ) {
        return unquote(part);
      }

      return part;
    });

  return parts.join('');
}

function extractArgument(expression: string) {
  return stripSemicolon(expression.replace(/^.*\((.*)\)$/, '$1'));
}

function parseLocatorExpression(expression: string) {
  return stripSemicolon(expression).replace(/__wtTemplate\(("(?:\\.|[^"\\])*")\)/g, (_match, literal: string) => JSON.stringify(JSON.parse(literal))).trim();
}

function parseMaybeRegexOrString(expression: string) {
  const trimmed = stripSemicolon(expression);

  const regexMatch = trimmed.match(/^new RegExp\((.+)\)$/);
  if (regexMatch) {
    return expressionToTemplate(regexMatch[1]);
  }

  return expressionToTemplate(trimmed);
}

export type SpecImportSkipReason = 'pom_method' | 'pom_class' | 'multiline_continuation' | 'control_flow' | 'unsupported_api';

export interface SpecImportSkip {
  line: number;
  code: string;
  reason: SpecImportSkipReason;
}

export interface ParsedPlaywrightSpec {
  testName: string;
  steps: Step[];
  testData: Array<{ name: string; enabled: boolean; variables: Record<string, unknown> }>;
  skipped: SpecImportSkip[];
}

function isBalancedStatement(code: string) {
  let depth = 0;
  let quote: string | null = null;

  for (let index = 0; index < code.length; index += 1) {
    const char = code[index];
    if (quote) {
      if (char === '\\') index += 1;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'" || char === '`') {
      quote = char;
      continue;
    }
    if (char === '(' || char === '[' || char === '{') depth += 1;
    else if (char === ')' || char === ']' || char === '}') depth -= 1;
  }

  return depth === 0 && quote === null;
}

const BUILTIN_CONSTRUCTORS = new Set([
  'Array', 'BigInt', 'Boolean', 'Buffer', 'Date', 'Error', 'FormData', 'Headers', 'Intl', 'Map', 'Number',
  'Object', 'Promise', 'RangeError', 'RegExp', 'Request', 'Response', 'Set', 'String', 'TypeError', 'URL',
  'URLSearchParams', 'WeakMap', 'WeakSet'
]);

const CLASS_BLOCK_SCAN_LIMIT = 400;
const STATEMENT_SCAN_LIMIT = 60;

const NO_SPACE_BEFORE = new Set([')', ',', ';', '.', ']']);
const NO_SPACE_AFTER = new Set(['(', '.', '[']);

function isClassDeclaration(code: string) {
  return /^(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+[A-Za-z_$][\w$]*/.test(code);
}

function isPageObjectInstantiation(code: string) {
  const match = code.match(/^(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*new\s+([A-Za-z_$][\w$]*)\s*\(/);
  return Boolean(match) && !BUILTIN_CONSTRUCTORS.has(match![1]);
}

function braceDelta(code: string) {
  let delta = 0;
  let quote: string | null = null;

  for (let index = 0; index < code.length; index += 1) {
    const char = code[index];
    if (quote) {
      if (char === '\\') index += 1;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'" || char === '`') {
      quote = char;
      continue;
    }
    if (char === '/' && code[index + 1] === '/') break;
    if (char === '{') delta += 1;
    else if (char === '}') delta -= 1;
  }

  return delta;
}

// Page object classes are reported once instead of leaking every internal `this.page.*` call as its own skipped line.
function findClassBlockEnd(lines: string[], startIndex: number) {
  let depth = braceDelta(lines[startIndex]);
  if (depth <= 0) return startIndex;

  for (let index = startIndex + 1; index < lines.length && index - startIndex <= CLASS_BLOCK_SCAN_LIMIT; index += 1) {
    depth += braceDelta(lines[index]);
    if (depth <= 0) return index;
  }

  return startIndex;
}

function normalizeStatement(code: string) {
  let result = '';
  let quote: string | null = null;

  for (let index = 0; index < code.length; index += 1) {
    const char = code[index];
    if (quote) {
      result += char;
      if (char === '\\' && index + 1 < code.length) {
        result += code[index + 1];
        index += 1;
      } else if (char === quote) {
        quote = null;
      }
      continue;
    }
    if (char === '"' || char === "'" || char === '`') {
      quote = char;
      result += char;
      continue;
    }
    if (/\s/.test(char)) {
      let lookahead = index;
      while (lookahead < code.length && /\s/.test(code[lookahead])) lookahead += 1;
      const next = code[lookahead];
      const previous = result[result.length - 1];
      if (next && !NO_SPACE_BEFORE.has(next) && !NO_SPACE_AFTER.has(previous)) result += ' ';
      index = lookahead - 1;
      continue;
    }
    result += char;
  }

  return result.trim();
}

// Hand-written specs often wrap a single call over several lines; the statement is only parsed once it is complete.
function collectStatement(lines: string[], startIndex: number) {
  const fragments = [lines[startIndex].trim()];

  for (let index = startIndex + 1; index < lines.length && fragments.length <= STATEMENT_SCAN_LIMIT; index += 1) {
    const next = lines[index].trim();
    if (!next || next.startsWith('//')) continue;
    fragments.push(next);
    const joined = fragments.join(' ');
    if (/[;)]\s*$/.test(joined) && isBalancedStatement(joined)) {
      return { code: normalizeStatement(joined), endIndex: index };
    }
  }

  return null;
}

function classifyUnmatchedLine(code: string): SpecImportSkipReason {
  if (isClassDeclaration(code)) return 'pom_class';
  if (isPageObjectInstantiation(code)) return 'pom_class';
  if (/^(if|for|while|switch|try|do|else)\b/.test(code)) return 'control_flow';
  if (/^(test\.step|test\.describe|beforeEach|afterEach|beforeAll|afterAll)\s*\(/.test(code)) return 'control_flow';
  if (!/[;)]\s*$/.test(code) || !isBalancedStatement(code)) return 'multiline_continuation';
  if (/^await\s+[A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*\s*\(/.test(code) && !/^await\s+(page|expect|request|this)\b/.test(code)) return 'pom_method';
  return 'unsupported_api';
}

export function parsePlaywrightSpec(code: string): ParsedPlaywrightSpec {
  const lines = code.split('\n');
  const steps: Step[] = [];
  const skipped: SpecImportSkip[] = [];
  let testData: ParsedPlaywrightSpec['testData'] = [];
  let inBody = false;
  let pendingPairedStatement = false;
  let continuationOpen = false;

  const nameMatch = code.match(/test\((['"`])(.+?)\1/);
  const testName = nameMatch?.[2] ?? 'Imported test';

  const recordSkip = (lineNumber: number, source: string) => {
    const reason = classifyUnmatchedLine(source);
    skipped.push({ line: lineNumber, code: source, reason });
    if (reason === 'multiline_continuation') continuationOpen = true;
  };

  for (let index = 0; index < lines.length; index += 1) {
    const t = lines[index].trim();
    const lineNumber = index + 1;
    if (!t) continue;

    // An anchor and the statement it describes form a pair: the statement must not be parsed again.
    if (pendingPairedStatement) {
      pendingPairedStatement = false;
      if (!t.startsWith('//') && (t.startsWith('await ') || t.startsWith('__wtRuntime['))) continue;
    }

    const testDataMatch = t.match(/^\/\/ WRIGHTTEST_TEST_DATA (\[.*\])$/);
    if (testDataMatch) {
      try {
        const parsed = JSON.parse(testDataMatch[1]) as unknown;
        if (Array.isArray(parsed)) testData = parsed as typeof testData;
      } catch {
        // Ignore malformed optional metadata; regular Playwright steps remain importable.
      }
      continue;
    }
    const exportedStep = t.match(/^\/\/ WRIGHTTEST_STEP (\{.*\})$/);
    if (exportedStep) {
      try {
        const step = JSON.parse(exportedStep[1]) as Step;
        steps.push(step);
        pendingPairedStatement = step.action !== 'executeSql' && step.action !== 'assertDatabaseResult';
      } catch {
        // Ignore malformed WrightTest metadata rather than importing a partial step.
      }
      continue;
    }

    if (!inBody) {
      if (isClassDeclaration(t)) {
        recordSkip(lineNumber, t);
        index = findClassBlockEnd(lines, index);
        continue;
      }
      if (/^test(?:\.(?:only|skip))?\s*\(/.test(t)) inBody = true;
      continue;
    }

    if (/^\}\);?$/.test(t)) {
      inBody = false;
      continue;
    }

    if (t.startsWith('//')) continue;

    if (continuationOpen) {
      if (/[;)]\s*$/.test(t)) continuationOpen = false;
      continue;
    }

    // Closing lines of blocks that were already reported as skipped.
    if (/^[})]\s*[,;]?$/.test(t)) continue;
    const generatedMatch = t.match(/^__wtRuntime\["([A-Z][A-Z0-9_]*)"\]\s*=\s*__wtGenerate\("(username|email|password|uuid|string|number|boolean|date|timestamp|pattern)",\s*(\{.*\})\);?$/);
    if (generatedMatch) {
      try {
        const options = JSON.parse(generatedMatch[3]) as Record<string, string | number | boolean>;
        const secret = options.__wtSecret === true || generatedMatch[2] === 'password';
        const replace = options.__wtReplace === true;
        delete options.__wtSecret;
        delete options.__wtReplace;
        steps.push({
          action: 'generateData',
          generator: generatedMatch[2] as Step['generator'],
          generatorOptions: options,
          saveAs: generatedMatch[1],
          secret,
          replace
        });
      } catch {
        // Ignore malformed generated-step syntax rather than importing partial configuration.
      }
      continue;
    }
    if (!t.startsWith('await ')) {
      recordSkip(lineNumber, t);
      continue;
    }

    let statement = t;
    if (!/[;)]\s*$/.test(statement) || !isBalancedStatement(statement)) {
      const collected = collectStatement(lines, index);
      if (!collected) {
        recordSkip(lineNumber, statement);
        continue;
      }
      index = collected.endIndex;
      statement = collected.code;
    }

    const gotoMatch = statement.match(/await page\.goto\((.+)\);?$/);
    if (gotoMatch) {
      steps.push({ action: 'goto', value: parseMaybeRegexOrString(gotoMatch[1]) });
      continue;
    }

    const keyboardPressMatch = statement.match(/await page\.keyboard\.press\((.+)\);?$/);
    if (keyboardPressMatch) {
      const key = expressionToTemplate(keyboardPressMatch[1]);
      steps.push({ action: 'keyboardPress', value: key });
      continue;
    }

    const clickMatch = statement.match(/await (page\..+?)\.click\(\);?$/);
    if (clickMatch) {
      steps.push({ action: 'click', selector: parseLocatorExpression(clickMatch[1]) });
      continue;
    }

    const hoverMatch = statement.match(/await (page\..+?)\.hover\(\);?$/);
    if (hoverMatch) {
      steps.push({ action: 'hover', selector: parseLocatorExpression(hoverMatch[1]) });
      continue;
    }

    const doubleClickMatch = statement.match(/await (page\..+?)\.(?:dblclick|doubleClick)\(\);?$/);
    if (doubleClickMatch) {
      steps.push({ action: 'doubleClick', selector: parseLocatorExpression(doubleClickMatch[1]) });
      continue;
    }

    const checkMatch = statement.match(/await (page\..+?)\.check\(\);?$/);
    if (checkMatch) {
      steps.push({ action: 'check', selector: parseLocatorExpression(checkMatch[1]) });
      continue;
    }

    const uncheckMatch = statement.match(/await (page\..+?)\.uncheck\(\);?$/);
    if (uncheckMatch) {
      steps.push({ action: 'uncheck', selector: parseLocatorExpression(uncheckMatch[1]) });
      continue;
    }

    const dragToMatch = statement.match(/await (page\..+?)\.dragTo\((.+)\);?$/);
    if (dragToMatch) {
      steps.push({
        action: 'dragTo',
        selector: parseLocatorExpression(dragToMatch[1]),
        value: parseLocatorExpression(dragToMatch[2])
      });
      continue;
    }

    const fillMatch = statement.match(/await (page\..+?)\.fill\((.+)\);?$/);
    if (fillMatch) {
      steps.push({ action: 'fill', selector: parseLocatorExpression(fillMatch[1]), value: expressionToTemplate(fillMatch[2]) });
      continue;
    }

    const pressMatch = statement.match(/await (page\..+?)\.press\((.+)\);?$/);
    if (pressMatch) {
      steps.push({ action: 'press', selector: parseLocatorExpression(pressMatch[1]), value: expressionToTemplate(pressMatch[2]) });
      continue;
    }

    const selectMatch = statement.match(/await (page\..+?)\.selectOption\((.+)\);?$/);
    if (selectMatch) {
      steps.push({ action: 'selectOption', selector: parseLocatorExpression(selectMatch[1]), value: expressionToTemplate(selectMatch[2]) });
      continue;
    }

    const assertVisibleMatch = statement.match(/await expect\((page\..+?)\)\.toBeVisible\(\);?$/);
    if (assertVisibleMatch) {
      steps.push({ action: 'assertVisible', selector: parseLocatorExpression(assertVisibleMatch[1]) });
      continue;
    }

    const assertHiddenMatch = statement.match(/await expect\((page\..+?)\)\.toBeHidden\(\);?$/);
    if (assertHiddenMatch) {
      steps.push({ action: 'assertHidden', selector: parseLocatorExpression(assertHiddenMatch[1]) });
      continue;
    }

    const toHaveTextMatch = statement.match(/await expect\((page\..+?)\)\.toHaveText\((.+)\);?$/);
    if (toHaveTextMatch) {
      steps.push({
        action: 'assertText',
        selector: parseLocatorExpression(toHaveTextMatch[1]),
        expected: parseMaybeRegexOrString(toHaveTextMatch[2]),
        options: { exact: true }
      });
      continue;
    }

    const containTextMatch = statement.match(/await expect\((page\..+?)\)\.toContainText\((.+)\);?$/);
    if (containTextMatch) {
      steps.push({
        action: 'assertText',
        selector: parseLocatorExpression(containTextMatch[1]),
        expected: parseMaybeRegexOrString(containTextMatch[2]),
        options: { exact: false }
      });
      continue;
    }

    const toHaveURLMatch = statement.match(/await expect\(page\)\.toHaveURL\((.+)\);?$/);
    if (toHaveURLMatch) {
      steps.push({
        action: 'assertURL',
        expected: parseMaybeRegexOrString(toHaveURLMatch[1]),
        options: { exact: !toHaveURLMatch[1].trim().startsWith('new RegExp(') }
      });
      continue;
    }

    const toHaveTitleMatch = statement.match(/await expect\(page\)\.toHaveTitle\((.+)\);?$/);
    if (toHaveTitleMatch) {
      steps.push({
        action: 'assertTitle',
        expected: parseMaybeRegexOrString(toHaveTitleMatch[1]),
        options: { exact: !toHaveTitleMatch[1].trim().startsWith('new RegExp(') }
      });
      continue;
    }

    const toHaveValueMatch = statement.match(/await expect\((page\..+?)\)\.toHaveValue\((.+)\);?$/);
    if (toHaveValueMatch) {
      steps.push({
        action: 'assertValue',
        selector: parseLocatorExpression(toHaveValueMatch[1]),
        expected: expressionToTemplate(toHaveValueMatch[2])
      });
      continue;
    }

    const toBeCheckedMatch = statement.match(/await expect\((page\..+?)\)\.toBeChecked\(\);?$/);
    if (toBeCheckedMatch) {
      steps.push({ action: 'assertChecked', selector: parseLocatorExpression(toBeCheckedMatch[1]) });
      continue;
    }

    const toHaveCountMatch = statement.match(/await expect\((page\..+?)\)\.toHaveCount\((.+)\);?$/);
    if (toHaveCountMatch) {
      steps.push({
        action: 'assertCount',
        selector: parseLocatorExpression(toHaveCountMatch[1]),
        expected: expressionToTemplate(toHaveCountMatch[2])
      });
      continue;
    }

    const elementWaitMatch = statement.match(/await (page\..+?)\.waitFor\((\{[^}]*\})?\);?$/);
    if (elementWaitMatch) {
      const step: Step = { action: 'waitForSelector', selector: parseLocatorExpression(elementWaitMatch[1]) };
      const timeoutMatch = elementWaitMatch[2]?.match(/timeout\s*:\s*(\d+)/);
      if (timeoutMatch) step.options = { timeout: Number(timeoutMatch[1]) };
      steps.push(step);
      continue;
    }

    recordSkip(lineNumber, statement);
  }

  return { testName, steps, testData, skipped };
}
