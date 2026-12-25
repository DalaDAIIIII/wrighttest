# Changelog

## 0.4.3 - 2026-12-25

- Importing a Playwright spec no longer drops unrepresentable code silently: the import response lists every skipped line with its line number, source code and a reason (page object method call, page object class or instance, control flow, multi-line statement, unsupported API), and the Check list shows them in a grouped dialog before opening the editor.
  - 导入 Playwright spec 不再静默丢弃无法转换的代码：导入响应按行号、代码与原因（页面对象方法调用、页面对象类/实例、控制流、跨行语句、暂不支持的 API）逐条列出，导入后先以分组弹窗展示，再进入编辑器检查。
- Made WrightTest's own export/import round-trip stable: every supported UI step is exported with a `// WRIGHTTEST_STEP` anchor that the importer restores verbatim, and the anchor consumes the statement rendered after it so a step is never imported twice.
  - 平台自产的 spec 导出再导入保持稳定：所有受支持的 UI 步骤都会带 `// WRIGHTTEST_STEP` 锚点，导入端按锚点原样还原，并成对消费紧随其后的代码行，避免同一步骤被导入两次。
- Fixed `waitForSelector` losing its timeout on export and being dropped on re-import; exported `.waitFor()` calls and hand-written ones now import as wait steps.
  - 修复 `waitForSelector` 导出丢失超时、再导入时被丢弃的问题；导出的 `.waitFor()` 与手写同名调用都会作为等待步骤导入。
- Page object code is now classified explicitly instead of guessed: a page object class is reported once and its method bodies are skipped as a block, `const x = new XxxPage(...)` is reported as a page object instance, and chained calls such as `await login.form.submit()` count as page object method calls.
  - 页面对象代码改为显式识别：类声明只上报一行并整块跳过方法体，`const x = new XxxPage(...)` 上报为页面对象实例，`await login.form.submit()` 这类链式调用也识别为页面对象方法调用。
- Imports calls that are wrapped over several lines: an `await` statement is merged until its brackets balance, whitespace outside string literals is normalized and full-line comments are dropped, while a statement that never closes is still reported as skipped instead of being imported in half.
  - 支持跨行书写的调用：`await` 语句按括号配平逐行合并，字符串字面量之外的空白做归一化，整行注释被丢弃；始终未闭合的语句仍按跳过上报，不会只导入半句。
- Added five step actions: `hover`, `doubleClick`, `check`, `uncheck` and `dragTo`. They are available in the Check editor, knowledge templates, validation previews, the MCP schemas and both directions of spec export/import; `dragTo` keeps the drop target locator in the step value.
  - 新增五个步骤动作：`hover`、`doubleClick`、`check`、`uncheck`、`dragTo`。检查编辑器、知识库模板、校验预览、MCP schema 与 spec 双向导入导出均可用；`dragTo` 把拖拽目标定位器存放在步骤的 value 中。
- Bumped the package version from 0.4.2 to 0.4.3: no behavior change.
  - `package.json` 版本号 0.4.2 → 0.4.3：无行为变化。

## 0.4.2 - 2026-12-25

- Added run history and artifact retention: a project picks a retention window in project settings, and the background sweep removes expired runs together with their screenshots and traces. Failed runs are kept twice as long, `RUN_RETENTION_DAYS` sets a server-wide fallback, and the default keeps everything forever.
  - 新增运行记录与产物保留策略：项目设置中可选择保留时长，后台清理任务会把过期运行连同截图与 trace 一起删除；失败运行保留时长翻倍，`RUN_RETENTION_DAYS` 提供服务器级默认值，默认行为仍是永久保留。
- Added artifact usage reporting and a safe manual cleanup: project settings shows how many runs, files and bytes the project keeps, and cleanup previews the exact file count and size before deleting anything.
  - 新增产物占用统计与安全的手动清理：项目设置显示当前保留的运行数、文件数与占用空间，清理前会先预览确切的文件数量与体积。
- Added run deletion: a single run can be deleted from its result page (owners and editors only) and a Check's older runs can be pruned while keeping the newest ones; deleting a run removes its screenshots and trace at the same time.
  - 新增运行删除：可在结果页删除单次运行（仅 Owner 与 Editor），也可按「保留最近 N 次」清理某个检查的旧运行；删除运行时同步清理其截图与 trace。
- Reclaimed files left behind by deleted Checks, Suites and projects, and expired one-off validation traces, without touching files that still belong to a run.
  - 回收被删除的检查、Suite 与项目遗留的文件，以及过期的校验 trace，同时不会误删仍属于某次运行的文件。
- Reduced artifact volume: a run now keeps screenshots for its first step, last step and failed steps instead of every step.
  - 降低产物体积：运行只保留首步、末步与失败步骤的截图，不再为每个通过步骤都存图。
- Made Check run history paged with `take` and `before` instead of a fixed newest 20, and returned `currentUserRole` with a run so the UI can hide destructive actions from viewers.
  - 检查的运行历史改为 `take` 与 `before` 分页，不再固定只返回最近 20 条；运行详情返回 `currentUserRole`，便于界面向 Viewer 隐藏破坏性操作。
- Added a Prisma migration for the project retention window.
  - 新增 Prisma 迁移：项目运行保留时长。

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
- Added automatic locator repair for a failed Check: only locator-shaped failures with a distinct unique suggestion are rewritten, the repair chain is recorded on the new run, and the Check reruns until two attempts are used; assertion, data-driven and resolved-element failures are reported instead of rewritten.
  - 新增失败检查的自动定位修复：仅当失败属于定位类且存在不同的唯一建议时才改写选择器，修复链路记录在新运行上，并重跑检查、最多两次；断言失败、数据驱动未选择用例、元素已定位却操作失败的情况只报告不改写。
- Added automatic repair after a failure: a plain Check that lost its locator is queued to a background worker instead of waiting for someone to press Repair, and can be switched off per project with the new "Repair locators automatically after a failure" setting; Suite children, batch children and authentication refreshes stay manual.
  - 新增失败后自动修复：普通检查因定位失效失败时，会自动排队到后台 worker 处理，无需人工点击修复；可在项目设置中用「失败后自动修复定位器」开关关闭；Suite 子项、批量子项与认证刷新仍保持手动。
- Deduplicated automatic repairs across backend instances with a Redis lock, so a queued repair and a manual repair request for the same Check can no longer both run and write competing runs; the lock is released when the attempt ends and expires on its own if the process dies mid-repair.
  - 自动修复改为使用 Redis 锁跨实例去重：同一检查的排队修复与手动修复请求不会再并行执行、写入互相冲突的运行记录；修复结束时释放锁，进程中途退出时锁会自行过期。
- Kept trial Checks out of automatic repair, so a failed knowledge trial is no longer queued for repair behind the scenes.
  - 自动修复跳过试跑检查（`isTrial`），知识库试跑失败不会再被后台排队修复。
- Added a per-step failure classification (`not_found`, `ambiguous`, `action_failed`, `other`) to run results so a broken locator can be told apart from a probable product defect.
  - 新增逐步骤失败分类（`not_found`、`ambiguous`、`action_failed`、`other`）并写入运行结果，用于区分定位器失效与疑似产品缺陷。
- Improved failure notifications with a suspected-cause line, and flagged Checks that failed on a resolved element as a likely product defect on the overview.
  - 失败通知新增「疑似原因」说明行；概览页对「元素已定位但操作失败」的检查标记为疑似产品缺陷。
- Added a project default environment: runs, validation, schedules, webhooks, Suite Runs and knowledge trials resolve the environment from the request, then the Check, then the project default, and validation interpolates project and environment variables into entry URLs, selectors, values and expected text.
  - 新增项目默认环境：运行、校验、定时任务、Webhook、Suite 运行与知识库试跑按「请求环境 → 检查自身环境 → 项目默认环境」解析；校验期会用项目变量与环境变量对入口 URL、选择器、值与期望值做插值。
- Fixed clearing the project default environment from project settings: choosing "no default environment" submits `null` instead of an empty string, which the API rejected, and the field is only sent when it actually changed.
  - 修复项目设置无法清空默认环境的问题：选择「无默认环境」时提交 `null` 而不是会被接口拒绝的空字符串，且只有该字段真实变化时才提交。
- Added step revision history: every steps rewrite (manual save, automatic repair, knowledge verification, knowledge template overwrite, rollback) is stored as a revision with its source, the editor History drawer can restore one, a restore is itself recorded as a new rollback revision, and the newest 20 revisions are kept per Check.
  - 新增步骤修订历史：手动保存、自动修复、知识库校验修复、知识库模板覆盖与回退都会按来源记录为修订；编辑器历史抽屉可回退某个修订，回退本身也会记录为新的回退修订；每个检查保留最近 20 条。
- Recorded a step revision only when the steps actually change, so saving the editor without edits or re-running a knowledge template overwrite with identical steps no longer writes an empty revision and pushes a real one out of the 20-revision window; steps that differ only in object key order count as unchanged.
  - 步骤修订仅在内容真实变化时记录：编辑器保存但未改动、或用相同步骤重新执行知识库模板覆盖，都不会再写入空修订并挤掉一条真实历史；仅对象键序不同的步骤视为未变化。
- Added inline selector suggestions in the Check editor: a failing step shows its suggested selector with an Apply action instead of only being rewritten silently on save.
  - 编辑器内联展示选择器建议：失败步骤直接显示建议选择器并提供「应用建议」操作，不再只在保存时静默改写。
- Added background rechecks for generated knowledge Checks: the knowledge drawer queues a job that validates every generated Check, writes back working locator suggestions, confirms each rewrite with a second run, and reports progress plus a per-status summary.
  - 新增知识库用例后台复查：可在知识库抽屉中发起任务，逐个校验已生成用例、回写有效的定位器建议并用二次运行确认，同时显示进度与按状态汇总的结果。
- Added the `auto_repair_check` MCP tool and aligned Suite environment resolution with single-Check resolution, expanding the local stdio server to 36 tools.
  - 新增 `auto_repair_check` MCP 工具，并统一 Suite 与单检查的环境解析规则，本地 stdio 服务工具总数扩展至 36 个。
- Added `analyze_requirement`, a read-only tool that matches requirement text against page and feature aliases and reports the matched templates, the check already generated from each feature, and the requirement fragments no template covers, plus `generate_checks_from_requirement`, which materializes up to five matched Checks, can verify them immediately, and can group them into a Suite without creating anything when nothing matches; the local stdio server now exposes 38 tools.
  - 新增只读工具 `analyze_requirement`，按字面把需求文本与页面/功能别名匹配，输出命中的模板、每个功能已生成的检查，以及没有模板覆盖的需求片段；新增 `generate_checks_from_requirement`，在其结果上物化最多 5 个检查、可选立即校验、可选归入 Suite，未命中任何模板时不创建记录；本地 stdio 服务工具总数扩展至 38 个。
- Added Prisma migrations for step revisions and the project automatic-repair setting.
  - 新增 Prisma 迁移：步骤修订记录与项目自动修复开关。
- Updated the user guide for automatic locator repair, knowledge rechecks and step history, and updated the MCP reference, the AI-assisted generation guide, the skill workflow and README for the requirement-analysis tools.
  - 更新用户指南，补充自动定位修复、知识库复查与步骤历史说明；同步更新 MCP 参考、AI 辅助生成指南、技能工作流与 README，补充需求分析工具说明。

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
