import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { describe, expect, it } from 'vitest'

type TreeNode = { type: string; props: Record<string, unknown>; children: unknown[] }
type StatusProps = { sessionId?: unknown; t?: (key: string) => string }
type StatusComponent = (props: StatusProps) => TreeNode | null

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
    type: string,
    props: Record<string, unknown>,
    ...children: unknown[]
  ): TreeNode => ({
    type,
    props,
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

function loadClientModule(): {
  entry: { id: string; factory: (require: (name: string) => unknown) => FakePlugin }
} {
  const source = readFileSync(new URL('../../client/client.js', import.meta.url), 'utf8')
  const sandbox: Record<string, unknown> = {
    console,
    AbortController,
    fetch: () => Promise.reject(new Error('fetch not configured')),
    setInterval: () => 0,
    clearInterval: () => undefined,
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
    entry: sandbox['entry'] as { id: string; factory: (require: (name: string) => unknown) => FakePlugin },
  }
}

function mountClient(harness: HooksHarness): {
  plugin: FakePlugin
  component: StatusComponent
  locales: { namespace: string; dicts: Dicts }[]
  injections: string[]
  definitions: Record<string, unknown>[]
  disposers: (() => void)[]
} {
  const client = loadClientModule()
  const react = {
    createElement: harness.createElement,
    useState: harness.useState,
    useEffect: harness.useEffect,
  }
  const plugin = client.entry.factory((name) => {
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
  return { plugin, component, locales, injections, definitions, disposers }
}

function labelOf(tree: TreeNode | null): string {
  if (tree === null) return ''
  const label = tree.children[1] as TreeNode | undefined
  return typeof label?.children[0] === 'string' ? label.children[0] : ''
}

describe('Web status strip client plugin', () => {
  it('declares the module loader id, registers one dock entry and bilingual dictionaries', () => {
    const harness = new HooksHarness()
    const mounted = mountClient(harness)
    expect(mounted.plugin.inject).toEqual(['slots', 'locale'])
    expect(mounted.injections).toEqual(['conversation.composer.dock'])
    expect(mounted.definitions).toEqual([
      {
        name: 'conversation.composer.dock',
        id: 'fortisloop-status',
        order: 90,
        locale: 'fortisloop',
      },
    ])
    expect(mounted.locales).toHaveLength(1)
    const { namespace, dicts } = at(mounted.locales, 0)
    expect(namespace).toBe('fortisloop')
    expect(Object.keys(dicts).sort()).toEqual(['en', 'zh'])
    expect(Object.keys(dicts.en).sort()).toEqual(Object.keys(dicts.zh).sort())
    expect(dicts.zh.reviewing).toBe('正在验收…')
    expect(dicts.zh.remediating).toBe('正在补救 · 已请求补充证据')
    expect(dicts.zh['passed.verified']).toBe('验收通过 · 最新测试通过')
    expect(dicts.zh['passed.not-required']).toBe('验收通过 · 证据充分')
    expect(dicts.zh['not-passed']).toBe('未通过 · 已停止干预')
    expect(dicts.zh.blocked).toBe('受阻 · 需要你提供条件或权限')
    expect(dicts.zh.unverified).toBe('未验证 · 已放行原流程')
    expect(dicts.en['passed.verified']).toBe('Check passed · latest tests passed')
    expect(dicts.en['not-passed']).toBe('Not passed · intervention stopped')
    for (const value of [...Object.values(dicts.en), ...Object.values(dicts.zh)]) {
      expect(value.trim().length).toBeGreaterThan(0)
    }
  })

  it('initially renders nothing, polls the authenticated route every 2s, and renders localized states', async () => {
    const source = readFileSync(new URL('../../client/client.js', import.meta.url), 'utf8')
    const harness = new HooksHarness()
    const react = {
      createElement: harness.createElement,
      useState: harness.useState,
      useEffect: harness.useEffect,
    }
    const registered: StatusComponent[] = []
    const locales: Dicts[] = []
    const intervals: { callback: () => void; delay: number; cleared: boolean }[] = []
    const requests: { url: string; init: { headers?: Record<string, string>; signal?: AbortSignal } }[] = []
    let nextResponse: () => Promise<{ ok: boolean; json: () => Promise<unknown> }> = async () => ({
      ok: true,
      json: async () => ({ status: { state: 'passed', turn: 1, tests: 'verified' } }),
    })
    const sandbox: Record<string, unknown> = {
      console,
      AbortController,
      fetch: (url: string, init: { headers?: Record<string, string>; signal?: AbortSignal }) => {
        requests.push({ url, init })
        return nextResponse()
      },
      setInterval: (callback: () => void, delay: number) => {
        const timer = { callback, delay, cleared: false }
        intervals.push(timer)
        return timer
      },
      clearInterval: (timer: { cleared: boolean }) => {
        timer.cleared = true
      },
      window: {
        __ModuleLoader__: {
          load: (entry: { id: string; factory: (req: (n: string) => unknown) => FakePlugin }) =>
            (sandbox['entry'] = entry),
        },
      },
    }
    vm.runInNewContext(source, sandbox, { filename: 'client/client.js' })
    const entry = sandbox['entry'] as { id: string; factory: (req: (name: string) => unknown) => FakePlugin }
    expect(entry.id).toBe('dsh-fortisloop')
    const plugin = entry.factory((name) => (name === 'react' ? react : undefined))
    const ctx: FakeCtx = {
      effect: (fn) => fn(),
      slots: {
        inject: (_key, cb) => cb(),
        register: (_definition, component) => {
          registered.push(component)
          return () => undefined
        },
      },
      locale: {
        register: (_namespace, dicts) => {
          locales.push(dicts)
          return () => undefined
        },
      },
    }
    plugin.apply(ctx)
    const component = at(registered, 0)
    const tEn = (key: string): string => locales[0]?.en[key] ?? key
    const tZh = (key: string): string => locales[0]?.zh[key] ?? key

    expect(harness.render(component, { sessionId: 'cart-session', t: tEn })).toBeNull()
    harness.runEffects()
    expect(requests).toHaveLength(1)
    expect(requests[0]?.url).toBe('api/fortisloop.status?sessionId=cart-session')
    expect(requests[0]?.init.headers).toEqual({ accept: 'application/json' })
    expect(requests[0]?.init.signal).toBeInstanceOf(AbortSignal)
    expect(intervals).toHaveLength(1)
    expect(intervals[0]?.delay).toBe(2_000)

    await flush()
    const passed = harness.render(component, { sessionId: 'cart-session', t: tEn })
    expect(passed?.type).toBe('div')
    expect(passed?.props.role).toBe('status')
    expect(passed?.props['aria-live']).toBe('polite')
    expect(passed?.props['data-fortisloop-status']).toBe('passed')
    expect(labelOf(passed)).toBe('FortisLoop · Check passed · latest tests passed')
    const dot = passed?.children[0] as TreeNode
    expect((dot.props.style as { background: string }).background).toContain(
      '--dsw-alias-state-success-primary',
    )

    nextResponse = async () => ({
      ok: true,
      json: async () => ({
        status: { state: 'remediating', turn: 2, detail: 'Run relevant tests after the latest change.' },
      }),
    })
    intervals[0]?.callback()
    await flush()
    const remediating = harness.render(component, { sessionId: 'cart-session', t: tEn })
    expect(remediating?.props['data-fortisloop-status']).toBe('remediating')
    expect(labelOf(remediating)).toBe(
      'FortisLoop · Remediating · gaps sent to the agent · Run relevant tests after the latest change.',
    )
    const remediatingLabel = remediating?.children[1] as TreeNode
    expect(remediatingLabel.props.title).toBe(
      'FortisLoop · Remediating · gaps sent to the agent · Run relevant tests after the latest change.',
    )
    expect(requests).toHaveLength(2)

    nextResponse = async () => ({
      ok: true,
      json: async () => ({ status: { state: 'passed', turn: 2, tests: 'not-required' } }),
    })
    intervals[0]?.callback()
    await flush()
    const passedNoTests = harness.render(component, { sessionId: 'cart-session', t: tZh })
    expect(labelOf(passedNoTests)).toBe('FortisLoop · 验收通过 · 证据充分')

    nextResponse = async () => ({ ok: true, json: async () => ({ status: null }) })
    intervals[0]?.callback()
    await flush()
    expect(harness.render(component, { sessionId: 'cart-session', t: tEn })).toBeNull()

    const signal = requests[0]?.init.signal
    expect(signal?.aborted).toBe(false)
    harness.unmount()
    expect(intervals[0]?.cleared).toBe(true)
    expect(signal?.aborted).toBe(true)
  })

  it.each([
    ['reviewing', undefined, 'en', 'FortisLoop · Reviewing evidence…'],
    ['blocked', undefined, 'en', 'FortisLoop · Blocked · needs your input or permission'],
    ['not-passed', undefined, 'en', 'FortisLoop · Not passed · intervention stopped'],
    ['unverified', undefined, 'en', 'FortisLoop · Unverified · original flow continued'],
    ['passed', undefined, 'en', 'FortisLoop · Check passed'],
    ['passed', 'verified', 'zh', 'FortisLoop · 验收通过 · 最新测试通过'],
    ['passed', 'not-required', 'zh', 'FortisLoop · 验收通过 · 证据充分'],
  ] as [string, string | undefined, 'en' | 'zh', string][])(
    'maps state %s/%s to a localized label in %s',
    async (state, tests, language, expected) => {
      const source = readFileSync(new URL('../../client/client.js', import.meta.url), 'utf8')
      const harness = new HooksHarness()
      const react = {
        createElement: harness.createElement,
        useState: harness.useState,
        useEffect: harness.useEffect,
      }
      const sandbox: Record<string, unknown> = {
        console,
        AbortController,
        fetch: async () => ({
          ok: true,
          json: async () => ({ status: { state, turn: 1, ...(tests === undefined ? {} : { tests }) } }),
        }),
        setInterval: () => 0,
        clearInterval: () => undefined,
        window: { __ModuleLoader__: { load: (entry: unknown) => (sandbox['entry'] = entry) } },
      }
      vm.runInNewContext(source, sandbox, { filename: 'client/client.js' })
      const entry = sandbox['entry'] as { factory: (req: (name: string) => unknown) => FakePlugin }
      const plugin = entry.factory((name) => (name === 'react' ? react : undefined))
      const dicts: Dicts[] = []
      const components: StatusComponent[] = []
      plugin.apply({
        effect: (fn) => fn(),
        slots: {
          inject: (_key, cb) => cb(),
          register: (_definition, component) => {
            components.push(component)
            return () => undefined
          },
        },
        locale: {
          register: (_namespace, registered) => {
            dicts.push(registered)
            return () => undefined
          },
        },
      })
      const component = at(components, 0)
      expect(
        harness.render(component, { sessionId: 's', t: (key) => dicts[0]?.[language][key] ?? key }),
      ).toBeNull()
      harness.runEffects()
      await flush()
      const tree = harness.render(component, { sessionId: 's', t: (key) => dicts[0]?.[language][key] ?? key })
      expect(labelOf(tree)).toBe(expected)
      expect(typeof tree?.props['data-fortisloop-status']).toBe('string')
      harness.unmount()
    },
  )

  it('hides the strip for an empty session id and transient fetch errors', async () => {
    const harness = new HooksHarness()
    const mounted = mountClient(harness)
    expect(harness.render(mounted.component, { sessionId: '', t: (key) => key })).toBeNull()
    harness.runEffects()
    expect(harness.records[0]?.fn()).toBeUndefined()

    // A valid session whose fetch rejects shows nothing but keeps the polling effect alive.
    const sandbox: Record<string, unknown> = {
      console,
      AbortController,
      fetch: async () => {
        throw new Error('network down')
      },
      setInterval: () => 0,
      clearInterval: () => undefined,
      window: {
        __ModuleLoader__: {
          load: (entry: unknown) => {
            sandbox['entry'] = entry
          },
        },
      },
    }
    const source = readFileSync(new URL('../../client/client.js', import.meta.url), 'utf8')
    vm.runInNewContext(source, sandbox, { filename: 'client/client.js' })
    const entry = sandbox['entry'] as { factory: (req: (name: string) => unknown) => FakePlugin }
    const react = {
      createElement: harness.createElement,
      useState: harness.useState,
      useEffect: harness.useEffect,
    }
    const plugin = entry.factory((name) => (name === 'react' ? react : undefined))
    const components: StatusComponent[] = []
    plugin.apply({
      effect: (fn) => fn(),
      slots: {
        inject: (_key, cb) => cb(),
        register: (_definition, component) => {
          components.push(component)
          return () => undefined
        },
      },
      locale: {
        register: () => () => undefined,
      },
    })
    expect(harness.render(at(components, 0), { sessionId: 's', t: (key) => key })).toBeNull()
    harness.runEffects()
    await flush()
    expect(harness.render(at(components, 0), { sessionId: 's', t: (key) => key })).toBeNull()
    harness.unmount()
  })
})
