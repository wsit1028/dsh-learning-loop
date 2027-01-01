# Hermes 融合与学习闭环升级（Phase 5）

本轮参考了 Hermes Agent 的自我改进实现，以及 ExpeL、Reflexion、Voyager、Letta/MemGPT 等开源项目的记忆/反思/技能思路，对 `dsh-learning-loop` 的经验沉淀规则、记忆与技能分工、技能创建质量和反思提示做了统一升级。

## 参考来源

### 已核对源码或 README

- **Hermes Agent — background review**（`agent/background_review.py`）
  - <https://github.com/NousResearch/hermes-agent/blob/main/agent/background_review.py>
  - 后台审查 fork（独立会话/缓存、工具白名单、按 `memory` / `skill_manage` 收集动作摘要）；`/refine` 与自动审查共用提示。
- **Hermes Agent — memory tool**（`tools/memory_tool.py`）
  - <https://github.com/NousResearch/hermes-agent/blob/main/tools/memory_tool.py>
  - 两个记忆存储（USER.md / MEMORY.md）的明确分工；批量 `operations` 原子写入；写入审批门；后台审查不得无人值守删除（staged）；变更前 pin 住目标条目。
- **Hermes Agent — skill manager tool**（`tools/skill_manager_tool.py`）
  - <https://github.com/NousResearch/hermes-agent/blob/main/tools/skill_manager_tool.py>
  - 技能是“程序性记忆”；创建前读取/修补优先；描述与正文规范；原子批处理、读后写守卫、技能质量 lint、相似技能/目录一致性等保护。
- **Hermes Agent — Curator 文档**
  - <https://github.com/NousResearch/hermes-agent/blob/main/apps/docs/content/en/user-guide/features/curator.md>
  - 技能生命周期、pin/lock、备份回滚、审计账本、合并整理（consolidation）、仅自动维护 agent-created 技能的策略。
- **Hermes Agent Self-Evolution**
  - <https://github.com/NousResearch/hermes-agent-self-evolution>
  - 用评估集/保留集（holdout）和统计门槛检验技能、工具描述、系统提示的改动；不直接改运行时代码。
- **ExpeL: LLM Agents are Experiential Learners**
  - <https://github.com/LeapLabTHU/ExpeL>
  - 经验收集 → 洞察（insights）抽取 → 推理时召回经验与洞察；成功/失败反馈用于增删洞察。

### 概念参考

- **Reflexion**（verbal reinforcement learning）：<https://github.com/noahshinn/reflexion> — 将失败后的自我反思写入 episodic memory，在后续尝试中复用。
- **Voyager**（Minecraft 终身学习智能体）：<https://github.com/MineDojo/Voyager> — 可增长技能库、自动课程、环境反馈、self-verification（技能写入/复用前验证）。
- **Letta / MemGPT**：<https://github.com/letta-ai/letta> — 可自编辑的 memory blocks、归档记忆与后台整理（sleep-time）思路。

## 本插件已融合的机制

### 1. 统一策略模块（`lib/learning-policy.js`）

此前注入提示、`/reflect`、自动审查、Curator 整合提示和工具说明各自维护文案，规则容易漂移。现在由单一模块导出并在以下位置复用：

- `agent/pre-step` 对应的 `learning-loop:guidance` system prompt section；
- `/reflect` 与自动后台审查的 `buildReflectPrompt` / `buildReviewPrompt`；
- `/curator consolidate` 的默认整合提示；
- `skill_manage` 工具描述中的作者规范。

策略包含：

- **证据门槛**（来自 Hermes `_SKILL_EVIDENCE_BLOCK`）：技能改动必须有本次对话中的证据——用户纠正、失败后实际找到的可行做法、或已加载技能被证明错误/不完整；“工作顺利”不算证据；一次性指令、临时故障、未验证的尝试不算证据。
- **记忆 / 技能路由**（来自 Hermes 双存储分工）：
  - `user` = 稳定的人物信息、偏好、沟通/工作风格；
  - `workspace` = 项目/环境事实、约定、命令、路径、工具坑；
  - 一条事实只放一个作用域；
  - `rule` = 硬性常驻规则（进入 system prompt，保持简短）；
  - `lesson` = 一条有证据的经验启发（“When X, do Y; because Z”）；
  - 可重复的多步流程、验证步骤 → 技能，而不是记忆。
- **技能作者规范**（结合 Hermes `skill_manager_tool` 与 Voyager 的验证优先）：
  - 描述是一句“做什么 + 何时使用”的触发句，建议≤160字符；
  - 正文包含 When to use、最小步骤、Pitfalls、可执行的 Verification/check；
  - 写教训不写日志：不放日期、工单号、事件叙事；
  - 优先读取并修补已有技能；只为反复出现的任务类型创建新技能；
  - 不写密钥，用环境变量或参数传入。
- **反思流程**（结合 Reflexion / ExpeL）：`/reflect` 与自动审查按“先识别经验与证据 → 再路由到 memory/lesson/skill → 否则明确 Nothing to save”执行；不再鼓励“每轮尽量保存”。

`buildReviewPrompt` 仍保留 “Automated background review…” 开头与 `Nothing to save.` 约定，已有自定义 `review.prompt` / `reflect.prompt` / `curator.consolidationPrompt` 覆盖能力不变。

### 2. 长期记忆升级

- **新增 `lesson` 记忆类型**：
  - `fact`、`preference`、`state`、`note`：陈述性知识；
  - `rule`：始终进入 system prompt 的硬规则；
  - `lesson`：一次纠正/失败后总结出的可复用经验（不常驻，但按词法召回；会话摘要也会列出短摘要）；
  - `procedure`：较短的步骤序列。
  - 工具枚举、HTTP API 过滤、面板“记忆”页类型筛选与中英文标签均已加入 `lesson` / “经验”。
- **跨作用域去重**：Hermes 要求“一条事实只进一个 store”。现在 `memory add` 与带新内容的 `update`/`replace` 会检查另一作用域的活跃记录；若内容相同则拒绝并指出已存在的 id，提示更新该条目而不是复制。同作用域去重与 `supersedes` 版本链保持原行为。
- **LLM 简介继续生效**：写入后后台生成 `summary`（跟随 DSH 语言设置），搜索、注入、面板优先使用简介；旧条目没有简介时回退本地截断。
- **注入提示更新**：`learning-loop:guidance` 现在给出清晰的“事实/规则/经验/技能”四级路由，减少把任务流程误塞进长期记忆。

### 3. 技能创建与库维护升级

- **建议式质量检查（`lib/skill-quality.js`）**：创建/修补成功后在工具结果末尾返回 `Authoring hints (advisory):`，不阻止写入。规则包括：
  - 描述超过约160字符；
  - 描述缺少“做什么/何时用”的触发句；
  - 正文缺少 Markdown 标题或 “When to use” 段；
  - 缺少 Verification/check 步骤；
  - 出现日期、工单号等事件日志痕迹；
  - 正文超过 12000 字符（建议拆分到 `references/`）；
  - 描述与已有技能高度相似（词元 Jaccard ≥ 0.6），列出相似技能并提示优先读取/修补，而不是创建近重复。
- **`skill_manage list` 支持 `query`**：按名称、描述、来源大小写不敏感过滤，返回 `Matching skills (n)`；用于“先找再改”，默认不传 `query` 时输出与之前一致。
- **创建来源记录**：新建跟踪记录的 `state.json` 条目新增 `createdBy`（`foreground` / `side` / `approved`），便于后续做基于来源的 Curator 策略、审计与面板展示。
- **工具描述更新**：明确技能是程序性记忆、先读后改、证据门槛、创建范围、正文规范与 `references/`/`templates/`/`scripts/` 分工。
- **现有 Curator 保持兼容**：仍只跟踪经 `skill_manage` 创建/使用的、`SKILL.md` 目录束形式的 project/user 技能；仍执行 `active → stale → archived`、pin/lock、备份回滚、手动整合；本轮未改变归档策略或删除语义。

### 4. 反思记录与审查

- 自动审查的 `summarizeSession` 动作摘要新增记录 `kind` 与 `list` 的 `query` 字段，面板“审查记录”能显示更具体的动作（例如 memory add kind=lesson / skill list query=release）。
- `/reflect` 与自动审查共用同一证据门槛与路由策略；清理了旧的“尽量保存”倾向。
- Curator 的默认整合提示改为共享的 `CONSOLIDATION_POLICY`：先读后改、仅在明确重叠时合并成 umbrella、优先 patch、禁止新建、跳过 pinned/locked、保留命令/路径/条件、写 lessons 而非叙事。

## 暂未采纳 / 后续候选

- Hermes memory 的原子多操作 batch（add/update/remove 在最终字符预算下一次提交）与写入前 pin 住被修改条目的 `matched_entry` 审批语义；本轮先做了跨作用域去重与证据规则。
- Hermes 的技能批量 atomic operations、完整 read-before-write 守卫、目录/来源权限与安全扫描的完整扩展；当前插件已有凭据扫描、pin/lock、staged approval 与摘要更新，后续可逐步融合。
- Hermes Curator 的“只自动维护后台创建的技能（agent-created）”、adopt 机制、按 mutation ledger 的单次回滚；当前插件保持所有 `skill_manage` 跟踪技能都可由 Curator 维护的既有行为，只新增 `createdBy` 记录供后续策略使用。
- `hermes-agent-self-evolution` 式的技能 A/B 评估集、统计检验与自动接受门；需要额外的评估数据集与多次模型调用，尚未在面板/工具层实现。
- Reflexion 式的显式反思 trial buffer 与 ExpeL 的按成功/失败反馈增删洞察机制；当前以 `lesson` 记忆、supersedes 版本链与 Curator 备份/回滚作为轻量替代。
