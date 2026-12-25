# User Guide

## Create a Browser Check

Create a project, open **Checks**, then **New Check**. Set a start URL and add steps such as Navigate, Fill, Click and assertions. Use **Start recording** to record interactions in the headed browser. Save and run the Check; inspect each step in Run Results.

## Step history

Every rewrite of a Check's steps is stored as a revision together with its source: a manual save, an automatic repair, a knowledge verification fix, a knowledge template overwrite, or a rollback. Open **History** in the Check editor to review the recent revisions and restore one. A restore replaces the current steps and is itself recorded as a new revision, so a rollback can be undone; the newest 20 revisions are kept per Check.

## Automatic locator repair

A failed run classifies its failing step. When a plain Check fails because a selector matched nothing or matched several elements, WrightTest queues a repair for that Check in the background and reruns it once the selector is rewritten. Repairs never run for Suite children, batch children, authentication refreshes, or Checks that already used the maximum of two repair attempts, and a Check that fails on a resolved element or an assertion is left for a person to review. Turn the behaviour off per project in **Settings → Repair locators automatically after a failure**. Each rewrite appears in the Check's step history.

## Knowledge bases

Import or author a knowledge base, then generate checks per page and feature. Generation can verify each new check immediately; that verification rewrites a locator only when a distinct working suggestion exists and confirms the rewrite with a second run. To revalidate checks that already exist, use **Recheck generated checks** in the knowledge page drawer: the work runs in the background, the button shows progress, and the result summarises how many checks stayed valid, were repaired, still have issues, or could not be verified.

## HTTP/API Checks

Add an **HTTP Request** step to a normal Check and configure its method, URL, query parameters, headers, body, authentication and timeout. Use `{{VARIABLE}}` references in supported fields. Add response assertions for status, response time, headers, JSON or text; capture a response value for later steps. HTTP 4xx/5xx responses are evaluated by the configured assertions rather than automatically failing the step. Credentials and captured secret values are redacted in results. Requests are subject to the server-side outbound destination policy; private/VPC targets require administrator-configured exact-host allowlisting. Never put credentials in URL query parameters.

## Generate and reuse test data

Add a Generate Test Data step, select a supported generator and save its output under a variable name. Reference it in later steps as `{{VARIABLE_NAME}}`. Runtime values are scoped to the run.

Variable resolution follows this precedence: Runtime → Run Input → Test Data → Environment → Project. Captures preserve supported value types and secret metadata. Runtime captures do not automatically become Project Variables.

## Capture values

Use Browser, SQL or HTTP capture configuration to save an observed value. Later steps can use it through the same variable syntax. Secret metadata is retained and values are masked in results.

## SQL Testing

Create a project Database Connection with the least-privilege database account. Select Read Only unless writes are essential. Add an SQL step with named bound parameters; avoid embedding credentials or user-controlled SQL fragments.

SQL steps run in the existing Check worker and share the Check's variable context with HTTP and Browser steps. Database passwords are encrypted at rest and are not returned by the API or MCP. Use disposable or staging databases for write-capable checks.

## Sequential Suites and handoff

Set a Suite to Sequential, order its Checks, and configure explicit output-to-input mappings. Select a data case for each data-driven Check. A failed Check stops later Checks by default. Runtime handoff belongs to one Suite Run and does not create Project Variables.

Only explicitly mapped outputs are passed to the next Check. Secret metadata follows a value across the handoff; values remain masked in ordinary results. Independent Suites retain their existing independent execution behavior.

## Environments

A project can mark one environment as its default in Project Settings. Runs, schedules, webhooks, Suite Runs, and in-editor validation resolve their environment in this order: the environment chosen for that run, the Check's own environment, then the project default. Leaving every level empty runs the Check with no environment variables.

A Suite Run always uses a single environment for all of its Checks, so per-Check environments cannot diverge inside one Suite Run. It uses the environment chosen for that run, otherwise the environment every selected Check shares, otherwise the project default.

## Run Results

Use the Runs section for individual and Suite Run history. Open a result to inspect step status, duration, assertions, safe HTTP/SQL metadata, captured variable provenance, screenshots and the Playwright trace when available. Secret values are masked; Suite Run result pages show ordered child Checks and handoff metadata without disclosing secret contents.

A run keeps a screenshot for its first step, its last step and every failed step, so a long passing Check no longer stores one image per step. Owners and editors can delete a single run from its result page, including its screenshots and trace.

## Run history and artifact retention

Project settings has a **Run history retention** window. Runs older than the window are removed together with their screenshots and traces; failed runs are kept twice as long, and files that no longer belong to any run are always reclaimed. The default is "keep runs forever", and `RUN_RETENTION_DAYS` in `.env` sets a server-wide fallback for projects that never chose a window.

The same section shows how many runs, files and bytes the project currently keeps, and **Clean up artifacts** previews the exact file count and size before anything is deleted. The background sweep runs every six hours; deleting a run in the UI removes its artifacts immediately.

## Schedules

Create a project schedule for a Check or Suite and choose its cron/timezone configuration. Confirm the target is safe to execute unattended and use test data that can be repeated without damaging real data.

## MCP integration

Configure a personal API token, then connect the stdio server using the instructions in [MCP Server](mcp-server.md). MCP uses the same project permissions as the UI/API. Do not provide page content with secrets to an AI client unless authorized. The client can start from a requirement: `analyze_requirement` only reads the knowledge base and reports which feature templates cover the request and which parts have no template, then `generate_checks_from_requirement` creates up to five of those Checks and can group them into a Suite.
