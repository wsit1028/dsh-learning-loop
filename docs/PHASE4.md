# Phase 4：管理面板实现状态与后续计划

> 当前状态：Phase 4 的 **P0 待确认审批 + 状态概览**、**P1 只读记忆/审查/技能/审计** 与 **M5 设置/提示词编辑** 已实现，并在真实 Desktop 界面中验证。技能生命周期操作尚未迁入面板，仍在 `/curator` 中管理。

## 1. 已实现范围

### 1.1 入口与形态

- 单包、单 Loader entry：`cordis.patch.yml` 仍只有一行；`package.json` 新增 `dsh.client`（`platform: "web"`），`./client` 指向同包的 `client.js`。
- 侧边栏注册 `sidebar.panellist`（id `learning-loop`，order 12，label 由 `ctx.locale` 提供），主面板注册到 `main`（key `learning-loop`）。
- React 组件通过宿主 Slot 渲染；不创建 iframe、不替换根节点、不在组件外写 DOM。
- 文案通过 `ctx.locale.register` 注册中英文扁平字典，主题样式使用 `--dsw-alias-*` token，跟随宿主浅色/深色主题。
- 页面每 15 秒静默刷新一次（页面隐藏时暂停），也可以手动刷新；切换工作区会重新加载快照。

### 1.2 功能

- **状态概览**：后台写入开关、写入审批开关、自动审查开关与轮次、Curator 运行/暂停与上次运行时间、待确认数、活跃记忆数。
- **工作区选择**：Host 侧列出 `workspaceRegistry` 中可用项目（以及工作目录默认值），面板通过 `workspaceId` 切换，用于工作区记忆范围。
- **待确认 Pending（P0）**：
  - 列表显示 id、kind、action、目标、限制、摘要与创建时间；
  - 展开查看完整参数预览（记忆内容/标签/重要度/有效期；技能名称/描述/文件/content/patch 旧新文本等）；
  - 单条批准、单条拒绝；全部批准、全部拒绝需二次确认；
  - 批量批准逐条返回结果，失败项保留在 pending 并显示原因；
  - 操作期间禁用按钮，操作完成后刷新快照，错误原因直接展示。
- **审查记录 Reviews（P0）**：最近自动审查与整合运行的 kind、trigger、outcome、开始时间、耗时、动作、摘要与错误。
- **记忆 Memory（P1，只读）**：
  - 健康度卡片：用户/工作区两 scope 的活跃、已替代、已软删除、已过期计数；注入通道与 token 预算；数据文件路径与字符上限；
  - 关键词/标签搜索（留空显示优先级最高的条目），可按作用域与类型筛选；列表显示摘要与 ID；
  - 点击条目查看全文、元数据、状态标签与来源；读取不增加访问计数。
- **技能 Skills（P1，只读）**：受跟踪技能的作用域、状态、pinned/locked、使用/查看/修补计数、上次使用与归档时间。
- **审计 Audit（P1，只读）**：最近 20 条审计记录的时间、类型、动作、来源、目标、摘要与相关 ID。
- **设置 Settings（M5）**：
  - 自动审查：启用开关、每 N 轮、允许后台写入、后台写入先进入待确认、模型提供方/模型（联动下拉选择，选项来自宿主当前模型目录，可“跟随主模型（不固定）”，无需输入）、转录最大字符数、超时毫秒、自动审查提示词、手动 `/reflect` 提示词；
  - 记忆与注入：用户/工作区字符上限，会话摘要、每轮召回、规则三通道的开关、token 预算、召回 topK、包装提示词；
  - Curator：启用、自动检查间隔、stale/归档天数、保留备份数、自动 LLM 整合、整合提示词；
  - 技能正文软上限；
  - 每个参数旁有 `?` 按钮，鼠标悬停或键盘聚焦时显示浮层说明（作用、默认值、允许范围与风险），支持点击/Enter 打开、Esc 或失焦关闭；
  - 保存、放弃更改与“恢复配置值”（二次确认）；显示未保存状态、保存时间、覆盖文件路径与损坏覆盖警告。
- **大模型简介概括（summary）**：
  - 触发：模型通过 `memory add/update/replace` 写入长期记忆，或通过 `skill_manage create/patch` 写入技能成功后，在后台调用一次模型生成简短简介；不阻塞原写入，默认开启。
  - 目标语言：读取宿主 settings 的 `locale.preference`（跟随 DSH 显式语言设置）；未设置时回退 `LC_ALL`/`LC_MESSAGES`/`LANG`，再回退宿主系统 locale（当前机器为 `zh-CN`）。语言在每次概括时读取，切换设置后后续简介随之变化。
  - 模型：`summary.provider` + `summary.model`；两者都留空时使用 DSH 默认模型（`agentDefaultModel.currentSelection()`）。设置页提供“跟随默认模型（不固定）”与宿主模型目录联动下拉框。
  - 记忆：新记录写入成功后保存 `summary` 字段；`memory read/search`、面板搜索/详情与 pre-step 注入优先使用该字段，现有记录无 `summary` 时继续回退原文截断。
  - 技能：成功后更新 `SKILL.md` frontmatter 的 `description` 与 Curator `state.json` 记录的 `summary`，技能目录在下一模型步骤显示新简介；面板“技能”页也显示 `summary`。
  - 失败处理：模型调用失败、超时（默认 15 秒）或目标在概括期间被删除/替代/再次修补时跳过更新，不回滚原写入；最多并发 2 个后台概括；关闭开关或无法取得模型路由时回退本地摘要且不报错中断写入。
  - 限制：只对新增/更新的条目生成，旧条目不会自动批量补全；技能正文摘要输入上限 8000 字符，记忆 4000 字符；摘要输出上限 `summary.maxChars`（默认 80，20–140）。

### 1.3 Host API 与安全

`lib/routes.js` 以 exact 路由注册在 `webServer` 上，全部使用宿主默认的 `auth: 'required'` 策略（由 `webserver/authorize` 完成 Host/Origin 校验与登录校验）：

| 方法 | 路径（前缀 `/learning-loop/api`） | 说明 |
|---|---|---|
| GET | `/snapshot?workspaceId=...` | 状态、设置摘要、工作区列表、记忆状态、技能、审查、待确认摘要、审计 tail |
| GET | `/workspaces` | 可选工作区列表 |
| GET | `/memory/status?workspaceId=...` | 记忆健康度 |
| GET | `/memory/search?q=&target=&kind=&topK=&workspaceId=...` | 词法搜索结果摘要 |
| GET | `/memory/get?id=...&workspaceId=...` | 记忆全文与元数据（不改变访问计数） |
| GET | `/pending` | 待确认项（含完整参数，用于详情预览） |
| GET | `/reviews?limit=...` | 审查记录 |
| GET | `/audit?limit=...` | 审计记录 |
| GET | `/skills` | 受跟踪技能 |
| GET | `/settings` | 当前完整设置与覆盖元数据（是否覆盖、保存时间、文件路径、警告） |
| GET | `/models` | 当前宿主模型目录：提供方/模型分组、各提供方失败信息；目录不可用时返回 `available: false` |
| POST | `/pending/approve` | 请求体 `{ id }` 或 `{ all: true }` |
| POST | `/pending/reject` | 请求体 `{ id }` 或 `{ all: true }` |
| PUT | `/settings` | 请求体 `{ settings: {...完整设置...} }`，校验后保存并立即应用 |
| POST | `/settings/reset` | 删除面板覆盖并恢复配置文件值 |

约束：

- `POST`/`PUT` 必须为 `Content-Type: application/json`；待确认操作请求体上限 64 KiB，设置更新上限 512 KiB；非法 JSON、数组/非对象、未知方法、非法 id、越界 limit/topK 均返回明确 4xx。
- `workspaceId` 必须来自 Host 的 `workspaces()` 列表；也接受规范化为白名单目录的 `cwd`，其它路径返回 403。
- 审批/拒绝调用 `runtime.uiApi`（`lib/phase4-api.js`），与 `/curator approve|reject` 共用 `gate`、锁、审计；不暴露为 Agent 工具。
- 设置更新也通过 `runtime.uiApi` 进入设置管理器，仅作为已认证界面的用户动作；不作为 Agent 工具暴露。
- `/models` 通过宿主的 `llm.listProviders()` / `llm.listModels(provider)` 读取当前模型目录；Client 只拿到提供方 id/名称与模型 id/名称，不接触凭据。选择提供方后模型下拉框自动切换到该提供方的模型并选中第一个可用模型；切回“跟随主模型”会清空两项并禁用模型选择。已保存但不在目录中的值仍作为标记选项显示；目录读取失败时给出提示并保留“跟随主模型”/已保存值，不回退为手输。
- 读模型不直接读写数据文件于 Client；Client 只调用以上接口。
- 路由注册失败时会回滚已注册路由；插件释放时 disposer 幂等清理。

### 1.4 设置存储与生效规则

- `lib/settings-manager.js` 管理 `settings.json` 覆盖层，文件位于插件数据目录（`~/.dsh/learning-loop/settings.json`）。Cordis 配置/`cordis.patch.yml` 仍是基础层；覆盖文件只保存与基础配置不同的字段（`{ version, updatedAt, overrides }`）。
- 保存时按完整结构校验：拒绝未知/缺失字段、类型错误、越界值，以及 `review.provider`/`review.model` 只填一个、归档天数小于 stale 天数等关联错误。校验失败不写文件、不改运行值；写入失败不会改变运行值。
- 校验通过后原子写入覆盖文件，再原地更新运行中的 `settings` 对象（保持嵌套对象引用稳定），引用它的 gate、审查、注入、记忆、Curator、设置摘要立即读取到新值：`writeApproval`、`autoWrite`、`enabled`、`everyTurns`、模型路由、预算/topK、提示词等在下一次读取/下一次触发时生效；正在进行的后台审查不会被中断。
- 关闭 `review.writeApproval` 且 `review.autoWrite` 开启时，后台写入直接生效，这是有意的用户选择；面板在每个相关参数提示中明确说明风险。
- 重载插件时重新读取覆盖层并校验；`settings.json` 损坏或格式不支持时忽略覆盖、回退配置值并记录警告，设置页显示提示；下一次成功保存会覆盖损坏文件。
- `POST /settings/reset` 删除覆盖文件并把运行值恢复为基础配置值；“放弃更改”只恢复为服务器当前已保存值，不写文件。

## 2. 未迁入界面的部分（后续）

- **P1 技能管理操作**：面板目前只读；`pin`、`lock`、`restore`、`forget`、`backup`、`rollback`、`run [--dry-run]` 仍在 `/curator`。后续需要为危险操作增加确认与统一结果展示。
- **P2 审查关联会话**：审查记录尚未提供跳转到对应隐藏 side session 的入口。
- **P2 诊断与手动 Curator 运行**：尚无 UI 触发 `curator run` / `consolidate`。
- **搜索增强**：当前是词法搜索 + 去重，不含向量检索；面板一次最多展示 10 条搜索结果。
- **审查记录详细 diff**：动作以摘要/JSON 展示，未做逐行高亮 diff。

## 3. 明确的非目标

- 向量后端安装器（llama.cpp/BGE-M3）、3D 记忆图、规则脚本 VM、hooks 执行器、复杂审批矩阵。
- 多租户/复杂作用域授权目录。
- 不把插件做成 dsh-memory 的复刻；保留“长期记忆 + 技能管理 + 后台自我改进审查”的定位。

## 4. 验证

- `tests/learning-loop.test.mjs` 覆盖：
  - Pending 列表与详情、单条批准/拒绝、批量批准部分失败保留、全部拒绝；
  - 认证策略（每条路由 `auth: 'required'`）、方法校验、JSON/体积极限、id 校验、工作区白名单；
  - 记忆搜索/详情不改变访问计数、审查/审计/技能接口；
  - 设置接口：GET/PUT/重置、方法/JSON/体积校验、未知/缺失/错误类型/越界/关联规则错误不写入、覆盖层仅保存差异字段、快照摘要实时更新、`writeApproval=false` + 每 N 轮变更的真实运行时行为、重载读取覆盖、恢复配置值、损坏文件回退与下次保存修复；
  - 简介概括：记忆 `add` 后保存 LLM 简介，`search`/面板/pre-step 注入使用该简介；目标语言随 `locale.preference`（en / zh-CN）变化；技能 `create`/`patch` 后 `SKILL.md` description 与 state summary 更新；设置页可切换概括模型/`maxChars` 并实时生效；关闭概括不再调用模型；模型调用失败不影响写入且不保存摘要；
  - 模型目录接口：返回提供方/模型分组与名称、保留提供方注册顺序、部分提供方失败不影响其它分组、`llm` 服务不可用时返回 `available: false` 而不抛错；
  - 路由注册回滚与释放幂等；以及原有 Phase 1–3 全部行为。
- 真实 Desktop 界面验证（通过 CUA 无前台干扰的辅助功能操作）：打开“学习闭环”面板；显示中文状态概览与工作区；加载两条临时 pending；展开详情；批准一条并生成 user 记忆、拒绝一条且未写入 workspace；记忆标签页展示健康度与搜索结果、打开条目详情；审查/技能空态与审计记录正常；全部批准二次确认 → 成功提示；清理测试数据后面板刷新回到空态。
- 设置页实机验证：打开“设置”标签页显示全部中文标签与默认值；展开“后台写入先进入待确认”的 `?` 提示并确认悬浮说明文本；切换该开关并修改审查间隔后保存，页面顶部状态摘要立即变为“无需审批 / 每 5 轮”，`settings.json` 仅记录 `review.everyTurns` 与 `review.writeApproval` 两项差异；点击“恢复配置值”并二次确认后，覆盖文件删除、默认值恢复、顶部摘要回到“需要审批 / 每 10 轮”。
- 模型下拉验证：提供方与模型控件为下拉框而非文本输入；提供方列表包含“跟随主模型（不固定）”与当前宿主可用提供方；选择提供方后模型下拉框联动列出该提供方模型并自动选中；选择具体提供方/模型保存后覆盖文件记录对应值；切回“跟随主模型”保存后两项清空、模型下拉框禁用；恢复配置值后回到“跟随主模型”。
- 大模型简介实机验证：通过真实模型创建测试记忆，几秒后 `memory.jsonl` 写入中文 `summary`（“偏好发布说明先一句话结论，再只列最重要风险。”），`memory search` 返回该简介而非原文截断；创建测试技能后 `SKILL.md` 的 `description` 与 `state.json` 的 `summary` 更新为模型生成的中文简介，技能目录同步显示；修补技能后简介重新生成；随后删除测试技能并清理测试记忆/审计文件，数据目录恢复仅 `state.json`。
- 备注：CUA 对 Desktop 窗口的截图接口返回 `WINDOW_CHANGED`，因此界面验证基于实时辅助功能树与实际点击/状态回读，而非像素截图。

## 5. 里程碑回顾

1. M0 Host 骨架与 `phase4-api`（此前完成）。
2. M1 状态/工作区/鉴权路由 → 本版完成。
3. M2 待确认审批 → 本版完成。
4. M3 记忆只读搜索/详情与审计 → 本版完成。
5. M4 技能管理 → 只读展示完成；写操作后续。
6. M5 设置与提示词 → 本版完成（表单、悬浮/聚焦提示、严格校验、覆盖持久化、实时生效与恢复配置值）。
7. M6 UX 收敛 → 中英文、空态/错误态、响应式 flex 布局与本轮实机验证完成；后续补键盘细节与截图审查。
