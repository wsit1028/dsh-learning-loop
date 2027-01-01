window.__ModuleLoader__.load({
  id: 'dsh-learning-loop',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState } = React
    const NS = 'learning-loop'
    const PANEL_ID = 'learning-loop'
    const API_BASE = '/learning-loop/api'
    const KINDS = ['fact', 'preference', 'rule', 'lesson', 'procedure', 'state', 'note']
    let rememberedWorkspaceId = ''

    const PRI = 'var(--dsw-alias-label-primary)'
    const SEC = 'var(--dsw-alias-label-secondary)'
    const TER = 'var(--dsw-alias-label-tertiary)'
    const BORDER = 'var(--dsw-alias-border-l2)'
    const LAYER1 = 'var(--dsw-alias-bg-layer-1)'
    const LAYER2 = 'var(--dsw-alias-bg-layer-2)'
    const BRAND = 'var(--dsw-alias-brand-primary)'
    const ERR = 'var(--dsw-alias-state-error-primary)'
    const SUCCESS = 'var(--dsw-alias-state-success-primary)'
    const WARN = 'var(--dsw-alias-state-warn-primary)'
    const ON_BRAND = 'var(--dsw-alias-label-primary-foreground)'

    const TONE_COLOR = { neutral: TER, success: SUCCESS, warn: WARN, error: ERR, brand: BRAND }
    const ROOT_STYLE = {
      height: '100%', minHeight: 0, overflowY: 'auto', overflowX: 'hidden',
      background: 'var(--dsw-alias-bg-base)', color: PRI, fontFamily: 'inherit', boxSizing: 'border-box',
    }
    const CONTAINER_STYLE = { maxWidth: 1120, margin: '0 auto', padding: '24px clamp(12px, 3vw, 24px) 48px', boxSizing: 'border-box' }
    const CARD_STYLE = { background: LAYER1, border: `1px solid ${BORDER}`, borderRadius: 12, padding: 16, boxSizing: 'border-box' }
    const SELECT_STYLE = {
      background: LAYER2, color: PRI, border: `1px solid ${BORDER}`, borderRadius: 8,
      padding: '6px 8px', font: 'inherit', fontSize: 13, maxWidth: '100%', boxSizing: 'border-box',
    }
    const INPUT_STYLE = { ...SELECT_STYLE, flex: '1 1 220px', minWidth: 0 }
    const MONO_STYLE = { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: 12 }

    function apiPath(suffix) {
      const relative = `${API_BASE}/${suffix}`.replace(/^\/+/, '')
      if (typeof document === 'undefined') return `/${relative}`
      const url = new URL(relative, document.baseURI)
      return `${url.pathname}${url.search}`
    }

    async function requestJson(suffix, options) {
      const response = await fetch(apiPath(suffix), { cache: 'no-store', ...(options || {}) })
      let payload = null
      try { payload = await response.json() } catch {}
      if (!response.ok) {
        const message = payload && typeof payload.error === 'string' && payload.error ? payload.error : `HTTP ${response.status}`
        const error = new Error(message)
        error.status = response.status
        error.payload = payload
        throw error
      }
      if (!payload || payload.ok !== true) {
        const error = new Error(payload && typeof payload.error === 'string' && payload.error ? payload.error : 'Unexpected response from learning-loop host')
        error.payload = payload
        throw error
      }
      return payload
    }

    function formatTime(value) {
      if (!value) return '—'
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return String(value)
      try { return date.toLocaleString() } catch { return date.toISOString() }
    }

    function formatDuration(ms) {
      if (typeof ms !== 'number' || !Number.isFinite(ms)) return '—'
      if (ms < 1000) return `${Math.round(ms)} ms`
      return `${(ms / 1000).toFixed(1)} s`
    }

    function outcomeTone(outcome) {
      if (outcome === 'completed' || outcome === 'ok' || outcome === 'success') return 'success'
      if (outcome === 'timeout' || outcome === 'error' || outcome === 'failed') return 'error'
      if (outcome === 'skipped') return 'warn'
      return 'neutral'
    }

    function skillStateTone(state) {
      if (state === 'active') return 'success'
      if (state === 'stale') return 'warn'
      if (state === 'archived') return 'neutral'
      return 'neutral'
    }

    const en = {
      nav: 'Learning loop',
      title: 'Learning loop',
      subtitle: 'Review staged writes, inspect memory, and follow skill and curator activity.',
      refresh: 'Refresh',
      refreshing: 'Refreshing…',
      retry: 'Retry',
      loading: 'Loading learning-loop state…',
      loadFailed: 'Could not load the learning-loop panel',
      workspace: 'Workspace',
      noWorkspace: 'No workspace',
      tabs: { pending: 'Pending', reviews: 'Reviews', memory: 'Memory', skills: 'Skills', audit: 'Audit', settings: 'Settings' },
      status: {
        background: 'Background writes', approval: 'Write approval', approvalRequired: 'required', approvalOff: 'not required',
        on: 'enabled', off: 'disabled', review: 'Auto review', everyTurns: 'every {count} turns',
        curator: 'Curator', paused: 'paused', active: 'active', lastRun: 'Last curator run: {time}', never: 'never',
        pending: 'Pending', memoryActive: 'Active memory',
      },
      common: { none: 'none', loading: 'Loading…', cancel: 'Cancel', confirm: 'Confirm', unknown: 'unknown', error: 'Error', success: 'Success' },
      kind: { fact: 'fact', preference: 'preference', rule: 'rule', lesson: 'lesson', procedure: 'procedure', state: 'state', note: 'note' },
      scope: { user: 'user', workspace: 'workspace' },
      pending: {
        title: 'Pending writes',
        description: 'Background review and consolidation writes wait here for your approval. Nothing is saved until you approve it.',
        emptyTitle: 'No pending writes',
        emptyDescription: 'New background writes that need approval will appear here.',
        approve: 'Approve', reject: 'Reject', approveAll: 'Approve all', rejectAll: 'Reject all',
        approving: 'Approving…', rejecting: 'Rejecting…', details: 'Details', hideDetails: 'Hide details',
        target: 'Target', created: 'Created', action: 'Action', kind: 'Kind', restriction: 'Restriction',
        argsUnavailable: 'Change details are not available right now. The summary above is still available.',
        noneToDo: 'Nothing to approve.',
        allApproved: 'Approved {count} pending write(s).',
        allRejected: 'Rejected {count} pending write(s).',
        someFailed: '{failed} of {total} pending write(s) could not be applied and remain in the list.',
        approved: 'Approved.', rejected: 'Rejected.',
        confirmApproveAll: 'Approve all pending writes? They will be applied now.',
        confirmRejectAll: 'Reject all pending writes in this list? Nothing will be saved.',
        error: 'The action failed',
      },
      fields: {
        target: 'Target', kind: 'Kind', tags: 'Tags', importance: 'Importance', ttl_days: 'TTL (days)', id: 'Memory id',
        content: 'Content', old_text: 'Old text', name: 'Name', scope: 'Scope', description: 'Description',
        file_path: 'File path', new_string: 'New text', old_string: 'Old text',
      },
      preview: { raw: 'Other arguments', fileContent: 'File content' },
      reviews: {
        title: 'Review records',
        description: 'Recent automatic reviews and consolidation runs, newest first.',
        emptyTitle: 'No review records yet',
        emptyDescription: 'Review records appear after the first automatic review or consolidation run.',
        kind: 'Kind', trigger: 'Trigger', outcome: 'Outcome', started: 'Started', duration: 'Duration',
        actions: 'Actions', summary: 'Summary', error: 'Error', noActions: 'No actions were recorded.',
      },
      memory: {
        title: 'Memory', searchTitle: 'Search memory',
        searchPlaceholder: 'Keywords, tags, or leave empty for top entries',
        search: 'Search', searching: 'Searching…', targetFilter: 'Scope', kindFilter: 'Kind', all: 'All',
        results: 'Results', resultsCount: '{count} result(s)',
        emptyTitle: 'No memory entries matched',
        emptyDescription: 'Try different keywords, or clear the scope and kind filters.',
        selectHint: 'Select an entry to view its full content.',
        detailTitle: 'Entry detail', detailEmpty: 'Nothing selected yet.', detailLoading: 'Loading entry…',
        summaryLabel: 'Summary', content: 'Content', metadata: 'Metadata',
        deleted: 'soft-deleted', superseded: 'superseded', expired: 'expired', active: 'active',
        importance: 'Importance', useCount: 'Use count', viewCount: 'View count', createdAt: 'Created', updatedAt: 'Updated',
        supersededBy: 'Superseded by', expiresAt: 'Expires', score: 'Score',
        statusTitle: 'Memory health', activeCount: 'Active', supersededCount: 'Superseded', deletedCount: 'Soft-deleted', expiredCount: 'Expired',
        scopeUser: 'User', scopeWorkspace: 'Workspace',
        channels: 'Injection channels', channelSummary: 'Session summary', channelRecall: 'Recall', channelRules: 'Rules',
        channelOn: 'on', channelOff: 'off', tokens: '{count} tokens', topK: 'top {count}',
        files: 'Data files', fileUser: 'User memory file', fileWorkspace: 'Workspace memory file',
        charLimits: 'Character limits', charUser: 'User', charWorkspace: 'Workspace',
        searchFailed: 'Search failed', detailFailed: 'Could not load the entry', loadFailed: 'Could not load memory status',
      },
      skills: {
        title: 'Tracked skills',
        description: 'Skills created or used through learning-loop. Lifecycle actions stay in /curator.',
        emptyTitle: 'No tracked skills yet',
        emptyDescription: 'Create or patch a skill with the skill_manage tool; it will then be tracked here.',
        note: 'Pin, lock, restore, forget, backup, and rollback are available with /curator.',
        name: 'Name', scope: 'Scope', state: 'State', pinned: 'pinned', locked: 'locked', archived: 'archived', stale: 'stale', active: 'active',
        useCount: 'Uses', viewCount: 'Views', patchCount: 'Patches', lastUsed: 'Last used', archivedAt: 'Archived',
      },
      audit: {
        title: 'Recent audit',
        description: 'The newest {count} entries from the audit log, newest first.',
        emptyTitle: 'No audit records yet',
        emptyDescription: 'Memory, skill, review, approval, and curator actions are recorded here.',
        time: 'Time', kind: 'Kind', action: 'Action', origin: 'Origin', actor: 'Actor', target: 'Target', summary: 'Summary', pendingId: 'Pending',
      },
      settings: {
        title: 'Settings',
        description: 'Changes are saved in the learning-loop data directory and applied immediately. Panel values override the plugin configuration; restore the configuration values to clear them.',
        loading: 'Loading settings…',
        loadFailed: 'Could not load settings',
        save: 'Save settings',
        saving: 'Saving…',
        saved: 'Settings saved and applied.',
        saveFailed: 'Could not save settings',
        discard: 'Discard changes',
        unsaved: 'Unsaved changes',
        upToDate: 'No unsaved changes',
        reset: 'Restore configuration values',
        resetting: 'Restoring…',
        resetConfirm: 'Restore every setting to the plugin configuration values and remove panel overrides?',
        confirmReset: 'Restore values',
        resetMessage: 'Panel overrides removed; configuration values restored.',
        resetFailed: 'Could not restore settings',
        storedAt: 'Panel overrides saved at {time}',
        storedConfig: 'Using configuration file values (no panel overrides)',
        helpLabel: 'Setting help',
        warning: 'Stored panel settings could not be loaded and were ignored until you save again.',
        followMainModel: 'Follow the main model (not fixed)',
        followDefaultModel: 'Follow the default model (not fixed)',
        unavailableOption: 'saved, not currently listed',
        noModels: 'No models available',
        catalogUnavailable: 'Could not read the model catalog. You can keep following the main model or keep the saved selection; reload the page to try again.',
        catalogFailures: 'Some providers could not list their models: {providers}',
        sections: { review: 'Automatic review', summary: 'Summary generation', memory: 'Memory and injection', curator: 'Curator', skills: 'Skills' },
        sectionDescriptions: {
          review: 'When and how the hidden background agent learns from conversations, and whether its writes need approval.',
          summary: 'How model-written memory entries and skills get a short LLM-generated summary, and which model writes it in the current DSH language.',
          memory: 'Injection channels, context budgets, and memory limits. Every channel injects summaries and ids, never full entries.',
          curator: 'Skill lifecycle timing, automatic LLM consolidation, and backups.',
          skills: 'Skill body reminder threshold.',
        },
        labels: {
          reviewEnabled: 'Enable automatic review',
          reviewEveryTurns: 'Review interval (turns)',
          reviewAutoWrite: 'Allow background writes',
          reviewWriteApproval: 'Stage background writes for approval',
          reviewProvider: 'Review provider (optional)',
          reviewModel: 'Review model (optional)',
          reviewMaxTranscriptChars: 'Max transcript characters',
          reviewTimeoutMs: 'Review timeout (ms)',
          reviewPrompt: 'Automatic review prompt (optional)',
          reflectPrompt: 'Reflection prompt (optional)',
          llmSummaryEnabled: 'LLM summary generation',
          llmSummaryProvider: 'Summary provider (optional)',
          llmSummaryModel: 'Summary model (optional)',
          llmSummaryMaxChars: 'Max summary characters',
          llmSummaryTimeoutMs: 'Summary timeout (ms)',
          memUserCharLimit: 'User memory character limit',
          memWorkspaceCharLimit: 'Workspace memory character limit',
          summaryEnabled: 'Enable session summary',
          summaryBudget: 'Summary token budget',
          summaryPrompt: 'Summary prompt (optional)',
          recallEnabled: 'Enable per-turn recall',
          recallTopK: 'Maximum recalled entries per turn',
          recallBudget: 'Recall token budget',
          recallPrompt: 'Recall prompt (optional)',
          rulesEnabled: 'Enable rules channel',
          rulesBudget: 'Rules token budget',
          rulesPrompt: 'Rules prompt (optional)',
          curatorEnabled: 'Enable curator',
          curatorInterval: 'Auto-check interval (hours)',
          curatorStale: 'Days until stale',
          curatorArchive: 'Days until archived',
          curatorBackupKeep: 'Backups to keep',
          curatorConsolidation: 'Automatic LLM consolidation',
          curatorConsolidationPrompt: 'Consolidation prompt (optional)',
          skillSoftLimit: 'Skill body soft limit (characters)',
        },
        help: {
          reviewEnabled: 'Runs a hidden side agent after the chosen number of completed turns to extract durable memory and skill improvements. When off, automatic review stops; manual /reflect is unaffected. Applies to the next turn check.',
          reviewEveryTurns: 'How many completed primary-session turns trigger one automatic review. Default 10. Side sessions never trigger another review. Range 1–1000.',
          reviewAutoWrite: 'Whether background side agents may write memory and skills. When off, every background write is rejected and audited; foreground tool writes are unaffected. Default on.',
          reviewWriteApproval: 'When on (default), background review and consolidation writes are only staged in Pending and take effect after you approve them. When off and background writes are allowed, they apply immediately — make sure you trust the review model first.',
          reviewProvider: 'Provider for background review and consolidation, chosen from the host model catalog. Set it together with the review model; leave both empty to follow the main model.',
          reviewModel: 'Model for the selected review provider, chosen from that provider\'s current catalog. Leave both empty to follow the main model.',
          reviewMaxTranscriptChars: 'Maximum characters of conversation transcript sent to the reviewer. Default 24000. Larger is more complete but costs more tokens. Range 100–500000.',
          reviewTimeoutMs: 'How long one background review or consolidation may run before it is cancelled and recorded as timeout. Default 180000 ms (3 minutes). Range 1000–3600000.',
          reviewPrompt: 'Leave empty for the built-in review prompt. Custom prompts may use the {{transcript}} placeholder for the conversation transcript. Applied on the next automatic review. Up to 16000 characters.',
          reflectPrompt: 'Prompt used by the /reflect command. Leave empty for the built-in prompt; applied on the next /reflect. Up to 16000 characters.',
          llmSummaryEnabled: 'After a model adds or updates long-term memory, or creates or patches a skill, calls a model once in the background to condense it into a short summary. The target language follows the current DSH language setting (or the host system locale when no preference is set). Memory summaries are used for recall, injection, search and the panel; the skill summary becomes the skill description. When off, the local truncation fallback is used. Default on; adds model calls.',
          llmSummaryProvider: 'Provider used to generate summaries, chosen from the host model catalog. Select it together with the summary model; leave both on "Follow the default model" to use the DSH default model (agentDefaultModel).',
          llmSummaryModel: 'Model for the selected summary provider, chosen from that provider\'s current catalog. When both are left on "Follow the default model", the DSH default model is used.',
          llmSummaryMaxChars: 'Maximum characters in the generated summary. Default 80, range 20–140. The local truncation fallback is used if the model output is longer.',
          llmSummaryTimeoutMs: 'Timeout for one summary call in milliseconds. Default 15000 (15 seconds). On timeout or failure the write is unaffected and local summaries remain in use. Range 1000–120000.',
          memUserCharLimit: 'Total character budget for user-scope memory shared across projects. Default 1375. New entries are refused when full; update or remove old ones.',
          memWorkspaceCharLimit: 'Total character budget for workspace-scope memory in each project. Default 2200.',
          summaryEnabled: 'Injects a short summary of active entries with their ids at the start of a session. Turning it off stops the initial summary injection.',
          summaryBudget: 'Estimated token budget for the session summary channel. Default 500. Only summaries and ids are injected; the agent calls memory get for full text.',
          summaryPrompt: 'Optional wrapper prompt for the summary channel. Leave empty for the built-in prompt; supports the {{entries}} placeholder. Up to 16000 characters.',
          recallEnabled: 'Performs keyword/IDF recall from the current user input and injects matching memory summaries for the step. When off, only the session summary and rules remain.',
          recallTopK: 'Maximum number of memory summary entries recalled per turn. Default 5. Range 1–50; more entries cost more context.',
          recallBudget: 'Estimated token budget for the per-turn recall channel. Default 400.',
          recallPrompt: 'Optional wrapper prompt for the recall channel. Leave empty for the built-in prompt; supports the {{entries}} placeholder. Up to 16000 characters.',
          rulesEnabled: 'Injects kind=rule entries through the system prompt so they stay in force. Rules consume context on every request; keep them short.',
          rulesBudget: 'Estimated token budget for the rules channel. Default 300.',
          rulesPrompt: 'Optional wrapper prompt for the rules channel. Leave empty for the built-in prompt; supports the {{entries}} placeholder. Up to 16000 characters.',
          curatorEnabled: 'Lets the curator check skill lifecycle (and optional consolidation) when primary turns finish. Manual /curator commands still work when off.',
          curatorInterval: 'Minimum hours between automatic curator checks. Default 168 (7 days); 0 disables time-based auto checks. Checks run when a turn completes. Range 0–8760.',
          curatorStale: 'Tracked user skills unused for this many days are marked stale. Default 14. Must not exceed the archive threshold.',
          curatorArchive: 'Tracked user skills unused for this many days are moved to the skill archive; nothing is deleted. Default 30. Must be at least the stale threshold.',
          curatorBackupKeep: 'Curator snapshots tracked user skills before changes and keeps the newest N backups. Default 5. Range 1–100.',
          curatorConsolidation: 'When on, automatic curator checks also invoke a model to consolidate tracked user skills. Costs extra tokens; writes still follow the background write and approval settings. Default off.',
          curatorConsolidationPrompt: 'Prompt sent to the side agent for automatic or manual consolidation. Leave empty for the built-in prompt; applied on the next consolidation. Up to 16000 characters.',
          skillSoftLimit: 'When a skill body exceeds this size, the write result includes a trim reminder but the write is not blocked. Default 24000. Range 100–1000000.',
        },
      },
    }

    const zh = {
      nav: '学习闭环',
      title: '学习闭环',
      subtitle: '查看待确认写入、审查记录、记忆、技能与审计。',
      refresh: '刷新',
      refreshing: '刷新中…',
      retry: '重试',
      loading: '正在加载学习闭环状态…',
      loadFailed: '无法加载学习闭环面板',
      workspace: '工作区',
      noWorkspace: '没有可用工作区',
      tabs: { pending: '待确认', reviews: '审查记录', memory: '记忆', skills: '技能', audit: '审计', settings: '设置' },
      status: {
        background: '后台写入', approval: '写入审批', approvalRequired: '需要审批', approvalOff: '无需审批',
        on: '已启用', off: '已禁用', review: '自动审查', everyTurns: '每 {count} 轮',
        curator: 'Curator', paused: '已暂停', active: '运行中', lastRun: 'Curator 上次运行：{time}', never: '从未',
        pending: '待确认', memoryActive: '活跃记忆',
      },
      common: { none: '无', loading: '加载中…', cancel: '取消', confirm: '确认', unknown: '未知', error: '错误', success: '成功' },
      kind: { fact: '事实', preference: '偏好', rule: '规则', lesson: '经验', procedure: '流程', state: '状态', note: '笔记' },
      scope: { user: '用户', workspace: '工作区' },
      pending: {
        title: '待确认写入',
        description: '后台审查与整合产生的写入会先暂存在这里，等待你确认。批准前不会保存任何内容。',
        emptyTitle: '没有待确认写入',
        emptyDescription: '需要你批准的后台写入会出现在这里。',
        approve: '批准', reject: '拒绝', approveAll: '全部批准', rejectAll: '全部拒绝',
        approving: '批准中…', rejecting: '拒绝中…', details: '详情', hideDetails: '收起详情',
        target: '目标', created: '创建时间', action: '动作', kind: '类型', restriction: '限制',
        argsUnavailable: '当前无法获取变更详情，但上方的摘要仍可供判断。',
        noneToDo: '没有可批准的条目。',
        allApproved: '已批准 {count} 条待确认写入。',
        allRejected: '已拒绝 {count} 条待确认写入。',
        someFailed: '{total} 条中有 {failed} 条无法应用，仍保留在列表中。',
        approved: '已批准。', rejected: '已拒绝。',
        confirmApproveAll: '批准全部待确认写入？这些变更将立即生效。',
        confirmRejectAll: '拒绝列表中的全部待确认写入？不会保存任何内容。',
        error: '操作失败',
      },
      fields: {
        target: '目标', kind: '类型', tags: '标签', importance: '重要度', ttl_days: '有效期（天）', id: '记忆 ID',
        content: '内容', old_text: '旧文本', name: '名称', scope: '作用域', description: '描述',
        file_path: '文件路径', new_string: '新文本', old_string: '旧文本',
      },
      preview: { raw: '其他参数', fileContent: '文件内容' },
      reviews: {
        title: '审查记录',
        description: '最近的自动审查与整合运行记录，新的在前。',
        emptyTitle: '暂无审查记录',
        emptyDescription: '首次自动审查或整合运行后，记录会出现在这里。',
        kind: '类型', trigger: '触发方式', outcome: '结果', started: '开始时间', duration: '耗时',
        actions: '动作', summary: '摘要', error: '错误', noActions: '没有记录到动作。',
      },
      memory: {
        title: '记忆', searchTitle: '搜索记忆',
        searchPlaceholder: '关键词、标签，留空显示优先级最高的条目',
        search: '搜索', searching: '搜索中…', targetFilter: '作用域', kindFilter: '类型', all: '全部',
        results: '结果', resultsCount: '{count} 条结果',
        emptyTitle: '没有匹配的记忆条目',
        emptyDescription: '尝试其他关键词，或清除作用域与类型筛选。',
        selectHint: '选择一条记忆查看完整内容。',
        detailTitle: '条目详情', detailEmpty: '尚未选择条目。', detailLoading: '正在加载条目…',
        summaryLabel: '简介', content: '内容', metadata: '元数据',
        deleted: '已软删除', superseded: '已被替代', expired: '已过期', active: '活跃',
        importance: '重要度', useCount: '使用次数', viewCount: '查看次数', createdAt: '创建时间', updatedAt: '更新时间',
        supersededBy: '被替代为', expiresAt: '过期时间', score: '得分',
        statusTitle: '记忆健康度', activeCount: '活跃', supersededCount: '已替代', deletedCount: '已软删除', expiredCount: '已过期',
        scopeUser: '用户', scopeWorkspace: '工作区',
        channels: '注入通道', channelSummary: '会话摘要', channelRecall: '召回', channelRules: '规则',
        channelOn: '开', channelOff: '关', tokens: '{count} tokens', topK: '前 {count} 条',
        files: '数据文件', fileUser: '用户记忆文件', fileWorkspace: '工作区记忆文件',
        charLimits: '字符上限', charUser: '用户', charWorkspace: '工作区',
        searchFailed: '搜索失败', detailFailed: '无法加载条目', loadFailed: '无法加载记忆状态',
      },
      skills: {
        title: '受跟踪技能',
        description: '通过 learning-loop 创建或使用的技能。生命周期操作仍在 /curator 中。',
        emptyTitle: '暂无受跟踪技能',
        emptyDescription: '使用 skill_manage 工具创建或修补技能后，会在这里被跟踪。',
        note: 'pin、lock、restore、forget、backup、rollback 等操作可在 /curator 中使用。',
        name: '名称', scope: '作用域', state: '状态', pinned: '已固定', locked: '已锁定', archived: '已归档', stale: '已陈旧', active: '活跃',
        useCount: '使用', viewCount: '查看', patchCount: '修补', lastUsed: '上次使用', archivedAt: '归档时间',
      },
      audit: {
        title: '最近审计',
        description: '审计日志中最新 {count} 条记录，新的在前。',
        emptyTitle: '暂无审计记录',
        emptyDescription: '记忆、技能、审查、审批与 Curator 操作都会记录在这里。',
        time: '时间', kind: '类型', action: '动作', origin: '来源', actor: '执行者', target: '目标', summary: '摘要', pendingId: '待确认项',
      },
      settings: {
        title: '设置',
        description: '更改会保存到 learning-loop 数据目录并立即生效。面板值覆盖插件配置；要清除覆盖，请恢复配置值。',
        loading: '正在加载设置…',
        loadFailed: '无法加载设置',
        save: '保存设置',
        saving: '保存中…',
        saved: '设置已保存并生效。',
        saveFailed: '无法保存设置',
        discard: '放弃更改',
        unsaved: '有未保存的更改',
        upToDate: '没有未保存的更改',
        reset: '恢复配置值',
        resetting: '恢复中…',
        resetConfirm: '将所有设置恢复为插件配置文件中的值，并删除面板保存的覆盖？',
        confirmReset: '恢复配置值',
        resetMessage: '已删除面板覆盖，恢复配置值。',
        resetFailed: '无法恢复设置',
        storedAt: '面板覆盖保存于 {time}',
        storedConfig: '使用配置文件中的值（无面板覆盖）',
        helpLabel: '参数说明',
        warning: '已保存的面板设置无法加载，在你重新保存前将被忽略。',
        followMainModel: '跟随主模型（不固定）',
        followDefaultModel: '跟随默认模型（不固定）',
        unavailableOption: '已保存，当前目录未列出',
        noModels: '没有可用模型',
        catalogUnavailable: '无法读取模型目录。可以继续跟随主模型或保留已保存的选择；重新加载页面可重试。',
        catalogFailures: '部分提供方无法读取模型：{providers}',
        sections: { review: '自动审查', summary: '简介概括', memory: '记忆与注入', curator: 'Curator', skills: '技能' },
        sectionDescriptions: {
          review: '隐藏后台 Agent 何时以及如何从对话中学习，以及它的写入是否需要审批。',
          summary: '模型写入的长期记忆与技能如何用大模型生成简短简介，以及使用哪个模型、跟随当前 DSH 语言生成。',
          memory: '注入通道、上下文预算与记忆容量。所有通道只注入摘要和 ID，不注入全文。',
          curator: '技能生命周期检查节奏、自动 LLM 整合与备份。',
          skills: '技能正文提醒阈值。',
        },
        labels: {
          reviewEnabled: '启用自动审查',
          reviewEveryTurns: '审查间隔（轮）',
          reviewAutoWrite: '允许后台写入',
          reviewWriteApproval: '后台写入先进入待确认',
          reviewProvider: '审查模型提供方（可选）',
          reviewModel: '审查模型（可选）',
          reviewMaxTranscriptChars: '转录最大字符数',
          reviewTimeoutMs: '审查超时（毫秒）',
          reviewPrompt: '自动审查提示词（可选）',
          reflectPrompt: '手动反思提示词（可选）',
          llmSummaryEnabled: '启用大模型简介概括',
          llmSummaryProvider: '概括模型提供方（可选）',
          llmSummaryModel: '概括模型（可选）',
          llmSummaryMaxChars: '简介最大字符数',
          llmSummaryTimeoutMs: '概括超时（毫秒）',
          memUserCharLimit: '用户记忆字符上限',
          memWorkspaceCharLimit: '工作区记忆字符上限',
          summaryEnabled: '启用会话摘要',
          summaryBudget: '摘要 token 预算',
          summaryPrompt: '摘要提示词（可选）',
          recallEnabled: '启用每轮召回',
          recallTopK: '每轮最多召回条数',
          recallBudget: '每轮召回 token 预算',
          recallPrompt: '召回提示词（可选）',
          rulesEnabled: '启用规则通道',
          rulesBudget: '规则 token 预算',
          rulesPrompt: '规则提示词（可选）',
          curatorEnabled: '启用 Curator',
          curatorInterval: '自动检查间隔（小时）',
          curatorStale: '标记为 stale 的天数',
          curatorArchive: '归档天数',
          curatorBackupKeep: '保留备份数量',
          curatorConsolidation: '启用自动 LLM 技能整合',
          curatorConsolidationPrompt: '整合提示词（可选）',
          skillSoftLimit: '技能正文软上限（字符）',
        },
        help: {
          reviewEnabled: '每完成设定轮数后，让隐藏的后台 Agent 从对话中提炼长期记忆与技能改进。关闭后不再自动触发；手动 /reflect 不受影响。改动在下一次轮次判断时生效。',
          reviewEveryTurns: '每完成多少轮触发一次自动审查，默认 10。只统计主会话的完成轮次，后台会话不会递归触发。范围 1–1000。',
          reviewAutoWrite: '开启时后台 Agent 可以写入记忆与技能；关闭时所有后台写入被拒绝并记入审计。前台工具写入不受影响。默认开启。',
          reviewWriteApproval: '开启（默认）时，后台审查与整合的写入只暂存到“待确认”，经你批准后才生效。关闭且“允许后台写入”开启时，后台写入会直接生效——请先确认你信任审查模型。',
          reviewProvider: '从宿主模型目录选择后台审查/整合使用的提供方。需与“审查模型”一起选择；两者都保持“跟随主模型”则不使用固定模型。',
          reviewModel: '从所选提供方当前的模型目录中选择审查模型。两者都保持“跟随主模型”则跟随当前会话模型。',
          reviewMaxTranscriptChars: '发送给后台审查的对话转录字符上限，默认 24000。越大越完整，也越耗 token。范围 100–500000。',
          reviewTimeoutMs: '等待一次后台审查/整合完成的时限，默认 180000 毫秒（3 分钟）；超时会取消本次运行并记录为 timeout。范围 1000–3600000。',
          reviewPrompt: '留空使用内置自动审查提示词；自定义时可用 {{transcript}} 占位符插入对话转录。修改在下次自动审查生效。最多 16000 字符。',
          reflectPrompt: '/reflect 命令使用的提示词，留空使用内置；修改在下一次 /reflect 生效。最多 16000 字符。',
          llmSummaryEnabled: '模型新增或修正长期记忆、创建或修补技能后，在后台调用一次大模型把内容压缩成简短简介；目标语言跟随当前 DSH 语言设置（未显式设置时使用宿主系统语言）。记忆简介用于召回、注入、搜索和面板，技能简介会更新技能描述。关闭后使用本地截断摘要。默认开启，会产生额外模型调用。',
          llmSummaryProvider: '用于生成简介的模型提供方，从宿主模型目录选择。需与“概括模型”一起选择；两者都保持“跟随默认模型”时使用 DSH 默认模型（agentDefaultModel）。',
          llmSummaryModel: '从所选提供方当前的模型目录选择概括模型。两者都保持“跟随默认模型”时使用 DSH 默认模型。',
          llmSummaryMaxChars: '生成的简介最大字符数，默认 80，范围 20–140；超出时会本地截断。',
          llmSummaryTimeoutMs: '单次简介概括的超时时间（毫秒），默认 15000（15 秒）；超时或失败不影响写入，继续使用本地摘要。范围 1000–120000。',
          memUserCharLimit: '跨项目用户记忆的总字符上限，默认 1375。达到上限后拒绝新增，可修正或删除旧条目。',
          memWorkspaceCharLimit: '每个项目工作区记忆的总字符上限，默认 2200。',
          summaryEnabled: '新会话开始时注入活跃条目的短摘要与 ID。关闭后首轮不再注入摘要。',
          summaryBudget: '会话摘要通道的估算 token 预算，默认 500。只注入摘要与 ID；需要全文时由 Agent 调用 memory get。',
          summaryPrompt: '摘要通道的可选包装提示词，留空使用内置；支持 {{entries}} 占位符。最多 16000 字符。',
          recallEnabled: '按用户当前输入做关键词/IDF 召回，并向本轮注入匹配的记忆摘要。关闭后只保留会话摘要与规则。',
          recallTopK: '每轮最多注入多少条记忆摘要，默认 5。范围 1–50；越大召回越多，也越占上下文。',
          recallBudget: '每轮召回通道的估算 token 预算，默认 400。',
          recallPrompt: '召回通道的可选包装提示词，留空使用内置；支持 {{entries}} 占位符。最多 16000 字符。',
          rulesEnabled: '将 kind=rule 的硬性规则通过 system prompt 注入并常驻。规则会在每次请求中占用上下文，请保持简短。',
          rulesBudget: '规则通道的估算 token 预算，默认 300。',
          rulesPrompt: '规则通道的可选包装提示词，留空使用内置；支持 {{entries}} 占位符。最多 16000 字符。',
          curatorEnabled: '允许 Curator 在主会话轮次结束时自动检查技能生命周期（以及可选的整合）。关闭后仍可使用 /curator 手动命令。',
          curatorInterval: '两次自动检查之间的最小间隔（小时），默认 168（7 天）；0 表示关闭按时间自动检查。检查发生在完成的轮次结束时。范围 0–8760。',
          curatorStale: '被跟踪的用户技能连续未使用超过该天数后标记为 stale，默认 14。不能超过归档天数。',
          curatorArchive: '被跟踪的用户技能连续未使用超过该天数后移入技能归档目录，不会删除。默认 30。必须不小于 stale 天数。',
          curatorBackupKeep: 'Curator 在变更前生成备份，只保留最近 N 份，默认 5。范围 1–100。',
          curatorConsolidation: '开启后，自动 Curator 检查还会调用模型整合受跟踪的用户技能。会消耗额外 token；写入仍受后台写入与审批设置控制。默认关闭。',
          curatorConsolidationPrompt: '自动或手动整合时发送给后台 Agent 的提示词，留空使用内置；修改在下一次整合生效。最多 16000 字符。',
          skillSoftLimit: '技能正文超过此字符数时，写入结果会附带裁剪提醒，但不会阻止保存。默认 24000。范围 100–1000000。',
        },
      },
    }

    function flattenDictionary(source, prefix = '') {
      const out = {}
      for (const key of Object.keys(source)) {
        const value = source[key]
        const name = prefix ? `${prefix}.${key}` : key
        if (value && typeof value === 'object' && !Array.isArray(value)) Object.assign(out, flattenDictionary(value, name))
        else out[name] = value
      }
      return out
    }

    const EN_FLAT = flattenDictionary(en)
    const ZH_FLAT = flattenDictionary(zh)

    return {
      name: 'learning-loop',
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh: ZH_FLAT, en: EN_FLAT }), 'learning-loop: dictionaries')
        const t = ctx.locale.bind(NS)
        const tr = (key, params) => {
          try {
            const out = t(key, params)
            if (typeof out === 'string' && out.length > 0 && out !== key) return out
          } catch {}
          let text = EN_FLAT[key] || key
          if (params && typeof text === 'string') {
            for (const name of Object.keys(params)) text = text.split(`{${name}}`).join(String(params[name]))
          }
          return text
        }

        const FIELD_INPUT_STYLE = { ...SELECT_STYLE, width: '100%', maxWidth: 'none', flex: 'unset' }

        function cloneValue(value) {
          return JSON.parse(JSON.stringify(value))
        }

        function setDraftPath(source, pathParts, value) {
          const next = cloneValue(source)
          let target = next
          for (let index = 0; index < pathParts.length - 1; index++) target = target[pathParts[index]]
          target[pathParts[pathParts.length - 1]] = value
          return next
        }

        function LoopGlyph({ size = 26 }) {
          return h('svg', {
            viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor',
            strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
            style: { display: 'block', flexShrink: 0 },
          },
            h('path', { d: 'M20 11a8 8 0 0 0-14.3-4.9L4 8' }),
            h('path', { d: 'M4 4v4h4' }),
            h('path', { d: 'M4 13a8 8 0 0 0 14.3 4.9L20 16' }),
            h('path', { d: 'M20 20v-4h-4' }),
            h('circle', { cx: 12, cy: 12, r: 2.2 })
          )
        }

        function Badge({ tone = 'neutral', title, children }) {
          const color = TONE_COLOR[tone] || TONE_COLOR.neutral
          return h('span', {
            title,
            style: {
              display: 'inline-flex', alignItems: 'center', gap: 5, padding: '1px 8px', borderRadius: 999,
              border: `1px solid ${tone === 'neutral' ? BORDER : color}`,
              color: tone === 'neutral' ? SEC : color,
              fontSize: 11, fontWeight: 500, lineHeight: 1.6, whiteSpace: 'nowrap',
            },
          }, children)
        }

        function Button({ kind = 'default', disabled = false, onClick, title, children, type = 'button' }) {
          const tones = {
            default: { color: PRI, borderColor: BORDER, background: LAYER2 },
            primary: { color: ON_BRAND, borderColor: BRAND, background: BRAND },
            success: { color: SUCCESS, borderColor: SUCCESS, background: 'transparent' },
            danger: { color: ERR, borderColor: ERR, background: 'transparent' },
          }
          const tone = tones[kind] || tones.default
          return h('button', {
            type, disabled, onClick, title,
            style: {
              appearance: 'none', borderRadius: 8, padding: '6px 12px', font: 'inherit', fontSize: 13,
              fontWeight: 500, lineHeight: 1.4, whiteSpace: 'nowrap', cursor: disabled ? 'default' : 'pointer',
              opacity: disabled ? 0.55 : 1, ...tone,
            },
          }, children)
        }

        function Banner({ tone = 'info', children }) {
          const color = tone === 'success' ? SUCCESS : tone === 'error' ? ERR : tone === 'warn' ? WARN : BORDER
          return h('div', {
            role: tone === 'error' ? 'alert' : 'status',
            style: {
              display: 'flex', alignItems: 'flex-start', gap: 8, padding: '10px 12px', borderRadius: 8,
              border: `1px solid ${tone === 'info' ? BORDER : color}`, borderLeft: `3px solid ${color}`,
              background: LAYER2, color: tone === 'error' ? ERR : PRI, fontSize: 13, lineHeight: 1.5,
              whiteSpace: 'pre-wrap', wordBreak: 'break-word',
            },
          }, children)
        }

        function Card({ children, style }) {
          return h('div', { style: { ...CARD_STYLE, ...(style || {}) } }, children)
        }

        function EmptyState({ title, description }) {
          return h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, padding: '36px 16px', textAlign: 'center' } },
            h('div', { style: { color: TER } }, h(LoopGlyph, { size: 32 })),
            h('div', { style: { fontSize: 15, fontWeight: 600, color: PRI } }, title),
            description ? h('div', { style: { fontSize: 13, color: SEC, maxWidth: 520, lineHeight: 1.6 } }, description) : null
          )
        }

        function Field({ label, value, pre = false, mono = false }) {
          const valueStyle = {
            fontSize: 13, color: PRI, flex: '1 1 200px', minWidth: 0,
            whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', wordBreak: 'break-word',
            ...(mono ? MONO_STYLE : {}),
          }
          return h('div', { style: { display: 'flex', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' } },
            h('span', { style: { fontSize: 12, color: TER, minWidth: 88, paddingTop: pre ? 8 : 0 } }, label),
            pre
              ? h('pre', { style: { ...valueStyle, margin: 0, background: LAYER2, border: `1px solid ${BORDER}`, borderRadius: 8, padding: '8px 10px', maxHeight: 280, overflow: 'auto' } }, String(value))
              : h('span', { style: valueStyle }, String(value))
          )
        }

        const FIELD_ORDER = {
          memory: ['target', 'kind', 'tags', 'importance', 'ttl_days', 'id', 'content', 'old_text'],
          skill: ['name', 'scope', 'description', 'file_path', 'content', 'old_string', 'new_string'],
        }
        const LONG_FIELDS = new Set(['content', 'old_string', 'new_string'])

        function PendingDetails({ item }) {
          const args = item.args || {}
          const keys = FIELD_ORDER[item.kind] || Object.keys(args)
          const nodes = []
          for (const key of keys) {
            const value = args[key]
            if (value === undefined || value === null || value === '') continue
            if (Array.isArray(value)) {
              if (value.length === 0) continue
              nodes.push(h(Field, { key, label: tr(`fields.${key}`), value: value.join(', '), mono: true }))
              continue
            }
            if (LONG_FIELDS.has(key)) {
              nodes.push(h(Field, { key, label: tr(`fields.${key}`), value: String(value), pre: true }))
              continue
            }
            nodes.push(h(Field, { key, label: tr(`fields.${key}`), value: typeof value === 'object' ? JSON.stringify(value) : String(value), mono: key === 'file_path' || key === 'id' }))
          }
          const extras = Object.keys(args).filter(key => !keys.includes(key) && args[key] !== undefined && args[key] !== null && args[key] !== '')
          if (extras.length > 0) {
            const obj = {}
            for (const key of extras) obj[key] = args[key]
            nodes.push(h(Field, { key: '__extras', label: tr('preview.raw'), value: JSON.stringify(obj, null, 2), pre: true }))
          }
          if (nodes.length === 0) return h('div', { style: { fontSize: 13, color: SEC } }, tr('pending.argsUnavailable'))
          return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } }, nodes)
        }

        function PendingTab({ items, onRefresh }) {
          const list = Array.isArray(items) ? items : []
          const [details, setDetails] = useState({})
          const [expanded, setExpanded] = useState({})
          const [busy, setBusy] = useState(null)
          const [message, setMessage] = useState(null)
          const [confirmAll, setConfirmAll] = useState(null)
          const idsKey = list.map(item => item.id).join(',')

          useEffect(() => {
            if (idsKey === '') { setDetails({}); return undefined }
            let cancelled = false
            requestJson('pending').then(data => {
              if (cancelled) return
              const map = {}
              for (const item of data.items || []) map[item.id] = item
              setDetails(map)
            }).catch(() => {})
            return () => { cancelled = true }
          }, [idsKey])

          const decide = useCallback(async (decision, id) => {
            setBusy(id || `all-${decision}`)
            setMessage(null)
            setConfirmAll(null)
            try {
              const body = id ? { id } : { all: true }
              const data = await requestJson(`pending/${decision}`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(body),
              })
              if (id) {
                const result = data.result || {}
                setMessage({ tone: 'success', text: result.message || tr(decision === 'approve' ? 'pending.approved' : 'pending.rejected') })
              } else if (decision === 'reject') {
                setMessage({ tone: 'success', text: tr('pending.allRejected', { count: (data.ids || []).length }) })
              } else {
                const results = Array.isArray(data.results) ? data.results : []
                const failed = results.filter(entry => !entry.ok)
                if (results.length === 0) setMessage({ tone: 'info', text: tr('pending.noneToDo') })
                else if (failed.length === 0) setMessage({ tone: 'success', text: tr('pending.allApproved', { count: results.length }) })
                else setMessage({ tone: 'error', text: tr('pending.someFailed', { failed: failed.length, total: results.length }), results })
              }
              await onRefresh()
            } catch (error) {
              setMessage({ tone: 'error', text: error && error.message ? error.message : String(error) })
              try { await onRefresh() } catch {}
            } finally {
              setBusy(null)
            }
          }, [onRefresh])

          const toggle = (id) => setExpanded(prev => ({ ...prev, [id]: !prev[id] }))
          const header = h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
            h('div', { style: { fontSize: 15, fontWeight: 600, color: PRI } }, tr('pending.title')),
            h('div', { style: { fontSize: 13, color: SEC, lineHeight: 1.6 } }, tr('pending.description'))
          )
          const summaryLine = h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 12 } },
            list.length > 0 ? h('span', { style: { fontSize: 12, color: TER } }, `${list.length}`) : null,
            list.length > 0 ? h(Button, {
              kind: 'success', disabled: busy !== null,
              onClick: () => setConfirmAll(confirmAll === 'approve' ? null : 'approve'),
            }, tr('pending.approveAll')) : null,
            list.length > 0 ? h(Button, {
              kind: 'danger', disabled: busy !== null,
              onClick: () => setConfirmAll(confirmAll === 'reject' ? null : 'reject'),
            }, tr('pending.rejectAll')) : null
          )
          const confirmBar = confirmAll ? h('div', { style: { marginTop: 10 } },
            h(Banner, { tone: 'warn' },
              h('div', { style: { flex: 1, minWidth: 0 } },
                h('div', null, tr(confirmAll === 'approve' ? 'pending.confirmApproveAll' : 'pending.confirmRejectAll')),
                h('div', { style: { display: 'flex', gap: 8, marginTop: 8 } },
                  h(Button, {
                    kind: confirmAll === 'approve' ? 'success' : 'danger', disabled: busy !== null,
                    onClick: () => decide(confirmAll, null),
                  }, tr('common.confirm')),
                  h(Button, { disabled: busy !== null, onClick: () => setConfirmAll(null) }, tr('common.cancel'))
                )
              )
            )
          ) : null
          const messageView = message ? h('div', { style: { marginTop: 10 } },
            h(Banner, { tone: message.tone },
              h('div', { style: { flex: 1, minWidth: 0 } },
                h('div', null, message.text),
                message.results ? h('div', { style: { marginTop: 6, display: 'flex', flexDirection: 'column', gap: 4 } },
                  message.results.filter(entry => !entry.ok).map(entry => h('div', { key: entry.id, style: { ...MONO_STYLE, whiteSpace: 'pre-wrap' } }, `${entry.id}: ${entry.message}`))
                ) : null
              )
            )
          ) : null

          return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
            header,
            summaryLine,
            confirmBar,
            messageView,
            list.length === 0
              ? h(Card, null, h(EmptyState, { title: tr('pending.emptyTitle'), description: tr('pending.emptyDescription') }))
              : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
                list.map(item => {
                  const detail = details[item.id]
                  const isOpen = !!expanded[item.id]
                  return h(Card, { key: item.id, style: { padding: 14 } },
                    h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' } },
                      h('div', { style: { minWidth: 0, flex: '1 1 260px' } },
                        h('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 } },
                          h(Badge, { tone: item.kind === 'memory' ? 'brand' : 'neutral' }, item.kind || tr('common.unknown')),
                          h(Badge, { tone: 'neutral' }, item.action || '—'),
                          item.restriction ? h(Badge, { tone: 'warn' }, item.restriction) : null,
                          h('span', { style: { ...MONO_STYLE, color: TER } }, item.id)
                        ),
                        h('div', { style: { marginTop: 8, fontSize: 14, color: PRI, lineHeight: 1.5, overflowWrap: 'anywhere' } }, item.summary || ''),
                        h('div', { style: { marginTop: 4, fontSize: 12, color: SEC, overflowWrap: 'anywhere' } },
                          `${tr('pending.target')}: ${item.target || tr('common.none')} · ${tr('pending.created')}: ${formatTime(item.createdAt)}`
                        )
                      ),
                      h('div', { style: { display: 'flex', gap: 8, alignItems: 'flex-start', flexWrap: 'wrap' } },
                        h(Button, { onClick: () => toggle(item.id), title: tr('pending.details') }, isOpen ? tr('pending.hideDetails') : tr('pending.details')),
                        h(Button, { kind: 'success', disabled: busy !== null, onClick: () => decide('approve', item.id) }, tr('pending.approve')),
                        h(Button, { kind: 'danger', disabled: busy !== null, onClick: () => decide('reject', item.id) }, tr('pending.reject'))
                      )
                    ),
                    isOpen ? h('div', { style: { marginTop: 12, paddingTop: 12, borderTop: `1px solid ${BORDER}` } },
                      detail ? h(PendingDetails, { item: detail }) : h('div', { style: { fontSize: 13, color: SEC } }, tr('pending.argsUnavailable'))
                    ) : null
                  )
                })
              )
          )
        }

        function ReviewsTab({ reviews }) {
          const list = Array.isArray(reviews) ? reviews : []
          if (list.length === 0) {
            return h(Card, null, h(EmptyState, { title: tr('reviews.emptyTitle'), description: tr('reviews.emptyDescription') }))
          }
          return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
            h('div', { style: { fontSize: 13, color: SEC } }, tr('reviews.description')),
            list.map((review, index) => h(Card, { key: review.id || String(index), style: { padding: 14 } },
              h('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 } },
                h(Badge, { tone: review.kind === 'consolidation' ? 'brand' : 'neutral' }, review.kind || tr('common.unknown')),
                h(Badge, { tone: outcomeTone(review.outcome) }, review.outcome || tr('common.unknown')),
                review.trigger ? h(Badge, { tone: 'neutral' }, review.trigger) : null,
                h('span', { style: { fontSize: 12, color: TER } }, formatTime(review.startedAt)),
                h('span', { style: { fontSize: 12, color: TER } }, `${tr('reviews.duration')}: ${formatDuration(review.durationMs)}`)
              ),
              review.summary ? h('div', { style: { marginTop: 8, fontSize: 13, color: PRI, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, review.summary) : null,
              review.error ? h('div', { style: { marginTop: 8, fontSize: 13, color: ERR, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, `${tr('reviews.error')}: ${review.error}`) : null,
              h('div', { style: { marginTop: 10 } },
                h('div', { style: { fontSize: 12, color: TER, marginBottom: 4 } }, tr('reviews.actions')),
                Array.isArray(review.actions) && review.actions.length > 0
                  ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
                    review.actions.map((action, actionIndex) => h('div', {
                      key: actionIndex,
                      style: { ...MONO_STYLE, color: SEC, background: LAYER2, borderRadius: 6, padding: '4px 8px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' },
                    }, typeof action === 'string' ? action : JSON.stringify(action))))
                  : h('div', { style: { fontSize: 12, color: TER } }, tr('reviews.noActions'))
              )
            ))
          )
        }

        function Stat({ label, value, tone }) {
          return h('div', {
            style: { background: LAYER2, border: `1px solid ${BORDER}`, borderRadius: 8, padding: '8px 10px', minWidth: 92, flex: '1 1 92px', boxSizing: 'border-box' },
          },
            h('div', { style: { fontSize: 11, color: TER } }, label),
            h('div', { style: { fontSize: 18, fontWeight: 600, lineHeight: 1.3, color: tone ? TONE_COLOR[tone] : PRI } }, String(value))
          )
        }

        function MetaRow({ label, value }) {
          if (value === undefined || value === null || value === '') return null
          return h('div', { style: { display: 'flex', gap: 8, alignItems: 'flex-start', flexWrap: 'wrap', fontSize: 12 } },
            h('span', { style: { color: TER, minWidth: 96 } }, label),
            h('span', { style: { color: SEC, flex: '1 1 140px', minWidth: 0, overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' } }, String(value))
          )
        }

        function MemoryTab({ workspaceId, status }) {
          const [query, setQuery] = useState('')
          const [target, setTarget] = useState('')
          const [kind, setKind] = useState('')
          const [results, setResults] = useState([])
          const [searched, setSearched] = useState(false)
          const [searching, setSearching] = useState(false)
          const [searchError, setSearchError] = useState('')
          const [selectedId, setSelectedId] = useState('')
          const [detail, setDetail] = useState(null)
          const [detailLoading, setDetailLoading] = useState(false)
          const [detailError, setDetailError] = useState('')
          const searchSeq = useRef(0)
          const detailSeq = useRef(0)

          const runSearch = useCallback(async (rawQuery) => {
            const text = rawQuery !== undefined ? rawQuery : query
            const current = ++searchSeq.current
            setSearching(true)
            setSearchError('')
            try {
              const params = new URLSearchParams()
              params.set('q', text)
              if (target) params.set('target', target)
              if (kind) params.set('kind', kind)
              params.set('topK', '10')
              if (workspaceId) params.set('workspaceId', workspaceId)
              const data = await requestJson(`memory/search?${params.toString()}`)
              if (current !== searchSeq.current) return
              setResults(Array.isArray(data.results) ? data.results : [])
              setSearched(true)
            } catch (error) {
              if (current !== searchSeq.current) return
              setSearchError(error && error.message ? error.message : String(error))
              setSearched(true)
            } finally {
              if (current === searchSeq.current) setSearching(false)
            }
          }, [query, target, kind, workspaceId])

          useEffect(() => { runSearch('') }, [])

          const openDetail = useCallback(async (id) => {
            setSelectedId(id)
            setDetail(null)
            setDetailError('')
            setDetailLoading(true)
            const current = ++detailSeq.current
            try {
              const params = new URLSearchParams({ id })
              if (workspaceId) params.set('workspaceId', workspaceId)
              const data = await requestJson(`memory/get?${params.toString()}`)
              if (current !== detailSeq.current) return
              setDetail(data.record)
            } catch (error) {
              if (current !== detailSeq.current) return
              setDetailError(error && error.message ? error.message : String(error))
            } finally {
              if (current === detailSeq.current) setDetailLoading(false)
            }
          }, [workspaceId])

          const onSubmit = (event) => {
            if (event && typeof event.preventDefault === 'function') event.preventDefault()
            runSearch(query)
          }

          const info = status || {}
          const user = info.user || {}
          const workspace = info.workspace || {}
          const totalActive = info.totalActive || 0
          const totalSuperseded = (user.superseded || 0) + (workspace.superseded || 0)
          const totalDeleted = (user.deleted || 0) + (workspace.deleted || 0)
          const totalExpired = (user.expired || 0) + (workspace.expired || 0)
          const channels = info.channels || {}
          const channelItems = []
          if (channels.sessionSummary) channelItems.push({ key: 'sessionSummary', label: tr('memory.channelSummary'), value: channels.sessionSummary })
          if (channels.recall) channelItems.push({ key: 'recall', label: tr('memory.channelRecall'), value: channels.recall })
          if (channels.rules) channelItems.push({ key: 'rules', label: tr('memory.channelRules'), value: channels.rules })
          const files = info.files || {}
          const limits = info.charLimits || {}

          const statusCard = h(Card, null,
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
              h('div', { style: { fontSize: 14, fontWeight: 600, color: PRI } }, tr('memory.statusTitle')),
              h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
                channelItems.map(item => h(Badge, {
                  key: item.key, tone: item.value.enabled ? 'success' : 'neutral',
                  title: tr('memory.channels'),
                }, `${item.label} ${item.value.enabled ? tr('memory.channelOn') : tr('memory.channelOff')} · ${tr('memory.tokens', { count: item.value.tokenBudget })}${typeof item.value.topK === 'number' ? ` · ${tr('memory.topK', { count: item.value.topK })}` : ''}`))
              )
            ),
            h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 } },
              h(Stat, { label: tr('memory.activeCount'), value: totalActive, tone: 'success' }),
              h(Stat, { label: tr('memory.supersededCount'), value: totalSuperseded }),
              h(Stat, { label: tr('memory.deletedCount'), value: totalDeleted }),
              h(Stat, { label: tr('memory.expiredCount'), value: totalExpired })
            ),
            h('div', { style: { display: 'flex', gap: '4px 18px', flexWrap: 'wrap', marginTop: 10, fontSize: 12, color: SEC } },
              h('span', null, `${tr('memory.scopeUser')}: ${tr('memory.activeCount')} ${user.active || 0} · ${tr('memory.supersededCount')} ${user.superseded || 0} · ${tr('memory.deletedCount')} ${user.deleted || 0} · ${tr('memory.expiredCount')} ${user.expired || 0}`),
              h('span', null, `${tr('memory.scopeWorkspace')}: ${tr('memory.activeCount')} ${workspace.active || 0} · ${tr('memory.supersededCount')} ${workspace.superseded || 0} · ${tr('memory.deletedCount')} ${workspace.deleted || 0} · ${tr('memory.expiredCount')} ${workspace.expired || 0}`)
            ),
            h('div', { style: { marginTop: 8, display: 'flex', flexDirection: 'column', gap: 3, fontSize: 12 } },
              h('div', { style: { color: TER, overflowWrap: 'anywhere', wordBreak: 'break-word' } }, `${tr('memory.files')} · ${tr('memory.fileUser')}: ${files.user || '—'}`),
              h('div', { style: { color: TER, overflowWrap: 'anywhere', wordBreak: 'break-word' } }, `${tr('memory.files')} · ${tr('memory.fileWorkspace')}: ${files.workspace || '—'}`),
              h('div', { style: { color: TER } }, `${tr('memory.charLimits')} · ${tr('memory.charUser')}: ${limits.user ?? '—'} · ${tr('memory.charWorkspace')}: ${limits.workspace ?? '—'}`)
            )
          )

          const searchCard = h(Card, null,
            h('div', { style: { fontSize: 14, fontWeight: 600, color: PRI, marginBottom: 10 } }, tr('memory.searchTitle')),
            h('form', { onSubmit, style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
              h('input', {
                type: 'search', value: query, onChange: (event) => setQuery(event.target.value),
                placeholder: tr('memory.searchPlaceholder'), 'aria-label': tr('memory.searchTitle'), style: INPUT_STYLE,
              }),
              h('select', { value: target, onChange: (event) => setTarget(event.target.value), 'aria-label': tr('memory.targetFilter'), style: SELECT_STYLE },
                h('option', { value: '' }, `${tr('memory.targetFilter')}: ${tr('memory.all')}`),
                h('option', { value: 'user' }, `${tr('memory.targetFilter')}: ${tr('memory.scopeUser')}`),
                h('option', { value: 'workspace' }, `${tr('memory.targetFilter')}: ${tr('memory.scopeWorkspace')}`)
              ),
              h('select', { value: kind, onChange: (event) => setKind(event.target.value), 'aria-label': tr('memory.kindFilter'), style: SELECT_STYLE },
                h('option', { value: '' }, `${tr('memory.kindFilter')}: ${tr('memory.all')}`),
                KINDS.map(value => h('option', { key: value, value }, `${tr('memory.kindFilter')}: ${tr(`kind.${value}`)}`))
              ),
              h(Button, { kind: 'primary', type: 'submit', disabled: searching }, searching ? tr('memory.searching') : tr('memory.search'))
            )
          )

          const resultsView = h('div', { style: { flex: '1 1 340px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 } },
            h('div', { style: { fontSize: 12, color: TER, display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' } },
              h('span', null, tr('memory.results')),
              h('span', null, searched ? tr('memory.resultsCount', { count: results.length }) : '')
            ),
            searchError ? h(Banner, { tone: 'error' }, searchError) : null,
            !searched && searching ? h(Card, null, h('div', { style: { fontSize: 13, color: SEC, padding: 8 } }, tr('common.loading'))) : null,
            searched && results.length === 0
              ? h(Card, null, h(EmptyState, { title: tr('memory.emptyTitle'), description: tr('memory.emptyDescription') }))
              : results.map(item => h('button', {
                key: item.id, type: 'button', onClick: () => openDetail(item.id),
                'aria-pressed': selectedId === item.id,
                style: {
                  display: 'block', width: '100%', textAlign: 'left', font: 'inherit', cursor: 'pointer',
                  background: selectedId === item.id ? LAYER2 : LAYER1,
                  border: `1px solid ${selectedId === item.id ? BRAND : BORDER}`,
                  borderRadius: 10, padding: '10px 12px', color: PRI, boxSizing: 'border-box',
                },
              },
                h('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 } },
                  h(Badge, { tone: 'neutral' }, tr(`kind.${item.kind}`)),
                  h(Badge, { tone: 'neutral' }, tr(`scope.${item.scope}`)),
                  typeof item.score === 'number' && item.score > 0 ? h(Badge, { tone: 'brand' }, `${tr('memory.score')} ${item.score.toFixed(2)}`) : null,
                  h('span', { style: { ...MONO_STYLE, color: TER, marginLeft: 'auto' } }, item.id)
                ),
                h('div', { style: { marginTop: 6, fontSize: 13, color: PRI, lineHeight: 1.5, overflowWrap: 'anywhere' } }, item.summary || ''),
                Array.isArray(item.tags) && item.tags.length > 0
                  ? h('div', { style: { marginTop: 4, fontSize: 11, color: TER, overflowWrap: 'anywhere' } }, `tags: ${item.tags.join(', ')}`)
                  : null
              ))
          )

          let detailBody
          if (detailLoading) {
            detailBody = h('div', { style: { fontSize: 13, color: SEC, padding: 8 } }, tr('memory.detailLoading'))
          } else if (detailError) {
            detailBody = h(Banner, { tone: 'error' }, detailError)
          } else if (!detail) {
            detailBody = h('div', { style: { fontSize: 13, color: SEC, padding: 8 } }, selectedId ? tr('memory.detailEmpty') : tr('memory.selectHint'))
          } else {
            const expired = detail.expiresAt && Date.parse(detail.expiresAt) <= Date.now()
            const flags = []
            if (detail.deletedAt) flags.push({ key: 'deleted', tone: 'error', text: tr('memory.deleted') })
            if (detail.supersededBy) flags.push({ key: 'superseded', tone: 'warn', text: tr('memory.superseded') })
            if (expired) flags.push({ key: 'expired', tone: 'warn', text: tr('memory.expired') })
            if (flags.length === 0) flags.push({ key: 'active', tone: 'success', text: tr('memory.active') })
            detailBody = h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
              h('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 } },
                h(Badge, { tone: 'neutral' }, tr(`kind.${detail.kind}`)),
                h(Badge, { tone: 'neutral' }, tr(`scope.${detail.scope}`)),
                flags.map(flag => h(Badge, { key: flag.key, tone: flag.tone }, flag.text)),
                h('span', { style: { ...MONO_STYLE, color: TER, marginLeft: 'auto' } }, detail.id)
              ),
              Array.isArray(detail.tags) && detail.tags.length > 0
                ? h('div', { style: { fontSize: 12, color: TER, overflowWrap: 'anywhere' } }, `tags: ${detail.tags.join(', ')}`)
                : null,
              typeof detail.summary === 'string' && detail.summary.trim()
                ? h('div', { style: { fontSize: 12, color: TER } }, tr('memory.summaryLabel'))
                : null,
              typeof detail.summary === 'string' && detail.summary.trim()
                ? h('div', { style: { fontSize: 13, color: PRI, lineHeight: 1.5, overflowWrap: 'anywhere' } }, detail.summary)
                : null,
              h('div', { style: { fontSize: 12, color: TER } }, tr('memory.content')),
              h('pre', { style: { ...MONO_STYLE, margin: 0, padding: '10px 12px', background: LAYER2, border: `1px solid ${BORDER}`, borderRadius: 8, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 320, overflow: 'auto', color: PRI } }, detail.content || ''),
              h('div', { style: { fontSize: 12, color: TER, marginTop: 2 } }, tr('memory.metadata')),
              h(MetaRow, { label: tr('memory.importance'), value: detail.importance }),
              h(MetaRow, { label: tr('memory.useCount'), value: detail.useCount }),
              h(MetaRow, { label: tr('memory.viewCount'), value: detail.viewCount }),
              h(MetaRow, { label: tr('memory.createdAt'), value: formatTime(detail.createdAt) }),
              h(MetaRow, { label: tr('memory.updatedAt'), value: formatTime(detail.updatedAt) }),
              detail.deletedAt ? h(MetaRow, { label: tr('memory.deleted'), value: formatTime(detail.deletedAt) }) : null,
              detail.supersededBy ? h(MetaRow, { label: tr('memory.supersededBy'), value: detail.supersededBy }) : null,
              detail.expiresAt ? h(MetaRow, { label: tr('memory.expiresAt'), value: formatTime(detail.expiresAt) }) : null,
              detail.origin ? h(MetaRow, { label: tr('audit.origin'), value: detail.origin }) : null
            )
          }
          const detailCard = h(Card, { style: { flex: '1 1 340px', minWidth: 0 } },
            h('div', { style: { fontSize: 14, fontWeight: 600, color: PRI, marginBottom: 10 } }, tr('memory.detailTitle')),
            detailBody
          )

          return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
            statusCard,
            searchCard,
            h('div', { style: { display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'flex-start' } }, resultsView, detailCard)
          )
        }

        function SkillsTab({ skills }) {
          const list = Array.isArray(skills) ? skills : []
          const note = h(Banner, { tone: 'info' }, tr('skills.note'))
          if (list.length === 0) {
            return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
              note,
              h(Card, null, h(EmptyState, { title: tr('skills.emptyTitle'), description: tr('skills.emptyDescription') }))
            )
          }
          return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
            h('div', { style: { fontSize: 13, color: SEC } }, tr('skills.description')),
            note,
            h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
              list.map(skill => h(Card, { key: `${skill.scope}:${skill.name}`, style: { padding: 14 } },
                h('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 } },
                  h('span', { style: { fontSize: 14, fontWeight: 600, color: PRI, marginRight: 4, overflowWrap: 'anywhere' } }, skill.name),
                  h(Badge, { tone: 'neutral' }, tr('skills.scope') + ': ' + tr(`scope.${skill.scope}`)),
                  h(Badge, { tone: skillStateTone(skill.state) }, tr(`skills.${skill.state}`) || skill.state),
                  skill.pinned ? h(Badge, { tone: 'warn' }, tr('skills.pinned')) : null,
                  skill.locked ? h(Badge, { tone: 'brand' }, tr('skills.locked')) : null
                ),
                skill.summary ? h('div', { style: { marginTop: 6, fontSize: 13, color: SEC, lineHeight: 1.5, overflowWrap: 'anywhere' } }, skill.summary) : null,
                h('div', { style: { marginTop: 8, display: 'flex', flexWrap: 'wrap', gap: '4px 16px', fontSize: 12, color: SEC } },
                  h('span', null, `${tr('skills.useCount')}: ${skill.useCount || 0}`),
                  h('span', null, `${tr('skills.viewCount')}: ${skill.viewCount || 0}`),
                  h('span', null, `${tr('skills.patchCount')}: ${skill.patchCount || 0}`),
                  h('span', null, `${tr('skills.lastUsed')}: ${formatTime(skill.lastUsedAt)}`),
                  skill.archivedAt ? h('span', null, `${tr('skills.archivedAt')}: ${formatTime(skill.archivedAt)}`) : null
                )
              ))
            )
          )
        }

        function AuditTab({ entries }) {
          const list = Array.isArray(entries) ? entries : []
          if (list.length === 0) {
            return h(Card, null, h(EmptyState, { title: tr('audit.emptyTitle'), description: tr('audit.emptyDescription') }))
          }
          return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
            h('div', { style: { fontSize: 13, color: SEC } }, tr('audit.description', { count: list.length })),
            h(Card, { style: { padding: 0 } },
              list.map((entry, index) => {
                const parts = []
                for (const key of ['target', 'summary', 'scope', 'path', 'outcome', 'memoryId', 'pendingId', 'actor', 'sessionId']) {
                  const value = entry[key]
                  if (value !== undefined && value !== null && value !== '') parts.push(`${key}: ${typeof value === 'object' ? JSON.stringify(value) : String(value)}`)
                }
                return h('div', {
                  key: `${entry.ts || ''}:${index}`,
                  style: { padding: '10px 12px', borderTop: index === 0 ? 'none' : `1px solid ${BORDER}` },
                },
                  h('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 } },
                    h('span', { style: { ...MONO_STYLE, color: TER } }, formatTime(entry.ts)),
                    h(Badge, { tone: 'neutral' }, entry.kind || tr('common.unknown')),
                    h(Badge, { tone: entry.action === 'rejected' || entry.action === 'blocked-secret' || entry.action === 'approve-failed' ? 'error' : (entry.action === 'approved' || entry.action === 'add' || entry.action === 'update' || entry.action === 'create') ? 'success' : 'neutral' }, entry.action || '—'),
                    entry.origin ? h(Badge, { tone: 'neutral' }, entry.origin) : null,
                    entry.pendingId ? h(Badge, { tone: 'warn' }, tr('audit.pendingId') + ': ' + entry.pendingId) : null
                  ),
                  parts.length > 0
                    ? h('div', { style: { marginTop: 4, fontSize: 12, color: SEC, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', lineHeight: 1.5 } }, parts.join(' · '))
                    : null
                )
              })
            )
          )
        }

        function SettingsField({ label, help, block = false, children }) {
          const [open, setOpen] = useState(false)
          const [tipId] = useState(() => `ll-setting-help-${Math.random().toString(36).slice(2)}`)
          return h('div', { style: { position: 'relative', borderTop: `1px solid ${BORDER}` } },
            h('div', { style: { display: 'flex', flexDirection: block ? 'column' : 'row', alignItems: block ? 'stretch' : 'center', gap: 8, flexWrap: 'wrap', padding: '9px 0' } },
              h('div', { style: block ? { display: 'flex', minWidth: 0 } : { flex: '1 1 220px', minWidth: 0, display: 'flex' } },
                h('div', { style: { display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 } },
                  h('span', { style: { fontSize: 13, color: PRI, lineHeight: 1.5 } }, label),
                  h('button', {
                    type: 'button',
                    'aria-label': `${tr('settings.helpLabel')}: ${label}`,
                    'aria-describedby': open ? tipId : undefined,
                    'aria-expanded': open,
                    onMouseEnter: () => setOpen(true),
                    onMouseLeave: () => setOpen(false),
                    onFocus: () => setOpen(true),
                    onBlur: () => setOpen(false),
                    onClick: () => setOpen(true),
                    onKeyDown: (event) => { if (event.key === 'Escape') setOpen(false) },
                    style: {
                      width: 17, height: 17, borderRadius: '50%', border: `1px solid ${BORDER}`, background: LAYER2,
                      color: TER, fontSize: 11, lineHeight: 1, cursor: 'help', padding: 0, display: 'inline-flex',
                      alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                    },
                  }, '?')
                )
              ),
              h('div', { style: block ? { width: '100%' } : { flex: '1 1 180px', minWidth: 0, maxWidth: 360 } }, children)
            ),
            open ? h('div', {
              id: tipId,
              role: 'tooltip',
              style: {
                position: 'absolute', left: 0, right: 0, top: '100%', zIndex: 30, padding: '8px 10px', borderRadius: 8,
                background: 'var(--dsw-alias-bg-overlay, var(--dsw-alias-bg-layer-2))', color: PRI,
                border: `1px solid ${BORDER}`, boxShadow: '0 6px 20px rgba(0,0,0,0.18)',
                fontSize: 12, lineHeight: 1.6, whiteSpace: 'normal', pointerEvents: 'none', boxSizing: 'border-box',
              },
            }, help) : null
          )
        }

        function SettingsInput({ label, value, onChange, type = 'text', min, max, step = 1 }) {
          return h('input', {
            type,
            value: value === undefined || value === null ? '' : value,
            min, max, step,
            'aria-label': label,
            onChange: (event) => {
              if (type === 'number') {
                const raw = event.target.value
                onChange(raw === '' ? '' : Number(raw))
              } else {
                onChange(event.target.value)
              }
            },
            style: FIELD_INPUT_STYLE,
          })
        }

        function SettingsSelect({ label, value, onChange, options, disabled = false }) {
          return h('select', {
            value: value === undefined || value === null ? '' : value,
            'aria-label': label,
            disabled,
            onChange: (event) => onChange(event.target.value),
            style: {
              ...FIELD_INPUT_STYLE,
              cursor: disabled ? 'default' : 'pointer',
              opacity: disabled ? 0.65 : 1,
            },
          }, (options || []).map(option => h('option', { key: option.value, value: option.value }, option.label)))
        }

        function SettingsTextArea({ label, value, onChange }) {
          return h('textarea', {
            value: value === undefined || value === null ? '' : value,
            rows: 3,
            'aria-label': label,
            onChange: (event) => onChange(event.target.value),
            style: { ...FIELD_INPUT_STYLE, minHeight: 76, resize: 'vertical', lineHeight: 1.5, fontFamily: 'inherit' },
          })
        }

        function SettingsCheckbox({ label, checked, onChange }) {
          return h('input', {
            type: 'checkbox',
            checked: !!checked,
            'aria-label': label,
            onChange: (event) => onChange(event.target.checked),
            style: { width: 17, height: 17, accentColor: BRAND, cursor: 'pointer', margin: 0 },
          })
        }

        function SettingsTab({ onChanged }) {
          const [server, setServer] = useState(null)
          const [draft, setDraft] = useState(null)
          const [meta, setMeta] = useState(null)
          const [models, setModels] = useState({ available: false, groups: [], failures: [], error: '' })
          const [loading, setLoading] = useState(true)
          const [loadError, setLoadError] = useState('')
          const [saving, setSaving] = useState(false)
          const [resetting, setResetting] = useState(false)
          const [confirmReset, setConfirmReset] = useState(false)
          const [message, setMessage] = useState(null)
          const mountedRef = useRef(true)

          useEffect(() => () => { mountedRef.current = false }, [])

          const load = useCallback(async () => {
            setLoading(true)
            setLoadError('')
            try {
              const [data, catalog] = await Promise.all([
                requestJson('settings'),
                requestJson('models').catch(error => ({
                  available: false, groups: [], failures: [],
                  error: error && error.message ? error.message : String(error),
                })),
              ])
              if (!mountedRef.current) return
              setServer(data.settings)
              setDraft(cloneValue(data.settings))
              setMeta(data.meta || null)
              setModels(catalog && typeof catalog === 'object' ? catalog : { available: false, groups: [], failures: [], error: '' })
            } catch (error) {
              if (mountedRef.current) setLoadError(error && error.message ? error.message : String(error))
            } finally {
              if (mountedRef.current) setLoading(false)
            }
          }, [])

          useEffect(() => { load() }, [load])

          const apply = useCallback((data, tone, text) => {
            setServer(data.settings)
            setDraft(cloneValue(data.settings))
            setMeta(data.meta || null)
            setMessage({ tone, text })
          }, [])

          const save = async () => {
            if (!draft || saving || resetting) return
            setSaving(true)
            setMessage(null)
            try {
              const data = await requestJson('settings', {
                method: 'PUT',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ settings: draft }),
              })
              if (!mountedRef.current) return
              apply(data, 'success', tr('settings.saved'))
              try { if (onChanged) await onChanged() } catch {}
            } catch (error) {
              if (!mountedRef.current) return
              setMessage({ tone: 'error', text: `${tr('settings.saveFailed')}: ${error && error.message ? error.message : String(error)}` })
            } finally {
              if (mountedRef.current) setSaving(false)
            }
          }

          const reset = async () => {
            if (resetting || saving) return
            setResetting(true)
            setMessage(null)
            setConfirmReset(false)
            try {
              const data = await requestJson('settings/reset', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: '{}',
              })
              if (!mountedRef.current) return
              apply(data, 'success', tr('settings.resetMessage'))
              try { if (onChanged) await onChanged() } catch {}
            } catch (error) {
              if (!mountedRef.current) return
              setMessage({ tone: 'error', text: `${tr('settings.resetFailed')}: ${error && error.message ? error.message : String(error)}` })
            } finally {
              if (mountedRef.current) setResetting(false)
            }
          }

          if (loading && !draft) {
            return h(Card, null, h('div', { style: { fontSize: 13, color: SEC, padding: 12, textAlign: 'center' } }, tr('settings.loading')))
          }
          if (loadError && !draft) {
            return h(Card, null,
              h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, padding: '18px 8px' } },
                h('div', { style: { fontSize: 14, fontWeight: 600, color: PRI } }, tr('settings.loadFailed')),
                h('div', { style: { fontSize: 13, color: ERR, whiteSpace: 'pre-wrap', textAlign: 'center' } }, loadError),
                h(Button, { onClick: load }, tr('retry'))
              )
            )
          }
          if (!draft) return null

          const dirty = JSON.stringify(server) !== JSON.stringify(draft)
          const update = (pathParts, value) => {
            setDraft(prev => (prev ? setDraftPath(prev, pathParts, value) : prev))
            setMessage(null)
          }
          const labelOf = (key) => tr(`settings.labels.${key}`)
          const field = (key, control, block = false) => h(SettingsField, { key, label: labelOf(key), help: tr(`settings.help.${key}`), block }, control)
          const check = (key, checked, pathParts) => field(key, h(SettingsCheckbox, { label: labelOf(key), checked, onChange: value => update(pathParts, value) }))
          const num = (key, pathParts, value, min, max, step = 1) => field(key, h(SettingsInput, {
            label: labelOf(key), type: 'number', value, min, max, step, onChange: next => update(pathParts, next),
          }))
          const text = (key, pathParts, value) => field(key, h(SettingsInput, {
            label: labelOf(key), value, onChange: next => update(pathParts, next),
          }))
          const area = (key, pathParts, value) => field(key, h(SettingsTextArea, {
            label: labelOf(key), value, onChange: next => update(pathParts, next),
          }), true)
          const section = (key, children) => h(Card, { key, style: { padding: '14px 16px 12px' } },
            h('div', { style: { fontSize: 15, fontWeight: 600, color: PRI } }, tr(`settings.sections.${key}`)),
            h('div', { style: { fontSize: 12, color: SEC, lineHeight: 1.5, marginTop: 4, marginBottom: 6 } }, tr(`settings.sectionDescriptions.${key}`)),
            h('div', null, children)
          )

          const modelGroups = models && Array.isArray(models.groups) ? models.groups : []
          const buildModelOptions = (providerValue, modelValue, emptyLabel) => {
            const group = modelGroups.find(candidate => candidate.id === providerValue) || null
            const providers = [{ value: '', label: emptyLabel }]
            for (const candidate of modelGroups) {
              providers.push({
                value: candidate.id,
                label: candidate.name && candidate.name !== candidate.id ? `${candidate.name} (${candidate.id})` : candidate.id,
              })
            }
            if (providerValue && !modelGroups.some(candidate => candidate.id === providerValue)) {
              providers.push({ value: providerValue, label: `${providerValue} (${tr('settings.unavailableOption')})` })
            }
            const listed = []
            if (!providerValue) {
              listed.push({ value: '', label: emptyLabel })
            } else {
              const modelsForProvider = group && Array.isArray(group.models) ? group.models : []
              for (const model of modelsForProvider) {
                listed.push({
                  value: model.id,
                  label: model.name && model.name !== model.id ? `${model.name} (${model.id})` : model.id,
                })
              }
              if (modelValue && !modelsForProvider.some(model => model.id === modelValue)) {
                listed.push({ value: modelValue, label: `${modelValue} (${tr('settings.unavailableOption')})` })
              }
              if (listed.length === 0) listed.push({ value: '', label: tr('settings.noModels') })
            }
            return { group, providers, models: listed }
          }
          const reviewModelOptions = buildModelOptions(draft.review.provider, draft.review.model, tr('settings.followMainModel'))
          const summaryModelOptions = buildModelOptions(draft.summary.provider, draft.summary.model, tr('settings.followDefaultModel'))
          const changeProvider = (section, nextProvider) => {
            setDraft(prev => {
              if (!prev) return prev
              const next = cloneValue(prev)
              next[section].provider = nextProvider
              if (!nextProvider) {
                next[section].model = ''
                return next
              }
              const group = modelGroups.find(candidate => candidate.id === nextProvider)
              if (group) {
                const listedModels = Array.isArray(group.models) ? group.models : []
                if (!next[section].model || !listedModels.some(model => model.id === next[section].model)) {
                  next[section].model = listedModels.length > 0 ? listedModels[0].id : ''
                }
              }
              return next
            })
            setMessage(null)
          }
          let catalogNotice = null
          if (!models || models.available === false) {
            catalogNotice = tr('settings.catalogUnavailable')
          } else if (Array.isArray(models.failures) && models.failures.length > 0) {
            catalogNotice = tr('settings.catalogFailures', { providers: models.failures.map(item => item.name || item.id).join(', ') })
          } else if (modelGroups.length === 0) {
            catalogNotice = tr('settings.noModels')
          }
          const reviewFields = [
            check('reviewEnabled', draft.review.enabled, ['review', 'enabled']),
            num('reviewEveryTurns', ['review', 'everyTurns'], draft.review.everyTurns, 1, 1000),
            check('reviewAutoWrite', draft.review.autoWrite, ['review', 'autoWrite']),
            check('reviewWriteApproval', draft.review.writeApproval, ['review', 'writeApproval']),
            catalogNotice ? h('div', {
              key: 'catalogNotice',
              style: { padding: '7px 0', fontSize: 12, lineHeight: 1.5, color: WARN, overflowWrap: 'anywhere' },
            }, catalogNotice) : null,
            field('reviewProvider', h(SettingsSelect, {
              label: labelOf('reviewProvider'),
              value: draft.review.provider,
              onChange: next => changeProvider('review', next),
              options: reviewModelOptions.providers,
            })),
            field('reviewModel', h(SettingsSelect, {
              label: labelOf('reviewModel'),
              value: draft.review.model,
              onChange: next => update(['review', 'model'], next),
              options: reviewModelOptions.models,
              disabled: !draft.review.provider || !reviewModelOptions.group,
            })),
            num('reviewMaxTranscriptChars', ['review', 'maxTranscriptChars'], draft.review.maxTranscriptChars, 100, 500000),
            num('reviewTimeoutMs', ['review', 'timeoutMs'], draft.review.timeoutMs, 1000, 3600000, 1000),
            area('reviewPrompt', ['review', 'prompt'], draft.review.prompt),
            area('reflectPrompt', ['reflect', 'prompt'], draft.reflect.prompt),
          ]
          const summaryFields = [
            check('llmSummaryEnabled', draft.summary.enabled, ['summary', 'enabled']),
            catalogNotice ? h('div', {
              key: 'catalogNotice',
              style: { padding: '7px 0', fontSize: 12, lineHeight: 1.5, color: WARN, overflowWrap: 'anywhere' },
            }, catalogNotice) : null,
            field('llmSummaryProvider', h(SettingsSelect, {
              label: labelOf('llmSummaryProvider'),
              value: draft.summary.provider,
              onChange: next => changeProvider('summary', next),
              options: summaryModelOptions.providers,
            })),
            field('llmSummaryModel', h(SettingsSelect, {
              label: labelOf('llmSummaryModel'),
              value: draft.summary.model,
              onChange: next => update(['summary', 'model'], next),
              options: summaryModelOptions.models,
              disabled: !draft.summary.provider || !summaryModelOptions.group,
            })),
            num('llmSummaryMaxChars', ['summary', 'maxChars'], draft.summary.maxChars, 20, 140),
            num('llmSummaryTimeoutMs', ['summary', 'timeoutMs'], draft.summary.timeoutMs, 1000, 120000, 1000),
          ]
          const memoryFields = [
            num('memUserCharLimit', ['userCharLimit'], draft.userCharLimit, 1, 1000000),
            num('memWorkspaceCharLimit', ['workspaceCharLimit'], draft.workspaceCharLimit, 1, 1000000),
            check('summaryEnabled', draft.memory.sessionSummary.enabled, ['memory', 'sessionSummary', 'enabled']),
            num('summaryBudget', ['memory', 'sessionSummary', 'tokenBudget'], draft.memory.sessionSummary.tokenBudget, 1, 20000),
            area('summaryPrompt', ['memory', 'sessionSummary', 'prompt'], draft.memory.sessionSummary.prompt),
            check('recallEnabled', draft.memory.recall.enabled, ['memory', 'recall', 'enabled']),
            num('recallTopK', ['memory', 'recall', 'topK'], draft.memory.recall.topK, 1, 50),
            num('recallBudget', ['memory', 'recall', 'tokenBudget'], draft.memory.recall.tokenBudget, 1, 20000),
            area('recallPrompt', ['memory', 'recall', 'prompt'], draft.memory.recall.prompt),
            check('rulesEnabled', draft.memory.rules.enabled, ['memory', 'rules', 'enabled']),
            num('rulesBudget', ['memory', 'rules', 'tokenBudget'], draft.memory.rules.tokenBudget, 1, 20000),
            area('rulesPrompt', ['memory', 'rules', 'prompt'], draft.memory.rules.prompt),
          ]
          const curatorFields = [
            check('curatorEnabled', draft.curator.enabled, ['curator', 'enabled']),
            num('curatorInterval', ['curator', 'intervalHours'], draft.curator.intervalHours, 0, 8760),
            num('curatorStale', ['curator', 'staleAfterDays'], draft.curator.staleAfterDays, 0.01, 3650),
            num('curatorArchive', ['curator', 'archiveAfterDays'], draft.curator.archiveAfterDays, 0.01, 3650),
            num('curatorBackupKeep', ['curator', 'backupKeep'], draft.curator.backupKeep, 1, 100),
            check('curatorConsolidation', draft.curator.llmConsolidation, ['curator', 'llmConsolidation']),
            area('curatorConsolidationPrompt', ['curator', 'consolidationPrompt'], draft.curator.consolidationPrompt),
          ]
          const skillFields = [
            num('skillSoftLimit', ['skillBodySoftLimit'], draft.skillBodySoftLimit, 100, 1000000),
          ]

          const headerCard = h(Card, null,
            h('div', { style: { fontSize: 15, fontWeight: 600, color: PRI } }, tr('settings.title')),
            h('div', { style: { fontSize: 13, color: SEC, lineHeight: 1.6, marginTop: 4 } }, tr('settings.description')),
            meta ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 2, marginTop: 8, fontSize: 12, color: TER } },
              h('span', null, meta.hasOverrides ? tr('settings.storedAt', { time: formatTime(meta.updatedAt) }) : tr('settings.storedConfig')),
              meta.file ? h('span', { style: { ...MONO_STYLE, overflowWrap: 'anywhere', wordBreak: 'break-word' } }, meta.file) : null
            ) : null
          )

          const actionBar = h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' } },
            h(Button, { kind: 'primary', disabled: saving || resetting || !dirty, onClick: save }, saving ? tr('settings.saving') : tr('settings.save')),
            h(Button, {
              disabled: saving || resetting || !dirty,
              onClick: () => { setDraft(cloneValue(server)); setMessage(null); setConfirmReset(false) },
            }, tr('settings.discard')),
            h(Button, {
              kind: 'danger', disabled: saving || resetting || !meta || !meta.hasOverrides,
              onClick: () => setConfirmReset(true),
            }, resetting ? tr('settings.resetting') : tr('settings.reset')),
            dirty
              ? h('span', { style: { fontSize: 12, color: WARN } }, tr('settings.unsaved'))
              : h('span', { style: { fontSize: 12, color: TER } }, tr('settings.upToDate'))
          )

          const confirmBar = confirmReset ? h(Banner, { tone: 'warn' },
            h('div', { style: { flex: 1, minWidth: 0 } },
              h('div', null, tr('settings.resetConfirm')),
              h('div', { style: { display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' } },
                h(Button, { kind: 'danger', disabled: saving || resetting, onClick: reset }, tr('settings.confirmReset')),
                h(Button, { disabled: saving || resetting, onClick: () => setConfirmReset(false) }, tr('common.cancel'))
              )
            )
          ) : null

          const messageView = message ? h(Banner, { tone: message.tone }, message.text) : null

          return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
            headerCard,
            meta && meta.warning ? h(Banner, { tone: 'warn' }, tr('settings.warning')) : null,
            actionBar,
            confirmBar,
            messageView,
            section('review', reviewFields),
            section('summary', summaryFields),
            section('memory', memoryFields),
            section('curator', curatorFields),
            section('skills', skillFields)
          )
        }

        function StatusChip({ label, value, tone }) {
          const color = TONE_COLOR[tone] || TONE_COLOR.neutral
          return h('span', {
            style: {
              display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 10px', borderRadius: 999,
              background: LAYER2, border: `1px solid ${BORDER}`, fontSize: 12, lineHeight: 1.6, color: SEC, whiteSpace: 'nowrap',
            },
          },
            h('span', { style: { width: 6, height: 6, borderRadius: '50%', background: color, flexShrink: 0 } }),
            h('span', null, label),
            h('span', { style: { color: PRI, fontWeight: 500 } }, String(value))
          )
        }

        function LearningLoopPage() {
          const [workspaceId, setWorkspaceId] = useState(rememberedWorkspaceId)
          const [snapshot, setSnapshot] = useState(null)
          const [loading, setLoading] = useState(true)
          const [refreshing, setRefreshing] = useState(false)
          const [error, setError] = useState('')
          const [tab, setTab] = useState('pending')
          const seqRef = useRef(0)
          const mountedRef = useRef(true)

          useEffect(() => () => { mountedRef.current = false }, [])

          const load = useCallback(async (requestedId, options) => {
            const silent = !!(options && options.silent)
            const seq = ++seqRef.current
            if (!silent) setRefreshing(true)
            try {
              const suffix = requestedId ? `snapshot?workspaceId=${encodeURIComponent(requestedId)}` : 'snapshot'
              const data = await requestJson(suffix)
              if (!mountedRef.current || seq !== seqRef.current) return null
              const snap = data.snapshot
              setSnapshot(snap)
              setError('')
              const list = Array.isArray(snap.workspaces) ? snap.workspaces : []
              const match = list.find(item => item.path === snap.cwd) || list.find(item => item.id === requestedId) || list[0]
              if (match) {
                rememberedWorkspaceId = match.id
                setWorkspaceId(prev => (prev === match.id ? prev : match.id))
              }
              return snap
            } catch (err) {
              if (!mountedRef.current || seq !== seqRef.current) return null
              setError(err && err.message ? err.message : String(err))
              return null
            } finally {
              if (mountedRef.current && seq === seqRef.current) {
                setLoading(false)
                setRefreshing(false)
              }
            }
          }, [])

          useEffect(() => { load(rememberedWorkspaceId) }, [load])
          useEffect(() => {
            const timer = setInterval(() => {
              if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
              load(rememberedWorkspaceId, { silent: true })
            }, 15000)
            return () => clearInterval(timer)
          }, [load])

          const changeWorkspace = (nextId) => {
            rememberedWorkspaceId = nextId
            setWorkspaceId(nextId)
            load(nextId)
          }

          const workspaces = snapshot && Array.isArray(snapshot.workspaces) ? snapshot.workspaces : []
          const selected = workspaces.find(item => item.id === workspaceId) || workspaces.find(item => snapshot && item.path === snapshot.cwd) || null
          const pendingItems = snapshot && Array.isArray(snapshot.pending) ? snapshot.pending : []
          const reviewItems = snapshot && Array.isArray(snapshot.reviews) ? snapshot.reviews : []
          const skillItems = snapshot && Array.isArray(snapshot.skills) ? snapshot.skills : []
          const auditItems = snapshot && Array.isArray(snapshot.audit) ? snapshot.audit : []

          const chips = []
          if (snapshot && snapshot.settings) {
            const settings = snapshot.settings
            chips.push({ key: 'background', label: tr('status.background'), value: settings.review.autoWrite ? tr('status.on') : tr('status.off'), tone: settings.review.autoWrite ? (settings.review.writeApproval ? 'success' : 'warn') : 'neutral' })
            chips.push({ key: 'approval', label: tr('status.approval'), value: settings.review.writeApproval ? tr('status.approvalRequired') : tr('status.approvalOff'), tone: settings.review.writeApproval ? 'success' : 'neutral' })
            chips.push({ key: 'review', label: tr('status.review'), value: settings.review.enabled ? tr('status.everyTurns', { count: settings.review.everyTurns }) : tr('status.off'), tone: settings.review.enabled ? 'brand' : 'neutral' })
          }
          if (snapshot) {
            chips.push({ key: 'curator', label: tr('status.curator'), value: snapshot.curator.paused ? tr('status.paused') : tr('status.active'), tone: snapshot.curator.paused ? 'warn' : 'success' })
            chips.push({ key: 'pending', label: tr('status.pending'), value: String(pendingItems.length), tone: pendingItems.length > 0 ? 'warn' : 'neutral' })
            chips.push({ key: 'memory', label: tr('status.memoryActive'), value: String((snapshot.memory && snapshot.memory.totalActive) || 0), tone: 'neutral' })
          }

          const header = h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' } },
            h('div', { style: { minWidth: 0, flex: '1 1 280px' } },
              h('h1', { style: { margin: 0, fontSize: 24, fontWeight: 600, lineHeight: 1.3, color: PRI } }, tr('title')),
              h('p', { style: { margin: '6px 0 0', fontSize: 13, color: SEC, lineHeight: 1.5 } }, tr('subtitle'))
            ),
            h('div', { style: { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', maxWidth: '100%' } },
              h('label', { style: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: SEC, minWidth: 0 } },
                h('span', null, tr('workspace')),
                workspaces.length > 0
                  ? h('select', {
                    value: workspaceId, onChange: (event) => changeWorkspace(event.target.value), 'aria-label': tr('workspace'),
                    style: { ...SELECT_STYLE, maxWidth: 'min(340px, 55vw)' },
                  }, workspaces.map(item => h('option', { key: item.id, value: item.id }, `${item.title} — ${item.path}`)))
                  : h('span', { style: { color: TER } }, snapshot ? tr('noWorkspace') : '—')
              ),
              h(Button, { onClick: () => load(workspaceId || rememberedWorkspaceId), disabled: refreshing || loading }, refreshing ? tr('refreshing') : tr('refresh'))
            )
          )

          const chipRow = chips.length > 0
            ? h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 14 } },
              chips.map(chip => h(StatusChip, { key: chip.key, label: chip.label, value: chip.value, tone: chip.tone }))
            )
            : null

          const curatorLine = snapshot
            ? h('div', { style: { fontSize: 12, color: TER, marginTop: 8 } },
              tr('status.lastRun', { time: snapshot.curator.lastRunAt ? formatTime(snapshot.curator.lastRunAt) : tr('status.never') })
            )
            : null

          const tabs = [
            { id: 'pending', label: tr('tabs.pending'), count: pendingItems.length },
            { id: 'reviews', label: tr('tabs.reviews'), count: reviewItems.length },
            { id: 'memory', label: tr('tabs.memory') },
            { id: 'skills', label: tr('tabs.skills'), count: skillItems.length },
            { id: 'audit', label: tr('tabs.audit') },
            { id: 'settings', label: tr('tabs.settings') },
          ]
          const tabBar = snapshot
            ? h('div', { role: 'tablist', 'aria-label': tr('title'), style: { display: 'flex', flexWrap: 'wrap', gap: 2, marginTop: 18, borderBottom: `1px solid ${BORDER}` } },
              tabs.map(item => {
                const active = tab === item.id
                return h('button', {
                  key: item.id, type: 'button', role: 'tab', 'aria-selected': active,
                  onClick: () => setTab(item.id),
                  style: {
                    appearance: 'none', background: 'transparent', border: 'none', padding: '8px 12px 9px',
                    borderBottom: `2px solid ${active ? BRAND : 'transparent'}`, marginBottom: -1,
                    color: active ? PRI : SEC, font: 'inherit', fontSize: 13, fontWeight: active ? 600 : 400,
                    cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6,
                  },
                },
                  h('span', null, item.label),
                  typeof item.count === 'number' && item.count > 0 ? h('span', {
                    style: { fontSize: 11, padding: '0 6px', borderRadius: 999, background: LAYER2, color: SEC, lineHeight: '18px', border: `1px solid ${BORDER}` },
                  }, String(item.count)) : null
                )
              })
            )
            : null

          let content = null
          if (snapshot) {
            if (tab === 'pending') {
              content = h(PendingTab, { items: pendingItems, onRefresh: () => load(rememberedWorkspaceId, { silent: true }) })
            } else if (tab === 'reviews') {
              content = h(ReviewsTab, { reviews: reviewItems })
            } else if (tab === 'memory') {
              content = h(MemoryTab, { key: workspaceId || 'none', workspaceId, status: snapshot.memory })
            } else if (tab === 'skills') {
              content = h(SkillsTab, { skills: skillItems })
            } else if (tab === 'settings') {
              content = h(SettingsTab, { onChanged: () => load(rememberedWorkspaceId, { silent: true }) })
            } else {
              content = h(AuditTab, { entries: auditItems })
            }
          }

          let body
          if (loading && !snapshot) {
            body = h(Card, null, h('div', { style: { fontSize: 13, color: SEC, padding: 12, textAlign: 'center' } }, tr('loading')))
          } else if (!snapshot) {
            body = h(Card, null,
              h('div', { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, padding: '18px 8px' } },
                h('div', { style: { fontSize: 14, fontWeight: 600, color: PRI } }, tr('loadFailed')),
                error ? h('div', { style: { fontSize: 13, color: ERR, whiteSpace: 'pre-wrap', textAlign: 'center' } }, error) : null,
                h(Button, { onClick: () => load(workspaceId || rememberedWorkspaceId) }, tr('retry'))
              )
            )
          } else {
            body = h(React.Fragment, null,
              error ? h('div', { style: { marginTop: 12 } }, h(Banner, { tone: 'error' }, error)) : null,
              h('div', { role: 'tabpanel', style: { marginTop: 16 } }, content)
            )
          }

          return h('div', { style: ROOT_STYLE },
            h('div', { style: CONTAINER_STYLE },
              header,
              chipRow,
              curatorLine,
              tabBar,
              body
            )
          )
        }

        function PanelIcon() {
          return h('svg', {
            viewBox: '0 0 24 24', width: 20, height: 20, fill: 'none', stroke: 'currentColor',
            strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
            style: { display: 'block' },
          },
            h('path', { d: 'M20 11a8 8 0 0 0-14.3-4.9L4 8' }),
            h('path', { d: 'M4 4v4h4' }),
            h('path', { d: 'M4 13a8 8 0 0 0 14.3 4.9L20 16' }),
            h('path', { d: 'M20 20v-4h-4' }),
            h('circle', { cx: 12, cy: 12, r: 2.2 })
          )
        }

        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID, locale: NS }, LearningLoopPage))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 12, label: () => tr('nav'), locale: NS }, PanelIcon))
      },
    }
  },
})
