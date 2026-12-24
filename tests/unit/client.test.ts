import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { describe, expect, it } from 'vitest'

type TreeNode = { type: string; props: Record<string, unknown>; children: unknown[] }
type StatusProps = { sessionId?: unknown; turn?: unknown; t?: (key: string) => string }
type StatusComponent = (props: StatusProps) => TreeNode | null
type FetchInit = { headers?: Record<string, string>; signal?: AbortSignal }
type FetchImpl = (url: string, init: FetchInit) => Promise<unknown>
type FetchCall = { url: string; init: FetchInit }

interface Dicts {
  en: Record<string, string>
  zh: Record<string, string>
}

interface FakeCtx {
  effect: (fn: () => unknown, label?: string) => unknown
  slots: {
    inject: (key: string, cb: () => unknown) => unknown
    register: (definition: Record<string, unknown>, component: StatusComponent) => () => void
  }
  locale: { register: (namespace: string, dicts: Dicts) => () => void }
}

interface FakePlugin {
  inject: string[]
  apply: (ctx: FakeCtx) => void
}

/**
 * A minimal hooks harness: it performs one render pass and effects on demand,
 * mirroring React's [state, setState] and dependency-based effect cleanup
 * ordering without a DOM. This is a logic test of the client plugin, not a
 * visual verification of the live Web page.
 */
class HooksHarness {
  index = 0
  effectIndex = 0
  states: unknown[] = []
  records: {
    deps: readonly unknown[] | undefined
    fn: () => unknown
    cleanup?: () => void
    fresh: boolean
  }[] = []

  readonly createElement = (
    type: unknown,
    props: Record<string, unknown> | null,
    ...children: unknown[]
  ): TreeNode => ({
    type: typeof type === 'string' ? type : String(type),
    props: props ?? {},
    children,
  })

  readonly useState = <T>(initial: T): readonly [T, (next: T | ((previous: T) => T)) => void] => {
    const slot = this.index++
    if (!(slot in this.states)) this.states[slot] = initial
    const set = (next: T | ((previous: T) => T)): void => {
      const previous = this.states[slot] as T
      this.states[slot] = typeof next === 'function' ? (next as (value: T) => T)(previous) : next
    }
    return [this.states[slot] as T, set] as const
  }

  readonly useEffect = (fn: () => unknown, deps?: readonly unknown[]): void => {
    const slot = this.effectIndex++
    const previous = this.records[slot]
    const changed =
      previous === undefined ||
      deps === undefined ||
      previous.deps === undefined ||
      deps.length !== previous.deps.length ||
      deps.some((dep, index) => !Object.is(dep, previous.deps?.[index]))
    if (!changed) return
    previous?.cleanup?.()
    this.records[slot] = { deps, fn, fresh: true }
  }

  render(component: StatusComponent, props: StatusProps): TreeNode | null {
    this.index = 0
    this.effectIndex = 0
    return component(props)
  }

  runEffects(): void {
    for (const record of this.records) {
      if (!record.fresh) continue
      record.fresh = false
      const cleanup = record.fn()
      if (typeof cleanup === 'function') record.cleanup = cleanup as () => void
    }
  }

  unmount(): void {
    for (const record of this.records) record.cleanup?.()
  }
}

const flush = async (): Promise<void> => {
  for (let index = 0; index < 8; index += 1) await Promise.resolve()
}

function at<T>(items: readonly T[], index: number): T {
  const value = items[index]
  if (value === undefined) throw new Error(`expected an item at index ${index}`)
  return value
}

function loadClientModule(fetchImpl?: FetchImpl): {
  entry: { id: string; factory: (require: (name: string) => unknown) => FakePlugin }
  requests: FetchCall[]
} {
  const source = readFileSync(new URL('../../client/client.js', import.meta.url), 'utf8')
  const requests: FetchCall[] = []
  const sandbox: Record<string, unknown> = {
    console,
    AbortController,
    fetch: (url: string, init: FetchInit) => {
      requests.push({ url, init })
      if (fetchImpl === undefined) return Promise.reject(new Error('fetch not configured'))
      return fetchImpl(url, init)
    },
    window: {
      __ModuleLoader__: {
        load(entry: unknown) {
          sandbox['entry'] = entry
        },
      },
    },
  }
  vm.runInNewContext(source, sandbox, { filename: 'client/client.js' })
  return {
    entry: sandbox['entry'] as {
      id: string
      factory: (require: (name: string) => unknown) => FakePlugin
    },
    requests,
  }
}

function mountClient(
  harness: HooksHarness,
  fetchImpl?: FetchImpl,
): {
  plugin: FakePlugin
  component: StatusComponent
  locales: { namespace: string; dicts: Dicts }[]
  injections: string[]
  definitions: Record<string, unknown>[]
  disposers: (() => void)[]
  requests: FetchCall[]
} {
  const { entry, requests } = loadClientModule(fetchImpl)
  const react = {
    createElement: harness.createElement,
    useState: harness.useState,
    useEffect: harness.useEffect,
  }
  const plugin = entry.factory((name) => {
    if (name === 'react') return react
    throw new Error(`unexpected client require: ${name}`)
  })
  const locales: { namespace: string; dicts: Dicts }[] = []
  const injections: string[] = []
  const definitions: Record<string, unknown>[] = []
  const disposers: (() => void)[] = []
  let component: StatusComponent | undefined
  const ctx: FakeCtx = {
    effect(fn) {
      const result = fn()
      if (typeof result === 'function') disposers.push(result as () => void)
      return result
    },
    slots: {
      inject(key, cb) {
        injections.push(key)
        return cb()
      },
      register(definition, registered) {
        definitions.push(definition)
        component = registered
        return () => undefined
      },
    },
    locale: {
      register(namespace, dicts) {
        locales.push({ namespace, dicts })
        return () => undefined
      },
    },
  }
  plugin.apply(ctx)
  if (component === undefined) throw new Error('client plugin registered no component')
  return { plugin, component, locales, injections, definitions, disposers, requests }
}

function labelOf(tree: TreeNode | null): string {
  if (tree === null) return ''
  const label = tree.children[1] as TreeNode | undefined
  return typeof label?.children[0] === 'string' ? label.children[0] : ''
}

function responseWith(status: unknown): FetchImpl {
  return async () => ({
    ok: true,
    json: async () => ({ status }),
  })
}

describe('in-reply review row client plugin', () => {
  it('registers one turnTail row and bilingual dictionaries using 修复 wording', () => {
    const harness = new HooksHarness()
    const mounted = mountClient(harness)
    expect(mounted.plugin.inject).toEqual(['slots', 'locale'])
    expect(mounted.injections).toEqual(['conversation.chat.turnTail'])
    expect(mounted.definitions).toEqual([
      {
        name: 'conversation.chat.turnTail',
        id: 'fortisloop-status',
        order: 90,
        locale: 'fortisloop',
      },
    ])
    const packageJson = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
      dsh: { client: { inject: string[] } }
    }
    expect(packageJson.dsh.client.inject).toEqual(['@deepseek-ai/dsh-client-ui-chat'])

    expect(mounted.locales).toHaveLength(1)
    const { namespace, dicts } = at(mounted.locales, 0)
    expect(namespace).toBe('fortisloop')
    expect(Object.keys(dicts).sort()).toEqual(['en', 'zh'])
    expect(Object.keys(dicts.en).sort()).toEqual(Object.keys(dicts.zh).sort())
    expect(dicts.zh.reviewing).toBe('正在验收…')
    expect(dicts.zh.remediating).toBe('正在修复 · 已请求补充证据')
    expect(dicts.zh['passed.verified']).toBe('验收通过 · 最新测试通过')
    expect(dicts.zh['passed.not-required']).toBe('验收通过 · 证据充分')
    expect(dicts.zh['not-passed']).toBe('未通过 · 已停止干预')
    expect(dicts.zh.blocked).toBe('受阻 · 需要你提供条件或权限')
    expect(dicts.zh.unverified).toBe('未验证 · 已放行原流程')
    expect(dicts.en['passed.verified']).toBe('Check passed · latest tests passed')
    expect(dicts.en['not-passed']).toBe('Not passed · intervention stopped')
    for (const value of [...Object.values(dicts.en), ...Object.values(dicts.zh)]) {
      expect(value.trim().length).toBeGreaterThan(0)
      expect(value).not.toContain('补救')
    }
  })

  it('fetches once for its own turn and renders a process-style row in the reply', async () => {
    const harness = new HooksHarness()
    const mounted = mountClient(harness, responseWith({ state: 'passed', turn: 1, tests: 'verified' }))
    const t = (key: string): string => mounted.locales[0]?.dicts.en[key] ?? key
    const props: StatusProps = { sessionId: 'cart-session', turn: { turn: 1 }, t }

    expect(harness.render(mounted.component, props)).toBeNull()
    harness.runEffects()
    expect(mounted.requests).toHaveLength(1)
    expect(at(mounted.requests, 0).url).toBe('api/fortisloop.status?sessionId=cart-session&turn=1')
    expect(at(mounted.requests, 0).init.headers).toEqual({ accept: 'application/json' })
    expect(at(mounted.requests, 0).init.signal).toBeInstanceOf(AbortSignal)

    await flush()
    const tree = harness.render(mounted.component, props)
    expect(tree?.type).toBe('div')
    // Persistent reply history stays plain text, not a live region per turn.
    expect(tree?.props.role).toBeUndefined()
    expect(tree?.props['aria-live']).toBeUndefined()
    expect(tree?.props['data-fortisloop-status']).toBe('passed')
    expect(labelOf(tree)).toBe('FortisLoop · Check passed · latest tests passed')

    const rowStyle = tree?.props.style as Record<string, string>
    expect(rowStyle.display).toBe('flex')
    expect(rowStyle.gap).toBe('6px')
    expect(rowStyle.color).toContain('--dsw-alias-label-tertiary')
    expect(rowStyle.color).toContain('--dsw-alias-label-secondary')
    expect(rowStyle.fontSize).toBe('var(--dsh-content-font-size, 14px)')
    expect(rowStyle.lineHeight).toContain('24px')
    expect(rowStyle.borderRadius).toBeUndefined()
    expect(rowStyle.background).toBeUndefined()
    expect(rowStyle.padding).toBeUndefined()

    const icon = tree?.children[0] as TreeNode
    expect(icon.type).toBe('span')
    expect(icon.props['aria-hidden']).toBe(true)
    const glyph = icon.children[0] as TreeNode
    expect(glyph.type).toBe('svg')
    expect(glyph.children).toHaveLength(2)
    const label = tree?.children[1] as TreeNode
    expect(label.props.title).toBe('FortisLoop · Check passed · latest tests passed')
    expect((label.props.style as Record<string, string>).textOverflow).toBe('ellipsis')

    // A rerender with the same session and turn does not start another request.
    harness.render(mounted.component, props)
    harness.runEffects()
    expect(mounted.requests).toHaveLength(1)
    expect(at(mounted.requests, 0).init.signal?.aborted).toBe(false)
    harness.unmount()
    expect(at(mounted.requests, 0).init.signal?.aborted).toBe(true)
  })

  it('reads the turn number directly when a harness supplies a plain number', async () => {
    const harness = new HooksHarness()
    const mounted = mountClient(harness, responseWith({ state: 'blocked', turn: 4 }))
    expect(harness.render(mounted.component, { sessionId: 's', turn: 4, t: (key) => key })).toBeNull()
    harness.runEffects()
    await flush()
    const tree = harness.render(mounted.component, { sessionId: 's', turn: 4, t: (key) => key })
    expect(labelOf(tree)).toBe('FortisLoop · blocked')
    expect(at(mounted.requests, 0).url).toBe('api/fortisloop.status?sessionId=s&turn=4')
  })

  it('shows detail inline and in the title for not-passed and blocked states', async () => {
    const detail = '请补充最新修改之后的回归测试结果。'
    const harness = new HooksHarness()
    const mounted = mountClient(harness, responseWith({ state: 'not-passed', turn: 3, detail }))
    const props: StatusProps = {
      sessionId: 's',
      turn: { turn: 3 },
      t: (key) => mounted.locales[0]?.dicts.zh[key] ?? key,
    }
    harness.render(mounted.component, props)
    harness.runEffects()
    await flush()
    const tree = harness.render(mounted.component, props)
    if (tree === null) throw new Error('expected the in-reply status row')
    expect(labelOf(tree)).toBe(`FortisLoop · 未通过 · 已停止干预 · ${detail}`)
    expect((tree.children[1] as TreeNode).props.title).toBe(`FortisLoop · 未通过 · 已停止干预 · ${detail}`)
  })

  it('hides the row when the route answers for a different turn or with no state', async () => {
    const harness = new HooksHarness()
    const mounted = mountClient(harness, responseWith({ state: 'passed', turn: 2, tests: 'verified' }))
    const props: StatusProps = { sessionId: 's', turn: { turn: 1 }, t: (key) => key }
    harness.render(mounted.component, props)
    harness.runEffects()
    await flush()
    expect(harness.render(mounted.component, props)).toBeNull()

    const emptyHarness = new HooksHarness()
    const empty = mountClient(emptyHarness, responseWith(null))
    emptyHarness.render(empty.component, props)
    emptyHarness.runEffects()
    await flush()
    expect(emptyHarness.render(empty.component, props)).toBeNull()
  })

  it.each([
    ['reviewing', undefined, 'en', 'FortisLoop · Reviewing evidence…'],
    ['remediating', undefined, 'en', 'FortisLoop · Remediating · gaps sent to the agent'],
    ['remediating', undefined, 'zh', 'FortisLoop · 正在修复 · 已请求补充证据'],
    ['blocked', undefined, 'en', 'FortisLoop · Blocked · needs your input or permission'],
    ['not-passed', undefined, 'en', 'FortisLoop · Not passed · intervention stopped'],
    ['unverified', undefined, 'en', 'FortisLoop · Unverified · original flow continued'],
    ['passed', undefined, 'en', 'FortisLoop · Check passed'],
    ['passed', 'verified', 'zh', 'FortisLoop · 验收通过 · 最新测试通过'],
    ['passed', 'not-required', 'zh', 'FortisLoop · 验收通过 · 证据充分'],
  ] as [string, string | undefined, 'en' | 'zh', string][])(
    'maps state %s/%s to a localized label in %s',
    async (state, tests, language, expected) => {
      const harness = new HooksHarness()
      const mounted = mountClient(
        harness,
        responseWith({ state, turn: 1, ...(tests === undefined ? {} : { tests }) }),
      )
      const t = (key: string): string => mounted.locales[0]?.dicts[language][key] ?? key
      const props: StatusProps = { sessionId: 's', turn: { turn: 1 }, t }
      expect(harness.render(mounted.component, props)).toBeNull()
      harness.runEffects()
      await flush()
      const tree = harness.render(mounted.component, props)
      expect(labelOf(tree)).toBe(expected)
      expect(typeof tree?.props['data-fortisloop-status']).toBe('string')
      harness.unmount()
    },
  )

  it('hides the row for missing session/turn data and transient fetch failures', async () => {
    const harness = new HooksHarness()
    const mounted = mountClient(harness, async () => {
      throw new Error('network down')
    })
    const t = (key: string): string => key
    for (const props of [
      { sessionId: '', turn: { turn: 1 }, t },
      { sessionId: 's', turn: { turn: 0 }, t },
      { sessionId: 's', turn: undefined, t },
      { sessionId: 's', turn: { turn: 'one' }, t },
    ] satisfies StatusProps[]) {
      expect(harness.render(mounted.component, props)).toBeNull()
      harness.runEffects()
      await flush()
    }
    expect(mounted.requests).toHaveLength(0)

    const valid: StatusProps = { sessionId: 's', turn: { turn: 1 }, t }
    harness.render(mounted.component, valid)
    harness.runEffects()
    await flush()
    expect(harness.render(mounted.component, valid)).toBeNull()
    expect(mounted.requests).toHaveLength(1)
    harness.unmount()
  })
})
