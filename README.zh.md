# 学习闭环（Learning loop）

[中文](README.zh.md) | [English](README.md)

[![CI](https://github.com/wsit1028/dsh-learning-loop/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/wsit1028/dsh-learning-loop/actions/workflows/ci.yml)

DeepSeek Harness bundle：结构化长期记忆、可复用技能、后台学习审查暂存审批、Curator 生命周期维护。保留“技能管理 + 后台自我改进审查”的差异化定位，不做通用向量记忆面板。

## 安装

`dsh-learning-loop` 是一个 DSH 组合包（bundle）。将它安装到启动 DSH 应用所用的 profile，并启用该 bundle。DSH Desktop/Web 的 **插件（Plugins）** 页面接受包名、Git 地址、tarball 或本地绝对路径，并使用 DSH 托管的包管理器。

### 从 npm 安装

发布后，该包在 npm 上的名称为 `dsh-learning-loop`（<https://www.npmjs.com/package/dsh-learning-loop>）。使用 DSH CLI 安装：

```sh
dsh plugin --profile desktop add dsh-learning-loop
```

也可以打开 **插件 → 添加插件（Add plugin）**，输入 `dsh-learning-loop`，选择 registry 后安装。可用 `dsh-learning-loop@0.1.0` 固定版本。从 registry 安装会使用预构建文件，无需构建步骤或构建脚本授权。

`dsh plugin` 会把参数转发给 `pnpm`，因此 CLI 方式要求 `PATH` 中有 `pnpm`；Desktop 的 **插件** 页面使用应用自带的包管理器。如果你的 profile 不叫 `desktop`，请替换命令中的 profile 名。

### 从 GitHub 安装

```sh
dsh plugin --profile desktop add github:wsit1028/dsh-learning-loop
```

在 **插件 → 添加插件** 中，`github:wsit1028/dsh-learning-loop` 与 `https://github.com/wsit1028/dsh-learning-loop.git` 均可使用。如需锁定提交，在 `github:` 形式后追加 `#<完整 commit SHA>`。本包是纯 JavaScript，没有构建或 `prepare` 步骤，因此从 GitHub 安装不需要批准构建脚本。仓库地址：<https://github.com/wsit1028/dsh-learning-loop>。

### 从本地 tarball 或源码 checkout 安装

在仓库副本中打包并安装：

```sh
npm pack
dsh plugin --profile desktop add ./dsh-learning-loop-0.1.0.tgz
```

不使用 CLI 时，打开 **插件 → 添加插件**，输入 `.tgz` 文件的绝对路径。若要在开发时直接链接源码 checkout，改为安装绝对目录；DSH 会链接该目录，并在重新组合时读取改动文件：

```sh
dsh plugin --profile desktop add /absolute/path/to/dsh-learning-loop
```

Windows 下的目录路径形如 `E:\path\to\dsh-learning-loop`。可以用 `npm pack --dry-run` 先查看 tarball 内容。

### 启用与验证

安装成功通常会自动选中并启用该 bundle。若 DSH 提示需要重启，请重启应用。之后：

1. 打开 **插件**，确认 **学习闭环（Learning loop）** 已安装且开关为开启；若安装后处于关闭状态，请手动打开。
2. 点击侧边栏的 **学习闭环** 入口，确认管理面板可正常加载。
3. 在会话中运行 `/curator status`（可选 `/curator memory`）。插件 Host 行激活后，命令与工具即可使用。

如果你之前安装过本地开发名 `@local/dsh-learning-loop`，请先移除旧 bundle（在 **插件** 中移除，或执行 `dsh plugin --profile desktop remove @local/dsh-learning-loop`），再安装 `dsh-learning-loop`。两个包名共用同一数据目录与技能文件，移除旧包不会删除它们。

## 支持的版本

| 组件 | 声明 / 支持范围 | 本版本验证情况 |
| --- | --- | --- |
| DeepSeek Harness | `^0.4.0-rc.2`（`engines.dsh`） | 0.4.0-rc.2，Windows Desktop，人工验证 |
| Node.js（仅检查、测试与打包） | `>=20`（`engines.node`） | CI：Ubuntu 与 Windows 上的 Node 20、22、24 |
| 运行时 npm 依赖 | 无 | — |

DSH 会在安装与启动时校验 `engines.dsh`，范围外的版本会被拒绝。该范围允许后续 0.4.x 版本，但本次发布只对 0.4.0-rc.2 做了人工验证。插件按需使用 Host 的可选服务（`tools`、`commands`、`agents`、`skills`、`webServer`、`llm`、`agentDefaultModel`、`settings`）；缺少某个服务时，仅对应功能不可用或降级。Node.js 不是 DSH 用户的运行时要求：插件运行在 DSH 自带的运行时中；Node 20+ 只用于执行检查/测试与 `npm pack`。

## 提供的能力

- **结构化记忆（JSONL 记录）**，两个 scope：
  - `user`：跨项目全局（`~/.dsh/learning-loop/memory.jsonl`）。
  - `workspace`：项目本地（`<项目根>/.dsh/learning/memory.jsonl`）。
- 每条记录有稳定 `id`、`scope`、`kind`（`fact`、`preference`、`rule`、`lesson`、`procedure`、`state`、`note`）、`content`、可选的大模型简介 `summary`、`tags`、`importance`、`createdAt`、`updatedAt`、`lastUsedAt`、`useCount`、`viewCount`、`supersedes`、`supersededBy`、`deletedAt`、`expiresAt`、`origin`。
  - 修正会创建新版本并写入 `supersedes` 链，旧版本保留；`remove` 是软删除。写入前做同 scope 活跃内容去重、凭据模式扫描与字符上限检查。
  - 旧的 `USER.md` 与工作区 `MEMORY.md` 在首次读取时自动迁移到 `memory.jsonl`（旧 Markdown 文件保留不删除）。
- **词法召回 + token 预算注入**：
  - 会话开始注入活跃条目的摘要（短摘要 + id）。
  - 每个步骤按用户输入做关键词/IDF 召回 topK。
  - 动态内容通过 `agent/pre-step` 以带来源标识的 `user` 消息注入（`source.kind = "plugin:learning-loop"`、`form = "recall"`），并带固定前缀“非用户请求、仅作背景数据”。这避免 `complete: true` 的 persona 覆盖 system-prompt section 时注入被静默丢弃。
  - 只给短摘要与 id；`memory action="get" id=...` 取全文。同一 session 内按条目去重，避免重复注入；注入与 `get` 更新访问计数。
  - `kind: "rule"` 的硬性规则仍通过 `learning-loop:rules` systemPrompt section 注入，同样带自动注入来源前缀。
- **`memory` 工具**：`read`（摘要列表）、`search`（词法召回）、`get`（全文）、`add`、`update`（按 id 生成修正版）、`replace`（按 old_text 生成修正版）、`remove`（软删除）。前台 Agent 的写入在扫描/校验后立即生效。
- **`skill_manage` 工具**：`list`、`read`、`create`、`patch`、`delete`、`write_file`、`remove_file`，由 `/curator` 跟踪。
- **Hermes 风格学习策略（融合升级）**：注入提示、`/reflect`、自动审查、Curator 整合提示与工具说明共用 `lib/learning-policy.js` 中的统一规则：
  - 技能改动必须有本次对话证据（用户纠正、失败后实际找到的可行做法、或技能被证明错误/不完整）；一次性指令、临时故障、未验证尝试不算证据；
  - 记忆与技能分工：稳定事实/偏好/项目约定 → memory；硬性常驻约束 → `rule`；单条经验启发 → 新增的 `lesson` 类型（如 “When X, do Y; because Z”）；可重复多步流程 → skill；
  - 一条事实只属于一个作用域：`add` 与带新内容的 `update`/`replace` 会检查另一作用域，发现相同内容直接拒绝并指出已有 id，防止 user/workspace 重复注入；
  - 反思先识别经验与证据，再决定保存到 memory/lesson/skill；没有可沉淀内容时明确 `Nothing to save.`；
  - 完整来源、对比与暂未采纳项见 [docs/HERMES-FUSION.md](docs/HERMES-FUSION.md)。
- **技能质量建议与检索**：`skill_manage create/patch` 成功后在结果末尾附加 `Authoring hints (advisory)`（不阻止写入），提示描述超过约 160 字符、缺少触发句、缺少标题/When to use/Verification、出现日期/工单叙事、正文过长、以及与已有技能描述过于相似（建议改为读取并修补已有技能）；`skill_manage list` 新增可选 `query` 按名称/描述/来源过滤；新建技能在 `state.json` 记录 `createdBy` 来源（foreground/side/approved）。
- **大模型简介概括**：模型新增/修正记忆，或创建/修补技能并写入成功后，后台用一次模型调用生成简短简介，目标语言跟随当前 DSH 语言设置（未显式设置时使用宿主系统语言，当前进程通常为 `zh-CN`）；默认使用 DSH 默认模型，也可在设置里指定独立模型。记忆简介保存为记录中的 `summary`，用于搜索、面板与注入（无简介时回退到原文 160 字截断）；技能简介写入 `SKILL.md` 的 `description` 与 Curator 记录的 `summary`，技能目录会同步更新。概括默认启用、最多并发 2 个、不阻塞写入；超时、模型失败或内容已变更（被删除/替代/修补）时跳过，不回滚原写入。已存在但尚未生成简介的旧条目继续使用本地截断，直到被更新。
- **自动后台审查**：主会话每完成 `review.everyTurns` 个轮次，会启动只允许 `memory` 与 `skill_manage` 的隐藏 side Agent，向它提供受长度限制的对话转录摘要。默认跟随父模型；`review.provider` + `review.model` 可切换。手动 `/reflect [focus]` 保留，作为主 Agent 的反思轮次。
- **后台写入审批/暂存与审计**：
  - side Agent 的写操作统一经过 gate：`review.autoWrite: false` 时直接拒绝；`review.writeApproval: true`（默认）时写入 `pending.json` 而不立即生效。
  - `/curator pending` 查看待确认写入，`/curator approve <id|all>` 批准，`/curator reject <id|all>` 拒绝。审批/拒绝是用户动作，不作为 Agent 工具暴露。
  - 前台与后台所有写入都做凭据模式扫描（启发式，不保证穷尽）；写入、审批、拒绝、审查运行、记忆注入与 Curator 动作都会记入 `audit.jsonl`。
- **Curator**：`state.json` 跟踪用户级技能；默认 14 天未使用变 `stale`，30 天移动到 `~/.dsh/skills/.archive/`（`archived`，永不自动删除）；支持 `pin`/`lock`/`restore`/`forget`；变更前备份，支持回滚。可选的 `curator.llmConsolidation` 会先备份，再启动只允许 `skill_manage`、且只能操作被跟踪用户技能的 side Agent 做整理（其写入同样受审批/暂存控制）。
- **管理面板（Phase 4）**：侧边栏“学习闭环”入口打开 `main` 面板，React 组件注册到宿主 Slot，使用 `--dsw-alias-*` 主题 token 与 `ctx.locale` 中英文文案。
  - 顶部显示后台写入、写入审批、自动审查、Curator、待确认数与活跃记忆数，并可切换工作区或手动刷新（每 15 秒自动刷新一次，页面不可见时暂停）。
  - **待确认**：查看摘要、目标、限制与完整参数预览；单条批准/拒绝；全部批准/拒绝需二次确认；批量批准中失败的条目保留并逐条显示原因。
  - **审查记录**、**记忆**（健康度/通道/预算/数据文件、关键词搜索摘要、只读全文与元数据）、**技能**（受跟踪技能状态与遥测，只读）、**审计**（最近条目）、**设置**六个标签页。
  - **设置**：可调自动审查（开关、每 N 轮、后台写入、后台写入先进入待确认、模型提供方/模型、转录上限、超时、提示词）、简介概括（开关、概括模型提供方/模型、最大字符数、超时）、记忆注入通道（开关、token 预算、topK、提示词）、字符上限、Curator（开关、间隔、stale/归档天数、备份数、自动整合与提示词）、技能正文软上限与 `/reflect` 提示词。模型提供方与模型是联动下拉框，选项来自宿主当前模型目录（`llm.listProviders()` / `llm.listModels()`）：审查模型可选“跟随主模型（不固定）”，概括模型可选“跟随默认模型（不固定）”，选择提供方后模型列表自动切换并选中可用模型，无需手动输入；已保存但当前不在目录中的值仍会显示并标记。保存到 `settings.json` 并立即生效，重载后保留；每个参数旁的 `?` 提供悬停/键盘聚焦提示，说明作用、默认值与风险。
  - Client 只通过 `lib/routes.js` 暴露的 Host HTTP API 获取数据与执行用户动作，不直接读取数据文件；所有路由保持宿主 `auth: 'required'` 策略，审批/拒绝与设置更新仍是用户动作，不作为 Agent 工具暴露。
- **DSH 原生架构**：代码拆分为 `lib/` 下模块；可选能力（tools、systemPrompt、commands、agents、skills、webServer）全部通过 `ctx.inject` 惰性等待；各注册/子系统独立 try/catch，单个失败只降级自身，不阻止 profile 启动。仍是**单包单 Loader entry**（`cordis.patch.yml` 一行）；`package.json` 的 `dsh.client` 指向同包的 `client.js`。

## 配置

Phase 1–3 的已有字段保持原默认值，新字段全部有默认值：

```yaml
- id: learning-loop
  name: 'dsh-learning-loop'
  config:
    userCharLimit: 1375
    workspaceCharLimit: 2200
    skillBodySoftLimit: 24000
    memory:
      sessionSummary:
        enabled: true
        tokenBudget: 500
        prompt: ''          # 可选模板；支持 {{entries}}
      recall:
        enabled: true
        topK: 5
        tokenBudget: 400
        prompt: ''          # 可选模板；支持 {{entries}}
      rules:
        enabled: true
        tokenBudget: 300
        prompt: ''          # 可选模板；支持 {{entries}}
    reflect:
      prompt: ''            # 可选，替换 /reflect 的内置提示词
    summary:
      enabled: true
      provider: ''          # 与 model 同为空 = 跟随 DSH 默认模型（agentDefaultModel）
      model: ''
      maxChars: 80          # 简介最大字符数，20–140
      timeoutMs: 15000      # 概括超时（毫秒），1000–120000
    review:
      enabled: true
      everyTurns: 10
      provider: ''          # 与 model 同为空 = 跟随主模型
      model: ''
      maxTranscriptChars: 24000
      timeoutMs: 180000
      autoWrite: true       # false = 后台 side Agent 不允许写入
      writeApproval: true   # true = 后台写入进入 pending.json 待确认
      prompt: ''            # 可选，替换自动审查提示词；支持 {{transcript}}
    curator:
      enabled: true
      intervalHours: 168
      staleAfterDays: 14
      archiveAfterDays: 30
      backupKeep: 5
      llmConsolidation: false
      consolidationPrompt: ''
```

`prompt` 留空使用内置文案。`{{entries}}` 会插入渲染后的记忆行；`{{transcript}}` 会插入审查转录。所有通道开关/预算独立生效。

## 命令

- `/reflect [focus]`
- `/curator`：
  - `status`、`list`、`reviews`、`pending`
  - `approve <id|all>`、`reject <id|all>`
  - `run [--dry-run]`、`pause`、`resume`
  - `pin <skill>`、`unpin <skill>`、`lock <skill>`、`unlock <skill>`
  - `restore <skill>`、`forget <skill>`
  - `backup`、`backups`、`rollback [backup-id]`
  - `consolidate`（手动显式启动；自动运行由 `curator.llmConsolidation` 控制）
  - `audit [n]`、`memory`

## 管理面板（Phase 4）

侧边栏点击“学习闭环”即可打开，不需要额外安装或启动服务。

- **只读接口**（`GET`，均挂在 `/learning-loop/api/` 下）：`snapshot`、`workspaces`、`memory/status`、`memory/search`、`memory/get`、`pending`、`reviews`、`audit`、`skills`、`settings`、`models`。`snapshot` 只带待确认摘要；展开详情时 `pending` 才返回完整参数；`settings` 返回当前完整设置与覆盖状态；`models` 返回当前可用提供方/模型分组与读取失败信息。
- **用户动作**（`Content-Type: application/json`）：`POST pending/approve`、`POST pending/reject`（请求体 `{ "id": "pend_..." }` 或 `{ "all": true }`，上限 64 KiB），与 `/curator approve|reject` 共用同一 gate 实现并写入审计；`PUT settings`（请求体 `{ "settings": {...} }`，上限 512 KiB）保存参数覆盖并立即生效；`POST settings/reset` 删除面板覆盖并恢复配置文件值。
- **安全边界**：路由使用 Host 的 `webserver/authorize`（Host/Origin 与登录检查）；工作区参数只接受 `workspaces` 列表中的 id，或经规范化的白名单目录路径，不接受任意路径。界面读取记忆不增加访问计数，只有模型注入与 `memory get` 才更新。
- **设置与应用时机**：面板设置作为 `settings.json` 覆盖层叠在 Cordis 配置之上，保存时严格校验类型/范围/关联规则（如 `review.provider` 与 `review.model` 必须同时选择，归档天数不小于 stale 天数），并原地更新运行中的设置对象，因此相关服务下一次读取即生效：`writeApproval`、审查间隔、模型路由、通道开关/预算在下一轮/下次触发生效，正在进行的审查不会被中断。选择“跟随主模型”会同时清空提供方与模型。关闭面板的 `writeApproval` 且保持后台写入开启后，后台写入会直接生效，请确认信任审查模型。`POST settings/reset` 删除覆盖层并恢复配置文件值；损坏的 `settings.json` 会被忽略并在设置页提示，下一次保存会覆盖它。模型目录读取失败时设置页会提示，并保留“跟随主模型”/已保存选择，不会回退为手输。
- **当前范围**：面板提供 P0 的待确认写入审批、状态概览与 M3 的只读记忆/审计，以及 M5 的设置/提示词编辑；技能仅展示状态与遥测，pin/lock/restore/forget/backup/rollback 仍在 `/curator`。后续计划见 [docs/PHASE4.md](docs/PHASE4.md)。

## 数据位置

- 数据目录：Desktop 下默认 `~/.dsh/learning-loop/`（若 Host 进程可见 `DSH_PROFILE_DIR`，则为 `$DSH_PROFILE_DIR/learning-loop/`）。包含 `memory.jsonl`、`state.json`、`pending.json`、`audit.jsonl`、`reviews/`、`curator-backups/`、`locks/`、面板保存的 `settings.json` 覆盖层（若有），以及迁移前的 `USER.md`（若有）。
- 工作区记忆：`<项目根>/.dsh/learning/memory.jsonl`（同目录旧 `MEMORY.md` 迁移后保留）。
- 项目技能：`<项目根>/.dsh/skills/<name>/SKILL.md`；用户技能：`~/.dsh/skills/<name>/SKILL.md`；归档：`~/.dsh/skills/.archive/<name>/`。

## 数据保留与卸载

禁用或卸载该 bundle 会移除它的工具、命令、提示段和面板，但**不会删除数据**；包本身也没有卸载钩子。以下内容会保留在磁盘上，重新安装后继续使用：

- 上述数据目录中的 `state.json`、`memory.jsonl`、`audit.jsonl`、`pending.json`、`reviews/`、`curator-backups/`、`locks/`、面板保存的 `settings.json`（若有），以及迁移后的旧 `USER.md`（旧文件保留）。
- 用户记忆与工作区记忆，包括被替代的旧版本、软删除记录，以及工作区记忆旁保留的旧 `MEMORY.md`。
- 用户技能 `~/.dsh/skills/<name>/`、已归档用户技能 `~/.dsh/skills/.archive/<name>/`、项目技能 `<项目根>/.dsh/skills/<name>/`。
- 数据目录中的待确认写入、审查记录、审计日志与 Curator 备份。

如需禁用插件，在 **插件** 页面把 **学习闭环** 的开关关闭。如需卸载，在该页面点击 **移除（Remove）**，或执行：

```sh
dsh plugin --profile desktop remove dsh-learning-loop
```

移除包不会删除上述任何数据。如需永久删除，请先备份想保留的内容，再只删除属于你的路径。例如（执行前请逐项确认路径）：

```powershell
Remove-Item -Recurse -Force "$HOME\.dsh\learning-loop"
# 通过本插件创建的用户技能；按需对每个技能重复执行：
Remove-Item -Recurse -Force "$HOME\.dsh\skills\<skill-name>"
Remove-Item -Recurse -Force "$HOME\.dsh\skills\.archive\<skill-name>"
# 项目级数据与技能：
Remove-Item -Recurse -Force "<项目根>\.dsh\learning"
Remove-Item -Recurse -Force "<项目根>\.dsh\skills\<skill-name>"
```

除非你确实要同时删除其他插件的数据和技能，否则不要删除整个 `~/.dsh/skills` 或 `~/.dsh`。旧本地名 `@local/dsh-learning-loop` 写入的数据也位于这些相同位置。

## 隐私与费用

插件将数据保存在本机，不包含遥测、统计分析或自有网络端点；模型请求通过 Host 配置的 LLM 提供方发送，该提供方可能是第三方服务。部分功能默认开启，会产生**额外的模型调用与费用**：

- **大模型简介概括**（默认 `summary.enabled: true`）。记忆 `add`/`update`/`replace` 成功后，会把记忆内容（最多 4,000 字符）及其类型、标签发送给概括模型；技能 `create`/`patch` 成功后，会把技能名称与技能文件（最多 8,000 字符）发送给概括模型。记忆的结果写入 `summary`；技能的结果替换 `SKILL.md` 的描述并更新 Curator 记录的摘要。默认使用 DSH 默认模型（`agentDefaultModel`），除非通过 `summary.provider` 与 `summary.model` 另行指定。设置 `summary.enabled: false` 可停止这些调用。
- **自动后台审查**（默认 `review.enabled: true`、`review.everyTurns: 10`）。主会话每完成指定轮次，会启动一个隐藏 side Agent。它会收到审查指令与最近的对话转录，转录默认上限为 `review.maxTranscriptChars`（24,000 字符），并可调用 `memory` 与 `skill_manage`，因此它读取的记忆/技能内容也会进入其模型上下文。除通过 `review.provider`/`review.model` 另行指定外，它跟随父模型。这会产生额外模型调用，长会话中可能反复发生。`review.autoWrite` 与 `review.writeApproval` 只控制后台是否允许直接写入或必须暂存，**不会关闭审查模型调用**；设置 `review.enabled: false` 可关闭自动审查。`/reflect` 是手动命令，只有执行时才会调用主模型。
- **Curator 大模型整合**（默认 `curator.llmConsolidation: false`）。开启后，定时 Curator 运行或手动 `/curator consolidate` 可能启动隐藏 side Agent 读取并编辑受跟踪的用户技能；其上下文包含技能元数据与它读取的技能内容。普通的 Curator 维护（stale/归档、pin、备份等）在本地完成，不调用模型；`/curator run` 只执行本地维护。
- **模型提供方设置**：为简介或审查选择的提供方/模型均通过 DSH 调用，适用该提供方的条款与数据保留政策。简介、审查与 Curator 选项均可在 **学习闭环 → 设置** 中调整。

若要在保留记忆、技能与本地 Curator 维护的同时避免额外模型费用，可关闭 `summary.enabled` 与 `review.enabled`，保持 `curator.llmConsolidation` 关闭，并避免执行 `/reflect` 与 `/curator consolidate`。记忆/技能工具、召回、暂存审批、审计与本地 Curator 操作仍可正常工作。请勿在记忆或技能中保存密钥、凭据或敏感个人信息；凭据扫描只是启发式检查。

## 限制

- 按设计不做：向量后端安装器/嵌入模型、3D 记忆图、规则脚本 VM、复杂作用域目录/授权。管理面板目前覆盖待确认审批、状态概览、记忆搜索/详情、审查记录、只读技能、审计与设置/提示词编辑；技能生命周期操作（pin/lock/restore/forget/backup/rollback/run）尚未迁入界面，仍在 `/curator`。见 [docs/PHASE4.md](docs/PHASE4.md)。
- 前台写入立即生效，只有后台 side Agent 的写入会暂存。凭据扫描是启发式规则，不是安全保证。
- 召回去重按存活 session 记忆：同一条记录注入过一次后不再重复（包括压缩之后）。轮次计数与注入去重状态在插件重载后重置。
- 后台审查/整合依赖 `agents` 服务；同一时间最多一个自动审查；锁超过 15 秒视为陈旧并自动清除。
- Curator 生命周期只作用于被跟踪的用户级技能；`/curator pin|lock|restore|forget` 都针对这些记录。
- 技能使用遥测统计内置 `skill` 工具加载与 `skill_manage` 读/修补；用户显式 `/skill-name` 调用和直接读文件不计入。
- 后台审查/整合 side 会话会作为隐藏会话（`origin: "side"`）持久化；审查记录保存动作/摘要，不保存完整提示词。
- 支撑文件仅限受管技能下的 `references/`、`templates/`、`scripts/`。

## 开发

需要 Node.js 20 或更高版本。测试使用模拟 Host 运行时与临时数据目录，不联网、不需要安装 DSH 或 API key。

```sh
npm ci
npm run check        # 清单、exports、locale、补丁/Client 标识与语法检查
npm test             # 完整测试；等价于 node tests/learning-loop.test.mjs
npm run verify       # check + test；npm publish 前也会通过 prepublishOnly 自动执行
npm pack --dry-run   # 查看发布包内容
```

GitHub Actions 在 Ubuntu 与 Windows 上用 Node 20、22、24 运行 `npm run verify` 与 `npm pack --dry-run`。开发规范见 [CONTRIBUTING.md](CONTRIBUTING.md)，安全问题报告方式见 [SECURITY.md](SECURITY.md)。

测试覆盖结构化记忆与迁移、词法召回与 pre-step 注入、提示词/通道开关、后台审查暂存与批准/拒绝、凭据拦截、autoWrite/writeApproval、Curator 生命周期/pin/lock/restore/forget/备份回滚、整合限制、审计、Hermes 风格学习策略与技能质量建议、大模型简介概括，以及 Phase 4 的 Host 路由（认证策略、方法/JSON/体积校验、工作区白名单、记忆搜索/详情、单条与批量审批/拒绝、审计）、面板 API 和设置管理（严格校验、覆盖层持久化、实时生效、重载读取、恢复配置值与损坏文件回退）。

## 版本与发布

- 当前版本：**0.1.0**，首次公开发布。重要变更记录在 [CHANGELOG.md](CHANGELOG.md)。
- 版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)；DSH 兼容范围在 `engines.dsh` 中声明，并由 DSH 在安装和启动时校验。
- npm 包页：<https://www.npmjs.com/package/dsh-learning-loop>。
- 源码、issue 与 Release：<https://github.com/wsit1028/dsh-learning-loop> 与 <https://github.com/wsit1028/dsh-learning-loop/releases>。
- 发布产物：GitHub Release 附带打包好的 `dsh-learning-loop-0.1.0.tgz` 及其 `.sha256` 校验值。从 npm 或官方仓库之外获得的产物，安装前请先核对校验值。
- 安全问题：请按 [SECURITY.md](SECURITY.md) 使用私有漏洞报告渠道，不要在公开 issue 中披露敏感细节。

## 许可

MIT
