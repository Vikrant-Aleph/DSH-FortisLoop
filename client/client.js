/**
 * DSH-FortisLoop in-reply status history.
 *
 * A browser plugin loaded by the DSH client module loader. It registers one
 * Conversation Definition that contributes a plain chat row to each turn, and
 * a keyed view for that row. While the turn is open the view polls the one
 * turn's small status history from the authenticated Host route; after the
 * turn closes it reads once. Every published transition stays as a muted row
 * in that reply, without an icon or any live-region semantics of its own.
 */

window.__ModuleLoader__.load({
  id: 'dsh-fortisloop',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'fortisloop'
    const NODE_KIND = 'fortisloop-status'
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
        remediating: 'Remediating · gaps sent to the agent',
        'passed.verified': 'Check passed · latest tests passed',
        'passed.not-required': 'Check passed · evidence supports completion',
        passed: 'Check passed',
        'not-passed': 'Not passed · intervention stopped',
        blocked: 'Blocked · needs your input or permission',
        unverified: 'Unverified · original flow continued',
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
      },
      zh: {
        reviewing: '正在验收…',
        remediating: '正在修复 · 已请求补充证据',
        'passed.verified': '验收通过 · 最新测试通过',
        'passed.not-required': '验收通过 · 证据充分',
        passed: '验收通过',
        'not-passed': '未通过 · 已停止干预',
        blocked: '受阻 · 需要你提供条件或权限',
        unverified: '未验证 · 已放行原流程',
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
      paddingLeft: 'calc(22px + var(--dsh-content-font-delta, 0px))',
    }
    const CHILD_STYLE = {
      ...ROW_STYLE,
      color: 'var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))',
    }

    function statusKey(status) {
      if (status === null || typeof status !== 'object') return null
      if (status.state === 'passed') {
        if (status.tests === 'verified') return 'passed.verified'
        if (status.tests === 'not-required') return 'passed.not-required'
        return 'passed'
      }
      if (status.state === 'reviewing' || status.state === 'remediating') return status.state
      if (status.state === 'not-passed' || status.state === 'blocked' || status.state === 'unverified') {
        return status.state
      }
      return null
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

    /** One row context per turn; its anchor follows the latest turn event. */
    const FORTISLOOP_STATUS_DEFINITION = {
      kind: NODE_KIND,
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
        return { turn: match.event.data.turn, lastSeq: match.event.seq, closed: false }
      },
      update(context, match) {
        const event = match.event
        const lastSeq = Math.max(event.seq, context.state.lastSeq)
        const closed = context.state.closed || event.type === 'turn/end'
        if (lastSeq === context.state.lastSeq && closed === context.state.closed) return context.state
        return { ...context.state, lastSeq, closed }
      },
      buildViewNode(context) {
        const state = context.state
        if (state === undefined || context.start === undefined) return null
        // Never withdraw a materialized node: the assembler rejects null after
        // it previously built this key. A closed turn keeps the node registered
        // as hidden; visible history then comes from the turnTail entry, and
        // built-in lastContent/action logic stays anchored on the assistant.
        return {
          key: context.key,
          kind: NODE_KIND,
          id: context.id,
          target: 'chat',
          anchorSeq: state.lastSeq + 0.06,
          location: context.start.location,
          visibility: state.closed ? 'hidden' : 'visible',
          data: { turn: state.turn, closed: state.closed },
        }
      },
    }

    function FortisLoopStatus(props) {
      const sessionId = props.sessionId
      const t = props.t
      const node = props.node
      const data = node !== null && typeof node === 'object' ? node.data : undefined
      const nodeTurn =
        data !== null && typeof data === 'object' && typeof data.turn === 'number' ? data.turn : undefined
      const turn = nodeTurn ?? turnNumberOf(props.turn)
      // A closed-turn entry comes from the turnTail slot rather than a live node.
      const closed = data === undefined || data === null ? true : data.closed === true
      const [history, setHistory] = React.useState([])
      const [expanded, setExpanded] = React.useState({})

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
      const rows = []
      for (let index = 0; index < history.length; index += 1) {
        const status = history[index]
        const key = statusKey(status)
        if (key === null) continue
        const label = typeof t === 'function' ? t(key) : key
        const detail =
          typeof status.detail === 'string' && status.detail.length > 0 ? ` · ${status.detail}` : ''
        const text = `FortisLoop · ${label}${detail}`
        const activities = Array.isArray(status.activities)
          ? status.activities.filter(
              (activity) =>
                activity !== null &&
                typeof activity === 'object' &&
                typeof activity.kind === 'string' &&
                ACTIVITY_KINDS.has(activity.kind) &&
                typeof activity.text === 'string' &&
                activity.text.length > 0,
            )
          : []
        if (activities.length === 0) {
          rows.push(
            h(
              'div',
              {
                key: `${index}:${status.state}`,
                'data-fortisloop-row': status.state,
                title: text,
                style: ROW_STYLE,
              },
              text,
            ),
          )
          continue
        }
        const open = expanded[index] === true
        const children = open
          ? h(
              'div',
              { key: 'children', style: CHILDREN_STYLE },
              activities.map((activity, childIndex) => {
                const labelKey = `activity.${activity.kind}`
                const action = typeof t === 'function' ? t(labelKey) : labelKey
                const childText = `${action} · ${activity.text}`
                return h(
                  'div',
                  {
                    key: `${childIndex}:${activity.kind}`,
                    'data-fortisloop-activity': activity.kind,
                    title: childText,
                    style: CHILD_STYLE,
                  },
                  childText,
                )
              }),
            )
          : null
        rows.push(
          h(
            'div',
            {
              key: `${index}:${status.state}`,
              'data-fortisloop-row': status.state,
              'data-fortisloop-group': 'true',
              style: GROUP_STYLE,
            },
            h(
              'button',
              {
                type: 'button',
                'aria-expanded': open,
                'data-fortisloop-toggle': status.state,
                title: text,
                style: HEADER_STYLE,
                onClick: () => setExpanded((previous) => ({ ...previous, [index]: !previous[index] })),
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
          ),
        )
      }
      if (rows.length === 0) return null
      return h(
        'div',
        {
          'data-fortisloop-status': history[history.length - 1]?.state,
          'data-fortisloop-turn': turn,
          style: ROWS_STYLE,
        },
        rows,
      )
    }

    return {
      inject: ['slots', 'locale', 'uiConversation'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICTIONARIES), 'fortisloop: locale')
        ctx.uiConversation.events.register(FORTISLOOP_STATUS_DEFINITION)
        ctx.slots.inject('conversation.chat.node', () =>
          ctx.slots.register(
            {
              name: 'conversation.chat.node',
              key: NODE_KIND,
              locale: NS,
            },
            FortisLoopStatus,
          ),
        )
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
