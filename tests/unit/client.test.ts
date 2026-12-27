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

type AnyRecord = Record<string, unknown>

type NodeDefinition = {
  kind: string
  target: string
  match: (event: unknown) => { id: string; role: 'start' | 'update' } | null
  start: (context: unknown, match: { event: AnyRecord }) => AnyRecord
  update: (context: { state: AnyRecord }, match: { event: AnyRecord }) => AnyRecord
  buildViewNode: (context: AnyRecord) => AnyRecord | null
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
  ): TreeNode => {
    if (typeof type === 'function') {
      const rendered = (type as (input: Record<string, unknown> | null) => TreeNode | null)(props)
      if (rendered !== null && rendered !== undefined) return rendered
    }
    return {
      type: typeof type === 'string' ? type : String(type),
      props: props ?? {},
      children,
    }
  }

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

const SLOT_KINDS = Array.from({ length: 8 }, (_, index) => `fortisloop-status-${index + 1}`)
const ACTION_NODE_KIND = 'fortisloop-action-status'
const VERIFY_TOOL_NAME = 'verify_task'

function mountClient(
  harness: HooksHarness,
  fetchImpl?: FetchImpl,
): {
  plugin: FakePlugin
  components: Record<string, StatusComponent>
  locales: { namespace: string; dicts: Dicts }[]
  injections: string[]
  slotDefinitions: Record<string, unknown>[]
  nodeDefinitions: NodeDefinition[]
  requests: FetchCall[]
  intervals: Interval[]
} {
  const { entry, requests, intervals } = loadClientModule(fetchImpl)
  const react = {
    createElement: harness.createElement,
    useState: harness.useState,
    useEffect: harness.useEffect,
  }
  const nativeIcons = Object.fromEntries(
    [
      'IconAgentsOutlineRegular',
      'IconApiOutlineRegular',
      'IconBrowseOutlineRegular',
      'IconChevronDownOutlineRegular',
      'IconChevronUpOutlineRegular',
      'IconEditOutlineRegular',
      'IconGlobeOutlineRegular',
      'IconSearchOutlineRegular',
      'IconSparkleRegular',
      'IconThinkOutlineRegular',
    ].map((name) => [
      name,
      (props: Record<string, unknown> | null): TreeNode => ({
        type: 'svg',
        props: { ...(props ?? {}), 'data-native-icon': name },
        children: [],
      }),
    ]),
  )
  const plugin = entry.factory((name) => {
    if (name === 'react') return react
    if (name === '@deepseek-ai/dsh-client-ui-primitives/client') return nativeIcons
    throw new Error(`unexpected client require: ${name}`)
  })
  const locales: { namespace: string; dicts: Dicts }[] = []
  const injections: string[] = []
  const slotDefinitions: Record<string, unknown>[] = []
  const nodeDefinitions: NodeDefinition[] = []
  const components: Record<string, StatusComponent> = {}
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
        if (definition['name'] === 'conversation.chat.node') {
          components[definition['key'] as string] = registered
        } else if (definition['name'] === 'conversation.chat.turnTail') {
          components['turnTail'] = registered
        }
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
          nodeDefinitions.push(definition as NodeDefinition)
          return () => undefined
        },
      },
    },
  }
  plugin.apply(ctx)
  return {
    plugin,
    components,
    locales,
    injections,
    slotDefinitions,
    nodeDefinitions,
    requests,
    intervals,
  }
}

function componentFor(mounted: ReturnType<typeof mountClient>, key: string): StatusComponent {
  const component = mounted.components[key]
  if (component === undefined) throw new Error(`no component registered for ${key}`)
  return component
}

function slotComponent(mounted: ReturnType<typeof mountClient>, slot = 1): StatusComponent {
  return componentFor(mounted, SLOT_KINDS[slot - 1] as string)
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

function slotProps(
  slot: number,
  turn: number,
  closed: boolean,
  t: (key: string) => string,
  sessionId = 'cart-session',
): StatusProps {
  return {
    sessionId,
    node: { kind: `fortisloop-status-${slot}`, data: { turn, closed, slot } },
    t,
  }
}

function turnTailProps(turn: number, t: (key: string) => string, sessionId = 'cart-session'): StatusProps {
  return { sessionId, turn: { turn }, t }
}

function activeProps(callId: string, turn: number, t: (key: string) => string, settled = false): StatusProps {
  return {
    sessionId: 'cart-session',
    node: { kind: ACTION_NODE_KIND, data: { turn, callId, action: true, settled } },
    t,
  }
}

function normalisedEntries(history: unknown, defaultTurn: number): unknown {
  return Array.isArray(history)
    ? history.map((entry) =>
        entry !== null && typeof entry === 'object'
          ? { turn: defaultTurn, ...(entry as Record<string, unknown>) }
          : entry,
      )
    : history
}

function snapshotWith(history: unknown, status?: unknown, defaultTurn = 1): FetchImpl {
  return async () => ({
    ok: true,
    json: async () => {
      const entries = normalisedEntries(history, defaultTurn)
      const current =
        status === undefined
          ? Array.isArray(entries)
            ? (entries.at(-1) ?? null)
            : null
          : status !== null && typeof status === 'object'
            ? { turn: defaultTurn, ...(status as Record<string, unknown>) }
            : status
      return {
        status: current,
        history: entries,
      }
    },
  })
}

function responseWith(history: unknown, defaultTurn = 1): FetchImpl {
  return snapshotWith(history, undefined, defaultTurn)
}

const reviewingRow = (text: string) => ({ kind: 'thinking', text })

function definitionFor(mounted: ReturnType<typeof mountClient>, slot = 1): NodeDefinition {
  const kind = SLOT_KINDS[slot - 1] as string
  const definition = mounted.nodeDefinitions.find((candidate) => candidate.kind === kind)
  if (definition === undefined) throw new Error(`no definition for ${kind}`)
  return definition
}

function actionDefinitionFor(mounted: ReturnType<typeof mountClient>): NodeDefinition {
  const definition = mounted.nodeDefinitions.find((candidate) => candidate.kind === ACTION_NODE_KIND)
  if (definition === undefined) throw new Error(`no definition for ${ACTION_NODE_KIND}`)
  return definition
}

const ev = (type: string, seq: number, data: unknown): AnyRecord => ({ type, seq, data })
const turnStart = ev('turn/start', 1, { turn: 1 })

const stopEvents = (): AnyRecord[] => [
  ev('assistant/message', 8, {
    turn: 1,
    step: 1,
    message: { content: [{ type: 'text' }, { type: 'tool-call' }] },
  }),
  ev('step/end', 11, { turn: 1, step: 1 }),
  ev('assistant/message', 13, { turn: 1, step: 2, message: { content: [{ type: 'text' }] } }),
  ev('step/end', 14, { turn: 1, step: 2 }),
  ev('assistant/message', 19, {
    turn: 1,
    step: 3,
    message: { content: [{ type: 'tool-call' }] },
  }),
  ev('step/end', 22, { turn: 1, step: 3 }),
  ev('assistant/message', 24, { turn: 1, step: 4, message: { content: [{ type: 'text' }] } }),
  ev('step/end', 25, { turn: 1, step: 4 }),
  ev('turn/end', 26, { turn: 1 }),
]

describe('per-attempt in-reply FortisLoop chat client plugin', () => {
  it('registers one slot definition and Chat view per attempt, the turnTail, and bilingual dictionaries', () => {
    const harness = new HooksHarness()
    const mounted = mountClient(harness)
    expect(mounted.plugin.inject).toEqual(['slots', 'locale', 'uiConversation'])
    expect(mounted.injections).toEqual(['conversation.chat.node', 'conversation.chat.turnTail'])
    expect(mounted.nodeDefinitions.map((definition) => definition.kind)).toEqual([
      ...SLOT_KINDS,
      ACTION_NODE_KIND,
    ])
    for (const definition of mounted.nodeDefinitions) {
      expect(definition.target).toBe('chat')
      expect(typeof definition.match).toBe('function')
      expect(typeof definition.start).toBe('function')
      expect(typeof definition.update).toBe('function')
      expect(typeof definition.buildViewNode).toBe('function')
    }
    expect(mounted.slotDefinitions).toHaveLength(10)
    for (let slot = 1; slot <= 8; slot += 1) {
      expect(mounted.slotDefinitions[slot - 1]).toEqual({
        name: 'conversation.chat.node',
        key: `fortisloop-status-${slot}`,
        locale: 'fortisloop',
      })
    }
    expect(mounted.slotDefinitions[8]).toEqual({
      name: 'conversation.chat.node',
      key: ACTION_NODE_KIND,
      locale: 'fortisloop',
    })
    expect(mounted.slotDefinitions[9]).toEqual({
      name: 'conversation.chat.turnTail',
      id: 'fortisloop-status',
      order: 90,
      locale: 'fortisloop',
    })
    expect(mounted.nodeDefinitions).toHaveLength(9)

    const packageJson = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
      dsh: { client: { inject: string[]; external: string[] } }
    }
    expect(packageJson.dsh.client.inject).toEqual(['@deepseek-ai/dsh-client-ui-chat'])
    expect(packageJson.dsh.client.external).toEqual(['@deepseek-ai/dsh-client-ui-primitives/client'])

    const { namespace, dicts } = at(mounted.locales, 0)
    expect(namespace).toBe('fortisloop')
    expect(Object.keys(dicts).sort()).toEqual(['en', 'zh'])
    expect(Object.keys(dicts.en).sort()).toEqual(Object.keys(dicts.zh).sort())
    expect(dicts.zh.reviewing).toBe('正在验收…')
    expect(dicts.zh.revised).toBe('验收未通过 · 已请求修复')
    expect(dicts.zh.remediating).toBeUndefined()
    expect(dicts.zh['passed.verified']).toBe('验收通过 · 最新测试通过')
    expect(dicts.zh['passed.not-required']).toBe('验收通过 · 证据充分')
    expect(dicts.zh['not-passed']).toBe('未通过 · 已停止干预')
    expect(dicts.zh.blocked).toBe('受阻 · 需要你提供条件或权限')
    expect(dicts.zh.unverified).toBe('未验证 · 证据不足')
    expect(dicts.zh['activity.thinking']).toBe('思考')
    expect(dicts.zh['activity.commands']).toBe('运行命令')
    expect(dicts.zh['activity.read']).toBe('读取')
    expect(dicts.en['activity.thinking']).toBe('Thinking')
    expect(dicts.en.revised).toBe('Check failed · repair requested')
    for (const value of [...Object.values(dicts.en), ...Object.values(dicts.zh)]) {
      expect(value).not.toContain('补救')
      expect(value).not.toContain('Remediating')
    }
  })

  it('anchors slot k at the k-th main-Agent stop boundary and hides only the closing last slot', () => {
    const harness = new HooksHarness()
    const mounted = mountClient(harness)
    const first = definitionFor(mounted, 1)
    const second = definitionFor(mounted, 2)
    const third = definitionFor(mounted, 3)
    expect(first.kind).toBe('fortisloop-status-1')
    expect(second.kind).toBe('fortisloop-status-2')
    expect(third.kind).toBe('fortisloop-status-3')

    const startEvent = turnStart
    const location = { kind: 'turn', turn: { turn: 1 } }
    const contextFor = (_definition: NodeDefinition, state?: AnyRecord) => ({
      key: 'key',
      id: '1',
      start: { location },
      state,
    })
    expect(first.match(null)).toBeNull()
    expect(first.match(ev('user/message', 5, { turn: 1 }))).toBeNull()
    expect(first.match(ev('turn/start', 1, { turn: 'bad' }))).toBeNull()
    expect(first.match(startEvent)).toEqual({ id: '1', role: 'start' })
    expect(first.match(ev('assistant/message', 13, { turn: 1, step: 2 }))).toEqual({
      id: '1',
      role: 'update',
    })

    let state1 = first.start(contextFor(first), { event: startEvent })
    let state2 = second.start(contextFor(second), { event: startEvent })
    let state3 = third.start(contextFor(third), { event: startEvent })
    expect(first.buildViewNode(contextFor(first, state1))).toBeNull()
    expect(second.buildViewNode(contextFor(second, state2))).toBeNull()
    const feed = (event: AnyRecord): void => {
      const match = first.match(event) as { role: 'start' | 'update' }
      expect(match.role).toBe('update')
      state1 = first.update({ state: state1 }, { event })
      state2 = second.update({ state: state2 }, { event })
      state3 = third.update({ state: state3 }, { event })
    }

    feed(stopEvents()[0] as AnyRecord)
    expect(state1['pendingBoundary']).toBe(false)
    feed(stopEvents()[1] as AnyRecord)
    expect(state1['boundaries']).toBe(0)
    expect(state1['anchorSeq']).toBeUndefined()
    feed(stopEvents()[2] as AnyRecord)
    expect(state1['pendingBoundary']).toBe(true)
    expect(state1['anchorSeq']).toBeUndefined()
    feed(stopEvents()[3] as AnyRecord)
    expect(state1['boundaries']).toBe(1)
    expect(state1['anchorSeq']).toBe(14.06)
    expect(state2['anchorSeq']).toBeUndefined()

    const liveNode1 = first.buildViewNode(contextFor(first, state1))
    expect(liveNode1).toEqual({
      key: 'key',
      kind: 'fortisloop-status-1',
      id: '1',
      target: 'chat',
      anchorSeq: 14.06,
      location,
      visibility: 'visible',
      groupTree: 'turn',
      data: { turn: 1, closed: false, slot: 1 },
    })
    expect(state1['closed']).toBe(false)

    for (const event of stopEvents().slice(4)) feed(event)
    expect(state1['boundaries']).toBe(2)
    expect(state2['boundaries']).toBe(2)
    expect(state2['anchorSeq']).toBe(25.06)
    expect(state1['closed']).toBe(true)
    expect(state2['closed']).toBe(true)
    expect(first.buildViewNode(contextFor(first, state1))).toMatchObject({
      kind: 'fortisloop-status-1',
      anchorSeq: 14.06,
      visibility: 'visible',
      groupTree: 'turn',
      data: { turn: 1, closed: true, slot: 1 },
    })
    expect(second.buildViewNode(contextFor(second, state2))).toMatchObject({
      kind: 'fortisloop-status-2',
      anchorSeq: 25.06,
      visibility: 'hidden',
      groupTree: 'turn',
      data: { turn: 1, closed: true, slot: 2 },
    })
    expect(third.buildViewNode(contextFor(third, state3))).toBeNull()

    // A before-close view of slot 2 is visible at its own try boundary.
    let state2Open = second.start(contextFor(second), { event: startEvent })
    for (const event of stopEvents().slice(0, 8)) {
      state2Open = second.update({ state: state2Open }, { event })
    }
    expect(state2Open['closed']).toBe(false)
    expect(second.buildViewNode(contextFor(second, state2Open))).toMatchObject({
      anchorSeq: 25.06,
      visibility: 'visible',
    })
  })

  it('derives each attempt row outcome without leaking a later result onto an earlier attempt', async () => {
    const history = [
      {
        state: 'reviewing',
        turn: 2,
        activities: [reviewingRow('先检查测试证据'), { kind: 'read', text: 'tests/cart.test.ts' }],
      },
      { state: 'remediating', turn: 2, detail: '补上缺失的测试' },
      { state: 'reviewing', turn: 2, activities: [reviewingRow('复查测试结果')] },
      { state: 'passed', turn: 2, tests: 'verified' },
    ]
    const zh = new HooksHarness()
    const firstMounted = mountClient(zh, responseWith(history, 2))
    const t = (key: string): string => firstMounted.locales[0]?.dicts.zh[key] ?? key
    const firstComponent = slotComponent(firstMounted, 1)
    const firstProps = slotProps(1, 2, true, t)
    expect(zh.render(firstComponent, firstProps)).toBeNull()
    zh.runEffects()
    await flush()
    let tree = zh.render(firstComponent, firstProps)
    let rows = rootRows(tree)
    expect(rows).toHaveLength(1)
    expect(tree?.props['data-fortisloop-status']).toBe('revised')
    expect(tree?.props['data-fortisloop-slot']).toBe(1)
    expect(tree?.props.role).toBeUndefined()
    expect(tree?.props['aria-live']).toBeUndefined()
    expect(((tree as TreeNode).children[0] as TreeNode).type).toBe('style')
    expect(rowLabel(at(rows, 0))).toBe('FortisLoop · 验收未通过 · 已请求修复 · 补上缺失的测试')
    expect(at(rows, 0).props['data-fortisloop-row']).toBe('revised')
    expect(at(rows, 0).props['data-fortisloop-group']).toBe('true')
    let groupButton = at(rows, 0).children[0] as TreeNode
    expect(groupButton.props['aria-expanded']).toBe(false)
    ;(groupButton.props.onClick as () => void)()
    tree = zh.render(firstComponent, firstProps)
    rows = rootRows(tree)
    let children = groupChildren(at(rows, 0)) ?? []
    expect(children).toHaveLength(2)
    expect(activityRowText(at(children, 0))).toBe('思考 · 先检查测试证据')
    expect(activityRowText(at(children, 1))).toBe('读取 · tests/cart.test.ts')
    zh.unmount()

    const secondHarness = new HooksHarness()
    const secondMounted = mountClient(secondHarness, responseWith(history, 2))
    const secondComponent = slotComponent(secondMounted, 2)
    const secondT = (key: string): string => secondMounted.locales[0]?.dicts.zh[key] ?? key
    const secondProps = slotProps(2, 2, true, secondT)
    secondHarness.render(secondComponent, secondProps)
    secondHarness.runEffects()
    await flush()
    tree = secondHarness.render(secondComponent, secondProps)
    rows = rootRows(tree)
    expect(rows).toHaveLength(1)
    expect(tree?.props['data-fortisloop-status']).toBe('passed')
    expect(tree?.props['data-fortisloop-slot']).toBe(2)
    expect(rowLabel(at(rows, 0))).toBe('FortisLoop · 验收通过 · 最新测试通过')
    expect(at(rows, 0).props['data-fortisloop-row']).toBe('passed')
    groupButton = at(rows, 0).children[0] as TreeNode
    ;(groupButton.props.onClick as () => void)()
    tree = secondHarness.render(secondComponent, secondProps)
    rows = rootRows(tree)
    children = groupChildren(at(rows, 0)) ?? []
    expect(children).toHaveLength(1)
    expect(activityRowText(at(children, 0))).toBe('思考 · 复查测试结果')
    secondHarness.unmount()

    // The turnTail carries only the last attempt's updated outcome, not an
    // additional terminal row stacked after both reviewing rows.
    const tailHarness = new HooksHarness()
    const tailMounted = mountClient(tailHarness, responseWith(history, 2))
    const tailComponent = componentFor(tailMounted, 'turnTail')
    const tailT = (key: string): string => tailMounted.locales[0]?.dicts.zh[key] ?? key
    const tailProps = turnTailProps(2, tailT)
    tailHarness.render(tailComponent, tailProps)
    tailHarness.runEffects()
    await flush()
    tree = tailHarness.render(tailComponent, tailProps)
    rows = rootRows(tree)
    expect(rows).toHaveLength(1)
    expect(tree?.props['data-fortisloop-status']).toBe('passed')
    expect(tree?.props['data-fortisloop-slot']).toBeUndefined()
    expect(rowLabel(at(rows, 0))).toBe('FortisLoop · 验收通过 · 最新测试通过')
    groupButton = at(rows, 0).children[0] as TreeNode
    ;(groupButton.props.onClick as () => void)()
    tree = tailHarness.render(tailComponent, tailProps)
    rows = rootRows(tree)
    children = groupChildren(at(rows, 0)) ?? []
    expect(children).toHaveLength(1)
    expect(activityRowText(at(children, 0))).toBe('思考 · 复查测试结果')
    tailHarness.unmount()
  })

  it('updates a live attempt row in place from reviewing to failed, leaving earlier attempts failed after close', async () => {
    const harness = new HooksHarness()
    let current: unknown[] = [{ state: 'reviewing', turn: 2, activities: [reviewingRow('先检查测试证据')] }]
    const mounted = mountClient(harness, async () => ({
      ok: true,
      json: async () => ({ status: current.at(-1), history: current }),
    }))
    const component = slotComponent(mounted, 1)
    const t = (key: string): string => mounted.locales[0]?.dicts.zh[key] ?? key
    const liveProps = slotProps(1, 2, false, t)

    expect(harness.render(component, liveProps)).toBeNull()
    harness.runEffects()
    expect(mounted.requests).toHaveLength(1)
    expect(at(mounted.requests, 0).url).toBe('api/fortisloop.status?sessionId=cart-session&turn=2')
    expect(at(mounted.requests, 0).init.headers).toEqual({ accept: 'application/json' })
    expect(mounted.intervals).toHaveLength(1)
    expect(at(mounted.intervals, 0).delay).toBe(800)
    await flush()

    let tree = harness.render(component, liveProps)
    let rows = rootRows(tree)
    expect(rows).toHaveLength(1)
    expect(rowLabel(at(rows, 0))).toBe('FortisLoop · 正在验收…')
    expect(tree?.props['data-fortisloop-status']).toBe('reviewing')
    expect(at(rows, 0).props['data-fortisloop-row']).toBe('reviewing')
    expect(tree?.props['data-fortisloop-slot']).toBe(1)

    current = [...current, { state: 'remediating', turn: 2, detail: '补上缺失的测试' }]
    at(mounted.intervals, 0).callback()
    await flush()
    tree = harness.render(component, liveProps)
    rows = rootRows(tree)
    expect(rows).toHaveLength(1)
    expect(rowLabel(at(rows, 0))).toBe('FortisLoop · 验收未通过 · 已请求修复 · 补上缺失的测试')
    expect(tree?.props['data-fortisloop-status']).toBe('revised')
    expect(at(mounted.intervals, 0).cleared).toBe(false)

    current = [
      ...current,
      { state: 'reviewing', turn: 2, activities: [reviewingRow('复查测试结果')] },
      { state: 'passed', turn: 2, tests: 'verified' },
    ]
    at(mounted.intervals, 0).callback()
    await flush()
    tree = harness.render(component, liveProps)
    rows = rootRows(tree)
    expect(rows).toHaveLength(1)
    expect(rowLabel(at(rows, 0))).toBe('FortisLoop · 验收未通过 · 已请求修复 · 补上缺失的测试')
    expect(tree?.props['data-fortisloop-status']).toBe('revised')
    expect(at(rows, 0).props['data-fortisloop-row']).toBe('revised')

    const closedProps = slotProps(1, 2, true, t)
    tree = harness.render(component, closedProps)
    expect(at(mounted.intervals, 0).cleared).toBe(true)
    harness.runEffects()
    await flush()
    tree = harness.render(component, closedProps)
    rows = rootRows(tree)
    expect(rows).toHaveLength(1)
    expect(rowLabel(at(rows, 0))).toBe('FortisLoop · 验收未通过 · 已请求修复 · 补上缺失的测试')
    expect(mounted.intervals).toHaveLength(1)
    expect(mounted.requests).toHaveLength(4)
    expect(at(mounted.requests, 0).init.signal?.aborted).toBe(true)
    expect(at(mounted.requests, 3).init.signal?.aborted).toBe(false)
    harness.unmount()
    expect(at(mounted.requests, 3).init.signal?.aborted).toBe(true)
  })

  it('hides an in-progress last attempt after close and renders the last attempt outcome from turnTail', async () => {
    const history = [
      {
        state: 'reviewing',
        turn: 2,
        activities: [reviewingRow('先检查测试证据'), { kind: 'read', text: 'tests/cart.test.ts' }],
      },
      { state: 'remediating', turn: 2, detail: '补上缺失的测试' },
      { state: 'reviewing', turn: 2, activities: [reviewingRow('复查测试结果')] },
    ]
    const harness = new HooksHarness()
    const mounted = mountClient(harness, responseWith(history, 2))
    const component = slotComponent(mounted, 2)
    const t = (key: string): string => mounted.locales[0]?.dicts.zh[key] ?? key
    const closedProps = slotProps(2, 2, true, t)
    harness.render(component, closedProps)
    harness.runEffects()
    await flush()
    // The last slot's live node is hidden once closed; before the terminal
    // state arrives there is no stale "正在验收…" row in a finished reply.
    expect(harness.render(component, closedProps)).toBeNull()
    harness.unmount()

    const tailHarness = new HooksHarness()
    const tailMounted = mountClient(tailHarness, responseWith(history, 2))
    const tailComponent = componentFor(tailMounted, 'turnTail')
    const tailT = (key: string): string => tailMounted.locales[0]?.dicts.zh[key] ?? key
    const tailProps = turnTailProps(2, tailT)
    tailHarness.render(tailComponent, tailProps)
    tailHarness.runEffects()
    await flush()
    const tree = tailHarness.render(tailComponent, tailProps)
    // No terminal status exists yet; a closed turn does not show a live badge.
    expect(tree).toBeNull()
    tailHarness.unmount()
  })

  it('reads once for a closed turn and renders the last attempt outcome without a timer', async () => {
    const harness = new HooksHarness()
    const mounted = mountClient(
      harness,
      responseWith(
        [
          { state: 'reviewing', turn: 2, activities: [reviewingRow('先检查测试证据')] },
          { state: 'passed', turn: 2, tests: 'verified' },
        ],
        2,
      ),
    )
    const component = componentFor(mounted, 'turnTail')
    const t = (key: string): string => mounted.locales[0]?.dicts.en[key] ?? key
    const props = turnTailProps(2, t)
    expect(harness.render(component, props)).toBeNull()
    harness.runEffects()
    await flush()
    const tree = harness.render(component, props)
    const rows = rootRows(tree)
    expect(rows).toHaveLength(1)
    expect(rowLabel(at(rows, 0))).toBe('FortisLoop · Check passed · latest tests passed')
    expect(at(rows, 0).props['data-fortisloop-row']).toBe('passed')
    expect(mounted.requests).toHaveLength(1)
    expect(mounted.intervals).toHaveLength(0)
    expect(at(mounted.requests, 0).init.signal?.aborted).toBe(false)
    harness.render(component, props)
    harness.runEffects()
    expect(mounted.requests).toHaveLength(1)
    harness.unmount()
    expect(at(mounted.requests, 0).init.signal?.aborted).toBe(true)
  })

  it('shows an escaped failure prompt when the last attempt ended with a repair request', async () => {
    const harness = new HooksHarness()
    const mounted = mountClient(
      harness,
      responseWith([
        { state: 'reviewing', turn: 1, activities: [reviewingRow('检查')] },
        { state: 'remediating', turn: 1, detail: '请补充测试证据' },
      ]),
    )
    const component = componentFor(mounted, 'turnTail')
    const t = (key: string): string => mounted.locales[0]?.dicts.zh[key] ?? key
    const props = turnTailProps(1, t)
    harness.render(component, props)
    harness.runEffects()
    await flush()
    const tree = harness.render(component, props)
    const rows = rootRows(tree)
    expect(rows).toHaveLength(1)
    expect(rowLabel(at(rows, 0))).toBe('FortisLoop · 验收未通过 · 已请求修复 · 请补充测试证据')
    expect(tree?.props['data-fortisloop-status']).toBe('revised')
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
    const component = componentFor(mounted, 'turnTail')
    const t = (key: string): string => mounted.locales[0]?.dicts.zh[key] ?? key
    const props = turnTailProps(1, t)
    harness.render(component, props)
    harness.runEffects()
    await flush()

    let rows = rootRows(harness.render(component, props))
    const expandOuter = (row: TreeNode): TreeNode => {
      const button = row.children[0] as TreeNode
      ;(button.props.onClick as () => void)()
      return button
    }
    const outerCollapsed = expandOuter(at(rows, 0))
    expect(((outerCollapsed.children[0] as TreeNode).children[0] as TreeNode).props['data-native-icon']).toBe(
      'IconChevronDownOutlineRegular',
    )
    rows = rootRows(harness.render(component, props))
    let children = groupChildren(at(rows, 0)) ?? []
    expect(children).toHaveLength(3)
    expect(
      (((at(rows, 0).children[0] as TreeNode).children[0] as TreeNode).children[0] as TreeNode).props[
        'data-native-icon'
      ],
    ).toBe('IconChevronUpOutlineRegular')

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
    expect((icon.children[0] as TreeNode).props['data-native-icon']).toBe('IconThinkOutlineRegular')
    expect(chevron.props.className).toBe('fl-act-chevron')
    expect((chevron.children[0] as TreeNode).type).toBe('svg')
    expect((chevron.children[0] as TreeNode).props['data-native-icon']).toBe('IconChevronDownOutlineRegular')
    expect(think.children[1]).toBeNull()
    ;(thinkHeader.props.onClick as () => void)()

    rows = rootRows(harness.render(component, props))
    children = groupChildren(at(rows, 0)) ?? []
    expect((at(children, 0).children[0] as TreeNode).props['aria-expanded']).toBe(true)
    const thinkChevron = ((at(children, 0).children[0] as TreeNode).children[0] as TreeNode)
      .children[1] as TreeNode
    expect((thinkChevron.children[0] as TreeNode).props['data-native-icon']).toBe(
      'IconChevronUpOutlineRegular',
    )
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
    expect(
      (((commandHeader.children[0] as TreeNode).children[0] as TreeNode).children[0] as TreeNode).props[
        'data-native-icon'
      ],
    ).toBe('IconApiOutlineRegular')
    expect(command.children[1]).toBeNull()
    ;(commandHeader.props.onClick as () => void)()

    rows = rootRows(harness.render(component, props))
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
    const readSvg = (((read.children[0] as TreeNode).children[0] as TreeNode).children[0] as TreeNode)
      .children[0] as TreeNode
    expect(readSvg.props['data-native-icon']).toBe('IconBrowseOutlineRegular')
    const readHeader = read.children[0] as TreeNode
    expect(readHeader.props['data-act-state']).toBe('error')
    ;(readHeader.props.onClick as () => void)()

    rows = rootRows(harness.render(component, props))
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
    rows = rootRows(harness.render(component, props))
    children = groupChildren(at(rows, 0)) ?? []
    expect(at(children, 0).children[1]).toBeNull()
    expect(at(children, 1).children[1]).not.toBeNull()
    harness.unmount()
  })

  it('renders every activity kind with the matching DSH native icon component', async () => {
    const expected: Record<string, string> = {
      thinking: 'IconThinkOutlineRegular',
      read: 'IconBrowseOutlineRegular',
      search: 'IconSearchOutlineRegular',
      edit: 'IconEditOutlineRegular',
      write: 'IconEditOutlineRegular',
      commands: 'IconApiOutlineRegular',
      webSearch: 'IconGlobeOutlineRegular',
      webFetch: 'IconBrowseOutlineRegular',
      subagents: 'IconAgentsOutlineRegular',
      tools: 'IconSparkleRegular',
    }
    const kinds = Object.keys(expected)
    const harness = new HooksHarness()
    const mounted = mountClient(
      harness,
      responseWith([
        {
          state: 'reviewing',
          turn: 1,
          activities: kinds.map((kind) => ({ kind, text: `${kind} activity` })),
        },
        { state: 'passed', turn: 1, tests: 'verified' },
      ]),
    )
    const component = componentFor(mounted, 'turnTail')
    const t = (key: string): string => mounted.locales[0]?.dicts.en[key] ?? key
    const props = turnTailProps(1, t)
    harness.render(component, props)
    harness.runEffects()
    await flush()
    let rows = rootRows(harness.render(component, props))
    const outerHeader = at(rows, 0).children[0] as TreeNode
    ;(outerHeader.props.onClick as () => void)()
    rows = rootRows(harness.render(component, props))
    const children = groupChildren(at(rows, 0)) ?? []
    expect(children).toHaveLength(kinds.length)
    kinds.forEach((kind, index) => {
      const header = at(children, index).children[0] as TreeNode
      const leading = header.children[0] as TreeNode
      const icon = leading.children[0] as TreeNode
      const svg = icon.children[0] as TreeNode
      expect(svg.type).toBe('svg')
      expect(svg.props['data-native-icon']).toBe(expected[kind])
      expect(svg.props['size']).toBe(14)
    })
    harness.unmount()
  })

  it('keeps a row plain for invalid/missing activities and ignores an unrelated remediation record', async () => {
    const harness = new HooksHarness()
    const mounted = mountClient(
      harness,
      responseWith(
        [
          { state: 'reviewing', turn: 3 },
          { state: 'reviewing', turn: 3, activities: [{ kind: 'bogus', text: 'x' }] },
          { state: 'remediating', turn: 3, detail: 'g', activities: [{ kind: 'commands', text: 'ignored' }] },
          { state: 'passed', turn: 3, tests: 'verified' },
        ],
        3,
      ),
    )
    const component = componentFor(mounted, 'turnTail')
    const t = (key: string): string => mounted.locales[0]?.dicts.en[key] ?? key
    const props = turnTailProps(3, t)
    harness.render(component, props)
    harness.runEffects()
    await flush()
    const tree = harness.render(component, props)
    const rows = rootRows(tree)
    expect(rows).toHaveLength(1)
    expect(at(rows, 0).props['data-fortisloop-group']).toBeUndefined()
    expect(rowLabel(at(rows, 0))).toBe('FortisLoop · Check passed · latest tests passed')
    expect(at(rows, 0).props.role).toBeUndefined()
    expect(tree?.props['data-fortisloop-slot']).toBeUndefined()
    expect(at(rows, 0).props['data-fortisloop-row']).toBe('passed')
  })

  it('renders terminal-only legacy histories with localized labels and skips other turns', async () => {
    const cases: [string, string | undefined, 'en' | 'zh', string][] = [
      ['blocked', undefined, 'en', 'FortisLoop · Blocked · needs your input or permission'],
      ['not-passed', undefined, 'en', 'FortisLoop · Not passed · intervention stopped'],
      ['unverified', undefined, 'en', 'FortisLoop · Unverified · evidence is insufficient'],
      ['incomplete', undefined, 'en', 'FortisLoop · Incomplete · gaps remain'],
      ['needs-clarification', undefined, 'zh', 'FortisLoop · 需要澄清 · 等待你的回答'],
      ['error', undefined, 'en', 'FortisLoop · Independent verification did not complete'],
      ['passed', undefined, 'en', 'FortisLoop · Check passed'],
      ['passed', 'verified', 'zh', 'FortisLoop · 验收通过 · 最新测试通过'],
      ['passed', 'not-required', 'zh', 'FortisLoop · 验收通过 · 证据充分'],
    ]
    for (const [state, tests, language, expected] of cases) {
      const harness = new HooksHarness()
      const mounted = mountClient(
        harness,
        responseWith([{ state, ...(tests === undefined ? {} : { tests }) }]),
      )
      const t = (key: string): string => mounted.locales[0]?.dicts[language][key] ?? key
      const component = componentFor(mounted, 'turnTail')
      const props = turnTailProps(1, t)
      harness.render(component, props)
      harness.runEffects()
      await flush()
      const rows = rootRows(harness.render(component, props))
      expect(rows).toHaveLength(1)
      expect(rowLabel(at(rows, 0))).toBe(expected)
      expect(at(rows, 0).props['data-fortisloop-row']).toBe(state)
      harness.unmount()
    }

    const otherHarness = new HooksHarness()
    const otherMounted = mountClient(
      otherHarness,
      responseWith([{ state: 'passed', turn: 99, tests: 'verified' }]),
    )
    const otherComponent = componentFor(otherMounted, 'turnTail')
    const otherProps = turnTailProps(1, (key) => key)
    otherHarness.render(otherComponent, otherProps)
    otherHarness.runEffects()
    await flush()
    expect(otherHarness.render(otherComponent, otherProps)).toBeNull()
    otherHarness.unmount()
  })

  it('falls back to terminal-only statuses only when they belong to the requested turn', async () => {
    const legacy: FetchImpl = async () => ({
      ok: true,
      json: async () => ({ status: { state: 'blocked', turn: 4, detail: '需要权限' } }),
    })
    const harness = new HooksHarness()
    const mounted = mountClient(harness, legacy)
    const component = componentFor(mounted, 'turnTail')
    const t = (key: string): string => mounted.locales[0]?.dicts.zh[key] ?? key
    const props = turnTailProps(4, t)
    harness.render(component, props)
    harness.runEffects()
    await flush()
    const rows = rootRows(harness.render(component, props))
    expect(rows).toHaveLength(1)
    expect(rowLabel(at(rows, 0))).toBe('FortisLoop · 受阻 · 需要你提供条件或权限 · 需要权限')
    harness.unmount()

    const wrongHarness = new HooksHarness()
    const wrongMounted = mountClient(wrongHarness, legacy)
    const wrongComponent = componentFor(wrongMounted, 'turnTail')
    const wrongProps = turnTailProps(1, (key) => key)
    wrongHarness.render(wrongComponent, wrongProps)
    wrongHarness.runEffects()
    await flush()
    expect(wrongHarness.render(wrongComponent, wrongProps)).toBeNull()
    wrongHarness.unmount()
  })

  it('hides the row for missing session/turn data and transient fetch failures', async () => {
    const harness = new HooksHarness()
    const mounted = mountClient(harness)
    const component = slotComponent(mounted, 1)
    expect(harness.render(component, {})).toBeNull()
    expect(harness.render(component, { sessionId: '', turn: 1 })).toBeNull()
    expect(harness.render(component, { sessionId: 's', turn: 0 })).toBeNull()
    expect(harness.render(component, { sessionId: 's', turn: 1.5 })).toBeNull()
    expect(mounted.requests).toHaveLength(0)

    const failure = new HooksHarness()
    const failed = mountClient(failure, async () => {
      throw new Error('transient')
    })
    const failedComponent = componentFor(failed, 'turnTail')
    failure.render(
      failedComponent,
      turnTailProps(1, (key) => key),
    )
    failure.runEffects()
    await flush()
    expect(
      failure.render(
        failedComponent,
        turnTailProps(1, (key) => key),
      ),
    ).toBeNull()

    const badResponse = new HooksHarness()
    const bad = mountClient(badResponse, async () => ({ ok: false, json: async () => ({}) }))
    const badComponent = componentFor(bad, 'turnTail')
    badResponse.render(
      badComponent,
      turnTailProps(1, (key) => key),
    )
    badResponse.runEffects()
    await flush()
    expect(
      badResponse.render(
        badComponent,
        turnTailProps(1, (key) => key),
      ),
    ).toBeNull()
    failure.unmount()
    badResponse.unmount()
  })

  it('defines one inline action-review node per callId and preserves its anchor across updates', () => {
    const harness = new HooksHarness()
    const mounted = mountClient(harness)
    const definition = actionDefinitionFor(mounted)
    expect(definition.kind).toBe(ACTION_NODE_KIND)
    expect(definition.target).toBe('chat')
    expect(typeof definition.match).toBe('function')
    expect(typeof definition.start).toBe('function')
    expect(typeof definition.update).toBe('function')
    expect(typeof definition.buildViewNode).toBe('function')

    const callEvent = ev('tool/call', 31, {
      turn: 2,
      step: 1,
      callId: 'call-a',
      name: VERIFY_TOOL_NAME,
      arguments: '{}',
    })
    const otherCall = ev('tool/call', 37, {
      turn: 2,
      step: 1,
      callId: 'call-b',
      name: VERIFY_TOOL_NAME,
      arguments: '{}',
    })
    const resultEvent = ev('tool/result', 32, {
      turn: 2,
      step: 1,
      message: {
        id: 't-32',
        role: 'tool',
        toolCallId: 'call-a',
        content: [],
        isError: false,
      },
    })
    const callData = callEvent['data'] as AnyRecord
    expect(definition.match(null)).toBeNull()
    expect(definition.match(ev('user/message', 30, { turn: 2 }))).toBeNull()
    expect(definition.match(ev('tool/result', 32, callData))).toBeNull()
    expect(definition.match(ev('tool/result', 32, { message: { content: [] } }))).toBeNull()
    expect(definition.match(ev('tool/result', 32, { message: { toolCallId: '' } }))).toBeNull()
    expect(definition.match(ev('tool/result', 32, { message: { toolCallId: 42 } }))).toBeNull()
    expect(definition.match(ev('tool/call', 31, { ...callData, name: 'subagent' }))).toBeNull()
    expect(definition.match(ev('tool/call', 31, { ...callData, name: undefined }))).toBeNull()
    expect(definition.match(ev('tool/call', 31, { ...callData, callId: undefined }))).toBeNull()
    expect(definition.match(ev('tool/call', 31, { ...callData, callId: 42 }))).toBeNull()
    expect(definition.match(ev('tool/call', 31, { ...callData, callId: '' }))).toBeNull()
    expect(definition.match(ev('tool/call', 31, { ...callData, turn: 'bad' }))).toBeNull()
    expect(definition.match(callEvent)).toEqual({ id: 'call-a', role: 'start' })
    expect(definition.match(otherCall)).toEqual({ id: 'call-b', role: 'start' })
    expect(definition.match(resultEvent)).toEqual({ id: 'call-a', role: 'update' })
    expect(definition.match(ev('tool/result', 38, { message: { toolCallId: 'call-b' } }))).toEqual({
      id: 'call-b',
      role: 'update',
    })

    const location = { kind: 'step', turn: { turn: 2 }, step: { step: 1 } }
    const contextFor = (id: string, state?: AnyRecord) => ({
      key: `key-${id}`,
      id,
      start: { location },
      state,
    })
    expect(definition.buildViewNode(contextFor('call-a'))).toBeNull()
    expect(
      definition.buildViewNode({ key: 'key-call-a', id: 'call-a', start: undefined, state: undefined }),
    ).toBeNull()

    const stateA = definition.start(contextFor('call-a'), { event: callEvent })
    const stateB = definition.start(contextFor('call-b'), { event: otherCall })
    expect(stateA).toEqual({ turn: 2, callId: 'call-a', anchorSeq: 31.06, settled: false })
    expect(stateB).toEqual({ turn: 2, callId: 'call-b', anchorSeq: 37.06, settled: false })

    const nodeA = definition.buildViewNode(contextFor('call-a', stateA))
    expect(nodeA).toEqual({
      key: 'key-call-a',
      kind: ACTION_NODE_KIND,
      id: 'call-a',
      target: 'chat',
      anchorSeq: 31.06,
      location,
      visibility: 'visible',
      groupTree: 'turn',
      data: { turn: 2, callId: 'call-a', action: true, settled: false },
    })
    expect(Object.hasOwn((nodeA?.['data'] as AnyRecord) ?? {}, 'closed')).toBe(false)
    expect(Object.hasOwn(nodeA ?? {}, 'slot')).toBe(false)
    expect(definition.buildViewNode(contextFor('call-b', stateB))).toMatchObject({
      key: 'key-call-b',
      id: 'call-b',
      anchorSeq: 37.06,
      visibility: 'visible',
      data: { turn: 2, callId: 'call-b', action: true, settled: false },
    })

    // A repeated match for the same call keeps the original row identity and
    // anchor instead of restarting the context or moving the row.
    const updatedStateA = definition.update({ state: stateA }, { event: ev('tool/call', 45, callData) })
    expect(updatedStateA).toEqual(stateA)
    expect(definition.buildViewNode(contextFor('call-a', updatedStateA))).toEqual(nodeA)
    expect(definition.buildViewNode(contextFor('call-b', stateB))).toMatchObject({ anchorSeq: 37.06 })

    // A matching tool/result only settles the row: the anchor, turn, callId
    // and visibility stay unchanged. A later duplicate call match must not
    // reset settled back to false.
    const settledStateA = definition.update({ state: stateA }, { event: resultEvent })
    expect(settledStateA).toEqual({
      turn: 2,
      callId: 'call-a',
      anchorSeq: 31.06,
      settled: true,
    })
    expect(stateA['settled']).toBe(false)
    expect(definition.buildViewNode(contextFor('call-a', settledStateA))).toEqual({
      key: 'key-call-a',
      kind: ACTION_NODE_KIND,
      id: 'call-a',
      target: 'chat',
      anchorSeq: 31.06,
      location,
      visibility: 'visible',
      groupTree: 'turn',
      data: { turn: 2, callId: 'call-a', action: true, settled: true },
    })
    expect(definition.update({ state: settledStateA }, { event: ev('tool/call', 49, callData) })).toEqual(
      settledStateA,
    )
    expect(definition.buildViewNode(contextFor('call-b', stateB))).toMatchObject({
      anchorSeq: 37.06,
      data: { settled: false },
    })
  })

  it('renders PTC verify_task subcalls by subCallId after the root call in dispatch order', () => {
    const harness = new HooksHarness()
    const mounted = mountClient(harness)
    const definition = actionDefinitionFor(mounted)
    const rootCall = ev('tool/call', 30, {
      turn: 2,
      step: 1,
      callId: 'root-1',
      name: 'run_code',
      arguments: '{}',
    })
    // The root run_code call is remembered but creates no FortisLoop row.
    expect(definition.match(rootCall)).toBeNull()
    const rootData = {
      rootCallId: 'root-1',
      parentCallId: 'root-1',
    }
    const startOne = ev('tool/ptc-dispatch-start', 33, {
      ...rootData,
      subCallId: 'root-1:ptc:1',
      name: VERIFY_TOOL_NAME,
      arguments: {},
    })
    const startThree = ev('tool/ptc-dispatch-start', 35, {
      ...rootData,
      subCallId: 'root-1:ptc:3',
      name: VERIFY_TOOL_NAME,
      arguments: {},
    })
    const otherTool = ev('tool/ptc-dispatch-start', 34, {
      ...rootData,
      subCallId: 'root-1:ptc:2',
      name: 'read',
      arguments: { path: 'src/demo.ts' },
    })
    expect(definition.match(otherTool)).toBeNull()
    expect(definition.match(startOne)).toEqual({ id: 'root-1:ptc:1', role: 'start' })
    expect(definition.match(startThree)).toEqual({ id: 'root-1:ptc:3', role: 'start' })
    expect(
      definition.match(ev('tool/ptc-dispatch-start', 36, { ...rootData, name: VERIFY_TOOL_NAME })),
    ).toBeNull()
    expect(
      definition.match(
        ev('tool/ptc-dispatch-start', 36, {
          ...rootData,
          subCallId: '',
          name: VERIFY_TOOL_NAME,
        }),
      ),
    ).toBeNull()

    const startDataOne = startOne['data'] as AnyRecord
    const stateOne = definition.start({ key: 'key-root-1:ptc:1', id: 'root-1:ptc:1' }, { event: startOne })
    const stateThree = definition.start(
      { key: 'key-root-1:ptc:3', id: 'root-1:ptc:3' },
      { event: startThree },
    )
    expect(stateOne).toMatchObject({
      turn: 2,
      callId: 'root-1:ptc:1',
      settled: false,
    })
    expect(stateThree).toMatchObject({
      turn: 2,
      callId: 'root-1:ptc:3',
      settled: false,
    })
    expect(stateOne['anchorSeq'] as number).toBeCloseTo(30.0601, 6)
    expect(stateThree['anchorSeq'] as number).toBeCloseTo(30.0603, 6)
    expect(stateOne['anchorSeq'] as number).toBeLessThan(stateThree['anchorSeq'] as number)

    const location = { kind: 'turn', turn: { turn: 2 } }
    const viewOne = definition.buildViewNode({
      key: 'key-root-1:ptc:1',
      id: 'root-1:ptc:1',
      start: { location },
      state: stateOne,
    })
    const viewThree = definition.buildViewNode({
      key: 'key-root-1:ptc:3',
      id: 'root-1:ptc:3',
      start: { location },
      state: stateThree,
    })
    expect(viewOne).toMatchObject({
      key: 'key-root-1:ptc:1',
      id: 'root-1:ptc:1',
      kind: ACTION_NODE_KIND,
      target: 'chat',
      location,
      visibility: 'visible',
      groupTree: 'turn',
      data: { turn: 2, callId: 'root-1:ptc:1', action: true, settled: false },
    })
    expect(viewThree).toMatchObject({
      id: 'root-1:ptc:3',
      data: { turn: 2, callId: 'root-1:ptc:3', action: true, settled: false },
    })

    const settleOne = ev('tool/ptc-dispatch', 37, {
      ...startDataOne,
      content: [],
      isError: false,
    })
    const settleOther = ev('tool/ptc-dispatch', 38, {
      rootCallId: 'root-1',
      parentCallId: 'root-1',
      subCallId: 'root-1:ptc:2',
      name: 'read',
      content: [],
      isError: false,
    })
    expect(definition.match(settleOne)).toEqual({ id: 'root-1:ptc:1', role: 'update' })
    expect(definition.match(settleOther)).toBeNull()
    const settledOne = definition.update({ state: stateOne }, { event: settleOne })
    expect(settledOne).toEqual({ ...stateOne, settled: true })
    expect(definition.update({ state: settledOne }, { event: settleOne })).toEqual(settledOne)
    expect(definition.update({ state: settledOne }, { event: startOne })).toEqual(settledOne)
    expect(viewThree).toMatchObject({ data: { settled: false } })

    // If the enclosing run_code call is outside the loaded window, the row
    // still starts at the dispatch position and keeps the same subCallId.
    const orphanStart = ev('tool/ptc-dispatch-start', 42, {
      rootCallId: 'missing-root',
      parentCallId: 'missing-root',
      subCallId: 'missing-root:ptc:4',
      name: VERIFY_TOOL_NAME,
      arguments: {},
    })
    const orphanState = definition.start(
      { key: 'key-missing-root:ptc:4', id: 'missing-root:ptc:4' },
      { event: orphanStart },
    )
    expect(orphanState).toMatchObject({
      callId: 'missing-root:ptc:4',
      anchorSeq: 42.06,
      settled: false,
    })
    expect(Object.hasOwn(orphanState, 'turn')).toBe(false)
    const orphanView = definition.buildViewNode({
      key: 'key-missing-root:ptc:4',
      id: 'missing-root:ptc:4',
      start: { location },
      state: orphanState,
    })
    expect(orphanView).toMatchObject({ data: { turn: 2, settled: false } })

    // A later direct call still anchors at its own tool/call and sorts after
    // the earlier PTC dispatches by anchorSeq.
    const directCall = ev('tool/call', 50, {
      turn: 2,
      step: 2,
      callId: 'call-direct',
      name: VERIFY_TOOL_NAME,
      arguments: '{}',
    })
    const directState = definition.start({ key: 'key-call-direct', id: 'call-direct' }, { event: directCall })
    expect(directState['anchorSeq'] as number).toBeGreaterThan(stateThree['anchorSeq'] as number)
  })

  it('shows a reviewing action review inline by callId, updates it to terminal, and stops polling', async () => {
    const harness = new HooksHarness()
    const reviewingEntry = {
      state: 'reviewing',
      turn: 2,
      trigger: 'action',
      callId: 'call-a',
      activities: [{ kind: 'thinking', text: '检查发布证据' }],
    }
    const terminalEntry = {
      state: 'passed',
      turn: 2,
      trigger: 'action',
      callId: 'call-a',
      detail: '证据已核对',
    }
    let snapshot: { status: unknown; history: unknown[] } = {
      status: reviewingEntry,
      history: [reviewingEntry],
    }
    const mounted = mountClient(harness, async () => ({ ok: true, json: async () => snapshot }))
    const component = componentFor(mounted, ACTION_NODE_KIND)
    const t = (key: string): string => mounted.locales[0]?.dicts.zh[key] ?? key
    const props = activeProps('call-a', 2, t)

    expect(harness.render(component, props)).toBeNull()
    harness.runEffects()
    expect(mounted.requests).toHaveLength(1)
    expect(at(mounted.requests, 0).url).toBe('api/fortisloop.status?sessionId=cart-session&turn=2')
    expect(at(mounted.requests, 0).init.headers).toEqual({ accept: 'application/json' })
    expect(mounted.intervals).toHaveLength(1)
    expect(at(mounted.intervals, 0).delay).toBe(800)
    await flush()

    let tree = harness.render(component, props)
    let rows = rootRows(tree)
    expect(rows).toHaveLength(1)
    expect(rowLabel(at(rows, 0))).toBe('FortisLoop · 正在验收…')
    expect(tree?.props['data-fortisloop-status']).toBe('reviewing')
    expect(tree?.props['data-fortisloop-action']).toBe('call-a')
    expect(tree?.props['data-fortisloop-turn']).toBe(2)
    expect(tree?.props['data-fortisloop-slot']).toBeUndefined()
    expect(tree?.props.role).toBeUndefined()
    expect(tree?.props['aria-live']).toBeUndefined()
    expect(at(rows, 0).props['data-fortisloop-row']).toBe('reviewing')
    expect(at(rows, 0).props['data-fortisloop-group']).toBe('true')
    expect(at(mounted.intervals, 0).cleared).toBe(false)

    snapshot = { status: terminalEntry, history: [reviewingEntry, terminalEntry] }
    at(mounted.intervals, 0).callback()
    await flush()
    tree = harness.render(component, props)
    rows = rootRows(tree)
    expect(rows).toHaveLength(1)
    expect(rowLabel(at(rows, 0))).toBe('FortisLoop · 验收通过 · 证据已核对')
    expect(tree?.props['data-fortisloop-status']).toBe('passed')
    expect(tree?.props['data-fortisloop-action']).toBe('call-a')
    expect(at(rows, 0).props['data-fortisloop-row']).toBe('passed')
    expect(at(mounted.intervals, 0).cleared).toBe(true)
    expect(mounted.intervals).toHaveLength(1)

    // The terminal row keeps the activities reported during its reviewing phase.
    const groupButton = at(rows, 0).children[0] as TreeNode
    ;(groupButton.props.onClick as () => void)()
    tree = harness.render(component, props)
    rows = rootRows(tree)
    const children = groupChildren(at(rows, 0)) ?? []
    expect(children).toHaveLength(1)
    expect(activityRowText(at(children, 0))).toBe('思考 · 检查发布证据')
    expect(mounted.requests).toHaveLength(2)
    harness.unmount()
    expect(at(mounted.requests, 1).init.signal?.aborted).toBe(true)
  })

  it('renders every active terminal state with the shared FortisLoop label and no code requirement', async () => {
    const cases: [string, string | undefined, 'en' | 'zh', string][] = [
      ['passed', '证据已核对', 'zh', 'FortisLoop · 验收通过 · 证据已核对'],
      ['incomplete', undefined, 'en', 'FortisLoop · Incomplete · gaps remain'],
      ['unverified', undefined, 'en', 'FortisLoop · Unverified · evidence is insufficient'],
      ['needs-clarification', '需要确认范围', 'zh', 'FortisLoop · 需要澄清 · 等待你的回答 · 需要确认范围'],
      ['blocked', undefined, 'en', 'FortisLoop · Blocked · needs your input or permission'],
      ['error', '已取消', 'zh', 'FortisLoop · 独立验收未完成 · 已取消'],
    ]
    for (const [state, detail, language, expected] of cases) {
      const harness = new HooksHarness()
      const reviewingEntry = {
        state: 'reviewing',
        turn: 2,
        trigger: 'action',
        callId: 'call-a',
        activities: [reviewingRow('操作送审')],
      }
      const terminalEntry = {
        state,
        turn: 2,
        trigger: 'action',
        callId: 'call-a',
        ...(detail === undefined ? {} : { detail }),
      }
      const mounted = mountClient(harness, snapshotWith([reviewingEntry, terminalEntry], terminalEntry, 2))
      const component = componentFor(mounted, ACTION_NODE_KIND)
      const t = (key: string): string => mounted.locales[0]?.dicts[language][key] ?? key
      const props = activeProps('call-a', 2, t)
      harness.render(component, props)
      harness.runEffects()
      await flush()
      const tree = harness.render(component, props)
      const rows = rootRows(tree)
      expect(rows).toHaveLength(1)
      expect(rowLabel(at(rows, 0))).toBe(expected)
      expect(tree?.props['data-fortisloop-status']).toBe(state)
      expect(tree?.props['data-fortisloop-action']).toBe('call-a')
      expect(tree?.props['data-fortisloop-slot']).toBeUndefined()
      expect(at(rows, 0).props['data-fortisloop-row']).toBe(state)
      expect(at(mounted.intervals, 0).cleared).toBe(true)
      harness.unmount()
    }
  })

  it('hides an action review without a terminal when its callId is no longer current, but keeps polling until settled', async () => {
    const history = [
      {
        state: 'reviewing',
        turn: 2,
        trigger: 'action',
        callId: 'call-a',
        activities: [reviewingRow('检查发布证据')],
      },
    ]
    const statuses: unknown[] = [
      null,
      { state: 'passed', turn: 2, tests: 'verified' },
      { state: 'reviewing', turn: 2, trigger: 'action', callId: 'call-b' },
    ]
    for (const status of statuses) {
      for (const settled of [false, true]) {
        const harness = new HooksHarness()
        const mounted = mountClient(harness, snapshotWith(history, status, 2))
        const component = componentFor(mounted, ACTION_NODE_KIND)
        const props = activeProps('call-a', 2, (key) => mounted.locales[0]?.dicts.en[key] ?? key, settled)
        harness.render(component, props)
        harness.runEffects()
        await flush()
        expect(harness.render(component, props)).toBeNull()
        // Still in progress: hide the unresolved row but keep waiting for the
        // later reviewing/terminal publication. After the tool returned there
        // is nothing more to wait for, so stop the timer.
        expect(at(mounted.intervals, 0).cleared).toBe(settled)
        expect(mounted.requests).toHaveLength(1)
        harness.unmount()
      }
    }

    // A row that was already reviewing disappears when the current status is
    // cleared mid-review, but an in-progress call keeps polling and can still
    // render the terminal status published after the cleared status.
    const harness = new HooksHarness()
    let snapshot: { status: unknown; history: unknown[] } = { status: history[0], history }
    const mounted = mountClient(harness, async () => ({ ok: true, json: async () => snapshot }))
    const component = componentFor(mounted, ACTION_NODE_KIND)
    const props = activeProps('call-a', 2, (key) => mounted.locales[0]?.dicts.zh[key] ?? key)
    harness.render(component, props)
    harness.runEffects()
    await flush()
    expect(harness.render(component, props)?.props['data-fortisloop-status']).toBe('reviewing')
    snapshot = { status: null, history }
    at(mounted.intervals, 0).callback()
    await flush()
    expect(harness.render(component, props)).toBeNull()
    expect(at(mounted.intervals, 0).cleared).toBe(false)
    expect(mounted.requests).toHaveLength(2)
    const terminalEntry = {
      state: 'error',
      turn: 2,
      trigger: 'action',
      callId: 'call-a',
      detail: '已取消',
    }
    snapshot = { status: null, history: [...history, terminalEntry] }
    at(mounted.intervals, 0).callback()
    await flush()
    const tree = harness.render(component, props)
    const rows = rootRows(tree)
    expect(rows).toHaveLength(1)
    expect(rowLabel(at(rows, 0))).toBe('FortisLoop · 独立验收未完成 · 已取消')
    expect(tree?.props['data-fortisloop-status']).toBe('error')
    expect(tree?.props['data-fortisloop-action']).toBe('call-a')
    expect(at(mounted.intervals, 0).cleared).toBe(true)
    expect(mounted.requests).toHaveLength(3)
    harness.unmount()
  })

  it('keeps polling an in-progress action review through an empty first read until reviewing and terminal arrive', async () => {
    const harness = new HooksHarness()
    let snapshot: { status: unknown; history: unknown[] } = { status: null, history: [] }
    const mounted = mountClient(harness, async () => ({ ok: true, json: async () => snapshot }))
    const component = componentFor(mounted, ACTION_NODE_KIND)
    const t = (key: string): string => mounted.locales[0]?.dicts.zh[key] ?? key
    const props = activeProps('call-a', 2, t)

    expect(harness.render(component, props)).toBeNull()
    harness.runEffects()
    expect(mounted.requests).toHaveLength(1)
    expect(mounted.intervals).toHaveLength(1)
    await flush()
    expect(harness.render(component, props)).toBeNull()
    expect(at(mounted.intervals, 0).cleared).toBe(false)
    expect(mounted.requests).toHaveLength(1)

    // The backend still has not published the reviewing row for this call.
    at(mounted.intervals, 0).callback()
    await flush()
    expect(harness.render(component, props)).toBeNull()
    expect(at(mounted.intervals, 0).cleared).toBe(false)
    expect(mounted.requests).toHaveLength(2)

    const reviewingEntry = {
      state: 'reviewing',
      turn: 2,
      trigger: 'action',
      callId: 'call-a',
      activities: [reviewingRow('检查发布证据')],
    }
    snapshot = { status: reviewingEntry, history: [reviewingEntry] }
    at(mounted.intervals, 0).callback()
    await flush()
    let tree = harness.render(component, props)
    let rows = rootRows(tree)
    expect(rows).toHaveLength(1)
    expect(rowLabel(at(rows, 0))).toBe('FortisLoop · 正在验收…')
    expect(tree?.props['data-fortisloop-status']).toBe('reviewing')
    expect(tree?.props['data-fortisloop-action']).toBe('call-a')
    expect(at(mounted.intervals, 0).cleared).toBe(false)
    expect(mounted.requests).toHaveLength(3)

    const terminalEntry = {
      state: 'passed',
      turn: 2,
      trigger: 'action',
      callId: 'call-a',
      detail: '证据已核对',
    }
    snapshot = { status: terminalEntry, history: [reviewingEntry, terminalEntry] }
    at(mounted.intervals, 0).callback()
    await flush()
    tree = harness.render(component, props)
    rows = rootRows(tree)
    expect(rows).toHaveLength(1)
    expect(rowLabel(at(rows, 0))).toBe('FortisLoop · 验收通过 · 证据已核对')
    expect(tree?.props['data-fortisloop-status']).toBe('passed')
    expect(at(mounted.intervals, 0).cleared).toBe(true)
    expect(mounted.intervals).toHaveLength(1)
    expect(mounted.requests).toHaveLength(4)
    harness.unmount()
  })

  it('stops polling and stays hidden when a settled action review has no matching history', async () => {
    const harness = new HooksHarness()
    const mounted = mountClient(
      harness,
      snapshotWith([], { state: 'reviewing', turn: 2, trigger: 'action', callId: 'call-a' }, 2),
    )
    const component = componentFor(mounted, ACTION_NODE_KIND)
    const props = activeProps('call-a', 2, (key) => mounted.locales[0]?.dicts.zh[key] ?? key, true)
    expect(harness.render(component, props)).toBeNull()
    harness.runEffects()
    expect(mounted.intervals).toHaveLength(1)
    await flush()
    expect(harness.render(component, props)).toBeNull()
    expect(at(mounted.intervals, 0).cleared).toBe(true)
    expect(mounted.requests).toHaveLength(1)
    expect(mounted.intervals).toHaveLength(1)
    harness.unmount()
  })

  it('keeps polling a settled action call while its reviewing view is still active until terminal arrives', async () => {
    const harness = new HooksHarness()
    const reviewingEntry = {
      state: 'reviewing',
      turn: 2,
      trigger: 'action',
      callId: 'call-a',
      activities: [reviewingRow('检查发布证据')],
    }
    const terminalEntry = {
      state: 'passed',
      turn: 2,
      trigger: 'action',
      callId: 'call-a',
      detail: '证据已核对',
    }
    let snapshot: { status: unknown; history: unknown[] } = {
      status: reviewingEntry,
      history: [reviewingEntry],
    }
    const mounted = mountClient(harness, async () => ({ ok: true, json: async () => snapshot }))
    const component = componentFor(mounted, ACTION_NODE_KIND)
    const props = activeProps('call-a', 2, (key) => mounted.locales[0]?.dicts.zh[key] ?? key, true)
    harness.render(component, props)
    harness.runEffects()
    await flush()
    let tree = harness.render(component, props)
    expect(tree?.props['data-fortisloop-status']).toBe('reviewing')
    expect(at(mounted.intervals, 0).cleared).toBe(false)

    snapshot = { status: terminalEntry, history: [reviewingEntry, terminalEntry] }
    at(mounted.intervals, 0).callback()
    await flush()
    tree = harness.render(component, props)
    const rows = rootRows(tree)
    expect(rows).toHaveLength(1)
    expect(rowLabel(at(rows, 0))).toBe('FortisLoop · 验收通过 · 证据已核对')
    expect(tree?.props['data-fortisloop-status']).toBe('passed')
    expect(at(mounted.intervals, 0).cleared).toBe(true)
    expect(mounted.intervals).toHaveLength(1)
    expect(mounted.requests).toHaveLength(2)
    harness.unmount()
  })

  it('hides a settled action row with only other callIds reviews and terminals', async () => {
    const otherOnly = [
      {
        state: 'reviewing',
        turn: 2,
        trigger: 'action',
        callId: 'call-b',
        activities: [{ kind: 'thinking', text: '不是这次' }],
      },
      { state: 'passed', turn: 2, trigger: 'action', callId: 'call-b', detail: '其他送审通过' },
    ]
    const otherHarness = new HooksHarness()
    const otherMounted = mountClient(
      otherHarness,
      snapshotWith(otherOnly, { state: 'passed', turn: 2, trigger: 'action', callId: 'call-b' }, 2),
    )
    const otherComponent = componentFor(otherMounted, ACTION_NODE_KIND)
    const otherProps = activeProps('call-a', 2, (key) => otherMounted.locales[0]?.dicts.zh[key] ?? key, true)
    otherHarness.render(otherComponent, otherProps)
    otherHarness.runEffects()
    await flush()
    expect(otherHarness.render(otherComponent, otherProps)).toBeNull()
    expect(at(otherMounted.intervals, 0).cleared).toBe(true)
    otherHarness.unmount()

    // Another call's reviewing and terminal entries sit before and around this
    // call's own entries and must never supply its outcome or activities.
    const reviewingA = {
      state: 'reviewing',
      turn: 2,
      trigger: 'action',
      callId: 'call-a',
      activities: [{ kind: 'read', text: 'release-notes.md' }],
    }
    const interleaved = [
      { ...otherOnly[0], activities: [{ kind: 'thinking', text: '不是这次' }] },
      otherOnly[1],
      reviewingA,
    ]
    const harness = new HooksHarness()
    let snapshot: { status: unknown; history: unknown[] } = {
      status: reviewingA,
      history: interleaved,
    }
    const mounted = mountClient(harness, async () => ({ ok: true, json: async () => snapshot }))
    const component = componentFor(mounted, ACTION_NODE_KIND)
    const t = (key: string): string => mounted.locales[0]?.dicts.zh[key] ?? key
    const props = activeProps('call-a', 2, t)
    harness.render(component, props)
    harness.runEffects()
    await flush()
    let tree = harness.render(component, props)
    let rows = rootRows(tree)
    expect(rowLabel(at(rows, 0))).toBe('FortisLoop · 正在验收…')
    expect(tree?.props['data-fortisloop-status']).toBe('reviewing')
    expect(at(mounted.intervals, 0).cleared).toBe(false)
    ;((at(rows, 0).children[0] as TreeNode).props.onClick as () => void)()
    tree = harness.render(component, props)
    rows = rootRows(tree)
    let children = groupChildren(at(rows, 0)) ?? []
    expect(children).toHaveLength(1)
    expect(activityRowText(at(children, 0))).toBe('读取 · release-notes.md')

    snapshot = {
      status: { state: 'passed', turn: 2, trigger: 'action', callId: 'call-b' },
      history: [
        ...interleaved,
        { state: 'error', turn: 2, trigger: 'action', callId: 'call-a', detail: '已取消' },
      ],
    }
    at(mounted.intervals, 0).callback()
    await flush()
    tree = harness.render(component, props)
    rows = rootRows(tree)
    expect(rowLabel(at(rows, 0))).toBe('FortisLoop · 独立验收未完成 · 已取消')
    expect(tree?.props['data-fortisloop-status']).toBe('error')
    expect(tree?.props['data-fortisloop-action']).toBe('call-a')
    expect(at(rows, 0).props['data-fortisloop-row']).toBe('error')
    expect(at(mounted.intervals, 0).cleared).toBe(true)
    children = groupChildren(at(rows, 0)) ?? []
    expect(children).toHaveLength(1)
    expect(activityRowText(at(children, 0))).toBe('读取 · release-notes.md')
    expect(mounted.requests).toHaveLength(2)
    harness.unmount()
  })

  it('keeps passive slots and turnTail on completion history when action reviews interleave', async () => {
    const history = [
      { state: 'reviewing', turn: 2, activities: [reviewingRow('先检查测试证据')] },
      { state: 'remediating', turn: 2, detail: '补上缺失的测试' },
      {
        state: 'reviewing',
        turn: 2,
        trigger: 'action',
        callId: 'call-a',
        activities: [reviewingRow('操作送审')],
      },
      {
        state: 'reviewing',
        turn: 2,
        trigger: 'completion',
        activities: [reviewingRow('复查测试结果')],
      },
      { state: 'passed', turn: 2, trigger: 'action', callId: 'call-a', detail: '送审通过' },
      { state: 'passed', turn: 2, trigger: 'completion', tests: 'verified' },
    ]
    // The current turn status is the later passive result, not the action review.
    const passiveStatus = { state: 'passed', turn: 2, trigger: 'completion', tests: 'verified' }
    const makeFetch = () => snapshotWith(history, passiveStatus, 2)

    const firstHarness = new HooksHarness()
    const firstMounted = mountClient(firstHarness, makeFetch())
    const firstT = (key: string): string => firstMounted.locales[0]?.dicts.zh[key] ?? key
    const firstComponent = slotComponent(firstMounted, 1)
    const firstProps = slotProps(1, 2, true, firstT)
    firstHarness.render(firstComponent, firstProps)
    firstHarness.runEffects()
    await flush()
    let tree = firstHarness.render(firstComponent, firstProps)
    let rows = rootRows(tree)
    expect(rows).toHaveLength(1)
    expect(rowLabel(at(rows, 0))).toBe('FortisLoop · 验收未通过 · 已请求修复 · 补上缺失的测试')
    expect(tree?.props['data-fortisloop-status']).toBe('revised')
    expect(tree?.props['data-fortisloop-slot']).toBe(1)
    firstHarness.unmount()

    const secondHarness = new HooksHarness()
    const secondMounted = mountClient(secondHarness, makeFetch())
    const secondT = (key: string): string => secondMounted.locales[0]?.dicts.zh[key] ?? key
    const secondComponent = slotComponent(secondMounted, 2)
    const secondProps = slotProps(2, 2, true, secondT)
    secondHarness.render(secondComponent, secondProps)
    secondHarness.runEffects()
    await flush()
    tree = secondHarness.render(secondComponent, secondProps)
    rows = rootRows(tree)
    expect(rows).toHaveLength(1)
    expect(rowLabel(at(rows, 0))).toBe('FortisLoop · 验收通过 · 最新测试通过')
    expect(tree?.props['data-fortisloop-status']).toBe('passed')
    expect(tree?.props['data-fortisloop-slot']).toBe(2)
    ;((at(rows, 0).children[0] as TreeNode).props.onClick as () => void)()
    tree = secondHarness.render(secondComponent, secondProps)
    rows = rootRows(tree)
    let children = groupChildren(at(rows, 0)) ?? []
    expect(children).toHaveLength(1)
    expect(activityRowText(at(children, 0))).toBe('思考 · 复查测试结果')
    secondHarness.unmount()

    const tailHarness = new HooksHarness()
    const tailMounted = mountClient(tailHarness, makeFetch())
    const tailT = (key: string): string => tailMounted.locales[0]?.dicts.zh[key] ?? key
    const tailComponent = componentFor(tailMounted, 'turnTail')
    const tailProps = turnTailProps(2, tailT)
    tailHarness.render(tailComponent, tailProps)
    tailHarness.runEffects()
    await flush()
    tree = tailHarness.render(tailComponent, tailProps)
    rows = rootRows(tree)
    expect(rows).toHaveLength(1)
    expect(rowLabel(at(rows, 0))).toBe('FortisLoop · 验收通过 · 最新测试通过')
    expect(tree?.props['data-fortisloop-status']).toBe('passed')
    expect(tree?.props['data-fortisloop-slot']).toBeUndefined()
    expect(tailMounted.intervals).toHaveLength(0)
    tailHarness.unmount()

    const actionHarness = new HooksHarness()
    const actionMounted = mountClient(actionHarness, makeFetch())
    const actionT = (key: string): string => actionMounted.locales[0]?.dicts.zh[key] ?? key
    const actionComponent = componentFor(actionMounted, ACTION_NODE_KIND)
    const actionRowProps = activeProps('call-a', 2, actionT)
    actionHarness.render(actionComponent, actionRowProps)
    actionHarness.runEffects()
    await flush()
    tree = actionHarness.render(actionComponent, actionRowProps)
    rows = rootRows(tree)
    expect(rows).toHaveLength(1)
    expect(rowLabel(at(rows, 0))).toBe('FortisLoop · 验收通过 · 送审通过')
    expect(tree?.props['data-fortisloop-status']).toBe('passed')
    expect(tree?.props['data-fortisloop-action']).toBe('call-a')
    expect(tree?.props['data-fortisloop-slot']).toBeUndefined()
    expect(at(actionMounted.intervals, 0).cleared).toBe(true)
    ;((at(rows, 0).children[0] as TreeNode).props.onClick as () => void)()
    tree = actionHarness.render(actionComponent, actionRowProps)
    rows = rootRows(tree)
    children = groupChildren(at(rows, 0)) ?? []
    expect(children).toHaveLength(1)
    expect(activityRowText(at(children, 0))).toBe('思考 · 操作送审')
    actionHarness.unmount()
  })

  it('does not let an action review occupy a passive slot or become the turnTail outcome', async () => {
    const history = [
      { state: 'reviewing', turn: 2, activities: [reviewingRow('被动验收中')] },
      {
        state: 'reviewing',
        turn: 2,
        trigger: 'action',
        callId: 'call-a',
        activities: [reviewingRow('操作送审中')],
      },
      { state: 'passed', turn: 2, trigger: 'action', callId: 'call-a', detail: '送审通过' },
    ]
    const makeFetch = () => snapshotWith(history, null, 2)

    const tailHarness = new HooksHarness()
    const tailMounted = mountClient(tailHarness, makeFetch())
    const tailComponent = componentFor(tailMounted, 'turnTail')
    const tailProps = turnTailProps(2, (key) => tailMounted.locales[0]?.dicts.zh[key] ?? key)
    tailHarness.render(tailComponent, tailProps)
    tailHarness.runEffects()
    await flush()
    expect(tailHarness.render(tailComponent, tailProps)).toBeNull()
    tailHarness.unmount()

    const firstHarness = new HooksHarness()
    const firstMounted = mountClient(firstHarness, makeFetch())
    const firstT = (key: string): string => firstMounted.locales[0]?.dicts.zh[key] ?? key
    const firstComponent = slotComponent(firstMounted, 1)
    const firstProps = slotProps(1, 2, false, firstT)
    firstHarness.render(firstComponent, firstProps)
    firstHarness.runEffects()
    await flush()
    let tree = firstHarness.render(firstComponent, firstProps)
    let rows = rootRows(tree)
    expect(rows).toHaveLength(1)
    expect(rowLabel(at(rows, 0))).toBe('FortisLoop · 正在验收…')
    expect(tree?.props['data-fortisloop-status']).toBe('reviewing')
    expect(tree?.props['data-fortisloop-slot']).toBe(1)
    firstHarness.unmount()

    const secondHarness = new HooksHarness()
    const secondMounted = mountClient(secondHarness, makeFetch())
    const secondComponent = slotComponent(secondMounted, 2)
    const secondProps = slotProps(2, 2, false, (key) => secondMounted.locales[0]?.dicts.zh[key] ?? key)
    secondHarness.render(secondComponent, secondProps)
    secondHarness.runEffects()
    await flush()
    expect(secondHarness.render(secondComponent, secondProps)).toBeNull()
    secondHarness.unmount()

    const actionHarness = new HooksHarness()
    const actionMounted = mountClient(actionHarness, makeFetch())
    const actionComponent = componentFor(actionMounted, ACTION_NODE_KIND)
    const actionRowProps = activeProps('call-a', 2, (key) => actionMounted.locales[0]?.dicts.zh[key] ?? key)
    actionHarness.render(actionComponent, actionRowProps)
    actionHarness.runEffects()
    await flush()
    tree = actionHarness.render(actionComponent, actionRowProps)
    rows = rootRows(tree)
    expect(rows).toHaveLength(1)
    expect(rowLabel(at(rows, 0))).toBe('FortisLoop · 验收通过 · 送审通过')
    expect(tree?.props['data-fortisloop-status']).toBe('passed')
    expect(tree?.props['data-fortisloop-action']).toBe('call-a')
    expect(at(actionMounted.intervals, 0).cleared).toBe(true)
    actionHarness.unmount()
  })
})
