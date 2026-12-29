import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

type AnyRecord = Record<string, unknown>
type TreeNode = { type: string; props: AnyRecord; children: unknown[] }
type Component = (props: AnyRecord) => TreeNode | null

const SOURCE = readFileSync(new URL('../../client/client.js', import.meta.url), 'utf8')
const ALPHA = { provider: 'alpha', model: 'alpha-1' }
const ALPHA_TWO = { provider: 'alpha', model: 'alpha-2' }
const BETA = { provider: 'beta', model: 'beta-1' }
const GONE = { provider: 'gone', model: 'gone-1' }

const ICON_NAMES = [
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
]

function routeKey(route: { provider: string; model: string }): string {
  return JSON.stringify([route.provider, route.model])
}

function catalogGroups(): AnyRecord[] {
  return [
    {
      id: 'alpha',
      name: 'Alpha Provider',
      models: [
        {
          id: 'alpha-1',
          name: 'Alpha One',
          reasoning: {
            efforts: [
              { id: 'off', name: 'Off' },
              { id: 'high', name: 'High' },
            ],
            defaultEffort: 'high',
          },
        },
        {
          id: 'alpha-2',
          name: 'Alpha Two',
          reasoning: { efforts: [{ id: 'low', name: 'Low' }] },
        },
        { id: 'alpha-3', name: 'Alpha Three' },
      ],
    },
    {
      id: 'beta',
      name: 'Beta Provider',
      models: [
        {
          id: 'beta-1',
          name: 'Beta One',
          reasoning: {
            efforts: [
              { id: 'off', name: 'Off' },
              { id: 'medium', name: 'Medium' },
            ],
          },
        },
      ],
    },
  ]
}

function readyCatalog(): AnyRecord {
  return {
    value: {
      default: { provider: 'alpha', model: 'alpha-1' },
      routableProviders: ['alpha', 'beta'],
      groups: catalogGroups(),
      failures: [],
    },
    status: 'ready',
    error: null,
  }
}

class HooksHarness {
  index = 0
  effectIndex = 0
  states: unknown[] = []
  effects: {
    deps: readonly unknown[] | undefined
    fn: () => unknown
    cleanup?: () => void
    fresh: boolean
  }[] = []

  readonly createElement = (type: unknown, props: AnyRecord | null, ...children: unknown[]): TreeNode => {
    if (typeof type === 'function') {
      const rendered = (type as (input: AnyRecord | null) => TreeNode | null)(props)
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
    const previous = this.effects[slot]
    const changed =
      previous === undefined ||
      deps === undefined ||
      previous.deps === undefined ||
      deps.length !== previous.deps.length ||
      deps.some((dep, index) => !Object.is(dep, previous.deps?.[index]))
    if (!changed) return
    previous?.cleanup?.()
    this.effects[slot] = { deps, fn, fresh: true }
  }

  render(component: Component, props: AnyRecord): TreeNode | null {
    this.index = 0
    this.effectIndex = 0
    return component(props)
  }

  runEffects(): void {
    for (const effect of this.effects) {
      if (!effect.fresh) continue
      effect.fresh = false
      const cleanup = effect.fn()
      if (typeof cleanup === 'function') effect.cleanup = cleanup as () => void
    }
  }

  unmount(): void {
    for (const effect of this.effects) effect.cleanup?.()
  }
}

const flush = async (): Promise<void> => {
  for (let index = 0; index < 12; index += 1) await Promise.resolve()
}

class FakeConfigForm {
  snapshot: AnyRecord
  listeners = new Set<() => void>()
  calls: { ops: AnyRecord[]; revision: number | undefined }[] = []
  mutateImpl: ((ops: AnyRecord[], revision: number | undefined) => Promise<boolean>) | undefined

  constructor(initial: AnyRecord = {}) {
    this.snapshot = {
      status: 'ready',
      value: { enabled: true },
      base: undefined,
      user: {},
      revision: 1,
      writable: true,
      ...initial,
    }
  }

  getSnapshot(): AnyRecord {
    return this.snapshot
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  emit(): void {
    for (const listener of [...this.listeners]) listener()
  }

  apply(ops: AnyRecord[]): void {
    const value = structuredClone((this.snapshot['value'] as AnyRecord | undefined) ?? {})
    const user = structuredClone((this.snapshot['user'] as AnyRecord | undefined) ?? {})
    const base = structuredClone((this.snapshot['base'] as AnyRecord | undefined) ?? {})
    for (const op of ops) {
      const path = op['path'] as unknown[]
      const key = String(path[0])
      if (op['op'] === 'set') {
        value[key] = structuredClone(op['value'])
        user[key] = structuredClone(op['value'])
      } else if (op['op'] === 'unset') {
        if (Object.hasOwn(base, key)) value[key] = base[key]
        else delete value[key]
        delete user[key]
      } else {
        throw new Error(`unexpected settings op ${String(op['op'])}`)
      }
    }
    this.update({ value, user, revision: Number(this.snapshot['revision'] ?? 0) + 1 })
  }

  update(patch: AnyRecord): void {
    this.snapshot = { ...this.snapshot, ...patch }
    this.emit()
  }

  async mutate(ops: AnyRecord[], revision: number | undefined): Promise<boolean> {
    this.calls.push({ ops: structuredClone(ops), revision })
    if (this.mutateImpl !== undefined) return this.mutateImpl(ops, revision)
    this.apply(ops)
    return true
  }
}

class FakeCatalogState {
  snapshot: AnyRecord
  listeners = new Set<() => void>()

  constructor(initial: AnyRecord = readyCatalog()) {
    this.snapshot = initial
  }

  getSnapshot(): AnyRecord {
    return this.snapshot
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  set(update: AnyRecord): void {
    this.snapshot = update
    this.emit()
  }

  emit(): void {
    for (const listener of [...this.listeners]) listener()
  }
}

function loadClientModule(): {
  entry: { id: string; factory: (require: (name: string) => unknown) => AnyRecord }
} {
  const sandbox: AnyRecord = {
    console,
    AbortController,
    fetch: () => Promise.reject(new Error('fetch not configured')),
    setInterval: () => undefined,
    clearInterval: () => undefined,
    window: {
      __ModuleLoader__: {
        load(entry: unknown) {
          sandbox['entry'] = entry
        },
      },
    },
  }
  vm.runInNewContext(SOURCE, sandbox, { filename: 'client/client.js' })
  return {
    entry: sandbox['entry'] as { id: string; factory: (require: (name: string) => unknown) => AnyRecord },
  }
}

interface MountOptions {
  form?: FakeConfigForm
  catalog?: AnyRecord
  language?: 'en' | 'zh'
  withInject?: boolean
  withConfigForms?: boolean
  withModelDirectories?: boolean
  served?: boolean
}

function mountSettings(options: MountOptions = {}) {
  const harness = new HooksHarness()
  const form = options.form ?? new FakeConfigForm()
  const catalogState = new FakeCatalogState(options.catalog)
  const language = options.language ?? 'en'
  const modelDirectories = {
    catalogState,
    pickerGroups: vi.fn((groups: unknown) => groups),
    readCatalog: vi.fn(async () => catalogState.getSnapshot()),
    refreshCatalog: vi.fn(async () => {
      catalogState.set(readyCatalog())
    }),
  }
  const configForms = {
    get(entryId: string) {
      state.formRequests.push(entryId)
      return form
    },
    whileServed(namespaces: readonly string[], register: (served: ReadonlySet<string>) => () => void) {
      state.whileServed.push([...namespaces])
      if (options.served === false) return () => undefined
      return register(new Set(namespaces))
    },
  }
  const state = {
    formRequests: [] as string[],
    whileServed: [] as string[][],
    injections: [] as string[],
    locales: [] as { namespace: string; dicts: Record<string, Record<string, string>> }[],
    slotDefinitions: [] as { definition: AnyRecord; component: Component }[],
    nodeDefinitions: [] as AnyRecord[],
    cleanups: [] as (() => void)[],
  }
  const ctx: AnyRecord = {
    effect(fn: () => unknown) {
      const cleanup = fn()
      if (typeof cleanup === 'function') state.cleanups.push(cleanup as () => void)
      return cleanup
    },
    slots: {
      inject(key: string, callback: () => unknown) {
        state.injections.push(key)
        return callback()
      },
      register(definition: AnyRecord, component: Component) {
        state.slotDefinitions.push({ definition, component })
        return () => undefined
      },
    },
    locale: {
      register(namespace: string, dicts: Record<string, Record<string, string>>) {
        state.locales.push({ namespace, dicts })
        return () => undefined
      },
      bind(namespace: string) {
        return (key: string) => {
          const locale = state.locales.find((candidate) => candidate.namespace === namespace)
          return locale?.dicts[language]?.[key] ?? key
        }
      },
    },
    uiConversation: {
      events: {
        register(definition: AnyRecord) {
          state.nodeDefinitions.push(definition)
          return () => undefined
        },
      },
    },
  }
  if (options.withConfigForms !== false) ctx['configForms'] = configForms
  if (options.withModelDirectories !== false) ctx['modelDirectories'] = modelDirectories
  if (options.withInject !== false) {
    ctx['inject'] = (names: readonly string[], callback: (child: AnyRecord) => void): void => {
      if (names.every((name) => ctx[name] !== undefined)) callback({ ...ctx })
    }
  }

  const { entry } = loadClientModule()
  const fakeIcons = Object.fromEntries(
    ICON_NAMES.map((name) => [
      name,
      (props: AnyRecord | null): TreeNode => ({
        type: 'svg',
        props: { ...(props ?? {}), 'data-native-icon': name },
        children: [],
      }),
    ]),
  )
  const react = {
    createElement: harness.createElement,
    useState: harness.useState,
    useEffect: harness.useEffect,
  }
  const plugin = entry.factory((name) => {
    if (name === 'react') return react
    if (name === '@deepseek-ai/dsh-client-ui-primitives/client') return fakeIcons
    throw new Error(`unexpected client require: ${name}`)
  }) as { inject: string[]; apply: (client: AnyRecord) => void }
  plugin.apply(ctx)

  const locales = state.locales
  const t = (key: string): string => {
    const locale = locales.find((candidate) => candidate.namespace === 'fortisloop')
    return locale?.dicts[language]?.[key] ?? key
  }
  const settingsSlots = state.slotDefinitions.filter(
    (entry) => entry.definition['name'] === 'settings.section' && entry.definition['id'] === 'fortisloop',
  )
  const component = settingsSlots[0]?.component
  const render = (props: AnyRecord = {}): TreeNode | null => {
    if (component === undefined) throw new Error('settings section was not registered')
    const tree = harness.render(component, { t, close: () => undefined, ...props })
    harness.runEffects()
    return tree
  }

  return {
    harness,
    form,
    catalogState,
    modelDirectories,
    configForms,
    state,
    plugin,
    t,
    settingsSlots,
    component,
    render,
    cleanup() {
      harness.unmount()
      for (const cleanup of state.cleanups) cleanup()
    },
  }
}

function walk(node: unknown, visit: (node: TreeNode) => void): void {
  if (Array.isArray(node)) {
    for (const item of node) walk(item, visit)
    return
  }
  if (node === null || typeof node !== 'object') return
  const tree = node as TreeNode
  visit(tree)
  for (const child of tree.children) walk(child, visit)
}

function nodes(tree: TreeNode | null, predicate: (node: TreeNode) => boolean): TreeNode[] {
  const found: TreeNode[] = []
  walk(tree, (node) => {
    if (predicate(node)) found.push(node)
  })
  return found
}

function attr(tree: TreeNode | null, key: string, value = 'true'): TreeNode {
  const found = nodes(tree, (node) => node.props[key] === value)[0]
  if (found === undefined) throw new Error(`missing ${key}=${value}`)
  return found
}

function hasAttr(tree: TreeNode | null, key: string, value = 'true'): boolean {
  return nodes(tree, (node) => node.props[key] === value).length > 0
}

function textOf(node: unknown): string {
  if (typeof node === 'string') return node
  if (typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (node === null || typeof node !== 'object') return ''
  return textOf((node as TreeNode).children)
}

function options(
  tree: TreeNode | null,
  attribute: string,
): { value: string; label: string; disabled: boolean }[] {
  const select = attr(tree, attribute)
  return nodes(select, (node) => node.type === 'option').map((node) => ({
    value: String(node.props['value'] ?? ''),
    label: textOf(node),
    disabled: node.props['disabled'] === true,
  }))
}

function optionGroups(tree: TreeNode | null, attribute: string): { label: string; options: string[] }[] {
  const select = attr(tree, attribute)
  return nodes(select, (node) => node.type === 'optgroup').map((node) => ({
    label: String(node.props['label'] ?? ''),
    options: nodes(node, (child) => child.type === 'option').map((child) => textOf(child)),
  }))
}

function statuses(tree: TreeNode | null): string[] {
  return nodes(tree, (node) => typeof node.props['data-fortisloop-settings-status'] === 'string').map(
    (node) => String(node.props['data-fortisloop-settings-status']),
  )
}

function isDisabled(tree: TreeNode | null, attribute: string): boolean {
  return attr(tree, attribute).props['disabled'] === true
}

function change(tree: TreeNode | null, attribute: string, value: string): void {
  const handler = attr(tree, attribute).props['onChange'] as (event: { target: { value: string } }) => void
  handler({ target: { value } })
}

function click(tree: TreeNode | null, attribute: string, value = 'true'): void {
  const handler = attr(tree, attribute, value).props['onClick'] as () => void
  handler()
}

describe('FortisLoop native settings section', () => {
  it('registers as a settings.section while the Host serves fortisloop and ships bilingual copy', () => {
    const mounted = mountSettings()
    expect(mounted.state.formRequests).toEqual(['fortisloop'])
    expect(mounted.state.whileServed).toEqual([['fortisloop']])
    expect(mounted.settingsSlots).toHaveLength(1)
    const definition = mounted.settingsSlots[0]?.definition
    expect(definition?.['name']).toBe('settings.section')
    expect(definition?.['id']).toBe('fortisloop')
    expect(definition?.['order']).toBe(20)
    expect(definition?.['locale']).toBe('fortisloop')
    if (definition === undefined) throw new Error('settings section definition is missing')
    expect((definition['label'] as () => string)()).toBe('FortisLoop')
    expect(mounted.state.nodeDefinitions).toHaveLength(9)

    const dictionaries = mounted.state.locales.find((locale) => locale.namespace === 'fortisloop')?.dicts
    const en = dictionaries?.['en'] ?? {}
    const zh = dictionaries?.['zh'] ?? {}
    const settingKeys = Object.keys(en).filter((key) => key.startsWith('settings.'))
    expect(settingKeys.length).toBeGreaterThan(20)
    for (const key of settingKeys) {
      expect(en[key]?.length).toBeGreaterThan(0)
      expect(zh[key]?.length).toBeGreaterThan(0)
    }
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort())
    expect(en['settings.model.label']).toBe('Acceptance model')
    expect(zh['settings.model.label']).toBe('验收模型')
    expect(en['settings.reasoning.off']).toContain('Off')
    expect(zh['settings.reasoning.off']).toContain('关闭')
    expect(SOURCE).not.toMatch(/localStorage|sessionStorage/)

    const english = mounted.render()
    expect(textOf(english)).toContain('Acceptance model')
    expect(textOf(english)).toContain('Reasoning effort')
    expect(textOf(english)).toContain(
      'Changing the model sends the task content and evidence required for acceptance',
    )
    const chinese = mountSettings({ language: 'zh' }).render()
    expect(textOf(chinese)).toContain('验收模型')
    expect(textOf(chinese)).toContain('推理强度')
    expect(textOf(chinese)).toContain('更换模型后，验收所需的任务内容与证据将发送给所选提供方。')
    mounted.cleanup()
  })

  it('keeps the existing status rows when the newer optional services or inject are absent', () => {
    const legacy = mountSettings({ withInject: false })
    expect(legacy.settingsSlots).toHaveLength(0)
    expect(legacy.state.formRequests).toEqual([])
    expect(
      legacy.state.slotDefinitions.filter((entry) => entry.definition['name'] === 'conversation.chat.node'),
    ).toHaveLength(9)
    expect(
      legacy.state.slotDefinitions.some((entry) => entry.definition['name'] === 'conversation.chat.turnTail'),
    ).toBe(true)
    legacy.cleanup()

    const noForms = mountSettings({ withConfigForms: false })
    expect(noForms.settingsSlots).toHaveLength(0)
    expect(noForms.state.nodeDefinitions).toHaveLength(9)
    noForms.cleanup()

    const notServed = mountSettings({ served: false })
    expect(notServed.state.whileServed).toEqual([['fortisloop']])
    expect(notServed.settingsSlots).toHaveLength(0)
    notServed.cleanup()
  })

  it('defaults both fields to following the session and reports catalog loading until models arrive', async () => {
    const loading = mountSettings({ catalog: { value: null, status: 'loading', error: null } })
    let tree = loading.render()
    expect(statuses(tree)).toContain('catalog-loading')
    expect(attr(tree, 'data-fortisloop-settings-model').props['value']).toBe('')
    expect(attr(tree, 'data-fortisloop-settings-reasoning').props['value']).toBe('')
    expect(options(tree, 'data-fortisloop-settings-model').map((option) => option.label)).toEqual([
      'Follow current session',
    ])
    expect(options(tree, 'data-fortisloop-settings-reasoning').map((option) => option.label)).toEqual([
      'Follow current session',
    ])
    expect(isDisabled(tree, 'data-fortisloop-settings-save')).toBe(true)
    expect(isDisabled(tree, 'data-fortisloop-settings-clear-all')).toBe(true)

    loading.catalogState.set(readyCatalog())
    tree = loading.render()
    expect(statuses(tree)).not.toContain('catalog-loading')
    expect(loading.modelDirectories.pickerGroups).toHaveBeenCalled()
    const modelOptions = options(tree, 'data-fortisloop-settings-model').map((option) => option.label)
    expect(modelOptions).toEqual([
      'Follow current session',
      'Alpha One',
      'Alpha Two',
      'Alpha Three',
      'Beta One',
    ])
    expect(optionGroups(tree, 'data-fortisloop-settings-model').map((group) => group.label)).toEqual([
      'Alpha Provider',
      'Beta Provider',
    ])
    const reasoningOptions = options(tree, 'data-fortisloop-settings-reasoning')
    expect(reasoningOptions.map((option) => option.value)).toEqual(['', 'off', 'high', 'low', 'medium'])
    expect(reasoningOptions[0]?.label).toBe('Follow current session')
    expect(reasoningOptions[1]?.label).toBe('Off · reasoning disabled')
    expect(attr(tree, 'data-fortisloop-settings-model').props['value']).toBe('')
    expect(attr(tree, 'data-fortisloop-settings-reasoning').props['value']).toBe('')
    expect(hasAttr(tree, 'data-fortisloop-settings-clear-model')).toBe(false)
    expect(hasAttr(tree, 'data-fortisloop-settings-clear-reasoning')).toBe(false)
    expect(textOf(tree)).toContain('Leave unset to use the current session')
    loading.cleanup()
  })

  it('does not read the shared model catalog until the settings page mounts and releases subscriptions on exit', async () => {
    const mounted = mountSettings({ catalog: { value: null, status: 'idle', error: null } })
    expect(mounted.modelDirectories.readCatalog).not.toHaveBeenCalled()
    expect(mounted.form.listeners.size).toBe(0)
    expect(mounted.catalogState.listeners.size).toBe(0)

    mounted.render()
    expect(mounted.modelDirectories.readCatalog).toHaveBeenCalledTimes(1)
    expect(mounted.form.listeners.size).toBe(1)
    expect(mounted.catalogState.listeners.size).toBe(1)
    mounted.render()
    expect(mounted.modelDirectories.readCatalog).toHaveBeenCalledTimes(1)

    mounted.cleanup()
    expect(mounted.form.listeners.size).toBe(0)
    expect(mounted.catalogState.listeners.size).toBe(0)
  })

  it('saves the accessible enable switch without losing model settings and preserves a failed draft', async () => {
    const form = new FakeConfigForm({
      revision: 5,
      value: { enabled: true, acceptanceModel: ALPHA, acceptanceReasoningEffort: 'high' },
      user: { acceptanceModel: ALPHA, acceptanceReasoningEffort: 'high' },
    })
    const mounted = mountSettings({ form })
    let tree = mounted.render()
    const toggle = attr(tree, 'data-fortisloop-settings-enabled')
    expect(toggle.type).toBe('input')
    expect(toggle.props).toMatchObject({ type: 'checkbox', role: 'switch', checked: true })
    expect(
      nodes(tree, (node) => node.type === 'label' && node.props['htmlFor'] === toggle.props['id']),
    ).toHaveLength(1)
    expect(nodes(tree, (node) => node.props['id'] === toggle.props['aria-describedby'])).toHaveLength(1)
    const setEnabled = (checked: boolean): void => {
      const onChange = attr(tree, 'data-fortisloop-settings-enabled').props['onChange'] as (event: {
        target: { checked: boolean }
      }) => void
      onChange({ target: { checked } })
    }
    setEnabled(false)
    tree = mounted.render()
    expect(attr(tree, 'data-fortisloop-settings-enabled').props['checked']).toBe(false)
    expect(form.calls).toHaveLength(0)
    click(tree, 'data-fortisloop-settings-save')
    await flush()
    tree = mounted.render()
    expect(form.calls[0]).toEqual({ ops: [{ op: 'set', path: ['enabled'], value: false }], revision: 5 })
    expect(form.snapshot['user']).toEqual({
      enabled: false,
      acceptanceModel: ALPHA,
      acceptanceReasoningEffort: 'high',
    })

    form.mutateImpl = async () => false
    setEnabled(true)
    tree = mounted.render()
    click(tree, 'data-fortisloop-settings-save')
    await flush()
    tree = mounted.render()
    expect(attr(tree, 'data-fortisloop-settings-enabled').props['checked']).toBe(true)
    expect((form.snapshot['value'] as AnyRecord)['enabled']).toBe(false)
    expect(isDisabled(tree, 'data-fortisloop-settings-save')).toBe(false)
    form.mutateImpl = undefined
    click(tree, 'data-fortisloop-settings-save')
    await flush()
    expect((form.snapshot['value'] as AnyRecord)['enabled']).toBe(true)
    expect(form.snapshot['user']).toEqual({
      enabled: true,
      acceptanceModel: ALPHA,
      acceptanceReasoningEffort: 'high',
    })
    mounted.cleanup()
  })

  it('displays base-provided effective values without claiming follow or override, and restores base on clear', async () => {
    const form = new FakeConfigForm({
      revision: 5,
      base: { enabled: true, acceptanceModel: BETA, acceptanceReasoningEffort: 'off' },
      value: { enabled: true, acceptanceModel: BETA, acceptanceReasoningEffort: 'off' },
      user: {},
    })
    const mounted = mountSettings({ form })
    let tree = mounted.render()
    expect(attr(tree, 'data-fortisloop-settings-model').props['value']).toBe(routeKey(BETA))
    expect(options(tree, 'data-fortisloop-settings-model').map((option) => option.value)).not.toContain('')
    expect(
      options(tree, 'data-fortisloop-settings-model').find((option) => option.value === routeKey(BETA))
        ?.label,
    ).toBe('Beta One')
    expect(attr(tree, 'data-fortisloop-settings-reasoning').props['value']).toBe('off')
    expect(options(tree, 'data-fortisloop-settings-reasoning').map((option) => option.value)).toEqual([
      'off',
      'medium',
    ])
    expect(hasAttr(tree, 'data-fortisloop-settings-clear-model')).toBe(false)
    expect(hasAttr(tree, 'data-fortisloop-settings-clear-reasoning')).toBe(false)
    expect(isDisabled(tree, 'data-fortisloop-settings-save')).toBe(true)
    expect(isDisabled(tree, 'data-fortisloop-settings-clear-all')).toBe(true)
    expect(textOf(tree)).toContain('Leave unset to inherit the deployment value.')
    expect(textOf(tree)).toContain('Leave unset to inherit the deployment value;')

    change(tree, 'data-fortisloop-settings-model', routeKey(ALPHA))
    tree = mounted.render()
    expect(attr(tree, 'data-fortisloop-settings-model').props['value']).toBe(routeKey(ALPHA))
    expect(attr(tree, 'data-fortisloop-settings-reasoning').props['value']).toBe('off')
    expect(hasAttr(tree, 'data-fortisloop-settings-clear-model')).toBe(true)
    expect(hasAttr(tree, 'data-fortisloop-settings-clear-reasoning')).toBe(false)
    expect(isDisabled(tree, 'data-fortisloop-settings-save')).toBe(false)
    click(tree, 'data-fortisloop-settings-save')
    await flush()
    expect(form.calls[0]).toEqual({
      ops: [{ op: 'set', path: ['acceptanceModel'], value: ALPHA }],
      revision: 5,
    })
    expect(form.snapshot['user']).toEqual({ acceptanceModel: ALPHA })
    expect((form.snapshot['value'] as AnyRecord)['acceptanceModel']).toEqual(ALPHA)
    expect((form.snapshot['value'] as AnyRecord)['acceptanceReasoningEffort']).toBe('off')

    tree = mounted.render()
    click(tree, 'data-fortisloop-settings-clear-model')
    tree = mounted.render()
    expect(attr(tree, 'data-fortisloop-settings-model').props['value']).toBe(routeKey(BETA))
    expect(hasAttr(tree, 'data-fortisloop-settings-clear-model')).toBe(false)
    expect(isDisabled(tree, 'data-fortisloop-settings-save')).toBe(false)
    click(tree, 'data-fortisloop-settings-save')
    await flush()
    tree = mounted.render()
    expect(form.calls[1]).toEqual({
      ops: [{ op: 'unset', path: ['acceptanceModel'] }],
      revision: 6,
    })
    expect(form.snapshot['user']).toEqual({})
    expect((form.snapshot['value'] as AnyRecord)['acceptanceModel']).toEqual(BETA)
    expect(attr(tree, 'data-fortisloop-settings-model').props['value']).toBe(routeKey(BETA))
    expect(attr(tree, 'data-fortisloop-settings-reasoning').props['value']).toBe('off')

    change(tree, 'data-fortisloop-settings-reasoning', 'medium')
    tree = mounted.render()
    expect(hasAttr(tree, 'data-fortisloop-settings-clear-reasoning')).toBe(true)
    click(tree, 'data-fortisloop-settings-save')
    await flush()
    expect(form.calls[2]).toEqual({
      ops: [{ op: 'set', path: ['acceptanceReasoningEffort'], value: 'medium' }],
      revision: 7,
    })
    tree = mounted.render()
    click(tree, 'data-fortisloop-settings-clear-reasoning')
    tree = mounted.render()
    expect(attr(tree, 'data-fortisloop-settings-reasoning').props['value']).toBe('off')
    expect(hasAttr(tree, 'data-fortisloop-settings-clear-reasoning')).toBe(false)
    click(tree, 'data-fortisloop-settings-save')
    await flush()
    expect(form.calls[3]).toEqual({
      ops: [{ op: 'unset', path: ['acceptanceReasoningEffort'] }],
      revision: 8,
    })
    expect(form.snapshot['user']).toEqual({})
    expect((form.snapshot['value'] as AnyRecord)['acceptanceReasoningEffort']).toBe('off')
    mounted.cleanup()
  })

  it('stages, saves, and separately clears model and reasoning through revision-fenced mutations', async () => {
    const form = new FakeConfigForm({ revision: 7 })
    const mounted = mountSettings({ form })
    let tree = mounted.render()
    expect(attr(tree, 'data-fortisloop-settings-model').props['value']).toBe('')
    expect(attr(tree, 'data-fortisloop-settings-reasoning').props['value']).toBe('')

    change(tree, 'data-fortisloop-settings-model', routeKey(ALPHA))
    tree = mounted.render()
    expect(attr(tree, 'data-fortisloop-settings-model').props['value']).toBe(routeKey(ALPHA))
    expect(options(tree, 'data-fortisloop-settings-reasoning').map((option) => option.value)).toEqual([
      '',
      'off',
      'high',
    ])
    expect(hasAttr(tree, 'data-fortisloop-settings-clear-model')).toBe(true)
    expect(hasAttr(tree, 'data-fortisloop-settings-clear-reasoning')).toBe(false)
    expect(isDisabled(tree, 'data-fortisloop-settings-save')).toBe(false)
    expect(form.calls).toHaveLength(0)

    click(tree, 'data-fortisloop-settings-save')
    tree = mounted.render()
    expect(isDisabled(tree, 'data-fortisloop-settings-save')).toBe(true)
    await flush()
    tree = mounted.render()
    expect(form.calls).toHaveLength(1)
    expect(form.calls[0]).toEqual({
      ops: [{ op: 'set', path: ['acceptanceModel'], value: { provider: 'alpha', model: 'alpha-1' } }],
      revision: 7,
    })
    expect((form.snapshot['user'] as AnyRecord)['acceptanceModel']).toEqual(ALPHA)
    expect((form.snapshot['user'] as AnyRecord)['acceptanceReasoningEffort']).toBeUndefined()
    expect(form.snapshot['revision']).toBe(8)
    expect(statuses(tree)).toContain('saved')
    expect(textOf(tree)).toContain('Saved.')
    expect(isDisabled(tree, 'data-fortisloop-settings-save')).toBe(true)
    expect(attr(tree, 'data-fortisloop-settings-reasoning').props['value']).toBe('')
    form.emit()
    tree = mounted.render()
    expect(statuses(tree)).toContain('saved')

    change(tree, 'data-fortisloop-settings-reasoning', 'high')
    tree = mounted.render()
    expect(isDisabled(tree, 'data-fortisloop-settings-save')).toBe(false)
    click(tree, 'data-fortisloop-settings-save')
    await flush()
    tree = mounted.render()
    expect(form.calls[1]).toEqual({
      ops: [{ op: 'set', path: ['acceptanceReasoningEffort'], value: 'high' }],
      revision: 8,
    })
    expect(form.snapshot['user']).toEqual({
      acceptanceModel: ALPHA,
      acceptanceReasoningEffort: 'high',
    })
    expect(form.snapshot['revision']).toBe(9)
    expect(attr(tree, 'data-fortisloop-settings-reasoning').props['value']).toBe('high')
    expect(statuses(tree)).toContain('saved')

    click(tree, 'data-fortisloop-settings-clear-model')
    tree = mounted.render()
    expect(attr(tree, 'data-fortisloop-settings-model').props['value']).toBe('')
    expect(attr(tree, 'data-fortisloop-settings-reasoning').props['value']).toBe('high')
    expect(hasAttr(tree, 'data-fortisloop-settings-clear-model')).toBe(false)
    expect(hasAttr(tree, 'data-fortisloop-settings-clear-reasoning')).toBe(true)
    expect(isDisabled(tree, 'data-fortisloop-settings-save')).toBe(false)
    click(tree, 'data-fortisloop-settings-save')
    await flush()
    tree = mounted.render()
    expect(form.calls[2]).toEqual({
      ops: [{ op: 'unset', path: ['acceptanceModel'] }],
      revision: 9,
    })
    expect((form.snapshot['user'] as AnyRecord)['acceptanceModel']).toBeUndefined()
    expect((form.snapshot['user'] as AnyRecord)['acceptanceReasoningEffort']).toBe('high')
    expect(attr(tree, 'data-fortisloop-settings-reasoning').props['value']).toBe('high')
    expect(form.snapshot['revision']).toBe(10)

    click(tree, 'data-fortisloop-settings-clear-reasoning')
    tree = mounted.render()
    expect(attr(tree, 'data-fortisloop-settings-reasoning').props['value']).toBe('')
    click(tree, 'data-fortisloop-settings-save')
    await flush()
    expect(form.calls[3]).toEqual({
      ops: [{ op: 'unset', path: ['acceptanceReasoningEffort'] }],
      revision: 10,
    })
    expect(form.snapshot['user']).toEqual({})
    expect(form.snapshot['revision']).toBe(11)
    mounted.cleanup()
  })

  it('stores an explicit off reasoning effort and keeps it distinct from following the session', async () => {
    const mounted = mountSettings()
    let tree = mounted.render()
    expect(attr(tree, 'data-fortisloop-settings-reasoning').props['value']).toBe('')
    change(tree, 'data-fortisloop-settings-model', routeKey(ALPHA))
    tree = mounted.render()
    change(tree, 'data-fortisloop-settings-reasoning', 'off')
    tree = mounted.render()
    expect(attr(tree, 'data-fortisloop-settings-reasoning').props['value']).toBe('off')
    expect(hasAttr(tree, 'data-fortisloop-settings-clear-reasoning')).toBe(true)
    expect(
      options(tree, 'data-fortisloop-settings-reasoning').find((option) => option.value === 'off')?.label,
    ).toBe('Off · reasoning disabled')
    click(tree, 'data-fortisloop-settings-save')
    await flush()
    tree = mounted.render()
    expect(mounted.form.calls[0]).toEqual({
      ops: [
        { op: 'set', path: ['acceptanceModel'], value: ALPHA },
        { op: 'set', path: ['acceptanceReasoningEffort'], value: 'off' },
      ],
      revision: 1,
    })
    expect(mounted.form.snapshot['user']).toEqual({
      acceptanceModel: ALPHA,
      acceptanceReasoningEffort: 'off',
    })
    expect(attr(tree, 'data-fortisloop-settings-reasoning').props['value']).toBe('off')

    click(tree, 'data-fortisloop-settings-clear-reasoning')
    tree = mounted.render()
    expect(attr(tree, 'data-fortisloop-settings-reasoning').props['value']).toBe('')
    expect(attr(tree, 'data-fortisloop-settings-model').props['value']).toBe(routeKey(ALPHA))
    click(tree, 'data-fortisloop-settings-save')
    await flush()
    expect(mounted.form.calls[1]?.ops).toEqual([{ op: 'unset', path: ['acceptanceReasoningEffort'] }])
    expect(mounted.form.snapshot['user']).toEqual({ acceptanceModel: ALPHA })
    mounted.cleanup()
  })

  it('uses each model effort list, unions levels while following, and invalidates unsupported retained levels', async () => {
    const mounted = mountSettings()
    let tree = mounted.render()
    expect(options(tree, 'data-fortisloop-settings-reasoning').map((option) => option.value)).toEqual([
      '',
      'off',
      'high',
      'low',
      'medium',
    ])

    change(tree, 'data-fortisloop-settings-model', routeKey(ALPHA))
    tree = mounted.render()
    expect(options(tree, 'data-fortisloop-settings-reasoning').map((option) => option.value)).toEqual([
      '',
      'off',
      'high',
    ])
    change(tree, 'data-fortisloop-settings-reasoning', 'high')
    tree = mounted.render()

    change(tree, 'data-fortisloop-settings-model', routeKey(ALPHA_TWO))
    tree = mounted.render()
    expect(attr(tree, 'data-fortisloop-settings-reasoning').props['value']).toBe('high')
    expect(options(tree, 'data-fortisloop-settings-reasoning').map((option) => option.value)).toEqual([
      '',
      'low',
      'high',
    ])
    expect(
      options(tree, 'data-fortisloop-settings-reasoning').find((option) => option.value === 'high'),
    ).toEqual({
      value: 'high',
      label: 'high · not supported by the selected model',
      disabled: true,
    })
    expect(statuses(tree)).toContain('invalid')
    expect(isDisabled(tree, 'data-fortisloop-settings-save')).toBe(true)
    expect(mounted.form.calls).toHaveLength(0)

    click(tree, 'data-fortisloop-settings-clear-reasoning')
    tree = mounted.render()
    expect(statuses(tree)).not.toContain('invalid')
    expect(isDisabled(tree, 'data-fortisloop-settings-save')).toBe(false)
    click(tree, 'data-fortisloop-settings-save')
    await flush()
    expect(mounted.form.calls[0]?.ops).toEqual([{ op: 'set', path: ['acceptanceModel'], value: ALPHA_TWO }])
    mounted.cleanup()
  })

  it('keeps saved but unavailable model and reasoning choices visible and removable', async () => {
    const form = new FakeConfigForm({
      value: { enabled: true, acceptanceModel: GONE, acceptanceReasoningEffort: 'high' },
      user: { acceptanceModel: GONE, acceptanceReasoningEffort: 'high' },
      revision: 4,
    })
    const mounted = mountSettings({ form })
    let tree = mounted.render()
    expect(attr(tree, 'data-fortisloop-settings-model').props['value']).toBe(routeKey(GONE))
    expect(attr(tree, 'data-fortisloop-settings-reasoning').props['value']).toBe('high')
    expect(optionGroups(tree, 'data-fortisloop-settings-model').map((group) => group.label)).toEqual([
      'Alpha Provider',
      'Beta Provider',
      'Saved but currently unavailable',
    ])
    expect(
      options(tree, 'data-fortisloop-settings-model').find((option) => option.value === routeKey(GONE))
        ?.label,
    ).toBe('gone/gone-1')
    expect(
      options(tree, 'data-fortisloop-settings-reasoning').find((option) => option.value === 'high'),
    ).toEqual({
      value: 'high',
      label: 'high · currently unavailable',
      disabled: true,
    })
    expect(hasAttr(tree, 'data-fortisloop-settings-clear-model')).toBe(true)
    expect(hasAttr(tree, 'data-fortisloop-settings-clear-reasoning')).toBe(true)
    expect(isDisabled(tree, 'data-fortisloop-settings-save')).toBe(true)

    click(tree, 'data-fortisloop-settings-clear-model')
    tree = mounted.render()
    expect(attr(tree, 'data-fortisloop-settings-model').props['value']).toBe('')
    expect(attr(tree, 'data-fortisloop-settings-reasoning').props['value']).toBe('high')
    click(tree, 'data-fortisloop-settings-save')
    await flush()
    expect(form.calls[0]).toEqual({
      ops: [{ op: 'unset', path: ['acceptanceModel'] }],
      revision: 4,
    })
    expect(form.snapshot['user']).toEqual({ acceptanceReasoningEffort: 'high' })
    mounted.cleanup()
  })

  it('reports catalog errors without leaking provider details, retries, and shows empty and partial states', async () => {
    const mounted = mountSettings({
      catalog: { value: null, status: 'error', error: 'secret endpoint detail' },
    })
    let tree = mounted.render()
    expect(statuses(tree)).toContain('catalog-error')
    expect(textOf(tree)).toContain('Models could not be loaded')
    expect(textOf(tree)).not.toContain('secret endpoint detail')
    expect(options(tree, 'data-fortisloop-settings-model').map((option) => option.label)).toEqual([
      'Follow current session',
    ])
    mounted.modelDirectories.refreshCatalog.mockImplementation(async () => {
      mounted.catalogState.set(readyCatalog())
    })
    click(tree, 'data-fortisloop-settings-retry')
    await flush()
    tree = mounted.render()
    expect(mounted.modelDirectories.refreshCatalog).toHaveBeenCalledTimes(1)
    expect(statuses(tree)).not.toContain('catalog-error')
    expect(options(tree, 'data-fortisloop-settings-model').length).toBeGreaterThan(1)

    mounted.catalogState.set({
      value: {
        default: { provider: 'alpha', model: 'alpha-1' },
        routableProviders: [],
        groups: [],
        failures: [],
      },
      status: 'ready',
      error: null,
    })
    tree = mounted.render()
    expect(statuses(tree)).toContain('catalog-empty')
    expect(textOf(tree)).toContain('No model provider currently advertises a model.')
    expect(options(tree, 'data-fortisloop-settings-model').map((option) => option.label)).toEqual([
      'Follow current session',
    ])

    mounted.catalogState.set({
      value: {
        default: { provider: 'alpha', model: 'alpha-1' },
        routableProviders: ['alpha'],
        groups: [catalogGroups()[0]],
        failures: [{ id: 'beta', name: 'Beta Provider', message: 'provider failed' }],
      },
      status: 'ready',
      error: null,
    })
    tree = mounted.render()
    expect(statuses(tree)).toContain('catalog-partial')
    expect(textOf(tree)).toContain('Some providers could not be loaded')
    expect(options(tree, 'data-fortisloop-settings-model').map((option) => option.label)).toContain(
      'Alpha One',
    )
    expect(textOf(tree)).not.toContain('provider failed')
    mounted.cleanup()
  })

  it('keeps drafts after failed or rejected saves, exposes saving state, and resolves conflicts by explicit discard', async () => {
    const form = new FakeConfigForm({ revision: 3 })
    const mounted = mountSettings({ form })
    let tree = mounted.render()
    change(tree, 'data-fortisloop-settings-model', routeKey(ALPHA))
    tree = mounted.render()

    form.mutateImpl = async () => false
    click(tree, 'data-fortisloop-settings-save')
    tree = mounted.render()
    expect(statuses(tree)).not.toContain('saved')
    expect(isDisabled(tree, 'data-fortisloop-settings-save')).toBe(true)
    await flush()
    tree = mounted.render()
    expect(statuses(tree)).toContain('save-failed')
    expect(attr(tree, 'data-fortisloop-settings-model').props['value']).toBe(routeKey(ALPHA))
    expect(isDisabled(tree, 'data-fortisloop-settings-save')).toBe(false)
    expect(form.calls).toHaveLength(1)

    form.mutateImpl = async () => {
      throw new Error('transport lost')
    }
    click(tree, 'data-fortisloop-settings-save')
    await flush()
    tree = mounted.render()
    expect(statuses(tree)).toContain('save-failed')
    expect(attr(tree, 'data-fortisloop-settings-model').props['value']).toBe(routeKey(ALPHA))
    expect(form.calls).toHaveLength(2)

    form.mutateImpl = undefined
    form.update({
      revision: 4,
      value: { enabled: true, acceptanceModel: BETA },
      user: { acceptanceModel: BETA },
    })
    tree = mounted.render()
    expect(statuses(tree)).toContain('conflict')
    expect(attr(tree, 'data-fortisloop-settings-model').props['value']).toBe(routeKey(ALPHA))
    expect(isDisabled(tree, 'data-fortisloop-settings-save')).toBe(true)
    expect(hasAttr(tree, 'data-fortisloop-settings-discard')).toBe(true)
    click(tree, 'data-fortisloop-settings-discard')
    tree = mounted.render()
    expect(statuses(tree)).not.toContain('conflict')
    expect(attr(tree, 'data-fortisloop-settings-model').props['value']).toBe(routeKey(BETA))
    expect(isDisabled(tree, 'data-fortisloop-settings-save')).toBe(true)

    let resolveSave: ((accepted: boolean) => void) | undefined
    form.mutateImpl = () =>
      new Promise<boolean>((resolve) => {
        resolveSave = resolve
      })
    change(tree, 'data-fortisloop-settings-model', routeKey(ALPHA))
    tree = mounted.render()
    click(tree, 'data-fortisloop-settings-save')
    tree = mounted.render()
    expect(statuses(tree)).not.toContain('saved')
    expect(isDisabled(tree, 'data-fortisloop-settings-model')).toBe(true)
    expect(isDisabled(tree, 'data-fortisloop-settings-reasoning')).toBe(true)
    expect(textOf(attr(tree, 'data-fortisloop-settings-save'))).toBe('Saving…')
    resolveSave?.(false)
    await flush()
    tree = mounted.render()
    expect(statuses(tree)).toContain('save-failed')
    expect(attr(tree, 'data-fortisloop-settings-model').props['value']).toBe(routeKey(ALPHA))
    expect(isDisabled(tree, 'data-fortisloop-settings-model')).toBe(false)
    mounted.cleanup()
  })

  it('clears both overrides atomically and stages only the fields that currently hold host overrides', async () => {
    const form = new FakeConfigForm({
      revision: 6,
      value: { enabled: true, acceptanceModel: ALPHA },
      user: { acceptanceModel: ALPHA },
    })
    const mounted = mountSettings({ form })
    let tree = mounted.render()
    expect(attr(tree, 'data-fortisloop-settings-model').props['value']).toBe(routeKey(ALPHA))
    expect(hasAttr(tree, 'data-fortisloop-settings-clear-all')).toBe(true)

    change(tree, 'data-fortisloop-settings-reasoning', 'high')
    tree = mounted.render()
    expect(attr(tree, 'data-fortisloop-settings-reasoning').props['value']).toBe('high')
    click(tree, 'data-fortisloop-settings-clear-all')
    tree = mounted.render()
    expect(attr(tree, 'data-fortisloop-settings-model').props['value']).toBe('')
    expect(attr(tree, 'data-fortisloop-settings-reasoning').props['value']).toBe('')
    expect(isDisabled(tree, 'data-fortisloop-settings-clear-all')).toBe(false)
    expect(isDisabled(tree, 'data-fortisloop-settings-save')).toBe(false)
    click(tree, 'data-fortisloop-settings-save')
    await flush()
    expect(form.calls[0]).toEqual({
      ops: [{ op: 'unset', path: ['acceptanceModel'] }],
      revision: 6,
    })
    expect(form.snapshot['user']).toEqual({})
    expect(form.snapshot['revision']).toBe(7)

    form.update({
      revision: 8,
      value: { enabled: true, acceptanceModel: ALPHA, acceptanceReasoningEffort: 'off' },
      user: { acceptanceModel: ALPHA, acceptanceReasoningEffort: 'off' },
    })
    tree = mounted.render()
    click(tree, 'data-fortisloop-settings-clear-all')
    tree = mounted.render()
    click(tree, 'data-fortisloop-settings-save')
    await flush()
    expect(form.calls[1]).toEqual({
      ops: [
        { op: 'unset', path: ['acceptanceModel'] },
        { op: 'unset', path: ['acceptanceReasoningEffort'] },
      ],
      revision: 8,
    })
    expect(form.snapshot['user']).toEqual({})
    mounted.cleanup()
  })

  it('renders read-only, loading, and unavailable form states without allowing writes', () => {
    const readOnlyForm = new FakeConfigForm({ writable: false })
    const readOnly = mountSettings({ form: readOnlyForm })
    let tree = readOnly.render()
    expect(statuses(tree)).toContain('readonly')
    expect(isDisabled(tree, 'data-fortisloop-settings-model')).toBe(true)
    expect(isDisabled(tree, 'data-fortisloop-settings-reasoning')).toBe(true)
    expect(isDisabled(tree, 'data-fortisloop-settings-save')).toBe(true)
    expect(isDisabled(tree, 'data-fortisloop-settings-clear-all')).toBe(true)
    readOnly.cleanup()

    const loading = mountSettings({
      form: new FakeConfigForm({ status: 'loading', value: undefined, user: undefined }),
    })
    tree = loading.render()
    expect(statuses(tree)).toEqual(['loading'])
    expect(hasAttr(tree, 'data-fortisloop-settings-model')).toBe(false)
    expect(textOf(tree)).toContain('Loading settings…')
    loading.cleanup()

    const unavailable = mountSettings({
      form: new FakeConfigForm({ status: 'unavailable', value: undefined, user: undefined }),
    })
    tree = unavailable.render()
    expect(statuses(tree)).toEqual(['unavailable'])
    expect(textOf(tree)).toContain('FortisLoop settings are not available right now.')
    unavailable.cleanup()
  })
})
