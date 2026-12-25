import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WrightTestApi } from '../src/api.js';
import { registerWrightTestTools } from '../src/tools.js';
import { registerBrowserTools } from '../src/browser-tools.js';

function firstText(response: unknown) {
  if (!response || typeof response !== 'object' || !('content' in response)) return '';
  const content = response.content;
  if (!Array.isArray(content)) return '';
  const first = content[0];
  return first && typeof first === 'object' && 'text' in first && typeof first.text === 'string' ? first.text : '';
}

async function connectedClient(fetchImpl: typeof fetch) {
  const api = new WrightTestApi('http://wrighttest.test', 'wtm_unit-test-token-not-real', fetchImpl);
  const server = new McpServer({ name: 'wrighttest-test', version: '0.0.0' });
  registerWrightTestTools(server, api);
  registerBrowserTools(server, api);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'wrighttest-test-client', version: '0.0.0' });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return { client, server };
}

test('MCP initializes and lists project, browser, and safe database metadata tools', async () => {
  const { client, server } = await connectedClient(async () => new Response('[]', { status: 200 }));
  const listed = await client.listTools();
  assert.equal(listed.tools.length, 38);
  assert.deepEqual(new Set(listed.tools.map((tool) => tool.name)), new Set([
    'list_projects', 'get_project', 'create_project', 'update_project',
    'list_project_knowledge', 'get_project_knowledge', 'create_checks_from_knowledge',
    'analyze_requirement', 'generate_checks_from_requirement',
    'list_checks', 'get_check', 'create_check', 'update_check',
    'list_suites', 'create_suite', 'add_check_to_suite',
    'run_check', 'auto_repair_check', 'run_suite', 'get_suite_run', 'cancel_suite_run', 'get_run_status', 'get_run_results',
    'browser_start', 'browser_navigate', 'browser_snapshot', 'browser_click', 'browser_fill', 'browser_select', 'browser_screenshot', 'browser_wait', 'browser_close',
    'list_database_connections', 'get_database_connection',
    'list_project_variables', 'create_project_variable', 'update_project_variable', 'delete_project_variable'
  ]));
  await client.close();
  await server.close();
});

test('browser MCP calls are forwarded to the authenticated backend and preserve actual action records', async () => {
  const calls: Array<{ path: string; method: string; body: unknown }> = [];
  const { client, server } = await connectedClient(async (input, init) => {
    const path = new URL(String(input)).pathname;
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    calls.push({ path, method: init?.method ?? 'GET', body });
    return Response.json({ id: 'session-1', url: 'https://example.test/', title: 'Example', actions: [{ action: 'click', selector: "page.getByRole('link', { name: 'More information' })" }], snapshot: 'page content', untrustedPageContent: true });
  });
  const response = await client.callTool({ name: 'browser_click', arguments: { projectId: 'project-1', sessionId: 'e8123a58-b00b-46cb-862f-e8bde37115a9', selector: "page.getByRole('link', { name: 'More information' })" } });
  assert.equal(response.isError, undefined);
  assert.equal(calls[0].path, '/browser-sessions/e8123a58-b00b-46cb-862f-e8bde37115a9/click');
  assert.equal(calls[0].method, 'POST');
  assert.equal((calls[0].body as Record<string, unknown>).projectId, 'project-1');
  assert.match(firstText(response), /untrustedPageContent/);
  await client.close();
  await server.close();
});

test('get_project_knowledge resolves a knowledge base by name and returns the built-in sample when none exists', async () => {
  const requested: string[] = [];
  const { client, server } = await connectedClient(async (input) => {
    const path = new URL(String(input)).pathname;
    requested.push(path);
    if (path === '/projects/p1/knowledge') {
      return Response.json({ items: [{ id: 'k1', name: 'ERP' }, { id: 'k2', name: 'CRM' }] });
    }
    if (path === '/projects/p1/knowledge/k2') {
      return Response.json({ id: 'k2', source: { kind: 'project', file: 'database' }, document: { name: 'CRM', pages: [] }, knowledge: { name: 'CRM', pages: [] }, summary: {} });
    }
    if (path === '/projects/p2/knowledge') {
      return Response.json({ items: [] });
    }
    if (path === '/projects/p2/knowledge/sample') {
      return Response.json({ id: null, source: { kind: 'built-in-sample', file: 'knowledge.sample.json' }, document: { name: 'Sample' }, knowledge: { name: 'Sample', pages: [] }, summary: {} });
    }
    throw new Error(`unexpected path ${path}`);
  });
  const byName = await client.callTool({ name: 'get_project_knowledge', arguments: { projectId: 'p1', name: 'CRM' } });
  assert.equal(byName.isError, undefined);
  assert.match(firstText(byName), /"name":"CRM"/);
  const sample = await client.callTool({ name: 'get_project_knowledge', arguments: { projectId: 'p2' } });
  assert.equal(sample.isError, undefined);
  assert.match(firstText(sample), /built-in-sample/);
  assert.deepEqual(requested, ['/projects/p1/knowledge', '/projects/p1/knowledge/k2', '/projects/p2/knowledge', '/projects/p2/knowledge/sample']);
  await client.close();
  await server.close();
});

test('list_projects forwards the user API token and returns a safe project summary', async () => {
  let requestUrl = '';
  let authorization = '';
  const { client, server } = await connectedClient(async (input, init) => {
    requestUrl = String(input);
    authorization = new Headers(init?.headers).get('authorization') ?? '';
    return Response.json([{ id: 'p1', name: 'Demo', currentUserRole: 'VIEWER', tests: [{ id: 'secret-check' }], summary: { checksCount: 1 } }]);
  });
  const response = await client.callTool({ name: 'list_projects', arguments: {} });
  assert.equal(requestUrl, 'http://wrighttest.test/projects');
  assert.equal(authorization, 'Bearer wtm_unit-test-token-not-real');
  assert.match(firstText(response), /"id":"p1"/);
  assert.doesNotMatch(firstText(response), /secret-check/);
  await client.close();
  await server.close();
});

test('create_check delegates to the API and returns its sanitized check payload', async () => {
  let received: unknown;
  const databaseStep = {
    action: 'executeSql', databaseConnectionId: 'db-1',
    sql: 'SELECT status FROM orders WHERE id = :id', parameters: { id: '{{ORDER_ID}}' },
    assertion: { type: 'columnEquals', column: 'status', expected: 'pending' }
  };
  const { client, server } = await connectedClient(async (_input, init) => {
    received = JSON.parse(String(init?.body));
    return Response.json({ id: 'check-1', projectId: 'project-1', name: 'Landing', url: 'https://example.test', steps: [databaseStep] }, { status: 201 });
  });
  const response = await client.callTool({
    name: 'create_check',
    arguments: { projectId: 'project-1', name: 'Landing', url: 'https://example.test', steps: [databaseStep] }
  });
  assert.deepEqual(received, { name: 'Landing', url: 'https://example.test', steps: [databaseStep] });
  assert.equal(response.isError, undefined);
  await client.close();
  await server.close();
});

test('create_check accepts Generate Test Data steps without a dedicated MCP generator tool', async () => {
  const generatedStep = { action: 'generateData', generator: 'username', saveAs: 'USERNAME', generatorOptions: { prefix: 'qa_', length: 16 } };
  let received: unknown;
  const { client, server } = await connectedClient(async (_input, init) => {
    received = JSON.parse(String(init?.body));
    return Response.json({ id: 'check-1', projectId: 'project-1', name: 'Generated user', url: 'https://example.test', steps: [generatedStep] }, { status: 201 });
  });
  const response = await client.callTool({ name: 'create_check', arguments: { projectId: 'project-1', name: 'Generated user', url: 'https://example.test', steps: [generatedStep] } });
  assert.equal(response.isError, undefined);
  assert.deepEqual((received as Record<string, unknown>).steps, [generatedStep]);
  await client.close();
  await server.close();
});

test('create_check accepts browser Capture Value steps through the existing tool', async () => {
  const captureStep = { action: 'captureValue', captureSource: 'text', selector: "page.getByTestId('account-id')", saveAs: 'ACCOUNT_ID' };
  let received: unknown;
  const { client, server } = await connectedClient(async (_input, init) => {
    received = JSON.parse(String(init?.body));
    return Response.json({ id: 'check-capture', projectId: 'project-1', name: 'Capture account ID', url: 'https://example.test', steps: [captureStep] }, { status: 201 });
  });
  const response = await client.callTool({ name: 'create_check', arguments: { projectId: 'project-1', name: 'Capture account ID', url: 'https://example.test', steps: [captureStep] } });
  assert.equal(response.isError, undefined);
  assert.deepEqual((received as Record<string, unknown>).steps, [captureStep]);
  await client.close();
  await server.close();
});

test('create_check forwards HTTP requests, assertions, and captures through the existing tool', async () => {
  const httpStep = {
    action: 'httpRequest',
    http: {
      method: 'POST', url: 'https://api.example.test/users',
      auth: { type: 'bearer', token: '{{API_TOKEN}}' },
      body: { type: 'json', value: '{"name":"{{USERNAME}}"}' },
      assertions: [{ type: 'statusEquals', expected: 201 }, { type: 'jsonPathType', path: '$.id', expectedType: 'number' }],
      capture: [{ source: 'jsonPath', path: '$.id', saveAs: 'USER_ID' }]
    }
  };
  let received: unknown;
  const { client, server } = await connectedClient(async (_input, init) => {
    received = JSON.parse(String(init?.body));
    return Response.json({ id: 'check-http', projectId: 'project-1', name: 'Create user via API', url: 'https://api.example.test/', steps: [httpStep] }, { status: 201 });
  });
  const response = await client.callTool({ name: 'create_check', arguments: { projectId: 'project-1', name: 'Create user via API', url: 'https://api.example.test/', steps: [httpStep] } });
  assert.equal(response.isError, undefined);
  assert.deepEqual((received as Record<string, unknown>).steps, [httpStep]);
  await client.close();
  await server.close();
});

test('update_check accepts and forwards a partial patch', async () => {
  let requestPath = '';
  let requestMethod = '';
  let requestBody: unknown;
  const { client, server } = await connectedClient(async (input, init) => {
    requestPath = new URL(String(input)).pathname;
    requestMethod = init?.method ?? 'GET';
    requestBody = JSON.parse(String(init?.body));
    return Response.json({ id: 'check-1', projectId: 'project-1', name: 'Renamed check', url: 'https://example.test', steps: [] });
  });
  const response = await client.callTool({
    name: 'update_check',
    arguments: { checkId: 'check-1', name: 'Renamed check' }
  });
  assert.equal(response.isError, undefined);
  assert.equal(requestPath, '/tests/check-1');
  assert.equal(requestMethod, 'PATCH');
  assert.deepEqual(requestBody, { name: 'Renamed check' });
  await client.close();
  await server.close();
});

test('auto_repair_check delegates to the auto-repair route with the requested limits', async () => {
  let requestPath = '';
  let requestMethod = '';
  let requestBody: unknown;
  const outcome = { status: 'repaired', testId: 'check-1', testRunId: 'run-2', attempts: 1, repairedSteps: [1] };
  const { client, server } = await connectedClient(async (input, init) => {
    requestPath = new URL(String(input)).pathname;
    requestMethod = init?.method ?? 'GET';
    requestBody = JSON.parse(String(init?.body));
    return Response.json(outcome, { status: 202 });
  });
  const response = await client.callTool({
    name: 'auto_repair_check',
    arguments: { checkId: 'check-1', environmentId: 'env-1', maxAttempts: 1 }
  });
  assert.equal(response.isError, undefined);
  assert.equal(requestPath, '/tests/check-1/auto-repair');
  assert.equal(requestMethod, 'POST');
  assert.deepEqual(requestBody, { environmentId: 'env-1', maxAttempts: 1 });
  assert.match(firstText(response), /"status":"repaired"/);
  await client.close();
  await server.close();
});

test('analyze_requirement matches knowledge templates and reports uncovered requirement parts', async () => {
  const { client, server } = await connectedClient(async (input) => {
    const path = new URL(String(input)).pathname;
    if (path === '/projects/p1') {
      return Response.json({ id: 'p1', name: 'ERP', currentUserRole: 'EDITOR' });
    }
    if (path === '/projects/p1/knowledge') {
      return Response.json({ items: [{ id: 'k1', name: 'ERP knowledge' }] });
    }
    if (path === '/projects/p1/knowledge/k1') {
      return Response.json({
        id: 'k1',
        knowledge: {
          name: 'ERP knowledge',
          globalAssertionRules: ['No console errors'],
          pages: [{
            id: 'pg1', name: 'Orders',
            features: [
              { id: 'f1', name: 'Create order', aliases: ['新建订单'], template: { steps: [{ action: 'goto' }, { action: 'assertVisible' }] }, validation: { valid: true } },
              { id: 'f2', name: 'Delete order', aliases: ['删除订单'], validation: { valid: false } }
            ]
          }]
        }
      });
    }
    if (path === '/projects/p1/knowledge/k1/checks') {
      return Response.json({ items: [{ testId: 't1', featureId: 'f1' }] });
    }
    throw new Error(`unexpected path ${path}`);
  });

  const response = await client.callTool({
    name: 'analyze_requirement',
    arguments: { projectId: 'p1', requirement: '新建订单后应在列表中看到订单；登录失败应提示错误' }
  });
  assert.equal(response.isError, undefined);
  const text = firstText(response);
  assert.match(text, /"featureId":"f1"/);
  assert.match(text, /"existingCheckId":"t1"/);
  assert.match(text, /"nextAction":"refresh_existing_check"/);
  assert.match(text, /"templateSteps":2/);
  assert.match(text, /explore_with_browser/);
  assert.doesNotMatch(text, /"featureId":"f2"/);
  await client.close();
  await server.close();
});

test('generate_checks_from_requirement materializes matched features and groups them into a Suite', async () => {
  const calls: Array<{ path: string; method: string; body: any }> = [];
  const { client, server } = await connectedClient(async (input, init) => {
    const path = new URL(String(input)).pathname;
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ path, method: init?.method ?? 'GET', body });
    if (path === '/projects/p1/knowledge') {
      return Response.json({ items: [{ id: 'k1', name: 'ERP knowledge' }] });
    }
    if (path === '/projects/p1/knowledge/k1') {
      return Response.json({
        id: 'k1',
        knowledge: {
          name: 'ERP knowledge',
          pages: [{
            id: 'pg1', name: 'Orders',
            features: [
              { id: 'f1', name: 'Create order', aliases: ['新建订单'], template: { steps: [{ action: 'goto' }] }, validation: { valid: true } },
              { id: 'f2', name: 'Broken', aliases: ['坏模板'], validation: { valid: false } }
            ]
          }]
        }
      });
    }
    if (path === '/projects/p1/knowledge/k1/checks') {
      return Response.json({ items: [] });
    }
    if (path === '/projects/p1/knowledge/k1/materialize') {
      return Response.json({
        items: [
          { featureId: 'f1', featureName: 'Create order', testId: 't1', status: 'created', verification: { status: 'repaired' } },
          { featureId: 'f2', featureName: 'Broken', testId: null, status: 'skipped', issues: [{ code: 'invalid_template' }] }
        ],
        summary: { created: 1, updated: 0, skipped: 1 }
      });
    }
    if (path === '/projects/p1/suites') {
      return Response.json({ id: 'suite-1', name: body.name });
    }
    throw new Error(`unexpected path ${path}`);
  });

  const response = await client.callTool({
    name: 'generate_checks_from_requirement',
    arguments: { projectId: 'p1', requirement: '新建订单', verify: true, createSuite: true }
  });
  assert.equal(response.isError, undefined);

  const materializeCall = calls.find((call) => call.path === '/projects/p1/knowledge/k1/materialize');
  assert.deepEqual(materializeCall?.body, { featureIds: ['f1'], verify: true });
  const suiteCall = calls.find((call) => call.path === '/projects/p1/suites');
  assert.equal(suiteCall?.method, 'POST');
  assert.deepEqual(suiteCall?.body.testIds, ['t1']);
  assert.equal(suiteCall?.body.executionMode, 'INDEPENDENT');

  const text = firstText(response);
  assert.match(text, /"verificationStatus":"repaired"/);
  assert.match(text, /"issueCodes":\["invalid_template"\]/);
  assert.match(text, /"id":"suite-1"/);
  assert.match(text, /"summary":\{"created":1,"updated":0,"skipped":1\}/);
  await client.close();
  await server.close();
});

test('generate_checks_from_requirement reports an unmatched requirement instead of creating checks', async () => {
  const calls: string[] = [];
  const { client, server } = await connectedClient(async (input, init) => {
    const path = new URL(String(input)).pathname;
    calls.push(`${init?.method ?? 'GET'} ${path}`);
    if (path === '/projects/p1/knowledge') return Response.json({ items: [{ id: 'k1', name: 'ERP knowledge' }] });
    if (path === '/projects/p1/knowledge/k1') {
      return Response.json({ id: 'k1', knowledge: { name: 'ERP', pages: [{ id: 'pg1', name: 'Orders', features: [{ id: 'f1', name: 'Create order', validation: { valid: true } }] }] } });
    }
    if (path === '/projects/p1/knowledge/k1/checks') return Response.json({ items: [] });
    throw new Error(`unexpected path ${path}`);
  });

  const response = await client.callTool({
    name: 'generate_checks_from_requirement',
    arguments: { projectId: 'p1', requirement: '导出的报表需要支持按月份筛选' }
  });
  assert.equal(response.isError, undefined);
  assert.match(firstText(response), /No knowledge feature matched the requirement/);
  assert.equal(calls.some((call) => call.includes('/materialize')), false);
  await client.close();
  await server.close();
});

test('permission failures are returned as MCP tool errors', async () => {
  const { client, server } = await connectedClient(async () => Response.json({ error: 'Forbidden' }, { status: 403 }));
  const response = await client.callTool({ name: 'create_project', arguments: { name: 'Not allowed for this user' } });
  assert.equal(response.isError, true);
  assert.match(firstText(response), /403/);
  await client.close();
  await server.close();
});

test('invalid tool arguments are rejected before reaching the backend', async () => {
  let called = false;
  const { client, server } = await connectedClient(async () => {
    called = true;
    return Response.json({ id: 'unexpected' });
  });
  const response = await client.callTool({ name: 'create_project', arguments: { name: '' } });
  assert.equal(response.isError, true);
  assert.equal(called, false);
  await client.close();
  await server.close();
});

test('run results mask environment and test-data secrets while preserving safe variable metadata', async () => {
  const { client, server } = await connectedClient(async () => Response.json({
    id: 'run-1', status: 'FAILED', durationMs: 400, error: 'Login rejected for secret-value',
    environment: { variables: { PASSWORD: 'secret-value' } },
    dataCaseVariables: { AUTH_CODE: 'code-12345' },
    stepResults: [{ index: 0, target: 'secret-value', status: 'failed', error: 'Unexpected code-12345' }],
    screenshots: ['run-1_step1_failed.png'], trace: { available: false, reason: 'No trace' }
  }));
  const response = await client.callTool({ name: 'get_run_results', arguments: { runId: 'run-1' } });
  const text = firstText(response);
  assert.doesNotMatch(text, /secret-value|code-12345/);
  assert.match(text, /"AUTH_CODE":"••••••"/);
  assert.match(text, /dataCaseVariables/);
  assert.match(text, /\[REDACTED\]/);
  await client.close();
  await server.close();
});

test('run results mask explicitly secret captured values and preserve non-secret captures', async () => {
  const { client, server } = await connectedClient(async () => Response.json({
    id: 'run-capture', status: 'PASSED',
    stepResults: [
      { index: 0, action: 'captureValue', status: 'passed', captured: { variableName: 'ACCOUNT_ID', source: 'text', type: 'string', secret: false, createdByStep: 1, value: 'account-42' } },
      { index: 1, action: 'captureValue', status: 'passed', captured: { variableName: 'SESSION_VALUE', source: 'input', type: 'string', secret: true, createdByStep: 2, value: 'private-session-value' } }
    ],
    screenshots: ['run-capture_step1.png'], trace: { available: true, downloadUrl: '/api/traces/run-capture.zip' }
  }));
  const response = await client.callTool({ name: 'get_run_results', arguments: { runId: 'run-capture' } });
  const text = firstText(response);
  assert.match(text, /account-42/);
  assert.doesNotMatch(text, /private-session-value/);
  assert.match(text, /"SESSION_VALUE"/);
  assert.match(text, /"secret":true/);
  assert.match(text, /"artifactsOmittedForSafety":true/);
  assert.doesNotMatch(text, /run-capture_step1\.png/);
  assert.match(text, /"available":false/);
  await client.close();
  await server.close();
});

test('run results expose only scoped artifact links and never filesystem artifact names', async () => {
  const { client, server } = await connectedClient(async () => Response.json({
    id: 'run-artifact', status: 'PASSED', screenshots: ['/api/artifacts?ticket=scoped-short-ticket'],
    trace: {
      available: true,
      downloadUrl: '/api/artifacts?ticket=scoped-trace-ticket',
      viewerUrl: '/trace-viewer/?trace=%2Fapi%2Fartifacts%3Fticket%3Dscoped-trace-ticket'
    },
    tracePath: '/srv/wrighttest/traces/private-run.zip'
  }));
  const response = await client.callTool({ name: 'get_run_results', arguments: { runId: 'run-artifact' } });
  const text = firstText(response);
  assert.match(text, /scoped-short-ticket/);
  assert.match(text, /scoped-trace-ticket/);
  assert.doesNotMatch(text, /private-run\.zip|\/srv\/wrighttest/);
  await client.close();
  await server.close();
});

test('run results never expose generated secret values even if a backend payload contains one', async () => {
  const { client, server } = await connectedClient(async () => Response.json({
    id: 'run-2', status: 'PASSED',
    stepResults: [{ index: 0, action: 'generateData', status: 'passed', durationMs: 1, error: null, generated: { variableName: 'PASSWORD', generator: 'password', secret: false, value: 'synthetic-secret-value' } }]
  }));
  const response = await client.callTool({ name: 'get_run_results', arguments: { runId: 'run-2' } });
  const text = firstText(response);
  assert.doesNotMatch(text, /synthetic-secret-value/);
  assert.match(text, /"secret":true/);
  assert.match(text, /"artifactsOmittedForSafety":true/);
  assert.match(text, /"available":false/);
  await client.close();
  await server.close();
});

test('backend connection failures do not expose the configured API token', async () => {
  const { client, server } = await connectedClient(async () => { throw new Error('fetch failed'); });
  const response = await client.callTool({ name: 'list_projects', arguments: {} });
  const text = firstText(response);
  assert.equal(response.isError, true);
  assert.doesNotMatch(text, /unit-test-token/);
  await client.close();
  await server.close();
});
