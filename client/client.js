/**
 * DSH-FortisLoop Web status strip.
 *
 * A browser plugin loaded by the DSH client module loader. It registers one
 * ambient entry below the composer and polls only the current session's tiny
 * status JSON from the authenticated Host route. No session data is cached
 * beyond this component and nothing is written to the DOM outside its slot.
 */

window.__ModuleLoader__.load({
  id: 'dsh-fortisloop',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'fortisloop'
    const POLL_MS = 2_000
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
        remediating: '正在补救 · 已请求补充证据',
        'passed.verified': '验收通过 · 最新测试通过',
        'passed.not-required': '验收通过 · 证据充分',
        passed: '验收通过',
        'not-passed': '未通过 · 已停止干预',
        blocked: '受阻 · 需要你提供条件或权限',
        unverified: '未验证 · 已放行原流程',
      },
    }

    const STATE_COLORS = {
      reviewing: '--dsw-alias-brand-primary',
      remediating: '--dsw-alias-state-warn-primary',
      passed: '--dsw-alias-state-success-primary',
      'not-passed': '--dsw-alias-state-error-primary',
      blocked: '--dsw-alias-state-warn-primary',
      unverified: '--dsw-alias-state-idle-primary',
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

    function statusUrl(sessionId) {
      return `${STATUS_PATH}?sessionId=${encodeURIComponent(sessionId)}`
    }

    async function readStatus(sessionId, signal) {
      const response = await fetch(statusUrl(sessionId), {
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
      const [status, setStatus] = React.useState(null)

      React.useEffect(() => {
        if (typeof sessionId !== 'string' || sessionId.length === 0) return undefined
        let active = true
        const controller = new AbortController()
        const load = async () => {
          try {
            const next = await readStatus(sessionId, controller.signal)
            if (active) setStatus(next)
          } catch (error) {
            if (!active || (error !== null && typeof error === 'object' && error.name === 'AbortError'))
              return
            // A transient failure hides the strip; the next poll retries.
            setStatus(null)
          }
        }
        setStatus(null)
        void load()
        const timer = setInterval(() => {
          void load()
        }, POLL_MS)
        return () => {
          active = false
          clearInterval(timer)
          controller.abort()
        }
      }, [sessionId])

      const key = statusKey(status)
      if (key === null) return null
      const token = STATE_COLORS[status.state]
      const label = typeof t === 'function' ? t(key) : key
      const detail =
        typeof status.detail === 'string' && status.detail.length > 0 ? ` · ${status.detail}` : ''
      const text = `FortisLoop · ${label}${detail}`
      return h(
        'div',
        {
          role: 'status',
          'aria-live': 'polite',
          'data-fortisloop-status': status.state,
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            alignSelf: 'flex-start',
            maxWidth: '100%',
            boxSizing: 'border-box',
            padding: '3px 10px',
            borderRadius: '999px',
            border: '1px solid var(--dsw-alias-border-l1)',
            background: 'var(--dsw-alias-bg-layer-1)',
            color: 'var(--dsw-alias-label-secondary)',
            fontSize: '12px',
            lineHeight: '1.5',
          },
        },
        h('span', {
          key: 'dot',
          'aria-hidden': true,
          style: {
            width: '7px',
            height: '7px',
            borderRadius: '50%',
            flex: '0 0 auto',
            background: `var(${token})`,
          },
        }),
        h(
          'span',
          {
            key: 'label',
            title: text,
            style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
          },
          text,
        ),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICTIONARIES), 'fortisloop: locale')
        ctx.slots.inject('conversation.composer.dock', () =>
          ctx.slots.register(
            {
              name: 'conversation.composer.dock',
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
