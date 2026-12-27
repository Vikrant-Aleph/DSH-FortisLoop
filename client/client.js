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
      },
    }
  },
})
