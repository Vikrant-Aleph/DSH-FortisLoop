/**
 * DSH-FortisLoop in-reply status history.
 *
 * A browser plugin loaded by the DSH client module loader. It registers one
 * Conversation Definition per possible verification attempt and a keyed Chat
 * view for each slot. A slot materializes at its attempt's stop boundary so
 * native main-Agent repair steps can remain between verification rows. While
 * open, the views poll the turn's small status history; a failed attempt's row
 * updates in place to its failure prompt, and the last attempt's outcome is
 * rendered by the turnTail entry rather than as an extra final row. The rows
 * are muted, without an icon or any live-region semantics of their own.
 */

window.__ModuleLoader__.load({
  id: 'dsh-fortisloop',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'fortisloop'
    const NODE_KIND_PREFIX = 'fortisloop-status'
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
      .fl-act-chevron svg { transition: transform 100ms ease; }
      .fl-act-row[aria-expanded="true"] .fl-act-chevron svg { transform: rotate(180deg); }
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
      @media (prefers-reduced-motion: reduce) { .fl-act-row, .fl-act-icon, .fl-act-chevron, .fl-act-chevron svg { transition: none; } }
    `

    function glyphSvg(children) {
      return h(
        'svg',
        {
          viewBox: '0 0 16 16',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.4,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
          focusable: 'false',
        },
        children,
      )
    }

    function activityGlyph(kind) {
      if (kind === 'thinking') {
        return glyphSvg(h('path', { d: 'M8 2.2l1.3 4.5L14 8l-4.7 1.3L8 13.8 6.7 9.3 2 8l4.7-1.3z' }))
      }
      if (kind === 'commands') {
        return glyphSvg([
          h('path', { key: 'prompt', d: 'M3 4.5l4 3.5-4 3.5' }),
          h('path', { key: 'line', d: 'M8.5 11.5h4.5' }),
        ])
      }
      if (kind === 'read' || kind === 'write' || kind === 'edit') {
        if (kind !== 'read') {
          return glyphSvg([
            h('path', { key: 'body', d: 'M3 13l1-3 6.5-6.5 2 2L6 12l-3 1z' }),
            h('path', { key: 'tip', d: 'M9 4l2 2' }),
          ])
        }
        return glyphSvg([
          h('path', { key: 'page', d: 'M4 2.5h5l3 3V13.5H4z' }),
          h('path', { key: 'line1', d: 'M6.5 8h4' }),
          h('path', { key: 'line2', d: 'M6.5 10.5h4' }),
        ])
      }
      if (kind === 'search') {
        return glyphSvg([
          h('circle', { key: 'ring', cx: 6.5, cy: 6.5, r: 3.6 }),
          h('path', { key: 'handle', d: 'M9.2 9.2l4 4' }),
        ])
      }
      if (kind === 'webSearch' || kind === 'webFetch') {
        return glyphSvg([
          h('circle', { key: 'globe', cx: 8, cy: 8, r: 5 }),
          h('path', { key: 'equator', d: 'M3 8h10' }),
          h('path', { key: 'meridian', d: 'M8 3c2.2 1.8 2.2 8.2 0 10M8 3c-2.2 1.8-2.2 8.2 0 10' }),
        ])
      }
      if (kind === 'subagents') {
        return glyphSvg([
          h('circle', { key: 'a', cx: 4.5, cy: 5, r: 1.8 }),
          h('circle', { key: 'b', cx: 11.5, cy: 11, r: 1.8 }),
          h('path', { key: 'link', d: 'M6 6l3.8 4.1' }),
        ])
      }
      return glyphSvg([
        h('path', { key: 'hex', d: 'M8 2l4.5 2.6v6.8L8 14l-4.5-2.6V4.6z' }),
        h('circle', { key: 'core', cx: 8, cy: 8, r: 1.6 }),
      ])
    }

    function chevronGlyph() {
      return glyphSvg(h('path', { d: 'M4 6l4 4 4-4' }))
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
      const leading = [h('span', { key: 'icon', className: 'fl-act-icon' }, activityGlyph(activity.kind))]
      if (expandable) {
        leading.push(h('span', { key: 'chevron', className: 'fl-act-chevron' }, chevronGlyph()))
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
      if (!response.ok) return []
      const body = await response.json()
      if (body === null || typeof body !== 'object') return []
      if (Array.isArray(body.history)) {
        return body.history.filter(
          (entry) => entry !== null && typeof entry === 'object' && entry.turn === turn,
        )
      }
      // Compatibility with a Host that predates histories: show its latest status
      // only when it belongs to this turn.
      const status = body.status
      return status !== null && typeof status === 'object' && status.turn === turn ? [status] : []
    }

    function sameHistory(left, right) {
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
      if (!Array.isArray(history) || reviewIndex < 0 || reviewIndex >= history.length) return null
      const review = history[reviewIndex]
      if (review === null || typeof review !== 'object' || review.state !== 'reviewing') return null
      const activities = validActivitiesOf(review)
      let terminal
      let repair
      for (let index = reviewIndex + 1; index < history.length; index += 1) {
        const next = history[index]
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
      if (!Array.isArray(history)) return -1
      let ordinal = 0
      for (let index = 0; index < history.length; index += 1) {
        const entry = history[index]
        if (entry !== null && typeof entry === 'object' && entry.state === 'reviewing') {
          ordinal += 1
          if (ordinal === slot) return index
        }
      }
      return -1
    }

    /** The turnTail shows the outcome of the turn's last verification attempt. */
    function tailView(history) {
      if (!Array.isArray(history) || history.length === 0) return null
      let lastReviewIndex = -1
      for (let index = 0; index < history.length; index += 1) {
        const entry = history[index]
        if (entry !== null && typeof entry === 'object' && entry.state === 'reviewing') {
          lastReviewIndex = index
        }
      }
      if (lastReviewIndex >= 0) return outcomeFor(history, lastReviewIndex)
      for (let index = history.length - 1; index >= 0; index -= 1) {
        const entry = history[index]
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

    const FORTISLOOP_STATUS_DEFINITIONS = REVIEW_SLOT_KINDS.map((_, index) =>
      createReviewNodeDefinition(index + 1),
    )

    function FortisLoopStatus(props) {
      const sessionId = props.sessionId
      const t = props.t
      const node = props.node
      const hasNode = node !== null && node !== undefined && typeof node === 'object'
      const data = hasNode ? node.data : undefined
      const nodeTurn =
        data !== null && typeof data === 'object' && typeof data.turn === 'number' ? data.turn : undefined
      const slot =
        data !== null &&
        typeof data === 'object' &&
        typeof data.slot === 'number' &&
        Number.isSafeInteger(data.slot) &&
        data.slot >= 1 &&
        data.slot <= MAX_REVIEW_SLOTS
          ? data.slot
          : undefined
      const turn = nodeTurn ?? turnNumberOf(props.turn)
      // A closed-turn entry comes from the turnTail slot rather than a live node.
      const closed = hasNode ? data.closed === true : true
      const inline = hasNode && slot !== undefined
      const [history, setHistory] = React.useState([])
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
        const load = async () => {
          if (inFlight) return
          inFlight = true
          try {
            const next = await readHistory(sessionId, turn, controller.signal)
            if (active) setHistory((previous) => (sameHistory(previous, next) ? previous : next))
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
        if (!closed) {
          timer = setInterval(() => {
            void load()
          }, POLL_MS)
        }
        return () => {
          active = false
          if (timer !== undefined) clearInterval(timer)
          controller.abort()
        }
      }, [sessionId, turn, closed])

      if (!Array.isArray(history) || history.length === 0) return null
      if (hasNode && !inline) return null
      let view = null
      if (inline) {
        const reviewIndex = reviewIndexAt(history, slot)
        view = reviewIndex < 0 ? null : outcomeFor(history, reviewIndex)
      } else {
        view = tailView(history)
      }
      if (view === null) return null
      if (closed && view.rowState === 'reviewing') return null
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
            h(
              'span',
              { key: 'chevron', 'aria-hidden': true, style: CHEVRON_BOX_STYLE },
              h(
                'svg',
                {
                  viewBox: '0 0 16 16',
                  width: '14',
                  height: '14',
                  fill: 'none',
                  stroke: 'currentColor',
                  strokeWidth: 1.4,
                  'aria-hidden': true,
                  focusable: 'false',
                  style: {
                    display: 'block',
                    width: 'calc(14px + var(--dsh-content-font-delta, 0px))',
                    height: 'calc(14px + var(--dsh-content-font-delta, 0px))',
                    transform: open ? 'rotate(180deg)' : undefined,
                  },
                },
                h('path', { d: 'M4 6l4 4 4-4', strokeLinecap: 'round', strokeLinejoin: 'round' }),
              ),
            ),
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
          ...(inline ? { 'data-fortisloop-slot': slot } : {}),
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
          const disposers = REVIEW_SLOT_KINDS.map((kind) =>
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
