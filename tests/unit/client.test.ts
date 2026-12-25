import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { describe, expect, it } from 'vitest'

type TreeNode = { type: string; props: Record<string, unknown>; children: unknown[] }
type StatusProps = { sessionId?: unknown; turn?: unknown; node?: unknown; t?: (key: string) => string }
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
  uiConversation: { events: { register: (definition: Record<string, unknown>) => () => void } }
}

interface FakePlugin {
  inject: string[]
  apply: (ctx: FakeCtx) => void
}

type NodeDefinition = {
  kind: string
  target: string
  match: (event: unknown) => unknown
  start: (
    context: unknown,
    match: { event: Record<string, unknown> },
  ) => {
    turn: number
    lastSeq: number
    closed: boolean
  }
  update: (
    context: { state: { turn: number; lastSeq: number; closed: boolean } },
    match: { event: { type: string; seq: number; data: unknown } },
  ) => { turn: number; lastSeq: number; closed: boolean }
  buildViewNode: (context: Record<string, unknown>) => Record<string, unknown> | null
}

/**
 * A minimal hooks harness: it performs render passes and effects on demand,
 * without a DOM. This is a logic test of the client plugin, not a visual test.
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

type Interval = { callback: () => void; delay: number; cleared: boolean }

function loadClientModule(fetchImpl?: FetchImpl): {
  entry: { id: string; factory: (require: (name: string) => unknown) => FakePlugin }
  requests: FetchCall[]
  intervals: Interval[]
} {
  const source = readFileSync(new URL('../../client/client.js', import.meta.url), 'utf8')
  const requests: FetchCall[] = []
  const intervals: Interval[] = []
  const sandbox: Record<string, unknown> = {
    console,
    AbortController,
    fetch: (url: string, init: FetchInit) => {
      requests.push({ url, init })
      if (fetchImpl === undefined) return Promise.reject(new Error('fetch not configured'))
      return fetchImpl(url, init)
    },
    setInterval: (callback: () => void, delay: number) => {
      const interval: Interval = { callback, delay, cleared: false }
      intervals.push(interval)
      return interval
    },
    clearInterval: (interval: Interval) => {
      interval.cleared = true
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
    intervals,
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
  slotDefinitions: Record<string, unknown>[]
  nodeDefinitions: Record<string, unknown>[]
  requests: FetchCall[]
  intervals: Interval[]
} {
  const { entry, requests, intervals } = loadClientModule(fetchImpl)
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
  const slotDefinitions: Record<string, unknown>[] = []
  const nodeDefinitions: Record<string, unknown>[] = []
  let component: StatusComponent | undefined
  const ctx: FakeCtx = {
    effect(fn) {
      return fn()
    },
    slots: {
      inject(key, cb) {
        injections.push(key)
        return cb()
      },
      register(definition, registered) {
        slotDefinitions.push(definition)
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
    uiConversation: {
      events: {
        register(definition) {
          nodeDefinitions.push(definition)
          return () => undefined
        },
      },
    },
  }
  plugin.apply(ctx)
  if (component === undefined) throw new Error('client plugin registered no component')
  return {
    plugin,
    component,
    locales,
    injections,
    slotDefinitions,
    nodeDefinitions,
    requests,
    intervals,
  }
}

function rootRows(tree: TreeNode | null): TreeNode[] {
  if (tree === null) return []
  const rows: TreeNode[] = []
  for (const child of tree.children) {
    if (Array.isArray(child)) rows.push(...(child as TreeNode[]))
    else if (child !== null && typeof child === 'object') rows.push(child as TreeNode)
  }
  return rows.filter((node) => node.type !== 'style')
}

function rowLabel(node: TreeNode): string {
  const button = node.props['data-fortisloop-group'] === 'true' ? (node.children[0] as TreeNode) : undefined
  const textNode = button?.type === 'button' ? (button.children[1] as TreeNode) : node
  return typeof textNode?.children[0] === 'string' ? textNode.children[0] : ''
}

function groupChildren(node: TreeNode): TreeNode[] | null {
  if (node.props['data-fortisloop-group'] !== 'true') return null
  const body = node.children[1]
  if (body === null || body === undefined) return null
  const children = (body as TreeNode).children
  return children.length === 1 && Array.isArray(children[0])
    ? (children[0] as TreeNode[])
    : (children as TreeNode[])
}

function activityRowText(root: TreeNode): string {
  const header = root.children[0] as TreeNode
  const title = (header.children[1] as TreeNode).children[0] as string
  const summary = (header.children[3] as TreeNode).children[0] as string
  return `${title} · ${summary}`
}

function propsFor(
  turn: number,
  closed: boolean,
  t: (key: string) => string,
  sessionId = 'cart-session',
): StatusProps {
  return {
    sessionId,
    node: { kind: 'fortisloop-status', data: { turn, closed } },
    t,
  }
}

function turnTailProps(turn: number, t: (key: string) => string, sessionId = 'cart-session'): StatusProps {
  return { sessionId, turn: { turn }, t }
}

function responseWith(history: unknown): FetchImpl {
  return async () => ({
    ok: true,
    json: async () => ({ status: Array.isArray(history) ? (history.at(-1) ?? null) : null, history }),
  })
}

const reviewingRow = (text: string) => ({ kind: 'thinking', text })

describe('in-reply FortisLoop chat node client plugin', () => {
  it('registers one Chat node definition and view plus bilingual dictionaries using 修复 wording', () => {
    const harness = new HooksHarness()
    const mounted = mountClient(harness)
    expect(mounted.plugin.inject).toEqual(['slots', 'locale', 'uiConversation'])
    expect(mounted.injections).toEqual(['conversation.chat.node', 'conversation.chat.turnTail'])
    expect(mounted.slotDefinitions).toEqual([
      {
        name: 'conversation.chat.node',
        key: 'fortisloop-status',
        locale: 'fortisloop',
      },
      {
        name: 'conversation.chat.turnTail',
        id: 'fortisloop-status',
        order: 90,
        locale: 'fortisloop',
      },
    ])
    expect(mounted.nodeDefinitions).toHaveLength(1)
    expect(mounted.nodeDefinitions[0]?.kind).toBe('fortisloop-status')
    expect(mounted.nodeDefinitions[0]?.target).toBe('chat')

    const packageJson = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
      dsh: { client: { inject: string[] } }
    }
    expect(packageJson.dsh.client.inject).toEqual(['@deepseek-ai/dsh-client-ui-chat'])

    const { namespace, dicts } = at(mounted.locales, 0)
    expect(namespace).toBe('fortisloop')
    expect(Object.keys(dicts).sort()).toEqual(['en', 'zh'])
    expect(Object.keys(dicts.en).sort()).toEqual(Object.keys(dicts.zh).sort())
    expect(dicts.zh.reviewing).toBe('正在验收…')
    expect(dicts.zh.remediating).toBeUndefined()
    expect(dicts.zh['passed.verified']).toBe('验收通过 · 最新测试通过')
    expect(dicts.zh['passed.not-required']).toBe('验收通过 · 证据充分')
    expect(dicts.zh['not-passed']).toBe('未通过 · 已停止干预')
    expect(dicts.zh.blocked).toBe('受阻 · 需要你提供条件或权限')
    expect(dicts.zh.unverified).toBe('未验证 · 已放行原流程')
    expect(dicts.zh['activity.thinking']).toBe('思考')
    expect(dicts.zh['activity.commands']).toBe('运行命令')
    expect(dicts.zh['activity.read']).toBe('读取')
    expect(dicts.en['activity.thinking']).toBe('Thinking')
    for (const value of [...Object.values(dicts.en), ...Object.values(dicts.zh)]) {
      expect(value.trim().length).toBeGreaterThan(0)
      expect(value).not.toContain('补救')
    }
  })

  it('tracks one turn from turn/start to turn/end and anchors after the latest event', () => {
    const harness = new HooksHarness()
    const mounted = mountClient(harness)
    const definition = at(mounted.nodeDefinitions, 0) as unknown as NodeDefinition
    const event = (type: string, seq: number, data: unknown) => ({ type, seq, time: 0, data })
    const startEvent = event('turn/start', 10, { turn: 3 })
    const startMatch = definition.match(startEvent) as { id: string; role: string }
    expect(startMatch).toEqual({ id: '3', role: 'start' })
    expect(definition.match(event('user/message', 11, { role: 'user' }))).toBeNull()
    expect(definition.match(event('turn/start', 1, { turn: 'bad' }))).toBeNull()

    let state = definition.start({}, { event: startEvent })
    expect(state).toEqual({ turn: 3, lastSeq: 10, closed: false })
    const location = { kind: 'turn', turn: { turn: 3 } }
    const viewNode = (current: typeof state) =>
      definition.buildViewNode({
        key: 'fortisloop-status:3',
        id: '3',
        state: current,
        start: { event: startEvent, location },
      }) as Record<string, unknown>
    expect(viewNode(state)).toMatchObject({
      key: 'fortisloop-status:3',
      kind: 'fortisloop-status',
      id: '3',
      target: 'chat',
      anchorSeq: 10.06,
      location,
      visibility: 'visible',
      groupTree: 'turn',
      data: { turn: 3, closed: false },
    })

    const assistantMatch = definition.match(event('assistant/message', 25, { turn: 3 })) as {
      id: string
      role: string
    }
    expect(assistantMatch).toEqual({ id: '3', role: 'update' })
    state = definition.update({ state }, { event: event('assistant/message', 25, { turn: 3 }) })
    expect(state).toEqual({ turn: 3, lastSeq: 25, closed: false })
    expect(viewNode(state).anchorSeq).toBe(25.06)
    expect(definition.update({ state }, { event: event('assistant/message', 20, { turn: 3 }) })).toBe(state)

    const endEvent = event('turn/end', 28, { turn: 3 })
    state = definition.update({ state }, { event: endEvent })
    expect(state).toEqual({ turn: 3, lastSeq: 28, closed: true })
    const closedView = viewNode(state)
    expect(closedView).not.toBeNull()
    expect(closedView).toMatchObject({
      key: 'fortisloop-status:3',
      kind: 'fortisloop-status',
      visibility: 'hidden',
      groupTree: 'turn',
      anchorSeq: 28.06,
      data: { turn: 3, closed: true },
    })
    expect(closedView).toMatchObject({ id: '3', target: 'chat', location })
    expect(viewNode(state)).toEqual(closedView)
    expect(definition.buildViewNode({ key: 'x', id: '3', start: { location }, state: undefined })).toBeNull()
  })

  it('polls while a turn is open, shows only verification history rows, and expands real activity rows', async () => {
    const harness = new HooksHarness()
    let current: unknown[] = [
      {
        state: 'reviewing',
        turn: 2,
        activities: [reviewingRow('先检查测试证据'), { kind: 'read', text: 'tests/cart.test.ts' }],
      },
      {
        state: 'remediating',
        turn: 2,
        detail: '补上缺失的测试',
        activities: [{ kind: 'commands', text: 'pnpm test' }],
      },
      {
        state: 'reviewing',
        turn: 2,
        activities: [reviewingRow('复查测试结果')],
      },
      { state: 'passed', turn: 2, tests: 'verified' },
    ]
    const mounted = mountClient(harness, async () => ({
      ok: true,
      json: async () => ({ status: current.at(-1), history: current }),
    }))
    const t = (key: string): string => mounted.locales[0]?.dicts.zh[key] ?? key
    const props = propsFor(2, false, t)

    expect(harness.render(mounted.component, props)).toBeNull()
    harness.runEffects()
    expect(mounted.requests).toHaveLength(1)
    expect(at(mounted.requests, 0).url).toBe('api/fortisloop.status?sessionId=cart-session&turn=2')
    expect(at(mounted.requests, 0).init.headers).toEqual({ accept: 'application/json' })
    expect(at(mounted.requests, 0).init.signal).toBeInstanceOf(AbortSignal)
    expect(mounted.intervals).toHaveLength(1)
    expect(at(mounted.intervals, 0).delay).toBe(800)

    await flush()
    let tree = harness.render(mounted.component, props)
    let rows = rootRows(tree)
    expect(rows).toHaveLength(3)
    expect(rows.map(rowLabel)).toEqual([
      'FortisLoop · 正在验收…',
      'FortisLoop · 正在验收…',
      'FortisLoop · 验收通过 · 最新测试通过',
    ])
    expect(rows.map(rowLabel).join('|')).not.toContain('正在修复')
    expect(tree?.props['data-fortisloop-status']).toBe('passed')
    expect(tree?.props['data-fortisloop-turn']).toBe(2)
    expect(tree?.props.role).toBeUndefined()
    expect(tree?.props['aria-live']).toBeUndefined()
    const injectedStyles = tree?.children[0] as TreeNode
    expect(injectedStyles.type).toBe('style')
    expect(String(injectedStyles.children[0])).toContain('.fl-act-row[aria-expanded="true"]')
    expect(String(injectedStyles.children[0])).toContain('prefers-reduced-motion')

    let first = at(rows, 0)
    expect(first.props['data-fortisloop-group']).toBe('true')
    expect(rowLabel(first)).toBe('FortisLoop · 正在验收…')
    let button = first.children[0] as TreeNode
    expect(button.type).toBe('button')
    expect(button.props['aria-expanded']).toBe(false)
    expect(button.props.title).toBe('FortisLoop · 正在验收…')
    const chevron = button.children[0] as TreeNode
    expect(chevron.type).toBe('span')
    expect((chevron.children[0] as TreeNode).type).toBe('svg')
    expect((button.children[1] as TreeNode).children[0]).toBe('FortisLoop · 正在验收…')
    expect(groupChildren(first)).toBeNull()

    ;(button.props.onClick as () => void)()
    tree = harness.render(mounted.component, props)
    rows = rootRows(tree)
    first = at(rows, 0)
    button = first.children[0] as TreeNode
    expect(button.props['aria-expanded']).toBe(true)
    let children = groupChildren(first)
    expect(children).toHaveLength(2)
    expect(at(children ?? [], 0).props['data-fortisloop-activity']).toBe('thinking')
    expect(activityRowText(at(children ?? [], 0))).toBe('思考 · 先检查测试证据')
    const plainChildHeader = at(children ?? [], 0).children[0] as TreeNode
    expect(plainChildHeader.type).toBe('div')
    expect(plainChildHeader.props.className).toBe('fl-act-row')
    expect(at(children ?? [], 0).children[1]).toBeNull()
    expect(at(children ?? [], 1).props['data-fortisloop-activity']).toBe('read')
    expect(activityRowText(at(children ?? [], 1))).toBe('读取 · tests/cart.test.ts')

    const secondReview = at(rows, 1)
    expect(secondReview.props['data-fortisloop-group']).toBe('true')
    expect(rowLabel(secondReview)).toBe('FortisLoop · 正在验收…')
    ;((secondReview.children[0] as TreeNode).props.onClick as () => void)()
    tree = harness.render(mounted.component, props)
    rows = rootRows(tree)
    children = groupChildren(at(rows, 1))
    expect(children).toHaveLength(1)
    expect(activityRowText(at(children ?? [], 0))).toBe('思考 · 复查测试结果')
    expect(at(rows, 1).props['data-fortisloop-group']).toBe('true')

    const final = at(rows, 2)
    expect(rowLabel(final)).toBe('FortisLoop · 验收通过 · 最新测试通过')
    expect(final.props['data-fortisloop-group']).toBeUndefined()
    expect(final.type).toBe('div')
    expect(final.props.style).toMatchObject({
      color: 'var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary))',
      fontSize: 'var(--dsh-content-font-size, 14px)',
    })
    expect((final.props.style as Record<string, unknown>).borderRadius).toBeUndefined()
    expect((final.props.style as Record<string, unknown>).background).toBeUndefined()

    current = [...current, { state: 'unverified', turn: 2 }]
    at(mounted.intervals, 0).callback()
    await flush()
    expect(mounted.requests).toHaveLength(2)
    tree = harness.render(mounted.component, props)
    rows = rootRows(tree)
    expect(rows).toHaveLength(4)
    expect(tree?.props['data-fortisloop-status']).toBe('unverified')
    expect(rowLabel(at(rows, 3))).toBe('FortisLoop · 未验证 · 已放行原流程')
    expect(groupChildren(at(rows, 0))).toHaveLength(2)

    expect(at(mounted.requests, 0).init.signal?.aborted).toBe(false)
    harness.unmount()
    expect(at(mounted.intervals, 0).cleared).toBe(true)
    expect(at(mounted.requests, 0).init.signal?.aborted).toBe(true)
  })

  it('expands each thinking or tool child into the same detail pattern as a native process row', async () => {
    const detail = 'First line preview\n\nSecond paragraph with the complete redacted reasoning.'
    const input = 'pnpm test --run'
    const output = 'Test Files 1 passed (1)\nTests 3 passed (3)'
    const harness = new HooksHarness()
    const mounted = mountClient(
      harness,
      responseWith([
        {
          state: 'reviewing',
          turn: 1,
          activities: [
            { kind: 'thinking', text: 'First line preview', detail },
            {
              id: 'tool:call-1',
              kind: 'commands',
              text: 'pnpm test --run',
              input,
              output,
              state: 'ok',
            },
            {
              id: 'tool:call-2',
              kind: 'read',
              text: 'src/cart.ts',
              input: '{"path":"src/cart.ts"}',
              state: 'error',
            },
          ],
        },
        { state: 'passed', turn: 1, tests: 'verified' },
      ]),
    )
    const t = (key: string): string => mounted.locales[0]?.dicts.zh[key] ?? key
    const props = turnTailProps(1, t, 's')
    harness.render(mounted.component, props)
    harness.runEffects()
    await flush()

    let rows = rootRows(harness.render(mounted.component, props))
    const expandOuter = (row: TreeNode): TreeNode => {
      const button = row.children[0] as TreeNode
      ;(button.props.onClick as () => void)()
      return button
    }
    expandOuter(at(rows, 0))
    rows = rootRows(harness.render(mounted.component, props))
    let children = groupChildren(at(rows, 0)) ?? []
    expect(children).toHaveLength(3)

    // Thinking: native-style title/dot/summary header, icon idle -> chevron on
    // hover/open, expanded full reasoning in the indented think body.
    const think = at(children, 0)
    expect(think.props['data-fortisloop-activity']).toBe('thinking')
    expect(activityRowText(think)).toBe('思考 · First line preview')
    const thinkHeader = think.children[0] as TreeNode
    expect(thinkHeader.type).toBe('button')
    expect(thinkHeader.props.className).toBe('fl-act-row')
    expect(thinkHeader.props['aria-expanded']).toBe(false)
    const thinkLeading = thinkHeader.children[0] as TreeNode
    expect(thinkLeading.props.className).toBe('fl-act-leading')
    const icon = thinkLeading.children[0] as TreeNode
    const chevron = thinkLeading.children[1] as TreeNode
    expect(icon.props.className).toBe('fl-act-icon')
    expect((icon.children[0] as TreeNode).type).toBe('svg')
    expect(chevron.props.className).toBe('fl-act-chevron')
    expect((chevron.children[0] as TreeNode).type).toBe('svg')
    expect(think.children[1]).toBeNull()
    ;(thinkHeader.props.onClick as () => void)()

    rows = rootRows(harness.render(mounted.component, props))
    children = groupChildren(at(rows, 0)) ?? []
    expect((at(children, 0).children[0] as TreeNode).props['aria-expanded'] as boolean).toBe(true)
    const thinkBody = at(children, 0).children[1] as TreeNode
    expect(thinkBody.props.className).toContain('fl-act-body-think')
    const thinkText = thinkBody.children[0] as TreeNode
    expect(thinkText.props.className).toBe('fl-think-body')
    expect(thinkText.props['data-fortisloop-activity-detail']).toBe('thinking')
    expect(thinkText.children[0]).toBe(detail)

    // Command: expanded input/output card with localized gutter labels.
    const command = at(children, 1)
    const commandHeader = command.children[0] as TreeNode
    expect(command.props['data-act-state']).toBe('ok')
    expect(commandHeader.type).toBe('button')
    expect(activityRowText(command)).toBe('运行命令 · pnpm test --run')
    expect(command.children[1]).toBeNull()
    ;(commandHeader.props.onClick as () => void)()

    rows = rootRows(harness.render(mounted.component, props))
    children = groupChildren(at(rows, 0)) ?? []
    const commandOpen = at(children, 1)
    const commandOpenHeader = commandOpen.children[0] as TreeNode
    expect(commandOpenHeader.props['aria-expanded']).toBe(true)
    const commandBody = commandOpen.children[1] as TreeNode
    expect(commandBody.props.className).toContain('fl-act-body-io')
    const ioCard = commandBody.children[0] as TreeNode
    expect(ioCard.props.className).toBe('fl-io-card')
    expect(ioCard.props['data-fortisloop-activity-detail']).toBe('io')
    expect(ioCard.children).toHaveLength(3)
    const inputSection = ioCard.children[0] as TreeNode
    expect(inputSection.props.className).toBe('fl-io-section')
    expect((inputSection.children[0] as TreeNode).children[0]).toBe('输入')
    expect((inputSection.children[1] as TreeNode).children[0]).toBe(input)
    expect((ioCard.children[1] as TreeNode).props.className).toBe('fl-io-divider')
    const outputSection = ioCard.children[2] as TreeNode
    expect((outputSection.children[0] as TreeNode).children[0]).toBe('输出')
    expect((outputSection.children[1] as TreeNode).children[0]).toBe(output)

    // Error read row: inline error state, input-only card (no divider/output).
    const read = at(children, 2)
    expect(read.props['data-fortisloop-activity']).toBe('read')
    expect(read.props['data-act-state']).toBe('error')
    expect(activityRowText(read)).toBe('读取 · src/cart.ts')
    const readHeader = read.children[0] as TreeNode
    expect(readHeader.props['data-act-state']).toBe('error')
    ;(readHeader.props.onClick as () => void)()

    rows = rootRows(harness.render(mounted.component, props))
    children = groupChildren(at(rows, 0)) ?? []
    const readBody = at(children, 2).children[1] as TreeNode
    const readCard = readBody.children[0] as TreeNode
    expect(readCard.children).toHaveLength(1)
    expect(((readCard.children[0] as TreeNode).children[1] as TreeNode).children[0]).toBe(
      '{"path":"src/cart.ts"}',
    )

    // Independent collapse: closing the thinking child does not close the command.
    const thinkOpenHeader = at(children, 0).children[0] as TreeNode
    ;(thinkOpenHeader.props.onClick as () => void)()
    rows = rootRows(harness.render(mounted.component, props))
    children = groupChildren(at(rows, 0)) ?? []
    expect(at(children, 0).children[1]).toBeNull()
    expect(at(children, 1).children[1]).not.toBeNull()
    harness.unmount()
  })

  it('reads once for a closed turn without starting a timer', async () => {
    const harness = new HooksHarness()
    const mounted = mountClient(
      harness,
      responseWith([
        {
          state: 'reviewing',
          turn: 2,
          activities: [{ kind: 'thinking', text: 'first' }],
        },
        { state: 'passed', turn: 2, tests: 'verified' },
      ]),
    )
    const props = turnTailProps(2, (key) => mounted.locales[0]?.dicts.en[key] ?? key)
    expect(harness.render(mounted.component, props)).toBeNull()
    harness.runEffects()
    await flush()
    const tree = harness.render(mounted.component, props)
    expect(rootRows(tree)).toHaveLength(2)
    expect(rowLabel(at(rootRows(tree), 0))).toBe('FortisLoop · Reviewing evidence…')
    expect(mounted.requests).toHaveLength(1)
    expect(mounted.intervals).toHaveLength(0)
    expect(at(mounted.requests, 0).init.signal?.aborted).toBe(false)
    harness.render(mounted.component, props)
    harness.runEffects()
    expect(mounted.requests).toHaveLength(1)
    harness.unmount()
    expect(at(mounted.requests, 0).init.signal?.aborted).toBe(true)
  })

  it('keeps headers plain for invalid/missing activities and hides remediation and other-turn histories', async () => {
    const harness = new HooksHarness()
    const mounted = mountClient(
      harness,
      responseWith([
        { state: 'reviewing', turn: 3 },
        { state: 'reviewing', turn: 3, activities: [{ kind: 'bogus', text: 'x' }] },
        {
          state: 'remediating',
          turn: 3,
          detail: 'g',
          activities: [{ kind: 'commands', text: 'ignored' }],
        },
        { state: 'passed', turn: 3, tests: 'verified' },
      ]),
    )
    const props = turnTailProps(3, (key) => mounted.locales[0]?.dicts.en[key] ?? key, 's')
    harness.render(mounted.component, props)
    harness.runEffects()
    await flush()
    const rows = rootRows(harness.render(mounted.component, props))
    expect(rows).toHaveLength(3)
    expect(at(rows, 0).props['data-fortisloop-group']).toBeUndefined()
    expect(at(rows, 1).props['data-fortisloop-group']).toBeUndefined()
    expect(at(rows, 1).children[0]).toBe('FortisLoop · Reviewing evidence…')
    expect(at(rows, 1).props.role).toBeUndefined()
    expect(rowLabel(at(rows, 2))).toBe('FortisLoop · Check passed · latest tests passed')

    const repairOnly = new HooksHarness()
    const repairOnlyMounted = mountClient(
      repairOnly,
      responseWith([{ state: 'remediating', turn: 1, detail: 'g' }]),
    )
    const repairOnlyProps = turnTailProps(1, (key) => key)
    repairOnly.render(repairOnlyMounted.component, repairOnlyProps)
    expect(repairOnly.render(repairOnlyMounted.component, repairOnlyProps)).toBeNull()
    repairOnly.runEffects()
    await flush()
    expect(repairOnly.render(repairOnlyMounted.component, repairOnlyProps)).toBeNull()
    repairOnly.unmount()

    const other = new HooksHarness()
    const otherMounted = mountClient(other, responseWith([{ state: 'passed', turn: 99, tests: 'verified' }]))
    const otherProps = turnTailProps(1, (key) => key)
    other.render(otherMounted.component, otherProps)
    other.runEffects()
    await flush()
    expect(other.render(otherMounted.component, otherProps)).toBeNull()
    other.unmount()
  })

  it('accepts the legacy status-only response only when it belongs to the requested turn', async () => {
    const legacy: FetchImpl = async () => ({
      ok: true,
      json: async () => ({ status: { state: 'blocked', turn: 4, detail: '需要权限' } }),
    })
    const harness = new HooksHarness()
    const mounted = mountClient(harness, legacy)
    const props = turnTailProps(4, (key) => mounted.locales[0]?.dicts.zh[key] ?? key, 's')
    harness.render(mounted.component, props)
    harness.runEffects()
    await flush()
    const rows = rootRows(harness.render(mounted.component, props))
    expect(rows).toHaveLength(1)
    expect(rowLabel(at(rows, 0))).toBe('FortisLoop · 受阻 · 需要你提供条件或权限 · 需要权限')

    const wrong = new HooksHarness()
    const wrongMounted = mountClient(wrong, async () => ({
      ok: true,
      json: async () => ({ status: { state: 'blocked', turn: 5 } }),
    }))
    expect(wrong.render(wrongMounted.component, props)).toBeNull()
    wrong.runEffects()
    await flush()
    expect(wrong.render(wrongMounted.component, props)).toBeNull()
    wrong.unmount()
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
      const harness = new HooksHarness()
      const mounted = mountClient(
        harness,
        responseWith([{ state, turn: 1, ...(tests === undefined ? {} : { tests }) }]),
      )
      const t = (key: string): string => mounted.locales[0]?.dicts[language][key] ?? key
      const props = turnTailProps(1, t, 's')
      expect(harness.render(mounted.component, props)).toBeNull()
      harness.runEffects()
      await flush()
      const rows = rootRows(harness.render(mounted.component, props))
      expect(rows).toHaveLength(1)
      expect(rowLabel(at(rows, 0))).toBe(expected)
      expect(at(rows, 0).props['data-fortisloop-row']).toBe(state)
      harness.unmount()
    },
  )

  it('hides the node for missing session/turn data and transient fetch failures', async () => {
    const harness = new HooksHarness()
    const mounted = mountClient(harness, async () => {
      throw new Error('network down')
    })
    const t = (key: string): string => key
    for (const props of [
      { sessionId: '', turn: { turn: 1 }, t },
      { sessionId: 's', turn: { turn: 0 }, t },
      { sessionId: 's', turn: 'one', t },
      { sessionId: 's', turn: { turn: 'one' }, t },
      { sessionId: 's', node: {}, t },
      {},
    ] satisfies StatusProps[]) {
      expect(harness.render(mounted.component, props)).toBeNull()
      harness.runEffects()
      await flush()
    }
    expect(mounted.requests).toHaveLength(0)

    const valid = turnTailProps(1, t, 's')
    harness.render(mounted.component, valid)
    harness.runEffects()
    await flush()
    expect(harness.render(mounted.component, valid)).toBeNull()
    expect(mounted.requests).toHaveLength(1)
    harness.unmount()
  })
})
