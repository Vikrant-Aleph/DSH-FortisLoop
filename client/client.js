/**
 * DSH-FortisLoop in-reply review row.
 *
 * A browser plugin loaded by the DSH client module loader. It registers one
 * static row into the chat view's completed-turn tail list. The row reads the
 * one turn's tiny status JSON from the authenticated Host route when its reply
 * renders, and uses the same compact row rhythm as DSH's own process summaries.
 * Nothing is written to the DOM outside its slot and message text is untouched.
 */

window.__ModuleLoader__.load({
  id: 'dsh-fortisloop',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'fortisloop'
    const STATUS_PATH = 'api/fortisloop.status'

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
      },
    }

    const ROW_STYLE = {
      display: 'flex',
      alignItems: 'center',
      gap: '6px',
      maxWidth: '100%',
      minWidth: 0,
      color: 'var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))',
      font: 'inherit',
      fontSize: 'var(--dsh-content-font-size, 14px)',
      lineHeight: 'calc(24px + var(--dsh-content-font-delta, 0px))',
      textAlign: 'left',
    }
    const LEADING_STYLE = {
      position: 'relative',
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

    function turnNumber(turn) {
      if (typeof turn === 'number' && Number.isFinite(turn)) return turn
      if (
        turn !== null &&
        typeof turn === 'object' &&
        typeof turn.turn === 'number' &&
        Number.isFinite(turn.turn)
      ) {
        return turn.turn
      }
      return null
    }

    function statusUrl(sessionId, turn) {
      return `${STATUS_PATH}?sessionId=${encodeURIComponent(sessionId)}&turn=${turn}`
    }

    async function readStatus(sessionId, turn, signal) {
      const response = await fetch(statusUrl(sessionId, turn), {
        headers: { accept: 'application/json' },
        signal,
      })
      if (!response.ok) return null
      const body = await response.json()
      return body !== null && typeof body === 'object' && body.status !== undefined ? body.status : null
    }

    function FortisLoopStatus(props) {
      const sessionId = props.sessionId
      const t = props.t
      const turn = turnNumber(props.turn)
      const [status, setStatus] = React.useState(null)

      React.useEffect(() => {
        if (typeof sessionId !== 'string' || sessionId.length === 0 || turn === null || turn < 1) {
          return undefined
        }
        let active = true
        const controller = new AbortController()
        const load = async () => {
          try {
            const next = await readStatus(sessionId, turn, controller.signal)
            if (active) setStatus(next !== null && next.turn === turn ? next : null)
          } catch (error) {
            if (!active || (error !== null && typeof error === 'object' && error.name === 'AbortError'))
              return
            setStatus(null)
          }
        }
        setStatus(null)
        void load()
        return () => {
          active = false
          controller.abort()
        }
      }, [sessionId, turn])

      const key = statusKey(status)
      if (key === null) return null
      const label = typeof t === 'function' ? t(key) : key
      const detail =
        typeof status.detail === 'string' && status.detail.length > 0 ? ` · ${status.detail}` : ''
      const text = `FortisLoop · ${label}${detail}`
      return h(
        'div',
        {
          'data-fortisloop-status': status.state,
          style: ROW_STYLE,
        },
        h(
          'span',
          { key: 'icon', 'aria-hidden': true, style: LEADING_STYLE },
          h(
            'svg',
            {
              viewBox: '0 0 16 16',
              fill: 'none',
              stroke: 'currentColor',
              strokeWidth: 1.4,
              'aria-hidden': true,
              focusable: 'false',
              style: {
                display: 'block',
                width: 'calc(14px + var(--dsh-content-font-delta, 0px))',
                height: 'calc(14px + var(--dsh-content-font-delta, 0px))',
              },
            },
            h('circle', { cx: 5.8, cy: 8, r: 3.3 }),
            h('circle', { cx: 10.2, cy: 8, r: 3.3 }),
          ),
        ),
        h('span', { key: 'label', title: text, style: LABEL_STYLE }, text),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICTIONARIES), 'fortisloop: locale')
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
