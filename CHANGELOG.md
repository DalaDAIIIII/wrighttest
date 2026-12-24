# Changelog

## 0.4.1 - 2026-12-24

- Added project knowledge bases: a new Knowledge section per project stores page modules, feature aliases, step templates, and global assertion rules, supports multiple named bases in one project, imports and exports JSON, and returns a built-in sample when a project has none.
  - 新增项目知识库：每个项目新增「知识库」配置区，保存页面模块、功能别名、步骤模板与全局断言规则；支持一个项目内有多个命名知识库、JSON 导入导出，项目尚无知识库时返回内置示例。
- Added Check generation from knowledge templates, with validation preview that lists per-feature issues and skips invalid templates; generated Checks link back to their source feature and are only updated when overwrite is requested.
  - 新增从知识模板生成检查：提供预检校验，逐功能列出问题并跳过非法模板；生成的检查会回链到来源功能，仅在明确选择覆盖时才更新已有检查。
- Added knowledge trial runs: a single-feature trial from the editor and batch trial runs across pages and features with per-feature status summaries. Trial Checks are flagged `isTrial` and excluded from project Check lists, dashboards and metrics, Suite configuration, project webhooks, and database-connection usage checks.
  - 新增知识库试跑：可在编辑器中试跑单个功能，也可跨页面与功能批量试跑巡检，并给出每个功能的状态汇总。试跑检查标记为 `isTrial`，不计入项目检查列表、仪表盘与指标、Suite 配置、项目 Webhook 以及数据库连接占用检查。
- Added knowledge version snapshots with diff against any earlier version and restore to a selected version.
  - 新增知识库版本快照，可与任意历史版本对比差异，并恢复到指定版本。
- Added `list_project_knowledge`, `get_project_knowledge`, and `create_checks_from_knowledge` MCP tools, expanding the local stdio server to 34 tools; the AI-assisted generation workflow now starts from the project knowledge base and verifies templates against the live page.
  - 新增 `list_project_knowledge`、`get_project_knowledge`、`create_checks_from_knowledge` 三个 MCP 工具，本地 stdio 服务工具总数扩展至 34 个；AI 辅助生成流程改为先从项目知识库起步，并在真实页面上核对模板。
- Improved frontend delivery caching: `index.html` and `runtime-config.js` are served with `no-store` while hashed `/assets/` are cached immutably, so an upgrade no longer serves a stale bundle.
  - 改进前端静态资源缓存：`index.html` 与 `runtime-config.js` 使用 `no-store`，带内容哈希的 `/assets/` 采用长缓存，升级后不再加载旧版资源包。
- Added Prisma migrations for project knowledge, knowledge Checks and versions, and the trial-Check flag.
  - 新增 Prisma 迁移：项目知识库、知识库检查与版本、试跑检查标记。
- Updated the MCP server reference, the AI-assisted test generation guide, and README for the knowledge-base workflow and the new tool count.
  - 更新 MCP 服务参考、AI 辅助测试生成指南与 README，补充知识库流程说明与新工具数量。

## 0.4.0 - 2026-11-09

- Added HTTP/API testing with response assertions and capture, project database connections and SQL steps, typed variables, data-driven Checks, and sequential Suite Runs with explicit variable handoff.
- Added a local stdio MCP server with 32 tools for project, Check, Suite, run, project-variable, database-connection metadata, and browser-exploration workflows.
- Improved responsive application surfaces, Check editing, Run Results, interface localization, and step-level diagnostics.
- Hardened artifact delivery, browser/API egress validation, secret handling, and production runtime configuration.
- Added `.gitattributes` rule `*.sh text eol=lf` via contributor `hendricktlv` to keep container shell scripts LF on Windows checkouts with `core.autocrlf=true`.
- PR #9 CI and Release Validation passed before merge; CI and Release Validation also passed on the resulting `main` merge commit. Release smoke evidence and accepted limitations are recorded in `docs/release/release-readiness-audit.md`, `docs/release/regression-matrix.md`, and `docs/release/known-limitations.md`.
- Published as GitHub Release [`v0.4.0`](https://github.com/AlexFilippov-it/wrighttest/releases/tag/v0.4.0); Docker Hub publish workflow completed for backend, frontend, and noVNC (`0.4.0` and `latest` tags).

## 0.3.0 - 2026-11-03

- Unified the application shell, content surfaces, status treatments, and responsive layouts.
- Refined the login page and localized the interface in English and Russian, including instance-wide language selection and import/export of custom language packs.
- Improved translation validation and corrected Overview period labels and layout behavior.
- Stabilized E2E authentication setup and added isolated release validation for Docker Compose and existing E2E/integration scenarios.
- Updated vulnerable runtime dependencies within the supported major versions where possible.

### Historical advisory note for 0.3.0

This section described the 0.3.0 audit snapshot and is not the current advisory inventory. As of 2026-11-09, `npm audit --omit=dev` reports 3 Moderate and 0 High through `@fastify/static` → `glob`/`minimatch`; see the current release audit for the scoped disposition. No forced upgrade was applied.
