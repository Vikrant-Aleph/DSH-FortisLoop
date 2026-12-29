/**
 * DSH-FortisLoop in-reply status history.
 *
 * A browser plugin loaded by the DSH client module loader. It registers one
 * Conversation Definition per possible passive verification attempt and a
 * keyed Chat view for each slot. A slot materializes at its attempt's stop
 * boundary so native main-Agent repair steps can remain between verification
 * rows. While open, the views poll the turn's small status history; a failed
 * attempt's row updates in place to its failure prompt, and the last attempt's
 * outcome is rendered by the turnTail entry rather than as an extra final row.
 * A separate keyed Definition renders FortisLoop-hosted active verifications
 * (the no-argument verify_task tool, direct or nested in a PTC program) inline
 * at their tool call, keyed by callId so the passive slots and turnTail never
 * consume those entries. Direct calls anchor at tool/call; PTC subcalls use
 * their subCallId and anchor after the enclosing run_code call in dispatch
 * order. The rows are muted, without an icon or any live-region semantics of
 * their own.
 */

window.__ModuleLoader__.load({
  id: 'dsh-fortisloop',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const {
      IconAgentsOutlineRegular,
      IconApiOutlineRegular,
      IconBrowseOutlineRegular,
      IconChevronDownOutlineRegular,
      IconChevronUpOutlineRegular,
      IconEditOutlineRegular,
      IconGlobeOutlineRegular,
      IconSearchOutlineRegular,
      IconSparkleRegular,
      IconThinkOutlineRegular,
    } = require('@deepseek-ai/dsh-client-ui-primitives/client')
    const NS = 'fortisloop'
    const NODE_KIND_PREFIX = 'fortisloop-status'
    const ACTION_NODE_KIND = 'fortisloop-action-status'
    const VERIFY_TOOL_NAME = 'verify_task'
    const ACTION_TRIGGER = 'action'
    const MAX_REVIEW_SLOTS = 8
    const REVIEW_SLOT_KINDS = Array.from(
      { length: MAX_REVIEW_SLOTS },
      (_, index) => `${NODE_KIND_PREFIX}-${index + 1}`,
    )
    const STATUS_PATH = 'api/fortisloop.status'
    const POLL_MS = 800
    const SETTINGS_SECTION_ID = 'fortisloop'
    const SETTINGS_NAMESPACE = 'fortisloop'
    const SETTINGS_ENABLED_FIELD = 'enabled'
    // Host Config fields. Leaving either absent in the user layer follows the
    // current session; presence is the override, including reasoning "off".
    const SETTINGS_MODEL_FIELD = 'acceptanceModel'
    const SETTINGS_REASONING_FIELD = 'acceptanceReasoningEffort'
    const ACTIVITY_KINDS = new Set([
      'thinking',
      'read',
      'search',
      'edit',
      'write',
      'commands',
      'webSearch',
      'webFetch',
      'subagents',
      'tools',
    ])
    /**
     * Native DSH product icons, matching ChatGroupSeat's process-activity map.
     * Keep every activity kind on the host primitive set; no local SVG artwork.
     */
    const ACTIVITY_ICONS = {
      thinking: IconThinkOutlineRegular,
      read: IconBrowseOutlineRegular,
      search: IconSearchOutlineRegular,
      edit: IconEditOutlineRegular,
      write: IconEditOutlineRegular,
      commands: IconApiOutlineRegular,
      webSearch: IconGlobeOutlineRegular,
      webFetch: IconBrowseOutlineRegular,
      subagents: IconAgentsOutlineRegular,
      tools: IconSparkleRegular,
    }

    const DICTIONARIES = {
      en: {
        reviewing: 'Reviewing evidence…',
        revised: 'Check failed · repair requested',
        'passed.verified': 'Check passed · latest tests passed',
        'passed.not-required': 'Check passed · evidence supports completion',
        passed: 'Check passed',
        'not-passed': 'Not passed · intervention stopped',
        blocked: 'Blocked · needs your input or permission',
        incomplete: 'Incomplete · gaps remain',
        unverified: 'Unverified · evidence is insufficient',
        'needs-clarification': 'Needs clarification · waiting for your answer',
        error: 'Independent verification did not complete',
        'activity.thinking': 'Thinking',
        'activity.commands': 'Run command',
        'activity.read': 'Read',
        'activity.search': 'Search code',
        'activity.edit': 'Edit file',
        'activity.write': 'Write file',
        'activity.webSearch': 'Search web',
        'activity.webFetch': 'Fetch web',
        'activity.subagents': 'Coordinate subagents',
        'activity.tools': 'Call tool',
        'activity.input': 'Input',
        'activity.output': 'Output',
        'settings.nav': 'FortisLoop',
        'settings.title': 'FortisLoop',
        'settings.intro':
          'Manage acceptance checks and choose their model and reasoning effort. Unset fields follow the current session unless the deployment provides a value.',
        'settings.enabled.label': 'Acceptance checks',
        'settings.enabled.hint':
          'When off, automatic and requested acceptance checks are disabled. Your model and reasoning settings are kept. After saving, changes apply to the next check in existing sessions.',
        'settings.model.label': 'Acceptance model',
        'settings.model.hint':
          "Leave unset to use the current session's model. Changing the model sends the task content and evidence required for acceptance to the selected provider.",
        'settings.model.hintInherited':
          'Leave unset to inherit the deployment value. Changing the model sends the task content and evidence required for acceptance to the selected provider.',
        'settings.model.follow': 'Follow current session',
        'settings.model.unavailable': 'Saved but currently unavailable',
        'settings.reasoning.label': 'Reasoning effort',
        'settings.reasoning.hint':
          "Leave unset to follow the current session's reasoning effort; an overridden model that cannot use it falls back to that model's default. While the model follows the session, options come from all configured models.",
        'settings.reasoning.hintInherited':
          "Leave unset to inherit the deployment value; an overridden model that cannot use it falls back to that model's default. While the model follows the session, options come from all configured models.",
        'settings.reasoning.follow': 'Follow current session',
        'settings.reasoning.off': 'Off · reasoning disabled',
        'settings.reasoning.unavailable': 'currently unavailable',
        'settings.reasoning.unsupported': 'not supported by the selected model',
        'settings.reasoning.none': 'No reasoning levels are advertised.',
        'settings.override': 'Overridden',
        'settings.clear': 'Clear',
        'settings.clearAll': 'Clear both',
        'settings.save': 'Save',
        'settings.saving': 'Saving…',
        'settings.saved': 'Saved.',
        'settings.saveFailed': 'The deployment did not accept these values. Your draft was kept.',
        'settings.discard': 'Discard changes',
        'settings.conflict': 'Settings changed elsewhere. Discard your draft and try again.',
        'settings.loading': 'Loading settings…',
        'settings.unavailable': 'FortisLoop settings are not available right now.',
        'settings.readOnly': 'This deployment stores settings read-only.',
        'settings.catalog.loading': 'Loading models…',
        'settings.catalog.error': 'Models could not be loaded',
        'settings.catalog.partial': 'Some providers could not be loaded; their models are not shown.',
        'settings.catalog.retry': 'Retry',
        'settings.catalog.empty': 'No model provider currently advertises a model.',
        'settings.invalid.reasoning': 'The selected reasoning effort is not supported by the selected model.',
      },
      zh: {
        reviewing: '正在验收…',
        revised: '验收未通过 · 已请求修复',
        'passed.verified': '验收通过 · 最新测试通过',
        'passed.not-required': '验收通过 · 证据充分',
        passed: '验收通过',
        'not-passed': '未通过 · 已停止干预',
        blocked: '受阻 · 需要你提供条件或权限',
        incomplete: '仍有遗漏 · 需要修复',
        unverified: '未验证 · 证据不足',
        'needs-clarification': '需要澄清 · 等待你的回答',
        error: '独立验收未完成',
        'activity.thinking': '思考',
        'activity.commands': '运行命令',
        'activity.read': '读取',
        'activity.search': '搜索代码',
        'activity.edit': '编辑文件',
        'activity.write': '写入文件',
        'activity.webSearch': '搜索网页',
        'activity.webFetch': '访问网页',
        'activity.subagents': '协调子智能体',
        'activity.tools': '调用工具',
        'activity.input': '输入',
        'activity.output': '输出',
        'settings.nav': 'FortisLoop',
        'settings.title': 'FortisLoop',
        'settings.intro':
          '管理独立验收，并选择验收使用的模型和推理强度。未设置的项目跟随当前会话；若部署配置提供了值，则沿用部署配置。',
        'settings.enabled.label': '独立验收',
        'settings.enabled.hint':
          '关闭后，自动验收和主动验收均不可用，模型和推理设置会保留。保存后，更改会在现有会话的下一次验收时生效。',
        'settings.model.label': '验收模型',
        'settings.model.hint':
          '不设置时使用当前会话的模型。更换模型后，验收所需的任务内容与证据将发送给所选提供方。',
        'settings.model.hintInherited':
          '不设置时沿用部署配置。更换模型后，验收所需的任务内容与证据将发送给所选提供方。',
        'settings.model.follow': '跟随当前会话',
        'settings.model.unavailable': '已保存但当前不可用',
        'settings.reasoning.label': '推理强度',
        'settings.reasoning.hint':
          '不设置时跟随当前会话的推理强度；若所选模型不支持该强度，则使用该模型的默认强度。模型跟随会话时，选项来自所有已配置的模型。',
        'settings.reasoning.hintInherited':
          '不设置时沿用部署配置；若所选模型不支持该强度，则使用该模型的默认强度。模型跟随会话时，选项来自所有已配置的模型。',
        'settings.reasoning.follow': '跟随当前会话',
        'settings.reasoning.off': '关闭 · 不进行推理',
        'settings.reasoning.unavailable': '当前不可用',
        'settings.reasoning.unsupported': '所选模型不支持',
        'settings.reasoning.none': '当前没有可选的推理强度。',
        'settings.override': '已覆盖',
        'settings.clear': '清除',
        'settings.clearAll': '全部清除',
        'settings.save': '保存',
        'settings.saving': '正在保存…',
        'settings.saved': '已保存。',
        'settings.saveFailed': '部署未接受这些值，草稿已保留。',
        'settings.discard': '放弃更改',
        'settings.conflict': '设置已在其他位置更新。请放弃草稿后重试。',
        'settings.loading': '正在加载设置…',
        'settings.unavailable': 'FortisLoop 设置当前不可用。',
        'settings.readOnly': '此部署的设置是只读的。',
        'settings.catalog.loading': '正在加载模型…',
        'settings.catalog.error': '无法加载模型',
        'settings.catalog.partial': '部分提供方未能加载，其模型未显示。',
        'settings.catalog.retry': '重试',
        'settings.catalog.empty': '当前没有模型提供方提供可用模型。',
        'settings.invalid.reasoning': '所选模型不支持所选的推理强度。',
      },
    }

    const ROWS_STYLE = {
      display: 'flex',
      flexDirection: 'column',
      gap: '4px',
      minWidth: 0,
      maxWidth: '100%',
    }
    const ROW_STYLE = {
      color: 'var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))',
      font: 'inherit',
      fontSize: 'var(--dsh-content-font-size, 14px)',
      lineHeight: 'calc(24px + var(--dsh-content-font-delta, 0px))',
      minWidth: 0,
      maxWidth: '100%',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
      textAlign: 'left',
    }
    const GROUP_STYLE = {
      display: 'flex',
      flexDirection: 'column',
      gap: '4px',
      minWidth: 0,
      maxWidth: '100%',
    }
    const HEADER_STYLE = {
      ...ROW_STYLE,
      display: 'flex',
      alignItems: 'center',
      gap: '6px',
      padding: 0,
      border: 0,
      background: 'none',
      cursor: 'pointer',
    }
    const CHEVRON_BOX_STYLE = {
      flex: 'none',
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      width: 'calc(16px + var(--dsh-content-font-delta, 0px))',
      height: 'calc(16px + var(--dsh-content-font-delta, 0px))',
      color: 'inherit',
    }
    const LABEL_STYLE = {
      minWidth: 0,
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      whiteSpace: 'nowrap',
    }
    const CHILDREN_STYLE = {
      display: 'flex',
      flexDirection: 'column',
      gap: '4px',
      minWidth: 0,
      maxWidth: '100%',
    }
    const ACTIVITY_CSS = `
      .fl-act-root { display: flex; flex-direction: column; min-width: 0; max-width: 100%; }
      .fl-act-row { position: relative; display: flex; align-items: center; flex: 1 1 auto; width: 100%; box-sizing: border-box; height: calc(24px + var(--dsh-content-font-delta, 0px)); min-width: 0; margin: 0; padding: 0; border: 0; overflow: hidden; background: none; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); font: inherit; font-size: var(--dsh-content-font-size-secondary, 13px); line-height: calc(24px + var(--dsh-content-font-delta, 0px)); text-align: left; transition: color 100ms ease; }
      button.fl-act-row { cursor: pointer; }
      .fl-act-row:hover { color: var(--dsw-alias-label-secondary); }
      .fl-act-leading { position: relative; flex: none; display: inline-flex; align-items: center; justify-content: center; width: calc(16px + var(--dsh-content-font-delta, 0px)); height: calc(16px + var(--dsh-content-font-delta, 0px)); margin-right: 6px; color: inherit; }
      .fl-act-leading svg { display: block; width: calc(14px + var(--dsh-content-font-delta, 0px)); height: calc(14px + var(--dsh-content-font-delta, 0px)); }
      .fl-act-icon, .fl-act-chevron { position: absolute; inset: 0; display: inline-flex; align-items: center; justify-content: center; transition: opacity 100ms ease; }
      .fl-act-icon { opacity: 1; }
      .fl-act-chevron { opacity: 0; }
      button.fl-act-row:hover .fl-act-icon, .fl-act-row[aria-expanded="true"] .fl-act-icon { opacity: 0; }
      button.fl-act-row:hover .fl-act-chevron, .fl-act-row[aria-expanded="true"] .fl-act-chevron { opacity: 1; }
      .fl-act-title { flex: none; font-size: inherit; font-weight: 400; line-height: inherit; color: inherit; }
      .fl-act-sep { flex: none; width: 2px; height: 2px; margin: 0 8px; border-radius: 1px; background: var(--dsw-alias-label-caption, var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))); }
      .fl-act-summary { flex: 1 1 auto; min-width: 0; overflow: hidden; font-size: inherit; line-height: inherit; text-overflow: ellipsis; white-space: nowrap; }
      .fl-act-row[data-act-state="error"] .fl-act-summary { color: var(--dsw-alias-state-error-primary); }
      .fl-act-body { min-width: 0; max-width: 100%; padding: 4px 0; }
      .fl-act-body-think { padding-left: calc(22px + var(--dsh-content-font-delta, 0px)); }
      .fl-think-body { box-sizing: border-box; max-height: 360px; margin: 4px 0 4px 4px; padding: 10px 14px; overflow-y: auto; border: 0.5px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-lg, 8px); background: var(--dsw-alias-markdown-code-block, var(--dsw-alias-bg-layer-1)); color: var(--dsw-alias-label-secondary); font: inherit; font-size: var(--dsh-content-font-size-secondary, 13px); line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; }
      .fl-io-card { display: flex; flex-direction: column; box-sizing: border-box; margin: 4px 0 4px 4px; overflow: hidden; border: 0.5px solid var(--dsw-alias-border-l1); border-radius: var(--dsw-radius-lg, 8px); background: var(--dsw-alias-markdown-code-block, var(--dsw-alias-bg-layer-1)); color: var(--dsw-alias-label-secondary); font-family: var(--ds-font-family-code, ui-monospace, SFMono-Regular, Consolas, monospace); font-size: 12px; line-height: 18px; }
      .fl-io-section { display: grid; grid-template-columns: max-content minmax(0, 1fr); column-gap: 14px; align-items: baseline; max-height: 150px; padding: 10px 14px; overflow-y: auto; }
      .fl-io-label { position: sticky; top: 0; color: var(--dsw-alias-label-caption, var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))); white-space: nowrap; }
      .fl-io-text { min-width: 0; color: inherit; white-space: pre-wrap; overflow-wrap: anywhere; }
      .fl-io-divider { flex: none; height: 0.5px; background: var(--dsw-alias-border-l2); }
      @media (prefers-reduced-motion: reduce) { .fl-act-row, .fl-act-icon, .fl-act-chevron { transition: none; } }
    `

    function activityIcon(kind) {
      const Icon = ACTIVITY_ICONS[kind] ?? IconSparkleRegular
      return h(Icon, { size: 14 })
    }

    function chevronIcon(open) {
      return h(open ? IconChevronUpOutlineRegular : IconChevronDownOutlineRegular, { size: 14 })
    }

    function ioSection(labelKey, value, t) {
      const label = typeof t === 'function' ? t(labelKey) : labelKey
      return h(
        'div',
        { key: labelKey, className: 'fl-io-section' },
        h('span', { key: 'label', className: 'fl-io-label' }, label),
        h('span', { key: 'text', className: 'fl-io-text' }, value),
      )
    }

    function renderActivity(activity, key, detailOpen, t, onToggle) {
      const labelKey = `activity.${activity.kind}`
      const action = typeof t === 'function' ? t(labelKey) : labelKey
      const thinking = activity.kind === 'thinking'
      const detail =
        thinking && typeof activity.detail === 'string' && activity.detail.length > 0 ? activity.detail : ''
      const input =
        !thinking && typeof activity.input === 'string' && activity.input.length > 0 ? activity.input : ''
      const output =
        !thinking && typeof activity.output === 'string' && activity.output.length > 0 ? activity.output : ''
      const expandable = thinking ? detail.length > 0 : input.length > 0 || output.length > 0
      const state = activity.state === 'error' ? 'error' : activity.state === 'ok' ? 'ok' : undefined
      const leading = [h('span', { key: 'icon', className: 'fl-act-icon' }, activityIcon(activity.kind))]
      if (expandable) {
        leading.push(h('span', { key: 'chevron', className: 'fl-act-chevron' }, chevronIcon(detailOpen)))
      }
      const header = [
        h('span', { key: 'leading', className: 'fl-act-leading', 'aria-hidden': true }, ...leading),
        h('span', { key: 'title', className: 'fl-act-title' }, action),
        h('span', { key: 'sep', className: 'fl-act-sep', 'aria-hidden': true }),
        h('span', { key: 'summary', className: 'fl-act-summary' }, activity.text),
      ]
      const rowProps = {
        className: 'fl-act-row',
        ...(state === undefined ? {} : { 'data-act-state': state }),
      }
      const headerNode = expandable
        ? h(
            'button',
            {
              key: 'header',
              ...rowProps,
              type: 'button',
              'aria-expanded': detailOpen,
              title: `${action} · ${activity.text}`,
              onClick: onToggle,
            },
            ...header,
          )
        : h('div', { key: 'header', ...rowProps }, ...header)
      let expandedBody = null
      if (expandable && detailOpen) {
        if (thinking) {
          expandedBody = h(
            'div',
            { key: 'body', className: 'fl-act-body fl-act-body-think' },
            h('div', { className: 'fl-think-body', 'data-fortisloop-activity-detail': 'thinking' }, detail),
          )
        } else {
          const parts = []
          if (input.length > 0) parts.push(ioSection('activity.input', input, t))
          if (input.length > 0 && output.length > 0) {
            parts.push(h('div', { key: 'divider', className: 'fl-io-divider', 'aria-hidden': true }))
          }
          if (output.length > 0) parts.push(ioSection('activity.output', output, t))
          expandedBody = h(
            'div',
            { key: 'body', className: 'fl-act-body fl-act-body-io' },
            h('div', { className: 'fl-io-card', 'data-fortisloop-activity-detail': 'io' }, ...parts),
          )
        }
      }
      return h(
        'div',
        {
          key,
          className: 'fl-act-root',
          'data-fortisloop-activity': activity.kind,
          ...(state === undefined ? {} : { 'data-act-state': state }),
        },
        headerNode,
        expandedBody,
      )
    }

    function statusKey(status) {
      if (status === null || typeof status !== 'object') return null
      if (status.state === 'passed') {
        if (status.tests === 'verified') return 'passed.verified'
        if (status.tests === 'not-required') return 'passed.not-required'
        return 'passed'
      }
      if (status.state === 'reviewing' || status.state === 'revised') return status.state
      if (
        status.state === 'not-passed' ||
        status.state === 'blocked' ||
        status.state === 'unverified' ||
        status.state === 'incomplete' ||
        status.state === 'needs-clarification' ||
        status.state === 'error'
      ) {
        return status.state
      }
      return null
    }

    function statusText(status, t) {
      const key = statusKey(status)
      if (key === null) return null
      const label = typeof t === 'function' ? t(key) : key
      const detail =
        typeof status.detail === 'string' && status.detail.length > 0 ? ` · ${status.detail}` : ''
      return `FortisLoop · ${label}${detail}`
    }

    function statusUrl(sessionId, turn) {
      return `${STATUS_PATH}?sessionId=${encodeURIComponent(sessionId)}&turn=${turn}`
    }

    function turnNumberOf(turn) {
      if (typeof turn === 'number' && Number.isFinite(turn)) return turn
      if (
        turn !== null &&
        typeof turn === 'object' &&
        typeof turn.turn === 'number' &&
        Number.isFinite(turn.turn)
      ) {
        return turn.turn
      }
      return undefined
    }

    async function readHistory(sessionId, turn, signal) {
      const response = await fetch(statusUrl(sessionId, turn), {
        headers: { accept: 'application/json' },
        signal,
      })
      if (!response.ok) return { status: null, history: [] }
      const body = await response.json()
      if (body === null || typeof body !== 'object') return { status: null, history: [] }
      const status =
        body.status !== null && typeof body.status === 'object' && body.status.turn === turn
          ? body.status
          : null
      if (Array.isArray(body.history)) {
        return {
          status,
          history: body.history.filter(
            (entry) => entry !== null && typeof entry === 'object' && entry.turn === turn,
          ),
        }
      }
      // Compatibility with a Host that predates histories: show its latest status
      // only when it belongs to this turn.
      return { status, history: status === null ? [] : [status] }
    }

    function sameSnapshot(left, right) {
      return JSON.stringify(left) === JSON.stringify(right)
    }

    function turnCoordinate(event) {
      if (event === null || typeof event !== 'object') return null
      const type = event.type
      if (
        type !== 'assistant/message' &&
        type !== 'assistant/attempt' &&
        type !== 'step/start' &&
        type !== 'step/end' &&
        type !== 'tool/call' &&
        type !== 'tool/result' &&
        type !== 'llm/retry' &&
        type !== 'llm/retry-started' &&
        type !== 'turn/end'
      ) {
        return null
      }
      const data = event.data
      const turn = data !== null && typeof data === 'object' ? data.turn : undefined
      return typeof turn === 'number' && Number.isSafeInteger(turn) ? turn : null
    }

    function isStopAssistantMessage(event) {
      if (event === null || typeof event !== 'object' || event.type !== 'assistant/message') return false
      const data = event.data
      if (data === null || typeof data !== 'object') return false
      const message = data.message
      const content =
        message !== null && typeof message === 'object' && Array.isArray(message.content)
          ? message.content
          : []
      if (content.length === 0) return false
      return !content.some(
        (block) =>
          block !== null &&
          typeof block === 'object' &&
          (block.type === 'tool-call' || block.type === 'tool_call'),
      )
    }

    const TERMINAL_STATES = new Set([
      'passed',
      'not-passed',
      'blocked',
      'unverified',
      'incomplete',
      'needs-clarification',
      'error',
    ])

    // FortisLoop-hosted action reviews only ever end in one of these states;
    // `not-passed` and `remediating` belong to passive completion attempts.
    const ACTION_TERMINAL_STATES = new Set([
      'passed',
      'incomplete',
      'unverified',
      'needs-clarification',
      'blocked',
      'error',
    ])

    function isActionEntry(entry, callId) {
      return (
        entry !== null &&
        typeof entry === 'object' &&
        entry.trigger === ACTION_TRIGGER &&
        entry.callId === callId
      )
    }

    function actionResultCallId(event) {
      if (event === null || typeof event !== 'object' || event.type !== 'tool/result') return undefined
      const data = event.data
      const message = data !== null && typeof data === 'object' ? data.message : undefined
      const callId = message !== null && typeof message === 'object' ? message.toolCallId : undefined
      return typeof callId === 'string' && callId.length > 0 ? callId : undefined
    }

    /**
     * Recent model-direct tool calls, keyed by callId, so a PTC subcall can
     * place its status row at its enclosing run_code call. A bounded index is
     * sufficient: dispatches start while the root call is still in flight and
     * the longest loaded windows do not replay thousands of calls between them.
     */
    const VERIFY_TOOL_CALLS = new Map()
    const MAX_REMEMBERED_TOOL_CALLS = 2048

    function rememberToolCall(event, data) {
      if (event.type !== 'tool/call' || typeof data.callId !== 'string' || data.callId.length === 0) return
      const turn = turnCoordinate(event)
      if (turn === null) return
      if (VERIFY_TOOL_CALLS.size >= MAX_REMEMBERED_TOOL_CALLS) {
        const oldest = VERIFY_TOOL_CALLS.keys().next()
        if (!oldest.done) VERIFY_TOOL_CALLS.delete(oldest.value)
      }
      VERIFY_TOOL_CALLS.set(data.callId, { seq: event.seq, turn })
    }

    /** Root call ids are stable ids in PTC events; prefer the direct parent. */
    function parentCallOf(data) {
      for (const key of ['parentCallId', 'rootCallId']) {
        const value = data[key]
        if (typeof value === 'string' && value.length > 0) return value
      }
      return undefined
    }

    /** New PTC subcall ids end in `:ptc:<n>`, numbered in submission order. */
    function ptcDispatchOrder(subCallId) {
      const match = /:ptc:(\d+)$/.exec(subCallId)
      if (match === null) return 0
      const parsed = Number(match[1])
      return Number.isSafeInteger(parsed) && parsed > 0 ? Math.min(parsed, 1000) : 0
    }

    /**
     * Anchor a PTC subcall after its enclosing run_code tool row, preserving
     * dispatch order inside that root. If the root call is outside the loaded
     * window, fall back to the dispatch-start position, which is still in time
     * order. Either way the context identity remains the subCallId.
     */
    function ptcAnchor(event, data) {
      const parentId = parentCallOf(data)
      const parent = parentId === undefined ? undefined : VERIFY_TOOL_CALLS.get(parentId)
      if (parent === undefined) return { anchorSeq: event.seq + 0.06 }
      const subCallId = typeof data.subCallId === 'string' ? data.subCallId : ''
      return {
        anchorSeq: parent.seq + 0.06 + ptcDispatchOrder(subCallId) * 0.0001,
        turn: parent.turn,
      }
    }

    /** Turn coordinate from an engine-owned Location, when the event itself has none. */
    function locationTurn(location) {
      if (location === null || typeof location !== 'object') return undefined
      if (location.kind !== 'step' && location.kind !== 'turn') return undefined
      const turn = location.turn
      return turn !== null &&
        typeof turn === 'object' &&
        typeof turn.turn === 'number' &&
        Number.isFinite(turn.turn)
        ? turn.turn
        : undefined
    }

    /**
     * Passive slots and turnTail only see completion attempts. Action review
     * entries share the chronological history and may interleave with passive
     * attempts, but they never consume a slot or become the turnTail outcome.
     * Histories from before the trigger field existed remain completion-only.
     */
    function completionHistory(history) {
      if (!Array.isArray(history)) return []
      return history.filter(
        (entry) => entry !== null && typeof entry === 'object' && entry.trigger !== ACTION_TRIGGER,
      )
    }

    /**
     * Resolve one FortisLoop-hosted action review by callId. A terminal entry
     * (with the same callId) always wins, so a cancelled or disposed review
     * stops its row from showing "reviewing". Without a terminal entry the row
     * only stays reviewing while the current turn status still points at this
     * call; an overwritten or cleared status hides an abandoned review instead
     * of leaving a spinner that would never finish.
     */
    function actionOutcomeFor(snapshot, callId) {
      if (typeof callId !== 'string' || callId.length === 0) return null
      const history = Array.isArray(snapshot?.history) ? snapshot.history : []
      const current = snapshot?.status
      let review
      let terminal
      for (const entry of history) {
        if (!isActionEntry(entry, callId)) continue
        if (entry.state === 'reviewing') {
          review = entry
        } else if (terminal === undefined && ACTION_TERMINAL_STATES.has(entry.state)) {
          terminal = entry
          break
        }
      }
      if (
        terminal === undefined &&
        isActionEntry(current, callId) &&
        ACTION_TERMINAL_STATES.has(current.state)
      ) {
        terminal = current
      }
      if (terminal !== undefined) {
        return {
          status: terminal,
          activities: validActivitiesOf(review ?? terminal),
          rowState: terminal.state,
        }
      }
      if (review === undefined) return null
      if (!isActionEntry(current, callId) || current.state !== 'reviewing') return null
      return { status: review, activities: validActivitiesOf(review), rowState: review.state }
    }

    function validActivitiesOf(status) {
      if (status === null || typeof status !== 'object' || !Array.isArray(status.activities)) return []
      return status.activities.filter(
        (activity) =>
          activity !== null &&
          typeof activity === 'object' &&
          typeof activity.kind === 'string' &&
          ACTIVITY_KINDS.has(activity.kind) &&
          typeof activity.text === 'string' &&
          activity.text.length > 0,
      )
    }

    /**
     * Resolve one reviewing entry to the attempt's current outcome: still
     * reviewing, a failed attempt that requested a repair, or the terminal
     * verification result. Scanning stops at the next reviewing entry so a
     * later attempt's result never leaks onto an earlier row.
     */
    function outcomeFor(history, reviewIndex) {
      const entries = completionHistory(history)
      if (reviewIndex < 0 || reviewIndex >= entries.length) return null
      const review = entries[reviewIndex]
      if (review === null || typeof review !== 'object' || review.state !== 'reviewing') return null
      const activities = validActivitiesOf(review)
      let terminal
      let repair
      for (let index = reviewIndex + 1; index < entries.length; index += 1) {
        const next = entries[index]
        if (next === null || typeof next !== 'object') continue
        if (next.state === 'reviewing') break
        if (TERMINAL_STATES.has(next.state) && terminal === undefined) terminal = next
        else if (next.state === 'remediating' && repair === undefined) repair = next
      }
      if (terminal !== undefined) return { status: terminal, activities, rowState: terminal.state }
      if (repair !== undefined) {
        return {
          status: {
            state: 'revised',
            turn: review.turn,
            ...(typeof repair.detail === 'string' && repair.detail.length > 0
              ? { detail: repair.detail }
              : {}),
          },
          activities,
          rowState: 'revised',
        }
      }
      return { status: review, activities, rowState: review.state }
    }

    function reviewIndexAt(history, slot) {
      const entries = completionHistory(history)
      let ordinal = 0
      for (let index = 0; index < entries.length; index += 1) {
        const entry = entries[index]
        if (entry !== null && typeof entry === 'object' && entry.state === 'reviewing') {
          ordinal += 1
          if (ordinal === slot) return index
        }
      }
      return -1
    }

    /** The turnTail shows the outcome of the turn's last verification attempt. */
    function tailView(history) {
      const entries = completionHistory(history)
      if (entries.length === 0) return null
      let lastReviewIndex = -1
      for (let index = 0; index < entries.length; index += 1) {
        const entry = entries[index]
        if (entry !== null && typeof entry === 'object' && entry.state === 'reviewing') {
          lastReviewIndex = index
        }
      }
      if (lastReviewIndex >= 0) return outcomeFor(entries, lastReviewIndex)
      for (let index = entries.length - 1; index >= 0; index -= 1) {
        const entry = entries[index]
        if (entry !== null && typeof entry === 'object' && statusKey(entry) !== null) {
          return { status: entry, activities: validActivitiesOf(entry), rowState: entry.state }
        }
      }
      return null
    }

    /**
     * One inline slot per verification attempt. A slot's anchor is the
     * step/end after that attempt's last main-Agent stop message, so native
     * main-Agent repair process nodes after it stay between this row and the
     * next verification row. The last slot stays hidden once the turn closes;
     * the turnTail entry renders its updated outcome so native reply actions
     * keep anchoring on the final assistant step.
     */
    function createReviewNodeDefinition(slot) {
      const kind = REVIEW_SLOT_KINDS[slot - 1] ?? `${NODE_KIND_PREFIX}-${slot}`
      return {
        kind,
        target: 'chat',
        match(event) {
          if (event === null || typeof event !== 'object') return null
          if (event.type === 'turn/start') {
            const turn = event.data !== null && typeof event.data === 'object' ? event.data.turn : undefined
            if (typeof turn !== 'number' || !Number.isSafeInteger(turn)) return null
            return { id: String(turn), role: 'start' }
          }
          const turn = turnCoordinate(event)
          return turn === null ? null : { id: String(turn), role: 'update' }
        },
        start(_context, match) {
          return {
            turn: match.event.data.turn,
            lastSeq: match.event.seq,
            closed: false,
            boundaries: 0,
            pendingBoundary: false,
            anchorSeq: undefined,
          }
        },
        update(context, match) {
          const event = match.event
          const state = context.state
          const lastSeq = Math.max(event.seq, state.lastSeq)
          const closed = state.closed || event.type === 'turn/end'
          let next = {
            ...state,
            lastSeq,
            closed,
          }
          let changed = lastSeq !== state.lastSeq || closed !== state.closed
          if (isStopAssistantMessage(event)) {
            next = { ...next, pendingBoundary: true }
            changed = true
          } else if (event.type === 'step/end' && state.pendingBoundary) {
            const boundaries = state.boundaries + 1
            next = { ...next, pendingBoundary: false, boundaries }
            if (boundaries === slot && next.anchorSeq === undefined) {
              next = { ...next, anchorSeq: event.seq + 0.06 }
            }
            changed = true
          }
          return changed ? next : state
        },
        buildViewNode(context) {
          const state = context.state
          if (state === undefined || context.start === undefined || state.anchorSeq === undefined) {
            return null
          }
          // Never withdraw a materialized slot: it stays visible closed unless
          // it is the last attempt, whose outcome belongs to the turnTail row.
          const lastAttemptClosed = state.closed && state.boundaries === slot
          return {
            key: context.key,
            kind,
            id: context.id,
            target: 'chat',
            anchorSeq: state.anchorSeq,
            location: context.start.location,
            visibility: lastAttemptClosed ? 'hidden' : 'visible',
            groupTree: 'turn',
            data: { turn: state.turn, closed: state.closed, slot },
          }
        },
      }
    }

    /**
     * One inline row per FortisLoop-hosted verify_task call. Standard direct
     * calls use the model callId and tool/call position. PTC subcalls use the
     * subCallId as identity, anchor after the enclosing run_code call in
     * dispatch order, and settle from tool/ptc-dispatch. A duplicate event or
     * the settling event never moves the anchor or resets the identity.
     * Settlement lets the client stop polling after an early empty status read
     * once the call has returned. Rows remain visible inline after turn close.
     */
    function createActionNodeDefinition() {
      return {
        kind: ACTION_NODE_KIND,
        target: 'chat',
        match(event) {
          if (event === null || typeof event !== 'object') return null
          if (event.type === 'tool/result') {
            const callId = actionResultCallId(event)
            return callId === undefined ? null : { id: callId, role: 'update' }
          }
          const data = event.data
          if (data === null || typeof data !== 'object') return null
          if (event.type === 'tool/call') {
            // Remember every model-direct call so the enclosing run_code can
            // anchor PTC verify_task dispatches that start later.
            rememberToolCall(event, data)
            if (data.name !== VERIFY_TOOL_NAME) return null
            if (typeof data.callId !== 'string' || data.callId.length === 0) return null
            const turn = turnCoordinate(event)
            if (turn === null) return null
            return { id: data.callId, role: 'start' }
          }
          if (event.type === 'tool/ptc-dispatch-start') {
            if (data.name !== VERIFY_TOOL_NAME) return null
            if (typeof data.subCallId !== 'string' || data.subCallId.length === 0) return null
            return { id: data.subCallId, role: 'start' }
          }
          if (event.type === 'tool/ptc-dispatch') {
            if (data.name !== VERIFY_TOOL_NAME) return null
            if (typeof data.subCallId !== 'string' || data.subCallId.length === 0) return null
            return { id: data.subCallId, role: 'update' }
          }
          return null
        },
        start(_context, match) {
          const data = match.event.data
          if (match.event.type === 'tool/ptc-dispatch-start') {
            const anchor = ptcAnchor(match.event, data)
            return {
              ...(anchor.turn === undefined ? {} : { turn: anchor.turn }),
              callId: data.subCallId,
              anchorSeq: anchor.anchorSeq,
              settled: false,
            }
          }
          return {
            turn: data.turn,
            callId: data.callId,
            anchorSeq: match.event.seq + 0.06,
            settled: false,
          }
        },
        update(context, match) {
          // Another match for the same call must not move the original anchor
          // or reset the row's identity. The settling event only records that
          // the call ended, keeping the anchor and callId unchanged.
          const state = context.state
          if (state === undefined) return state
          if (
            (match.event.type === 'tool/result' || match.event.type === 'tool/ptc-dispatch') &&
            state.settled !== true
          ) {
            return { ...state, settled: true }
          }
          return state
        },
        buildViewNode(context) {
          const state = context.state
          if (state === undefined || context.start === undefined || state.anchorSeq === undefined) {
            return null
          }
          const turn = state.turn ?? locationTurn(context.start.location)
          return {
            key: context.key,
            kind: ACTION_NODE_KIND,
            id: context.id,
            target: 'chat',
            anchorSeq: state.anchorSeq,
            location: context.start.location,
            visibility: 'visible',
            groupTree: 'turn',
            data: {
              ...(turn === undefined ? {} : { turn }),
              callId: state.callId,
              action: true,
              settled: state.settled === true,
            },
          }
        },
      }
    }

    const FORTISLOOP_STATUS_DEFINITIONS = [
      ...REVIEW_SLOT_KINDS.map((_, index) => createReviewNodeDefinition(index + 1)),
      createActionNodeDefinition(),
    ]
    const FORTISLOOP_STATUS_KINDS = [...REVIEW_SLOT_KINDS, ACTION_NODE_KIND]

    function FortisLoopStatus(props) {
      const sessionId = props.sessionId
      const t = props.t
      const node = props.node
      const hasNode = node !== null && node !== undefined && typeof node === 'object'
      const data = hasNode && node.data !== null && typeof node.data === 'object' ? node.data : undefined
      const actionCallId =
        data !== undefined &&
        data.action === true &&
        typeof data.callId === 'string' &&
        data.callId.length > 0
          ? data.callId
          : undefined
      const action = hasNode && actionCallId !== undefined
      const actionSettled = action && data.settled === true
      const nodeTurn = data !== undefined && typeof data.turn === 'number' ? data.turn : undefined
      const slot =
        !action &&
        data !== undefined &&
        typeof data.slot === 'number' &&
        Number.isSafeInteger(data.slot) &&
        data.slot >= 1 &&
        data.slot <= MAX_REVIEW_SLOTS
          ? data.slot
          : undefined
      const turn = nodeTurn ?? turnNumberOf(props.turn)
      // A closed-turn entry comes from the turnTail slot rather than a live node.
      // Action rows stay inline; they stop polling once their lookup is terminal
      // or once the tool returned without a resolvable status. While the tool is
      // still in progress, a first read that predates the reviewing publication
      // must keep polling instead of hiding the row forever.
      const closed = action ? false : hasNode ? data.closed === true : true
      const inline = action || (hasNode && slot !== undefined)
      const [snapshot, setSnapshot] = React.useState({ status: null, history: [] })
      const [expanded, setExpanded] = React.useState(false)
      const [expandedActivities, setExpandedActivities] = React.useState({})

      React.useEffect(() => {
        if (
          typeof sessionId !== 'string' ||
          sessionId.length === 0 ||
          typeof turn !== 'number' ||
          !Number.isSafeInteger(turn) ||
          turn < 1
        ) {
          return undefined
        }
        let active = true
        let inFlight = false
        let timer
        const controller = new AbortController()
        const stopPolling = () => {
          if (timer !== undefined) {
            clearInterval(timer)
            timer = undefined
          }
        }
        const load = async () => {
          if (inFlight) return
          inFlight = true
          try {
            const next = await readHistory(sessionId, turn, controller.signal)
            if (!active) return
            setSnapshot((previous) => (sameSnapshot(previous, next) ? previous : next))
            if (action) {
              const view = actionOutcomeFor(next, actionCallId)
              if (view === null ? actionSettled : view.rowState !== 'reviewing') stopPolling()
            }
          } catch (error) {
            if (!active || (error !== null && typeof error === 'object' && error.name === 'AbortError'))
              return
            // A transient failure keeps the already visible rows; an open turn
            // retries on the next timer tick.
          } finally {
            inFlight = false
          }
        }
        void load()
        if (action || !closed) {
          timer = setInterval(() => {
            void load()
          }, POLL_MS)
        }
        return () => {
          active = false
          if (timer !== undefined) clearInterval(timer)
          controller.abort()
        }
      }, [sessionId, turn, closed, action, actionCallId, actionSettled])

      let view = null
      if (action) {
        view = actionOutcomeFor(snapshot, actionCallId)
      } else {
        const history = snapshot.history
        if (!Array.isArray(history) || history.length === 0) return null
        if (hasNode && !inline) return null
        if (inline) {
          const reviewIndex = reviewIndexAt(history, slot)
          view = reviewIndex < 0 ? null : outcomeFor(history, reviewIndex)
        } else {
          view = tailView(history)
        }
      }
      if (view === null) return null
      if (!action && closed && view.rowState === 'reviewing') return null
      const text = statusText(view.status, t)
      if (text === null) return null
      const activities = view.activities
      const open = expanded === true
      let row
      if (activities.length === 0) {
        row = h(
          'div',
          {
            key: 'row',
            'data-fortisloop-row': view.rowState,
            title: text,
            style: ROW_STYLE,
          },
          text,
        )
      } else {
        const children = open
          ? h(
              'div',
              { key: 'children', style: CHILDREN_STYLE },
              ...activities.map((activity, childIndex) => {
                return renderActivity(
                  activity,
                  `${childIndex}:${activity.kind}`,
                  expandedActivities[childIndex] === true,
                  t,
                  () =>
                    setExpandedActivities((previous) => ({
                      ...previous,
                      [childIndex]: !previous[childIndex],
                    })),
                )
              }),
            )
          : null
        row = h(
          'div',
          {
            key: 'row',
            'data-fortisloop-row': view.rowState,
            'data-fortisloop-group': 'true',
            style: GROUP_STYLE,
          },
          h(
            'button',
            {
              type: 'button',
              'aria-expanded': open,
              'data-fortisloop-toggle': view.rowState,
              title: text,
              style: HEADER_STYLE,
              onClick: () => setExpanded((previous) => !previous),
            },
            h('span', { key: 'chevron', 'aria-hidden': true, style: CHEVRON_BOX_STYLE }, chevronIcon(open)),
            h('span', { key: 'label', style: LABEL_STYLE }, text),
          ),
          children,
        )
      }
      return h(
        'div',
        {
          'data-fortisloop-status': view.rowState,
          'data-fortisloop-turn': turn,
          ...(action
            ? { 'data-fortisloop-action': actionCallId }
            : inline
              ? { 'data-fortisloop-slot': slot }
              : {}),
          style: ROWS_STYLE,
        },
        h('style', { key: 'style' }, ACTIVITY_CSS),
        row,
      )
    }

    const SETTINGS_CSS = `
      .fl-set { display: flex; flex-direction: column; gap: 24px; width: 100%; min-width: 0; max-width: 720px; color: var(--dsw-alias-label-primary); }
      .fl-set-heading { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
      .fl-set-title { margin: 0; font-size: 18px; line-height: 28px; font-weight: 500; color: var(--dsw-alias-label-primary); }
      .fl-set-intro { margin: 0; font-size: 14px; line-height: 22px; color: var(--dsw-alias-label-tertiary); }
      .fl-set-card { min-width: 0; padding: 0 16px; border: 0.5px solid var(--dsw-alias-settings-card-stroke); border-radius: var(--dsw-radius-xl); background: var(--dsw-alias-settings-card-fill); }
      .fl-set-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; padding: 12px 0; }
      .fl-set-field + .fl-set-field, .fl-set-field + .fl-set-footer { border-top: 0.5px solid var(--dsw-alias-border-l2); }
      .fl-set-head { display: flex; align-items: center; gap: 8px; min-width: 0; }
      .fl-set-switch { appearance: none; flex: none; box-sizing: border-box; width: 36px; height: 20px; margin: 0; padding: 2px; border: 0; border-radius: 10px; background: var(--dsw-alias-border-l4, var(--dsw-alias-label-secondary)); cursor: pointer; }
      .fl-set-switch::before { content: ''; display: block; width: 16px; height: 16px; border-radius: 50%; background: var(--dsw-alias-bg-layer-1); }
      .fl-set-switch:checked { background: var(--dsw-alias-state-business-primary, var(--dsw-alias-brand-primary)); }
      .fl-set-switch:checked::before { transform: translateX(16px); }
      .fl-set-switch:disabled { opacity: 0.6; cursor: default; }
      .fl-set-switch:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: 2px; }
      @media (forced-colors: active) { .fl-set-switch { appearance: auto; } .fl-set-switch::before { display: none; } }
      .fl-set-label { flex: 1; min-width: 0; font-size: 13px; line-height: 1.5; font-weight: 500; color: var(--dsw-alias-label-primary); }
      .fl-set-badges { display: inline-flex; align-items: center; gap: 8px; flex: none; }
      .fl-set-tag { padding: 1px 6px; border: 0.5px solid var(--dsw-alias-border-l3); border-radius: var(--dsw-radius-xs); font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-secondary); }
      .fl-set-clear { border: none; background: none; padding: 0; font: inherit; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-secondary); cursor: pointer; }
      .fl-set-clear:disabled { opacity: 0.6; cursor: default; }
      @media (hover: hover) { .fl-set-clear:hover:not(:disabled) { color: var(--dsw-alias-label-primary); } }
      .fl-set-select { box-sizing: border-box; width: 100%; max-width: 360px; height: 32px; padding: 0 32px 0 10px; border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md); appearance: none; background-color: var(--dsw-alias-bg-layer-1); background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12' fill='none'%3E%3Cpath d='M3 4.5L6 7.5L9 4.5' stroke='%2381858C' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E"); background-repeat: no-repeat; background-position: right 12px center; background-size: 12px 12px; font: inherit; font-size: 14px; line-height: 22px; color: var(--dsw-alias-label-primary); cursor: pointer; }
      .fl-set-select:focus-visible { outline: none; border-color: var(--dsw-alias-state-business-primary); }
      .fl-set-select:disabled { opacity: 0.6; cursor: default; }
      .fl-set-hint, .fl-set-warning, .fl-set-error, .fl-set-success { margin: 0; font-size: 12px; line-height: 1.5; }
      .fl-set-hint { color: var(--dsw-alias-label-tertiary); }
      .fl-set-warning { color: var(--dsw-alias-state-warn-label); }
      .fl-set-error { color: var(--dsw-alias-state-error-primary); }
      .fl-set-success { color: var(--dsw-alias-state-success-primary); }
      .fl-set-catalog { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
      .fl-set-footer { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 16px 0; }
      .fl-set-footer-status { display: flex; flex: 1; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
      .fl-set-button { appearance: none; box-sizing: border-box; height: 34px; padding: 0 14px; border: 1px solid transparent; border-radius: var(--dsw-radius-md); font: inherit; font-size: 13px; line-height: 1.5; cursor: pointer; }
      .fl-set-button:disabled { opacity: 0.4; cursor: default; }
      .fl-set-button:focus-visible, .fl-set-clear:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 1px; }
      .fl-set-save { background: var(--dsw-alias-label-primary); color: var(--dsw-alias-bg-layer-3); }
      .fl-set-secondary { border: 0.5px solid var(--dsw-alias-border-l3); background: transparent; color: var(--dsw-alias-label-primary); }
      @media (hover: hover) { .fl-set-secondary:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); } }
    `

    function settingsObject(value) {
      return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : undefined
    }

    function settingsHasOwn(value, key) {
      return value !== null && typeof value === 'object' && Object.hasOwn(value, key)
    }

    function settingsText(value, fallback) {
      return typeof value === 'string' && value.length > 0 ? value : fallback
    }

    function settingsModelOf(value) {
      const model = settingsObject(value)
      if (model === undefined) return null
      const provider = settingsText(model.provider, '')
      const id = settingsText(model.model, '')
      return provider.length > 0 && id.length > 0 ? { provider, model: id } : null
    }

    function settingsReasoningOf(value) {
      return typeof value === 'string' && value.length > 0 ? value : null
    }

    function settingsSameModel(left, right) {
      if (left === null || right === null) return left === right
      return left.provider === right.provider && left.model === right.model
    }

    function settingsRouteKey(route) {
      return route === null ? '' : JSON.stringify([route.provider, route.model])
    }

    function settingsRouteFromKey(key) {
      if (key === '') return null
      try {
        const parsed = JSON.parse(key)
        return Array.isArray(parsed) &&
          parsed.length === 2 &&
          settingsText(parsed[0], '').length > 0 &&
          settingsText(parsed[1], '').length > 0
          ? { provider: parsed[0], model: parsed[1] }
          : undefined
      } catch (_invalidRoute) {
        return undefined
      }
    }

    function settingsHostState(snapshot) {
      const user = settingsObject(snapshot?.user)
      const value = settingsObject(snapshot?.value)
      const base = settingsObject(snapshot?.base)
      const modelOverridden = settingsHasOwn(user, SETTINGS_MODEL_FIELD)
      const reasoningOverridden = settingsHasOwn(user, SETTINGS_REASONING_FIELD)
      return {
        enabled: typeof value?.[SETTINGS_ENABLED_FIELD] === 'boolean' ? value[SETTINGS_ENABLED_FIELD] : true,
        modelOverridden,
        reasoningOverridden,
        userModel: modelOverridden ? settingsModelOf(user?.[SETTINGS_MODEL_FIELD]) : null,
        userReasoning: reasoningOverridden ? settingsReasoningOf(user?.[SETTINGS_REASONING_FIELD]) : null,
        model: settingsModelOf(value?.[SETTINGS_MODEL_FIELD]),
        reasoning: settingsReasoningOf(value?.[SETTINGS_REASONING_FIELD]),
        baseModel: settingsModelOf(base?.[SETTINGS_MODEL_FIELD]),
        baseReasoning: settingsReasoningOf(base?.[SETTINGS_REASONING_FIELD]),
      }
    }

    function settingsCatalogGroups(value, modelDirectories) {
      const catalog = settingsObject(value)
      const rawGroups = catalog !== undefined && Array.isArray(catalog.groups) ? catalog.groups : []
      let groups = rawGroups
      if (typeof modelDirectories?.pickerGroups === 'function') {
        try {
          groups = modelDirectories.pickerGroups(rawGroups)
        } catch (_pickerFailure) {
          groups = rawGroups
        }
      }
      if (!Array.isArray(groups)) groups = rawGroups
      return groups.flatMap((group) => {
        if (
          settingsObject(group) === undefined ||
          typeof group.id !== 'string' ||
          group.id.length === 0 ||
          !Array.isArray(group.models)
        ) {
          return []
        }
        const models = group.models.flatMap((model) => {
          if (settingsObject(model) === undefined || typeof model.id !== 'string' || model.id.length === 0) {
            return []
          }
          const rawReasoning = settingsObject(model.reasoning)
          const efforts =
            rawReasoning !== undefined && Array.isArray(rawReasoning.efforts)
              ? rawReasoning.efforts.flatMap((effort) => {
                  if (
                    settingsObject(effort) === undefined ||
                    typeof effort.id !== 'string' ||
                    effort.id.length === 0
                  ) {
                    return []
                  }
                  return [{ id: effort.id, name: settingsText(effort.name, effort.id) }]
                })
              : undefined
          return [
            {
              id: model.id,
              name: settingsText(model.name, model.id),
              ...(efforts === undefined ? {} : { reasoning: { efforts } }),
            },
          ]
        })
        return [{ id: group.id, name: settingsText(group.name, group.id), models }]
      })
    }

    function settingsFindModel(groups, route) {
      if (route === null) return undefined
      return groups
        .find((group) => group.id === route.provider)
        ?.models.find((model) => model.id === route.model)
    }

    function settingsEffortCandidates(groups, modelRoute) {
      const efforts = new Map()
      const add = (effort) => {
        efforts.set(effort.id, effort)
      }
      if (modelRoute !== null) {
        for (const effort of settingsFindModel(groups, modelRoute)?.reasoning?.efforts ?? []) add(effort)
      } else {
        for (const group of groups) {
          for (const model of group.models) {
            for (const effort of model.reasoning?.efforts ?? []) add(effort)
          }
        }
      }
      return [...efforts.values()]
    }

    function settingsReasoningInvalid(groups, modelRoute, reasoning) {
      if (reasoning === null) return false
      if (modelRoute !== null) {
        const model = settingsFindModel(groups, modelRoute)
        // A saved route whose provider or model is no longer advertised keeps
        // its stored pair; Host resolution reports the exact failure at use.
        if (model === undefined) return false
        return !(model.reasoning?.efforts ?? []).some((effort) => effort.id === reasoning)
      }
      const candidates = settingsEffortCandidates(groups, null)
      if (candidates.length === 0) return false
      return !candidates.some((effort) => effort.id === reasoning)
    }

    class FortisLoopSettingsController {
      constructor(form, modelDirectories) {
        this.form = form
        this.modelDirectories = modelDirectories
        this.catalogState = modelDirectories?.catalogState
        this.listeners = new Set()
        this.disposed = false
        this.saving = false
        this.failed = false
        this.conflict = false
        this.saved = false
        this.savedRevision = undefined
        this.draftEnabled = undefined
        this.draftModel = undefined
        this.draftReasoning = undefined
        this.draftRevision = undefined
        this.unsubscribeForm = undefined
        this.unsubscribeCatalog = undefined
      }

      subscribe(listener) {
        if (this.disposed || typeof listener !== 'function') return () => {}
        this.listeners.add(listener)
        if (this.unsubscribeForm === undefined) {
          this.unsubscribeForm =
            typeof this.form.subscribe === 'function'
              ? this.form.subscribe(() => this.onFormChange())
              : () => {}
          this.unsubscribeCatalog =
            typeof this.catalogState?.subscribe === 'function'
              ? this.catalogState.subscribe(() => this.publish())
              : () => {}
          // The mounted page is the only reason this plugin asks for the shared
          // catalog; an unopened settings page keeps no subscriptions.
          try {
            const pending = this.modelDirectories?.readCatalog?.()
            if (pending !== undefined && typeof pending.catch === 'function') pending.catch(() => {})
          } catch (_catalogFailure) {
            // The shared catalog state reports discovery failures to the page.
          }
        }
        return () => {
          this.listeners.delete(listener)
          if (this.listeners.size > 0 || this.disposed) return
          this.unsubscribeForm?.()
          this.unsubscribeCatalog?.()
          this.unsubscribeForm = undefined
          this.unsubscribeCatalog = undefined
        }
      }

      publish() {
        if (this.disposed) return
        for (const listener of [...this.listeners]) listener()
      }

      dispose() {
        if (this.disposed) return
        this.disposed = true
        this.unsubscribeForm?.()
        this.unsubscribeCatalog?.()
        this.listeners.clear()
      }

      catalogSnapshot() {
        if (typeof this.catalogState?.getSnapshot !== 'function') {
          return { status: 'error', value: undefined, partial: false }
        }
        const snapshot = this.catalogState.getSnapshot()
        const value = settingsObject(snapshot?.value)
        return {
          status: snapshot?.status === 'ready' || snapshot?.status === 'error' ? snapshot.status : 'loading',
          value,
          partial: Array.isArray(value?.failures) && value.failures.length > 0,
        }
      }

      hasDraft() {
        return (
          this.draftEnabled !== undefined ||
          this.draftModel !== undefined ||
          this.draftReasoning !== undefined
        )
      }

      desiredModel(host) {
        if (this.draftModel !== undefined) return this.draftModel === null ? host.baseModel : this.draftModel
        return host.model
      }

      desiredReasoning(host) {
        if (this.draftReasoning !== undefined) {
          return this.draftReasoning === null ? host.baseReasoning : this.draftReasoning
        }
        return host.reasoning
      }

      matchesHost() {
        const host = settingsHostState(this.form.getSnapshot())
        const modelPresent = this.draftModel !== undefined ? this.draftModel !== null : host.modelOverridden
        const modelValue = this.draftModel !== undefined ? this.draftModel : host.userModel
        const reasoningPresent =
          this.draftReasoning !== undefined ? this.draftReasoning !== null : host.reasoningOverridden
        const reasoningValue = this.draftReasoning !== undefined ? this.draftReasoning : host.userReasoning
        return (
          (this.draftEnabled === undefined || this.draftEnabled === host.enabled) &&
          modelPresent === host.modelOverridden &&
          (!modelPresent || settingsSameModel(modelValue, host.userModel)) &&
          reasoningPresent === host.reasoningOverridden &&
          (!reasoningPresent || reasoningValue === host.userReasoning)
        )
      }

      getSnapshot() {
        const form = this.form.getSnapshot()
        const catalog = this.catalogSnapshot()
        const groups = settingsCatalogGroups(catalog.value, this.modelDirectories)
        const host = settingsHostState(form)
        const model = this.desiredModel(host)
        const reasoning = this.desiredReasoning(host)
        const invalidReason = settingsReasoningInvalid(groups, model, reasoning) ? 'reasoning' : null
        const ready = form.status === 'ready' && form.writable === true
        const modelOverridden =
          this.draftModel !== undefined ? this.draftModel !== null : host.modelOverridden
        const reasoningOverridden =
          this.draftReasoning !== undefined ? this.draftReasoning !== null : host.reasoningOverridden
        const dirty = this.hasDraft()
        return {
          formStatus: form.status,
          writable: form.writable === true,
          catalogStatus: catalog.status,
          catalogPartial: catalog.partial,
          groups,
          modelCount: groups.reduce((count, group) => count + group.models.length, 0),
          baseModel: host.baseModel !== null,
          baseReasoning: host.baseReasoning !== null,
          enabled: this.draftEnabled ?? host.enabled,
          model,
          reasoning,
          modelOverridden,
          reasoningOverridden,
          invalidReason,
          saving: this.saving,
          failed: this.failed,
          conflict: this.conflict,
          saved: this.saved,
          dirty,
          canSave:
            ready &&
            !this.saving &&
            !this.conflict &&
            (invalidReason === null ||
              (this.draftModel === undefined && this.draftReasoning === undefined)) &&
            dirty,
          canClearAll:
            ready &&
            !this.saving &&
            (this.draftModel !== undefined ||
              this.draftReasoning !== undefined ||
              (this.draftModel === undefined && host.modelOverridden) ||
              (this.draftReasoning === undefined && host.reasoningOverridden)),
        }
      }

      beginDraft(snapshot) {
        if (!this.hasDraft()) this.draftRevision = snapshot.revision
      }

      clearDraft() {
        this.draftEnabled = undefined
        this.draftModel = undefined
        this.draftReasoning = undefined
        this.draftRevision = undefined
        this.failed = false
        this.conflict = false
      }

      afterEdit() {
        if (!this.hasDraft()) {
          this.conflict = false
          this.draftRevision = undefined
        }
        this.failed = false
        this.saved = false
        this.savedRevision = undefined
        this.publish()
      }

      editable(snapshot) {
        return (
          !this.disposed &&
          !this.saving &&
          !this.conflict &&
          snapshot.status === 'ready' &&
          snapshot.writable === true
        )
      }

      stageEnabled(desired) {
        const snapshot = this.form.getSnapshot()
        if (!this.editable(snapshot) || typeof desired !== 'boolean') return
        const host = settingsHostState(snapshot)
        if ((this.draftEnabled ?? host.enabled) === desired) return
        this.beginDraft(snapshot)
        this.draftEnabled = desired === host.enabled ? undefined : desired
        this.afterEdit()
      }

      stageModel(desired) {
        const snapshot = this.form.getSnapshot()
        if (!this.editable(snapshot)) return
        const host = settingsHostState(snapshot)
        const currentPresent = this.draftModel !== undefined ? this.draftModel !== null : host.modelOverridden
        const currentValue = this.draftModel !== undefined ? this.draftModel : host.userModel
        if (
          currentPresent === (desired !== null) &&
          (desired === null || settingsSameModel(currentValue, desired))
        ) {
          return
        }
        const sameAsHost =
          desired === null
            ? !host.modelOverridden
            : host.modelOverridden && settingsSameModel(desired, host.userModel)
        this.beginDraft(snapshot)
        this.draftModel = sameAsHost
          ? undefined
          : desired === null
            ? null
            : { provider: desired.provider, model: desired.model }
        this.afterEdit()
      }

      stageReasoning(desired) {
        const snapshot = this.form.getSnapshot()
        if (!this.editable(snapshot)) return
        const host = settingsHostState(snapshot)
        const currentPresent =
          this.draftReasoning !== undefined ? this.draftReasoning !== null : host.reasoningOverridden
        const currentValue = this.draftReasoning !== undefined ? this.draftReasoning : host.userReasoning
        if (currentPresent === (desired !== null) && (desired === null || currentValue === desired)) return
        const sameAsHost =
          desired === null
            ? !host.reasoningOverridden
            : host.reasoningOverridden && desired === host.userReasoning
        this.beginDraft(snapshot)
        this.draftReasoning = sameAsHost ? undefined : desired
        this.afterEdit()
      }

      selectModel(route) {
        const snapshot = this.form.getSnapshot()
        if (!this.editable(snapshot)) return
        if (route === null) {
          this.stageModel(null)
          return
        }
        if (settingsModelOf(route) === null) return
        const host = settingsHostState(snapshot)
        const known =
          settingsFindModel(
            settingsCatalogGroups(this.catalogSnapshot().value, this.modelDirectories),
            route,
          ) !== undefined ||
          settingsSameModel(route, host.userModel) ||
          settingsSameModel(route, host.model) ||
          (this.draftModel !== undefined &&
            this.draftModel !== null &&
            settingsSameModel(route, this.draftModel))
        if (!known) return
        this.stageModel(route)
      }

      selectReasoning(effort) {
        const snapshot = this.form.getSnapshot()
        if (!this.editable(snapshot)) return
        if (effort === null) {
          this.stageReasoning(null)
          return
        }
        if (typeof effort !== 'string' || effort.length === 0) return
        const host = settingsHostState(snapshot)
        const model = this.desiredModel(host)
        const known =
          settingsEffortCandidates(
            settingsCatalogGroups(this.catalogSnapshot().value, this.modelDirectories),
            model,
          ).some((candidate) => candidate.id === effort) ||
          host.userReasoning === effort ||
          host.reasoning === effort ||
          (this.draftReasoning !== undefined && this.draftReasoning === effort)
        if (!known) return
        this.stageReasoning(effort)
      }

      clearAll() {
        const snapshot = this.form.getSnapshot()
        if (!this.editable(snapshot)) return
        const host = settingsHostState(snapshot)
        this.beginDraft(snapshot)
        this.draftModel = host.modelOverridden ? null : undefined
        this.draftReasoning = host.reasoningOverridden ? null : undefined
        if (!this.hasDraft()) {
          this.draftRevision = undefined
          this.conflict = false
        }
        this.failed = false
        this.saved = false
        this.savedRevision = undefined
        this.publish()
      }

      discard() {
        if (this.saving) return
        this.clearDraft()
        this.saved = false
        this.savedRevision = undefined
        this.publish()
      }

      retryCatalog() {
        if (this.disposed) return
        try {
          const pending = this.modelDirectories?.refreshCatalog?.()
          if (pending !== undefined && typeof pending.catch === 'function') pending.catch(() => {})
        } catch (_refreshFailure) {
          // The shared catalog state reports the failure; the page keeps its draft.
        }
        this.publish()
      }

      onFormChange() {
        if (this.disposed) return
        const snapshot = this.form.getSnapshot()
        if (!this.saving) {
          if (!this.hasDraft()) {
            if (this.saved && snapshot.revision !== this.savedRevision) {
              this.saved = false
              this.savedRevision = undefined
            }
          } else if (snapshot.revision !== this.draftRevision) {
            if (this.matchesHost()) {
              this.clearDraft()
              this.saved = false
              this.savedRevision = undefined
            } else {
              this.conflict = true
            }
          }
        }
        this.publish()
      }

      async save() {
        const snapshot = this.form.getSnapshot()
        if (!this.editable(snapshot)) return
        const host = settingsHostState(snapshot)
        const model = this.desiredModel(host)
        const reasoning = this.desiredReasoning(host)
        if (
          (this.draftModel !== undefined || this.draftReasoning !== undefined) &&
          settingsReasoningInvalid(
            settingsCatalogGroups(this.catalogSnapshot().value, this.modelDirectories),
            model,
            reasoning,
          )
        ) {
          this.publish()
          return
        }
        const ops = []
        if (this.draftEnabled !== undefined) {
          ops.push({ op: 'set', path: [SETTINGS_ENABLED_FIELD], value: this.draftEnabled })
        }
        if (this.draftModel !== undefined) {
          ops.push(
            this.draftModel === null
              ? { op: 'unset', path: [SETTINGS_MODEL_FIELD] }
              : {
                  op: 'set',
                  path: [SETTINGS_MODEL_FIELD],
                  value: { provider: this.draftModel.provider, model: this.draftModel.model },
                },
          )
        }
        if (this.draftReasoning !== undefined) {
          ops.push(
            this.draftReasoning === null
              ? { op: 'unset', path: [SETTINGS_REASONING_FIELD] }
              : { op: 'set', path: [SETTINGS_REASONING_FIELD], value: this.draftReasoning },
          )
        }
        if (ops.length === 0) return
        const revision = this.draftRevision ?? snapshot.revision
        if (this.hasDraft() && snapshot.revision !== revision) {
          this.conflict = true
          this.publish()
          return
        }
        this.saving = true
        this.failed = false
        this.conflict = false
        this.saved = false
        this.savedRevision = undefined
        this.publish()
        let accepted = false
        try {
          accepted = await this.form.mutate(ops, revision)
        } catch (_saveFailure) {
          accepted = false
        }
        if (this.disposed) return
        this.saving = false
        const latest = this.form.getSnapshot()
        if (latest.revision !== revision) this.conflict = true
        if (accepted && this.matchesHost()) {
          this.draftEnabled = undefined
          this.draftModel = undefined
          this.draftReasoning = undefined
          this.draftRevision = undefined
          this.failed = false
          this.conflict = false
          this.saved = true
          this.savedRevision = latest.revision
        } else {
          this.failed = true
          this.saved = false
          this.savedRevision = undefined
        }
        this.publish()
      }
    }

    function settingsOption(key, value, label, disabled) {
      return h(
        'option',
        {
          key,
          value,
          ...(disabled === true ? { disabled: true } : {}),
        },
        label,
      )
    }

    function settingsFieldHead(kind, labelKey, selectId, overridden, disabled, t, onClear) {
      return h(
        'div',
        { key: 'head', className: 'fl-set-head' },
        h('label', { key: 'label', className: 'fl-set-label', htmlFor: selectId }, t(labelKey)),
        overridden
          ? h(
              'span',
              { key: 'badges', className: 'fl-set-badges' },
              h('span', { key: 'tag', className: 'fl-set-tag' }, t('settings.override')),
              h(
                'button',
                {
                  key: 'clear',
                  type: 'button',
                  className: 'fl-set-clear',
                  disabled,
                  [`data-fortisloop-settings-clear-${kind}`]: 'true',
                  onClick: onClear,
                },
                t('settings.clear'),
              ),
            )
          : null,
      )
    }

    function FortisLoopSettings(props) {
      const controller = props.controller
      const fallbackT = (key) => DICTIONARIES.en[key] ?? key
      const t = typeof props.t === 'function' ? props.t : fallbackT
      const [, setVersion] = React.useState(0)
      React.useEffect(() => {
        if (controller === undefined || controller === null) return undefined
        return controller.subscribe(() => setVersion((version) => version + 1))
      }, [controller])
      if (controller === undefined || controller === null) return null
      const state = controller.getSnapshot()
      const rootProps = {
        className: 'fl-set',
        'data-fortisloop-settings': state.formStatus,
        'data-fortisloop-settings-catalog': state.catalogStatus,
        'data-fortisloop-settings-dirty': state.dirty ? 'true' : 'false',
      }
      const status = (kind, tone, key, role = 'status', id) =>
        h(
          'p',
          {
            key: kind,
            ...(id === undefined ? {} : { id }),
            role,
            className: `fl-set-${tone}`,
            'data-fortisloop-settings-status': kind,
          },
          t(key),
        )
      const textButton = (key, attr, label, onClick, extra = {}) =>
        h(
          'button',
          { key, type: 'button', className: 'fl-set-clear', [attr]: 'true', ...extra, onClick },
          label,
        )
      const actionButton = (key, attr, className, label, disabled, onClick) =>
        h('button', { key, type: 'button', className, disabled, [attr]: 'true', onClick }, label)
      const heading = h(
        'div',
        { key: 'heading', className: 'fl-set-heading' },
        h('h2', { className: 'fl-set-title' }, t('settings.title')),
        h('p', { className: 'fl-set-intro' }, t('settings.intro')),
      )
      if (state.formStatus !== 'ready') {
        const kind = state.formStatus === 'loading' ? 'loading' : 'unavailable'
        return h(
          'div',
          rootProps,
          h('style', { key: 'style' }, SETTINGS_CSS),
          heading,
          status(kind, 'hint', state.formStatus === 'loading' ? 'settings.loading' : 'settings.unavailable'),
        )
      }
      const disabled = !state.writable || state.saving || state.conflict
      const catalogFeedback = []
      if (state.catalogStatus === 'loading') {
        catalogFeedback.push(status('catalog-loading', 'hint', 'settings.catalog.loading'))
      } else if (state.catalogStatus === 'error') {
        catalogFeedback.push(
          h(
            'div',
            { key: 'catalog-error', className: 'fl-set-catalog' },
            status('catalog-error', 'error', 'settings.catalog.error'),
            textButton(
              'catalog-retry',
              'data-fortisloop-settings-retry',
              t('settings.catalog.retry'),
              () => controller.retryCatalog(),
              { disabled: state.saving },
            ),
          ),
        )
      } else if (state.modelCount === 0) {
        catalogFeedback.push(status('catalog-empty', 'hint', 'settings.catalog.empty'))
      }
      if (state.catalogPartial) {
        catalogFeedback.push(status('catalog-partial', 'warning', 'settings.catalog.partial'))
      }

      const modelOptions = []
      const seenModelKeys = new Set()
      if (!state.baseModel || state.model === null) {
        modelOptions.push(settingsOption('follow', '', t('settings.model.follow')))
        seenModelKeys.add('')
      }
      state.groups.forEach((group, groupIndex) => {
        const options = []
        for (const model of group.models) {
          const route = { provider: group.id, model: model.id }
          const key = settingsRouteKey(route)
          if (seenModelKeys.has(key)) continue
          seenModelKeys.add(key)
          options.push(settingsOption(`model:${key}`, key, model.name))
        }
        if (options.length > 0) {
          modelOptions.push(
            h('optgroup', { key: `group:${groupIndex}:${group.id}`, label: group.name }, ...options),
          )
        }
      })
      if (state.model !== null) {
        const key = settingsRouteKey(state.model)
        if (!seenModelKeys.has(key)) {
          modelOptions.push(
            h(
              'optgroup',
              { key: 'unavailable-model', label: t('settings.model.unavailable') },
              settingsOption(`unavailable-model:${key}`, key, `${state.model.provider}/${state.model.model}`),
            ),
          )
        }
      }

      const efforts = settingsEffortCandidates(state.groups, state.model)
      const reasoningOptions = []
      const seenEfforts = new Set()
      if (!state.baseReasoning || state.reasoning === null) {
        reasoningOptions.push(settingsOption('follow', '', t('settings.reasoning.follow')))
        seenEfforts.add('')
      }
      for (const effort of efforts) {
        if (seenEfforts.has(effort.id)) continue
        seenEfforts.add(effort.id)
        reasoningOptions.push(
          settingsOption(
            `effort:${effort.id}`,
            effort.id,
            effort.id === 'off' ? t('settings.reasoning.off') : effort.name,
          ),
        )
      }
      if (state.reasoning !== null && !seenEfforts.has(state.reasoning)) {
        const found = state.model === null ? undefined : settingsFindModel(state.groups, state.model)
        const label = state.reasoning === 'off' ? t('settings.reasoning.off') : state.reasoning
        const suffix = t(
          found !== undefined ? 'settings.reasoning.unsupported' : 'settings.reasoning.unavailable',
        )
        reasoningOptions.push(
          settingsOption(
            `unavailable-effort:${state.reasoning}`,
            state.reasoning,
            `${label} · ${suffix}`,
            true,
          ),
        )
      }

      const fields = [
        h(
          'div',
          { key: 'enabled', className: 'fl-set-field' },
          h(
            'div',
            { className: 'fl-set-head' },
            h(
              'label',
              { className: 'fl-set-label', htmlFor: 'fl-settings-enabled' },
              t('settings.enabled.label'),
            ),
            h('input', {
              id: 'fl-settings-enabled',
              type: 'checkbox',
              role: 'switch',
              className: 'fl-set-switch',
              'aria-describedby': 'fl-settings-enabled-hint',
              'data-fortisloop-settings-enabled': 'true',
              checked: state.enabled,
              disabled,
              onChange: (event) => controller.stageEnabled(event.target.checked),
            }),
          ),
          h('p', { id: 'fl-settings-enabled-hint', className: 'fl-set-hint' }, t('settings.enabled.hint')),
        ),
        h(
          'div',
          { key: 'model', className: 'fl-set-field' },
          settingsFieldHead(
            'model',
            'settings.model.label',
            'fl-settings-model',
            state.modelOverridden,
            disabled,
            t,
            () => controller.stageModel(null),
          ),
          h(
            'select',
            {
              id: 'fl-settings-model',
              className: 'fl-set-select',
              'aria-label': t('settings.model.label'),
              'aria-describedby': 'fl-settings-model-hint',
              'data-fortisloop-settings-model': 'true',
              value: settingsRouteKey(state.model),
              disabled,
              onChange: (event) => {
                const route = settingsRouteFromKey(event.target.value)
                if (route !== undefined) controller.selectModel(route)
              },
            },
            ...modelOptions,
          ),
          h(
            'p',
            { id: 'fl-settings-model-hint', className: 'fl-set-hint' },
            t(state.baseModel ? 'settings.model.hintInherited' : 'settings.model.hint'),
          ),
        ),
      ]
      const reasoningNodes = [
        settingsFieldHead(
          'reasoning',
          'settings.reasoning.label',
          'fl-settings-reasoning',
          state.reasoningOverridden,
          disabled,
          t,
          () => controller.stageReasoning(null),
        ),
        h(
          'select',
          {
            key: 'select',
            id: 'fl-settings-reasoning',
            className: 'fl-set-select',
            'aria-label': t('settings.reasoning.label'),
            'aria-describedby':
              state.invalidReason === null
                ? 'fl-settings-reasoning-hint'
                : 'fl-settings-reasoning-hint fl-settings-reasoning-invalid',
            'aria-invalid': state.invalidReason === null ? undefined : true,
            'data-fortisloop-settings-reasoning': 'true',
            value: state.reasoning ?? '',
            disabled,
            onChange: (event) => {
              const effort = event.target.value
              controller.selectReasoning(effort === '' ? null : effort)
            },
          },
          ...reasoningOptions,
        ),
        h(
          'p',
          { key: 'hint', id: 'fl-settings-reasoning-hint', className: 'fl-set-hint' },
          t(state.baseReasoning ? 'settings.reasoning.hintInherited' : 'settings.reasoning.hint'),
        ),
      ]
      if (efforts.length === 0 && state.catalogStatus === 'ready' && state.model !== null) {
        reasoningNodes.push(h('p', { key: 'none', className: 'fl-set-hint' }, t('settings.reasoning.none')))
      }
      if (state.invalidReason !== null) {
        reasoningNodes.push(
          status('invalid', 'error', 'settings.invalid.reasoning', 'alert', 'fl-settings-reasoning-invalid'),
        )
      }
      fields.push(h('div', { key: 'reasoning', className: 'fl-set-field' }, ...reasoningNodes))

      const footerStatus = []
      if (state.failed) footerStatus.push(status('save-failed', 'error', 'settings.saveFailed'))
      if (state.conflict) footerStatus.push(status('conflict', 'error', 'settings.conflict'))
      if (state.saved) footerStatus.push(status('saved', 'success', 'settings.saved'))
      if ((state.dirty || state.conflict) && !state.saving) {
        footerStatus.push(
          textButton('discard', 'data-fortisloop-settings-discard', t('settings.discard'), () =>
            controller.discard(),
          ),
        )
      }
      const footer = h(
        'div',
        { key: 'footer', className: 'fl-set-footer' },
        h('div', { className: 'fl-set-footer-status' }, ...footerStatus),
        actionButton(
          'clear-all',
          'data-fortisloop-settings-clear-all',
          'fl-set-button fl-set-secondary',
          t('settings.clearAll'),
          !state.canClearAll,
          () => controller.clearAll(),
        ),
        actionButton(
          'save',
          'data-fortisloop-settings-save',
          'fl-set-button fl-set-save',
          t(state.saving ? 'settings.saving' : 'settings.save'),
          !state.canSave,
          () => {
            void controller.save()
          },
        ),
      )

      return h(
        'div',
        rootProps,
        h('style', { key: 'style' }, SETTINGS_CSS),
        heading,
        state.writable ? null : status('readonly', 'hint', 'settings.readOnly'),
        ...catalogFeedback,
        h('div', { key: 'card', className: 'fl-set-card' }, ...fields, footer),
      )
    }

    function registerFortisLoopSettings(ctx) {
      let pendingForm
      try {
        pendingForm = ctx.configForms.get(SETTINGS_NAMESPACE)
      } catch (_noSettingsForm) {
        return
      }
      if (pendingForm === undefined || pendingForm === null) return
      const controller = new FortisLoopSettingsController(pendingForm, ctx.modelDirectories)
      ctx.effect(() => () => controller.dispose(), 'fortisloop: settings controller')
      const t =
        typeof ctx.locale.bind === 'function' ? ctx.locale.bind(NS) : (key) => DICTIONARIES.en[key] ?? key
      const SettingsComponent = (props) =>
        h(FortisLoopSettings, {
          ...props,
          controller,
          t: typeof props.t === 'function' ? props.t : t,
        })
      ctx.effect(
        () =>
          ctx.configForms.whileServed([SETTINGS_NAMESPACE], () =>
            ctx.slots.inject('settings.section', () =>
              ctx.slots.register(
                {
                  name: 'settings.section',
                  id: SETTINGS_SECTION_ID,
                  order: 20,
                  label: () => t('settings.nav'),
                  locale: NS,
                },
                SettingsComponent,
              ),
            ),
          ),
        'fortisloop: settings page',
      )
    }

    return {
      inject: ['slots', 'locale', 'uiConversation'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICTIONARIES), 'fortisloop: locale')
        for (const definition of FORTISLOOP_STATUS_DEFINITIONS) {
          ctx.uiConversation.events.register(definition)
        }
        ctx.slots.inject('conversation.chat.node', () => {
          const disposers = FORTISLOOP_STATUS_KINDS.map((kind) =>
            ctx.slots.register(
              {
                name: 'conversation.chat.node',
                key: kind,
                locale: NS,
              },
              FortisLoopStatus,
            ),
          )
          return () => {
            for (const dispose of disposers) dispose()
          }
        })
        ctx.slots.inject('conversation.chat.turnTail', () =>
          ctx.slots.register(
            {
              name: 'conversation.chat.turnTail',
              id: 'fortisloop-status',
              order: 90,
              locale: NS,
            },
            FortisLoopStatus,
          ),
        )
        // Optional newer-Host surface: older DSH compositions keep the status
        // rows untouched and simply do not compose this settings page.
        if (typeof ctx.inject === 'function') {
          ctx.inject(['configForms'], (configScope) => {
            configScope.inject(['modelDirectories'], (settingsScope) => {
              registerFortisLoopSettings(settingsScope)
            })
          })
        }
      },
    }
  },
})
