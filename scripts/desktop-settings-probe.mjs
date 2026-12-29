/**
 * Isolated real-Desktop verification for the FortisLoop settings page and its
 * verifier model / reasoning-effort overrides.
 *
 * The probe launches the installed packaged Desktop host in Node mode with a
 * fresh system-temporary DSH_HOME, a temporary compiled plugin package, and a
 * loopback-only OpenAI-compatible stub. It then drives the real settings RPCs,
 * observes actual HTTP model requests, and (when a local Edge is available)
 * opens the isolated host in a temporary headless Edge profile. It never
 * reads or writes the real user profile and never touches the repository's
 * built dist/client artifacts.
 *
 * Usage:
 *   node scripts/desktop-settings-probe.mjs --label candidate \
 *     --out "%TEMP%\fortisloop-settings-probe.json" \
 *     --screenshots "%TEMP%\fortisloop-settings-screenshots"
 *
 * Options:
 *   --source <dir>       Snapshot or repo root to compile; defaults to this repo.
 *   --label <text>       Label for this run.
 *   --out <file>         Write the full JSON evidence to this temporary path.
 *   --screenshots <dir>  Save UI screenshots in this temporary directory.
 *   --no-ui              Skip the headless Edge phase.
 */

import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'

import {
  createRunDirectory,
  DesktopHost,
  preparePluginPackage,
  REPO_ROOT,
  readRuntimeVersion,
  resolveRuntime,
} from './desktop-host-harness.mjs'
import { createLocalModelStub, messageText, requestText, SHORT_PASS } from './desktop-model-stub.mjs'

const SETTINGS_NS = 'fortisloop'
const MODEL_FIELD = 'acceptanceModel'
const EFFORT_FIELD = 'acceptanceReasoningEffort'
const WIRE_SCENARIO = 'settings-probe'

const MODEL_ROUTES = [
  {
    route: 'bench-primary',
    displayName: 'Bench Primary',
    reasoning: 'medium',
    models: [
      {
        id: 'main-model',
        name: 'Bench Main',
        reasoningEfforts: { off: 'none', low: 'low', medium: 'medium', high: 'high', max: 'max' },
      },
      {
        id: 'review-alpha',
        name: 'Bench Review Alpha',
        reasoningEfforts: { low: 'low', medium: 'medium', high: 'high', max: 'max' },
      },
      {
        id: 'review-limited',
        name: 'Bench Review Limited',
        reasoningEfforts: { low: 'low', medium: 'medium' },
      },
    ],
  },
  {
    route: 'bench-alt',
    displayName: 'Bench Alt',
    reasoning: 'low',
    models: [
      {
        id: 'review-beta',
        name: 'Bench Review Beta',
        reasoningEfforts: { off: 'none', low: 'low', medium: 'medium', high: 'high', max: 'max' },
      },
      {
        id: 'review-limited',
        name: 'Bench Review Limited',
        reasoningEfforts: { low: 'low', medium: 'medium' },
      },
    ],
  },
]

const SESSION_MODEL = { provider: 'bench-primary', model: 'main-model' }

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function withTimeout(promise, timeoutMs, message) {
  let timer
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), timeoutMs)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

function hashText(value) {
  return createHash('sha256').update(value).digest('hex')
}

class SettingsProbeHost extends DesktopHost {
  constructor(options) {
    super(options)
    this.preserveProfile = options.preserveProfile === true
  }

  initializeProfile() {
    // Restarting on the same temporary DSH_HOME must read the persisted
    // profile patch instead of rendering the initial patch again.
    if (this.preserveProfile && fs.existsSync(this.patchPath)) return
    super.initializeProfile()
  }

  renderPatch() {
    const lines = ['- id: llm-pi-ai', '  config:', '    providers:']
    for (const route of MODEL_ROUTES) {
      lines.push(
        `      ${route.route}:`,
        `        displayName: ${route.displayName}`,
        '        apiKeyEnv: BENCH_LOCAL_API_KEY',
        '        api: openai-completions',
        `        baseURL: ${JSON.stringify(this.modelBaseURL)}`,
        `        reasoning: ${route.reasoning}`,
        '        models:',
      )
      for (const model of route.models) {
        lines.push(
          `          - id: ${model.id}`,
          `            name: ${model.name}`,
          '            input: [text]',
          '            contextWindow: 131072',
          '            maxTokens: 8192',
          '            reasoningEfforts:',
        )
        for (const [level, wire] of Object.entries(model.reasoningEfforts)) {
          lines.push(`              ${level}: ${wire}`)
        }
      }
    }
    lines.push(
      '- id: agent-default-model',
      '  config:',
      '    provider: bench-primary',
      '    model: main-model',
      '- id: auxiliary-model',
      '  config:',
      '    model:',
      '      provider: bench-primary',
      '      model: main-model',
      '- id: session-title-llm',
      '  disabled: true',
      '- id: fortisloop',
      '  config:',
      '    enabled: true',
      '',
    )
    return lines.join('\n')
  }
}

function wireSummary(record) {
  const body = record.body ?? {}
  const fields = {}
  for (const key of ['reasoning_effort', 'reasoning', 'thinking', 'thinkingConfig']) {
    if (Object.hasOwn(body, key)) fields[key] = body[key]
  }
  const text = requestText(body)
  const tag = latestUserTag(body) ?? /PROBE_[A-Z0-9_]+/.exec(text)?.[0] ?? null
  return {
    sequence: record.n,
    kind: record.kind,
    model: typeof body.model === 'string' ? body.model : null,
    ...fields,
    tag,
    stream: body.stream === true,
  }
}

function latestUserTag(body) {
  const messages = Array.isArray(body?.messages) ? body.messages : []
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role !== 'user') continue
    const match = /PROBE_[A-Z0-9_]+/.exec(messageText(messages[index]))
    if (match) return match[0]
  }
  return null
}

function summarizeNamespace(view, settingsWritable) {
  if (view === undefined) return null
  const schemaText = JSON.stringify(view.schema ?? {})
  return {
    ns: view.ns,
    autoGenerate: view.autoGenerate,
    writable: settingsWritable,
    revision: view.revision,
    value: view.value,
    user: view.user,
    base: view.base,
    schemaMentionsAcceptanceModel: schemaText.includes(MODEL_FIELD),
    schemaMentionsAcceptanceReasoningEffort: schemaText.includes(EFFORT_FIELD),
  }
}

function userHas(view, field) {
  return (
    view?.user !== undefined &&
    view.user !== null &&
    typeof view.user === 'object' &&
    Object.hasOwn(view.user, field)
  )
}

function catalogSummary(catalog) {
  const groups = Array.isArray(catalog?.groups) ? catalog.groups : []
  return {
    default: catalog?.default ?? null,
    routableProviders: catalog?.routableProviders ?? [],
    failures: catalog?.failures ?? [],
    groups: groups
      .filter((group) => MODEL_ROUTES.some((route) => route.route === group.id))
      .map((group) => ({
        id: group.id,
        name: group.name,
        models: group.models.map((model) => ({
          id: model.id,
          name: model.name,
          efforts: model.reasoning?.efforts?.map((effort) => effort.id) ?? [],
          defaultEffort: model.reasoning?.defaultEffort ?? null,
        })),
      })),
  }
}

function validateCatalog(catalog) {
  const problems = []
  for (const route of MODEL_ROUTES) {
    const group = catalog.groups?.find((candidate) => candidate.id === route.route)
    if (group === undefined) {
      problems.push(`missing provider ${route.route}`)
      continue
    }
    for (const expected of route.models) {
      const model = group.models?.find((candidate) => candidate.id === expected.id)
      if (model === undefined) {
        problems.push(`missing model ${route.route}/${expected.id}`)
        continue
      }
      const actualEfforts = (model.reasoning?.efforts ?? []).map((effort) => effort.id)
      const expectedEfforts = Object.keys(expected.reasoningEfforts)
      for (const effort of expectedEfforts) {
        if (!actualEfforts.includes(effort))
          problems.push(`${route.route}/${expected.id} missing effort ${effort}`)
      }
      if (model.reasoning?.defaultEffort !== route.reasoning) {
        problems.push(
          `${route.route}/${expected.id} default effort ${String(model.reasoning?.defaultEffort)} != ${route.reasoning}`,
        )
      }
    }
  }
  return problems
}

class CdpClient {
  constructor(url) {
    this.url = url
    this.pending = new Map()
    this.listeners = new Map()
    this.nextId = 0
  }

  async connect() {
    this.ws = new WebSocket(this.url)
    await new Promise((resolve, reject) => {
      this.ws.onopen = resolve
      this.ws.onerror = (event) => reject(new Error(`Edge CDP websocket failed: ${event.message ?? ''}`))
    })
    this.ws.onmessage = (event) => {
      const text = typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString('utf8')
      const message = JSON.parse(text)
      if (message.id !== undefined) {
        const pending = this.pending.get(message.id)
        if (pending === undefined) return
        this.pending.delete(message.id)
        if (message.error) {
          pending.reject(
            new Error(`${pending.method}: ${message.error.message ?? JSON.stringify(message.error)}`),
          )
        } else {
          pending.resolve(message.result)
        }
        return
      }
      if (typeof message.method === 'string') {
        for (const listener of this.listeners.get(message.method) ?? []) listener(message.params)
      }
    }
    this.ws.onclose = () => {
      for (const pending of this.pending.values()) pending.reject(new Error('Edge CDP connection closed'))
      this.pending.clear()
    }
  }

  send(method, params = {}) {
    const id = ++this.nextId
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  on(method, listener) {
    const listeners = this.listeners.get(method) ?? []
    listeners.push(listener)
    this.listeners.set(method, listeners)
  }

  once(method, timeoutMs = 15_000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timed out waiting for CDP ${method}`)), timeoutMs)
      const listener = (params) => {
        clearTimeout(timer)
        this.listeners.set(
          method,
          (this.listeners.get(method) ?? []).filter((candidate) => candidate !== listener),
        )
        resolve(params)
      }
      this.on(method, listener)
    })
  }

  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    })
    if (result.exceptionDetails !== undefined) {
      throw new Error(
        `Page evaluation failed: ${result.exceptionDetails.text} ${result.exceptionDetails.exception?.description ?? ''}`,
      )
    }
    return result.result?.value
  }
}

function findEdgeExecutable() {
  const candidates = [process.env.EDGE_PATH]
  for (const root of [process.env['ProgramFiles(x86)'], process.env.ProgramFiles]) {
    if (typeof root === 'string' && root.length > 0) {
      candidates.push(path.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'))
    }
  }
  candidates.push(
    '/usr/bin/microsoft-edge',
    '/usr/bin/microsoft-edge-stable',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  )
  return (
    candidates.find(
      (candidate) => typeof candidate === 'string' && candidate.length > 0 && fs.existsSync(candidate),
    ) ?? null
  )
}

async function launchEdge(runDir, tag, lang) {
  const executable = findEdgeExecutable()
  if (executable === null) throw new Error('Microsoft Edge was not found at a known local path')
  const profileDir = path.join(runDir, 'edge-profiles', tag)
  fs.mkdirSync(profileDir, { recursive: true })
  const child = spawn(
    executable,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-sync',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
      '--disable-features=msEdgeFirstRunExperience',
      '--no-service-autorun',
      '--password-store=basic',
      '--remote-debugging-port=0',
      `--user-data-dir=${profileDir}`,
      '--window-size=1440,1000',
      `--lang=${lang}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true },
  )
  let stderr = ''
  const debugUrl = await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`Edge did not expose CDP within 20s.\n${stderr.slice(-4000)}`)),
      20_000,
    )
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk)
      const match = /DevTools listening on (ws:\/\/[^\s]+)/.exec(stderr)
      if (match) {
        clearTimeout(timer)
        resolve(match[1])
      }
    })
    child.once('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`Edge exited ${String(code)} before CDP.\n${stderr.slice(-4000)}`))
    })
  })
  const port = new URL(debugUrl).port
  const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json())
  const target = targets.find((candidate) => candidate.type === 'page')
  if (target === undefined) throw new Error(`Edge exposed no page target: ${JSON.stringify(targets)}`)
  const cdp = new CdpClient(target.webSocketDebuggerUrl)
  await cdp.connect()
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Network.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 1000,
    deviceScaleFactor: 1,
    mobile: false,
  })
  return { child, cdp, executable, lang, profileDir, port }
}

class IsolatedApp {
  constructor(edge, screenshotDir) {
    this.edge = edge
    this.cdp = edge.cdp
    this.screenshotDir = screenshotDir
    this.screenshotIndex = 0
    this.closed = false
  }

  static async open(host, { runDir, tag, screenshotDir, lang = 'zh-CN' }) {
    const edge = await launchEdge(runDir, tag, lang)
    const app = new IsolatedApp(edge, screenshotDir)
    try {
      await app.cdp.send('Network.setExtraHTTPHeaders', { headers: { 'Accept-Language': lang } })
      await app.cdp.send('Network.setCookie', {
        name: 'dsh-desktop-session',
        value: host.secret,
        url: host.baseURL.replace(/\/$/, ''),
        path: '/',
        httpOnly: true,
        sameSite: 'Lax',
      })
      const loaded = app.cdp.once('Page.loadEventFired')
      await app.cdp.send('Page.navigate', { url: host.baseURL })
      await loaded
      await app.waitForApp()
      await app.dismissNotices()
      return app
    } catch (error) {
      await app.close().catch(() => undefined)
      throw error
    }
  }

  async waitForApp(timeoutMs = 25_000) {
    const started = Date.now()
    while (Date.now() - started < timeoutMs) {
      const ready = await this.cdp.evaluate(`(() => ({
        title: document.title,
        buttons: document.querySelectorAll('button').length,
        text: document.body?.innerText?.slice(0, 200) ?? '',
      }))()`)
      if (ready.title.length > 0 && ready.buttons > 2) {
        // Let the onboarding projection finish its first settings read before
        // deciding whether a first-run notice needs a click.
        await sleep(900)
        return
      }
      await sleep(250)
    }
    throw new Error('Isolated DSH page did not render a usable application shell')
  }

  async dismissNotices() {
    let consecutiveNone = 0
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await sleep(350)
      const result = await this.cdp.evaluate(`(() => {
        const dialogs = [...document.querySelectorAll('[role=dialog]')]
          .filter(dialog => dialog.getAttribute('data-shortcut-modal') !== 'settings')
        for (const dialog of dialogs) {
          const button = [...dialog.querySelectorAll('button')]
            .find(candidate => /^(继续|Continue|知道了|Got it|完成|Done)$/i.test((candidate.innerText ?? '').trim()))
          if (button) {
            button.click()
            return { clicked: true, text: (button.innerText ?? '').trim() }
          }
        }
        return { clicked: false, dialogs: dialogs.length }
      })()`)
      if (!result.clicked) {
        consecutiveNone += 1
        if (consecutiveNone >= 2) return
        continue
      }
      consecutiveNone = 0
      await sleep(450)
    }
  }

  async openSettings() {
    const dialogSelector = '[role="dialog"][data-shortcut-modal="settings"]'
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const already = await this.cdp.evaluate(
        `Boolean(document.querySelector(${JSON.stringify(dialogSelector)}))`,
      )
      if (already) return { opened: true, via: attempt === 0 ? 'already-open' : 'account-menu' }
      await this.dismissNotices()
      const menuOpen = await this.cdp.evaluate(`Boolean(document.querySelector('[role=menu]'))`)
      if (!menuOpen) {
        await this.cdp.evaluate(`(() => {
          const button = document.querySelector('button[aria-label="账号菜单"]')
            ?? document.querySelector('button[aria-label="Account menu"]')
            ?? [...document.querySelectorAll('button[aria-haspopup="menu"]')]
              .find(candidate => /更多|More|账号菜单|Account/i.test((candidate.getAttribute('aria-label') ?? '') + (candidate.innerText ?? '')))
          if (button) button.click()
          return Boolean(button)
        })()`)
        await sleep(500)
      }
      await this.cdp.evaluate(`(() => {
        const candidates = [...document.querySelectorAll('[role=menuitem],[role=menuitemradio],button')]
        const item = candidates.find(candidate => /^(设置|Settings)$/i.test((candidate.innerText ?? '').trim().split('\\n')[0]))
        if (item) item.click()
        return Boolean(item)
      })()`)
      const started = Date.now()
      while (Date.now() - started < 4_000) {
        await sleep(250)
        const open = await this.cdp.evaluate(
          `Boolean(document.querySelector(${JSON.stringify(dialogSelector)}))`,
        )
        if (open) return { opened: true, via: 'account-menu' }
      }
      await this.cdp.send('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: 'Escape',
        code: 'Escape',
        windowsVirtualKeyCode: 27,
      })
      await this.cdp.send('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: 'Escape',
        code: 'Escape',
        windowsVirtualKeyCode: 27,
      })
      await sleep(250)
    }
    const diagnostic = await this.cdp.evaluate(
      `({ text: document.body?.innerText?.slice(0, 1500) ?? '', dialogs: [...document.querySelectorAll('[role=dialog]')].map(dialog => dialog.innerText?.slice(0, 300)) })`,
    )
    throw new Error(`Settings dialog did not open: ${JSON.stringify(diagnostic)}`)
  }

  async settingsNavigation() {
    return this.cdp.evaluate(`(() => {
      const dialog = document.querySelector('[role=dialog][data-shortcut-modal=settings]')
      if (!dialog) return []
      return [...dialog.querySelectorAll('nav button')].map(button => (button.innerText ?? '').trim()).filter(Boolean)
    })()`)
  }

  async openSection(labelPattern) {
    const opened = await this.cdp.evaluate(`(() => {
      const dialog = document.querySelector('[role=dialog][data-shortcut-modal=settings]')
      if (!dialog) return { found: false, reason: 'settings-dialog-missing' }
      const matcher = new RegExp(${JSON.stringify(labelPattern)}, 'i')
      const button = [...dialog.querySelectorAll('nav button')]
        .find(candidate => matcher.test((candidate.innerText ?? '').trim()))
      if (!button) return { found: false, reason: 'nav-entry-missing' }
      button.click()
      return { found: true, label: (button.innerText ?? '').trim() }
    })()`)
    if (!opened.found) return opened
    const started = Date.now()
    let last
    while (Date.now() - started < 10_000) {
      await sleep(250)
      last = await this.pageSnapshot()
      if (last.found) return { ...opened, page: last }
    }
    return { ...opened, page: last, reason: 'page-root-missing' }
  }

  async waitForPageReady(timeoutMs = 12_000) {
    const started = Date.now()
    let last
    while (Date.now() - started < timeoutMs) {
      await sleep(250)
      last = await this.pageSnapshot()
      if (!last.found) continue
      const controlsReady = last.model !== null && last.reasoning !== null
      const modelReady =
        last.model?.tag === 'SELECT' ? (last.model.options?.length ?? 0) > 1 : last.model?.tag !== undefined
      if (controlsReady && modelReady) return last
      if (['catalog-error', 'catalog-empty', 'unavailable', 'readonly'].includes(last.statusValue))
        return last
    }
    return last
  }

  async pageSnapshot() {
    return this.cdp.evaluate(`(() => {
      const root = document.querySelector('[data-fortisloop-settings]')
      const selectInfo = (selector) => {
        const element = document.querySelector(selector)
        if (!element) return null
        const tag = element.tagName
        const base = {
          tag,
          aria: element.getAttribute('aria-label'),
          disabled: Boolean(element.disabled),
          text: (element.innerText ?? '').trim().slice(0, 200),
        }
        if (tag === 'SELECT') {
          return {
            ...base,
            selected: [...element.selectedOptions].map(option => ({
              text: (option.textContent ?? '').trim(), value: option.value,
            })),
            options: [...element.options].map(option => ({
              text: (option.textContent ?? '').trim(), value: option.value, disabled: option.disabled,
            })),
          }
        }
        return { ...base, html: element.outerHTML.slice(0, 900) }
      }
      const statusElement = document.querySelector('[data-fortisloop-settings-status]')
      const statusValue = statusElement?.getAttribute('data-fortisloop-settings-status')
        ?? root?.getAttribute('data-fortisloop-settings-status') ?? null
      const buttonInfo = (selector) => {
        const element = document.querySelector(selector)
        if (!element) return null
        return { text: (element.innerText ?? '').trim(), disabled: Boolean(element.disabled), aria: element.getAttribute('aria-label') }
      }
      return {
        found: Boolean(root),
        rootValue: root?.getAttribute('data-fortisloop-settings') ?? null,
        statusValue,
        statusText: statusElement === null ? null : (statusElement.innerText ?? '').trim().slice(0, 300),
        statusTag: statusElement?.tagName ?? null,
        model: selectInfo('[data-fortisloop-settings-model]'),
        reasoning: selectInfo('[data-fortisloop-settings-reasoning]'),
        save: buttonInfo('[data-fortisloop-settings-save]'),
        clearModel: buttonInfo('[data-fortisloop-settings-clear-model]'),
        clearReasoning: buttonInfo('[data-fortisloop-settings-clear-reasoning]'),
        rootText: root === null ? '' : (root.innerText ?? '').trim().slice(0, 4000),
        dialogText: (document.querySelector('[role=dialog][data-shortcut-modal=settings]')?.innerText ?? '').trim().slice(0, 5000),
      }
    })()`)
  }

  async choose(selector, pattern, flags = 'i') {
    const result = await this.cdp.evaluate(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)})
      if (!element) return { ok: false, reason: 'control-missing' }
      if (element.tagName !== 'SELECT') {
        return { ok: false, reason: 'control-not-native-select', tag: element.tagName, html: element.outerHTML.slice(0, 900) }
      }
      const matcher = new RegExp(${JSON.stringify(pattern)}, ${JSON.stringify(flags)})
      const option = [...element.options].find(candidate => matcher.test((candidate.textContent ?? '').trim()))
        ?? [...element.options].find(candidate => matcher.test(candidate.value))
      if (!option) {
        return {
          ok: false, reason: 'option-missing',
          options: [...element.options].map(candidate => ({ text: (candidate.textContent ?? '').trim(), value: candidate.value })),
        }
      }
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set
      setter?.call(element, option.value)
      element.dispatchEvent(new Event('input', { bubbles: true }))
      element.dispatchEvent(new Event('change', { bubbles: true }))
      return { ok: true, chosen: { text: (option.textContent ?? '').trim(), value: option.value } }
    })()`)
    await sleep(250)
    return result
  }

  async click(selector) {
    return this.cdp.evaluate(`(() => {
      const element = document.querySelector(${JSON.stringify(selector)})
      if (!element) return { ok: false, reason: 'missing' }
      const before = { text: (element.innerText ?? '').trim(), disabled: Boolean(element.disabled) }
      element.click()
      return { ok: true, before }
    })()`)
  }

  async screenshot(name) {
    this.screenshotIndex += 1
    const safe = name.replace(/[^A-Za-z0-9._-]/g, '-')
    const file = path.join(this.screenshotDir, `${String(this.screenshotIndex).padStart(2, '0')}-${safe}.png`)
    const result = await this.cdp.send('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: false,
    })
    fs.writeFileSync(file, Buffer.from(result.data, 'base64'))
    return file
  }

  async close() {
    if (this.closed) return
    this.closed = true
    await this.cdp.send('Browser.close').catch(() => undefined)
    const exited = new Promise((resolve) => {
      if (this.edge.child.exitCode !== null) resolve()
      else this.edge.child.once('exit', resolve)
    })
    await Promise.race([exited, sleep(3_000)])
    if (this.edge.child.exitCode === null) this.edge.child.kill()
    await Promise.race([
      new Promise((resolve) => {
        if (this.edge.child.exitCode !== null) resolve()
        else this.edge.child.once('exit', resolve)
      }),
      sleep(2_000),
    ])
  }
}

function buildPolicy(gates) {
  return async (request) => {
    const text = requestText(request.body)
    if (text.includes('<fortisloop-verification-input>')) {
      return { content: JSON.stringify(SHORT_PASS), delayMs: 25 }
    }
    // Model history retains every earlier prompt, so only the latest user
    // message names the turn whose policy response is being requested.
    let tag = 'UNTAGGED'
    const messages = Array.isArray(request.body?.messages) ? request.body.messages : []
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      if (messages[index]?.role !== 'user') continue
      const match = /PROBE_[A-Z0-9_]+/.exec(messageText(messages[index]))
      if (match) {
        tag = match[0]
        break
      }
    }
    const count = (buildPolicy.counts.get(tag) ?? 0) + 1
    buildPolicy.counts.set(tag, count)
    if (tag.includes('_ACTIVE_')) {
      if (count === 1) {
        return {
          toolCalls: [
            {
              id: `call_settings_probe_${randomUUID().slice(0, 8)}`,
              name: 'verify_task',
              arguments: {},
            },
          ],
          finishReason: 'tool_calls',
          delayMs: 20,
        }
      }
      if (gates.has(tag)) {
        const gate = gates.get(tag)
        gate.waiting = true
        gate.reached.resolve()
        await gate.promise
      }
    }
    return { content: `Local settings probe response for ${tag}.`, delayMs: 20 }
  }
}
buildPolicy.counts = new Map()

async function main() {
  const parsed = parseArgs({
    options: {
      source: { type: 'string' },
      label: { type: 'string', default: 'candidate' },
      out: { type: 'string' },
      screenshots: { type: 'string' },
      'no-ui': { type: 'boolean', default: false },
    },
    allowPositionals: false,
  })
  const label = parsed.values.label
  const runtime = resolveRuntime()
  const runDir = createRunDirectory(`settings-${label}`)
  // Never pass the invoking session's credentials or account/profile paths to
  // the isolated host, its model subprocesses, or the browser.
  const safeEnv = {}
  for (const key of [
    'SystemRoot',
    'WINDIR',
    'COMSPEC',
    'PATHEXT',
    'PATH',
    'TEMP',
    'TMP',
    'ProgramFiles',
    'ProgramFiles(x86)',
    'ProgramW6432',
  ]) {
    if (process.env[key] !== undefined) safeEnv[key] = process.env[key]
  }
  safeEnv.DSH_NODE_EXECUTABLE = runtime.executable
  safeEnv.DSH_INSTALL_DIR = runtime.installDir
  safeEnv.HOME = path.join(runDir, 'os-home')
  safeEnv.USERPROFILE = safeEnv.HOME
  safeEnv.APPDATA = path.join(safeEnv.HOME, 'AppData', 'Roaming')
  safeEnv.LOCALAPPDATA = path.join(safeEnv.HOME, 'AppData', 'Local')
  fs.mkdirSync(safeEnv.APPDATA, { recursive: true })
  fs.mkdirSync(safeEnv.LOCALAPPDATA, { recursive: true })
  process.env = safeEnv
  const versions = readRuntimeVersion(runtime)
  if (versions.dsh !== '0.4.0-rc.1') {
    throw new Error(`This probe was validated on DSH 0.4.0-rc.1, but found ${versions.dsh}`)
  }
  const sourceRoot = parsed.values.source === undefined ? REPO_ROOT : path.resolve(parsed.values.source)
  const screenshotsDir =
    parsed.values.screenshots === undefined
      ? path.join(runDir, 'screenshots')
      : path.resolve(parsed.values.screenshots)
  fs.mkdirSync(screenshotsDir, { recursive: true })
  const plugin = preparePluginPackage({ sourceRoot, repoRoot: REPO_ROOT, stagingRoot: runDir })
  const clientFile = path.join(plugin.dir, 'client', 'client.js')
  const clientSha256 = fs.existsSync(clientFile) ? hashText(fs.readFileSync(clientFile)) : null
  const model = await createLocalModelStub({ runDir })
  assert(new URL(model.baseURL).hostname === '127.0.0.1', 'model endpoint must use IPv4 loopback')
  const gates = new Map()
  buildPolicy.counts.clear()
  model.setPolicy({ scenario: WIRE_SCENARIO, respond: buildPolicy(gates) })

  const result = {
    schemaVersion: 1,
    label,
    generatedAt: new Date().toISOString(),
    status: 'failed',
    runtime: versions,
    environment: {
      os: `${os.type()} ${os.release()} (${os.arch()})`,
      node: process.version,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
    plugin: {
      version: plugin.version,
      sourceTreeSha256: plugin.sourceTreeSha256,
      distTreeSha256: plugin.distTreeSha256,
      clientSha256,
      hasVerifyTask: plugin.hasVerifyTask,
    },
    runDirectoryName: path.basename(runDir),
    source: {
      kind: parsed.values.source === undefined ? 'current-worktree' : 'snapshot',
      files: plugin.sourceFiles.map((file) => ({ path: file.path, bytes: file.bytes })),
    },
    checks: [],
    settingsWrites: [],
    turns: [],
    ui: { attempted: parsed.values['no-ui'] !== true, available: false, phases: {}, screenshots: [] },
    limitations: [],
  }
  const checks = result.checks
  const check = (id, description, ok, details) => {
    checks.push({ id, description, ok: Boolean(ok), details })
    return Boolean(ok)
  }
  let host
  let app
  let exitCode = 0
  let featureSupported = false

  const startHost = async (preserveProfile) => {
    const next = new SettingsProbeHost({
      runtime,
      runDir,
      plugin,
      modelBaseURL: model.baseURL,
      label,
      preserveProfile,
    })
    await next.start()
    return next
  }
  const describeSettings = async () => {
    const described = await host.rpc('settings/describe', {})
    return {
      raw: described,
      writable: described?.writable === true,
      view: described?.namespaces?.find((doc) => doc.ns === SETTINGS_NS),
    }
  }
  const readNamespace = async () => (await describeSettings()).view
  const namespaceSummary = (described) => summarizeNamespace(described.view, described.writable)

  const mutate = async (ops, tag) => {
    assert(host !== undefined, 'no host')
    const before = await describeSettings()
    assert(before.view !== undefined, `settings namespace ${SETTINGS_NS} is unavailable`)
    const written = await host.rpc('settings/mutate', {
      ns: SETTINGS_NS,
      ops,
      expectedRevision: before.view.revision,
    })
    result.settingsWrites.push({
      tag,
      revisionBefore: before.view.revision,
      revisionAfter: written?.revision ?? null,
      ops,
      userKeys: written?.user === undefined || written.user === null ? [] : Object.keys(written.user),
    })
    // The writer awaits the Host commit; a short settle avoids reading a
    // pre-commit event timestamp in the very next request assertion.
    await sleep(120)
    return written
  }
  const setAcceptance = async (tag, { model: modelValue, effort }) => {
    const ops = []
    if (modelValue !== undefined) {
      ops.push(
        modelValue === null
          ? { op: 'unset', path: [MODEL_FIELD] }
          : { op: 'set', path: [MODEL_FIELD], value: modelValue },
      )
    }
    if (effort !== undefined) {
      ops.push(
        effort === null
          ? { op: 'unset', path: [EFFORT_FIELD] }
          : { op: 'set', path: [EFFORT_FIELD], value: effort },
      )
    }
    assert(ops.length > 0, 'setAcceptance requires at least one field')
    return mutate(ops, tag)
  }

  const createSession = async (key, selection = {}) => {
    const cwd = path.join(runDir, 'workspaces', key)
    fs.mkdirSync(cwd, { recursive: true })
    const created = await host.rpc('session/create', {
      request: { cwd, agentPreset: 'standard' },
    })
    const request = {
      sessionId: created.sessionId,
      provider: selection.provider ?? SESSION_MODEL.provider,
      model: selection.model ?? SESSION_MODEL.model,
    }
    if (selection.effort !== undefined) request.reasoningEffort = selection.effort
    const selected = await host.rpc('session/selectModel', { request })
    return { sessionId: created.sessionId, selected: selected?.selected ?? null }
  }
  const switchSession = async (sessionId, selection) => {
    const request = { sessionId, provider: selection.provider, model: selection.model }
    if (selection.effort !== undefined) request.reasoningEffort = selection.effort
    const selected = await host.rpc('session/selectModel', { request })
    return selected?.selected ?? null
  }
  const endCount = async (sessionId) => {
    const events = await host.events(sessionId)
    return (events?.records ?? []).filter((entry) => entry.event?.type === 'turn/end').length
  }
  const waitTurnEnd = async (sessionId, startRequests, beforeEnd, timeoutMs = 30_000) => {
    const started = Date.now()
    let sawRequest = false
    while (Date.now() - started < timeoutMs) {
      await sleep(80)
      if (model.requests.length > startRequests) sawRequest = true
      const state = await host.state(sessionId)
      const events = await host.events(sessionId)
      const ends = (events?.records ?? []).filter((entry) => entry.event?.type === 'turn/end').length
      if (sawRequest && state?.running === false && ends > beforeEnd) {
        await sleep(120)
        return state
      }
    }
    throw new Error(`Timed out waiting for turn completion after ${timeoutMs}ms`)
  }
  const turnStatus = async (sessionId) => {
    try {
      const events = await host.events(sessionId)
      const turns = (events?.records ?? [])
        .filter((entry) => entry.event?.type === 'turn/start')
        .map((entry) => Number(entry.event.data?.turn))
        .filter(Number.isFinite)
      const turn = turns.length === 0 ? 1 : Math.max(...turns)
      const response = await host.status(sessionId, turn)
      return {
        turn,
        httpStatus: response.status,
        state: response.json?.status?.state ?? null,
        code: response.json?.status?.code ?? null,
        history: (response.json?.history ?? []).map((entry) => ({
          state: entry.state ?? null,
          trigger: entry.trigger ?? null,
          code: entry.code ?? null,
        })),
      }
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error), state: null, history: [] }
    }
  }

  const recordTurnAndCheck = async ({
    id,
    title,
    tag,
    startRequests,
    namespaceBefore,
    expectations,
    status,
  }) => {
    const requests = model.requests.slice(startRequests).map(wireSummary)
    const main = requests.filter((request) => request.kind === 'main')
    const verifiers = requests.filter((request) => request.kind === 'verifier')
    const expected = expectations
    const problems = []
    if (expected.mainCountExact !== undefined && main.length !== expected.mainCountExact) {
      problems.push(`main count ${main.length} != ${expected.mainCountExact}`)
    }
    if (expected.mainCountMin !== undefined && main.length < expected.mainCountMin) {
      problems.push(`main count ${main.length} < ${expected.mainCountMin}`)
    }
    if (main.length === 0) problems.push('no main request observed')
    for (const request of main) {
      if (request.model !== expected.mainModel)
        problems.push(`main model ${request.model} != ${expected.mainModel}`)
      if (request.reasoning_effort !== expected.mainEffort) {
        problems.push(`main effort ${request.reasoning_effort} != ${expected.mainEffort}`)
      }
    }
    if (expected.verifierExact !== undefined && verifiers.length !== expected.verifierExact) {
      problems.push(`verifier count ${verifiers.length} != ${expected.verifierExact}`)
    }
    if (expected.verifierMin !== undefined && verifiers.length < expected.verifierMin) {
      problems.push(`verifier count ${verifiers.length} < ${expected.verifierMin}`)
    }
    if (expected.verifierModel !== undefined) {
      for (const request of verifiers) {
        if (request.model !== expected.verifierModel) {
          problems.push(`verifier model ${request.model} != ${expected.verifierModel}`)
        }
        if (request.reasoning_effort !== expected.verifierEffort) {
          problems.push(`verifier effort ${request.reasoning_effort} != ${expected.verifierEffort}`)
        }
      }
    }
    if (expected.statusState !== undefined && status.state !== expected.statusState) {
      problems.push(`status ${String(status.state)} != ${expected.statusState}`)
    }
    const turn = {
      id,
      title,
      tag,
      settingsUserKeys:
        namespaceBefore?.user === undefined || namespaceBefore.user === null
          ? []
          : Object.keys(namespaceBefore.user),
      settingsUser: namespaceBefore?.user ?? null,
      mainRequests: main,
      verifierRequests: verifiers,
      status,
      expected,
      problems,
    }
    result.turns.push(turn)
    check(id, title, problems.length === 0, { problems, turn })
    return { turn, ok: problems.length === 0 }
  }

  const runTurn = async ({ id, title, sessionId, tag, expectations, settingsBefore }) => {
    const namespaceBefore = settingsBefore
    const startRequests = model.requests.length
    const beforeEnd = await endCount(sessionId)
    await host.prompt(sessionId, `Tag: ${tag}. Reply with a brief local probe message.`)
    await waitTurnEnd(sessionId, startRequests, beforeEnd)
    const status = await turnStatus(sessionId)
    return recordTurnAndCheck({
      id,
      title,
      sessionId,
      tag,
      startRequests,
      namespaceBefore,
      expectations,
      status,
    })
  }

  const patchEvidence = () => {
    const text = fs.readFileSync(host.patchPath, 'utf8')
    return {
      sha256: hashText(text),
      containsAcceptanceModel: text.includes(MODEL_FIELD),
      containsAcceptanceReasoningEffort: text.includes(EFFORT_FIELD),
      containsReviewBeta: text.includes('review-beta'),
      containsHigh: /acceptanceReasoningEffort:\s*(?:["']?)high/.test(text),
    }
  }

  const waitForNamespace = async (predicate, timeoutMs = 10_000) => {
    const started = Date.now()
    let view
    while (Date.now() - started < timeoutMs) {
      view = await readNamespace()
      if (view !== undefined && predicate(view)) return { ok: true, view }
      await sleep(150)
    }
    return { ok: false, view }
  }

  const closeApp = async () => {
    if (app !== undefined) {
      const closing = app
      app = undefined
      await closing.close().catch(() => undefined)
    }
  }
  const startNewHost = async () => {
    await host.stop().catch(() => undefined)
    host = await startHost(true)
  }

  const openUiForHost = async (phase, lang = 'zh-CN') => {
    const instance = await IsolatedApp.open(host, {
      runDir,
      tag: `edge-${label}-${phase}-${Date.now()}`,
      screenshotDir: screenshotsDir,
      lang,
    })
    return instance
  }

  try {
    host = await startHost(false)
    const initialSettings = await describeSettings()
    const initialCatalog = await host.rpc('models/catalog', {})
    result.settings = {
      initial: namespaceSummary(initialSettings),
      autoGenerate: initialSettings.view?.autoGenerate ?? null,
      writable: initialSettings.writable,
    }
    result.catalog = catalogSummary(initialCatalog)

    const catalogProblems = validateCatalog(initialCatalog)
    check(
      'catalog.expected-routes',
      'Loopback model catalog exposes both providers, all models, and their reasoning levels',
      catalogProblems.length === 0,
      catalogProblems,
    )
    const initialView = initialSettings.view
    featureSupported =
      initialView !== undefined &&
      initialView.schema !== undefined &&
      JSON.stringify(initialView.schema).includes(MODEL_FIELD) &&
      JSON.stringify(initialView.schema).includes(EFFORT_FIELD)
    if (featureSupported) {
      check(
        'settings.namespace',
        'The volatile FortisLoop opt-in fields are exposed by the real settings service',
        true,
        result.settings.initial,
      )
      check(
        'settings.default-follow',
        'Fresh profile leaves both acceptance overrides unset (follow the current session)',
        !userHas(initialView, MODEL_FIELD) && !userHas(initialView, EFFORT_FIELD),
        { user: initialView.user ?? null, value: initialView.value ?? null },
      )
      check(
        'settings.writable',
        'Temporary profile accepts settings writes',
        initialSettings.writable === true,
        { writable: initialSettings.writable },
      )
    } else {
      result.limitations.push(
        'This candidate does not expose the FortisLoop acceptance fields through settings/describe; feature checks are skipped as a baseline observation.',
      )
    }

    if (!featureSupported) {
      // Still prove the baseline behavior and the page's absence. This branch
      // is intentionally not treated as a product failure.
      const baseline = await createSession('baseline', {
        provider: SESSION_MODEL.provider,
        model: SESSION_MODEL.model,
        effort: 'medium',
      })
      await runTurn({
        id: 'B01_BASELINE_FOLLOW',
        title: 'Baseline passive review follows the selected session model and effort',
        sessionId: baseline.sessionId,
        tag: 'PROBE_B01_BASELINE_FOLLOW',
        settingsBefore: initialView,
        expectations: {
          mainModel: 'main-model',
          mainEffort: 'medium',
          verifierModel: 'main-model',
          verifierEffort: 'medium',
          verifierMin: 1,
          statusState: 'passed',
        },
      })
      if (parsed.values['no-ui'] !== true) {
        try {
          app = await openUiForHost('baseline')
          await app.openSettings()
          result.ui.available = true
          result.ui.phases.baseline = { navigation: await app.settingsNavigation() }
          check(
            'baseline.page-absent',
            'The frozen baseline has no FortisLoop entry in Settings navigation',
            !result.ui.phases.baseline.navigation.some((entry) => /fortisloop/i.test(entry)),
            { navigation: result.ui.phases.baseline.navigation },
          )
          const opened = await app.openSection('^FortisLoop$')
          result.ui.phases.baseline.section = opened
          result.ui.screenshots.push(await app.screenshot('baseline-settings'))
          await closeApp()
        } catch (error) {
          result.ui.error = error instanceof Error ? error.message : String(error)
          result.limitations.push(`Headless Edge baseline UI check could not run: ${result.ui.error}`)
          await closeApp()
        }
      } else {
        result.limitations.push('Headless Edge phase skipped by --no-ui.')
      }
      result.status = checks.every((entry) => entry.ok) ? 'baseline-missing-feature' : 'failed'
      if (!checks.every((entry) => entry.ok)) exitCode = 1
    } else {
      // Full candidate matrix over the real host and wire.
      const s1 = await createSession('s1', {
        provider: 'bench-primary',
        model: 'main-model',
        effort: 'medium',
      })
      const firstSettings = await readNamespace()
      await runTurn({
        id: 'T01_DEFAULT_FOLLOW',
        title: 'Default: passive verifier follows the session model and effort',
        sessionId: s1.sessionId,
        tag: 'PROBE_T01_DEFAULT_FOLLOW',
        settingsBefore: firstSettings,
        expectations: {
          mainModel: 'main-model',
          mainEffort: 'medium',
          verifierModel: 'main-model',
          verifierEffort: 'medium',
          verifierMin: 1,
          statusState: 'passed',
        },
      })

      await setAcceptance('set-model-only', { model: { provider: 'bench-alt', model: 'review-beta' } })
      await runTurn({
        id: 'T02_MODEL_ONLY',
        title: 'Model override only: verifier uses the chosen model and still follows session medium effort',
        sessionId: s1.sessionId,
        tag: 'PROBE_T02_MODEL_ONLY',
        settingsBefore: await readNamespace(),
        expectations: {
          mainModel: 'main-model',
          mainEffort: 'medium',
          verifierModel: 'review-beta',
          verifierEffort: 'medium',
          verifierMin: 1,
          statusState: 'passed',
        },
      })

      await setAcceptance('clear-model-set-effort', { model: null, effort: 'high' })
      await runTurn({
        id: 'T03_EFFORT_ONLY',
        title: 'Effort override only: verifier keeps the session model and uses the chosen effort',
        sessionId: s1.sessionId,
        tag: 'PROBE_T03_EFFORT_ONLY',
        settingsBefore: await readNamespace(),
        expectations: {
          mainModel: 'main-model',
          mainEffort: 'medium',
          verifierModel: 'main-model',
          verifierEffort: 'high',
          verifierMin: 1,
          statusState: 'passed',
        },
      })

      await setAcceptance('set-both', {
        model: { provider: 'bench-alt', model: 'review-beta' },
        effort: 'max',
      })
      await runTurn({
        id: 'T04_BOTH_OVERRIDES',
        title: 'Both overrides: verifier uses the selected provider/model and effort',
        sessionId: s1.sessionId,
        tag: 'PROBE_T04_BOTH_OVERRIDES',
        settingsBefore: await readNamespace(),
        expectations: {
          mainModel: 'main-model',
          mainEffort: 'medium',
          verifierModel: 'review-beta',
          verifierEffort: 'max',
          verifierMin: 1,
          statusState: 'passed',
        },
      })

      await switchSession(s1.sessionId, { provider: 'bench-alt', model: 'review-beta', effort: 'high' })
      await runTurn({
        id: 'T05_SESSION_SWITCH_WITH_OVERRIDES',
        title:
          'Same-session model/effort switch moves the main request, while explicit verifier overrides stay fixed',
        sessionId: s1.sessionId,
        tag: 'PROBE_T05_SESSION_SWITCH_WITH_OVERRIDES',
        settingsBefore: await readNamespace(),
        expectations: {
          mainModel: 'review-beta',
          mainEffort: 'high',
          verifierModel: 'review-beta',
          verifierEffort: 'max',
          verifierMin: 1,
          statusState: 'passed',
        },
      })

      await setAcceptance('clear-both', { model: null, effort: null })
      await runTurn({
        id: 'T06_FOLLOW_AFTER_CLEAR',
        title: 'Clearing both settings restores following the current session selection',
        sessionId: s1.sessionId,
        tag: 'PROBE_T06_FOLLOW_AFTER_CLEAR',
        settingsBefore: await readNamespace(),
        expectations: {
          mainModel: 'review-beta',
          mainEffort: 'high',
          verifierModel: 'review-beta',
          verifierEffort: 'high',
          verifierMin: 1,
          statusState: 'passed',
        },
      })

      await switchSession(s1.sessionId, { provider: 'bench-primary', model: 'main-model', effort: 'low' })
      await runTurn({
        id: 'T07_SESSION_SWITCH_FOLLOW',
        title:
          'With follow settings, a same-session model/effort switch changes both main and verifier requests',
        sessionId: s1.sessionId,
        tag: 'PROBE_T07_SESSION_SWITCH_FOLLOW',
        settingsBefore: await readNamespace(),
        expectations: {
          mainModel: 'main-model',
          mainEffort: 'low',
          verifierModel: 'main-model',
          verifierEffort: 'low',
          verifierMin: 1,
          statusState: 'passed',
        },
      })

      await setAcceptance('model-override-parent-off-unsupported', {
        model: { provider: 'bench-primary', model: 'review-alpha' },
      })
      await switchSession(s1.sessionId, { provider: 'bench-primary', model: 'main-model', effort: 'off' })
      await runTurn({
        id: 'T08_MODEL_OVERRIDE_PARENT_OFF_UNSUPPORTED',
        title:
          'Model override with parent off and target lacking off: effort falls back to target model default without changing the model',
        sessionId: s1.sessionId,
        tag: 'PROBE_T08_MODEL_OVERRIDE_PARENT_OFF_UNSUPPORTED',
        settingsBefore: await readNamespace(),
        expectations: {
          mainModel: 'main-model',
          mainEffort: 'none',
          verifierModel: 'review-alpha',
          verifierEffort: 'medium',
          verifierMin: 1,
          statusState: 'passed',
        },
      })

      await setAcceptance('model-override-parent-off-supported', {
        model: { provider: 'bench-alt', model: 'review-beta' },
      })
      await runTurn({
        id: 'T09_MODEL_OVERRIDE_PARENT_OFF_SUPPORTED',
        title:
          'Model override with parent off and target supporting off preserves the session effort on the target model',
        sessionId: s1.sessionId,
        tag: 'PROBE_T09_MODEL_OVERRIDE_PARENT_OFF_SUPPORTED',
        settingsBefore: await readNamespace(),
        expectations: {
          mainModel: 'main-model',
          mainEffort: 'none',
          verifierModel: 'review-beta',
          verifierEffort: 'none',
          verifierMin: 1,
          statusState: 'passed',
        },
      })

      await setAcceptance('model-override-parent-high-unsupported', {
        model: { provider: 'bench-alt', model: 'review-limited' },
      })
      await switchSession(s1.sessionId, { provider: 'bench-primary', model: 'main-model', effort: 'high' })
      await runTurn({
        id: 'T10_MODEL_OVERRIDE_PARENT_HIGH_UNSUPPORTED',
        title:
          'Model override with parent high and target limited to low/medium: only the effort falls back to the target default',
        sessionId: s1.sessionId,
        tag: 'PROBE_T10_MODEL_OVERRIDE_PARENT_HIGH_UNSUPPORTED',
        settingsBefore: await readNamespace(),
        expectations: {
          mainModel: 'main-model',
          mainEffort: 'high',
          verifierModel: 'review-limited',
          verifierEffort: 'low',
          verifierMin: 1,
          statusState: 'passed',
        },
      })

      await setAcceptance('model-override-parent-high-supported', {
        model: { provider: 'bench-alt', model: 'review-beta' },
      })
      await runTurn({
        id: 'T11_MODEL_OVERRIDE_PARENT_HIGH_SUPPORTED',
        title: 'Model override with parent high and target supporting high preserves the high effort',
        sessionId: s1.sessionId,
        tag: 'PROBE_T11_MODEL_OVERRIDE_PARENT_HIGH_SUPPORTED',
        settingsBefore: await readNamespace(),
        expectations: {
          mainModel: 'main-model',
          mainEffort: 'high',
          verifierModel: 'review-beta',
          verifierEffort: 'high',
          verifierMin: 1,
          statusState: 'passed',
        },
      })

      await setAcceptance('effort-off-only', { model: null, effort: 'off' })
      await runTurn({
        id: 'T12_EFFORT_ONLY_OFF',
        title:
          'Explicit off effort override is sent as off (wire none) while the main request keeps its session effort',
        sessionId: s1.sessionId,
        tag: 'PROBE_T12_EFFORT_ONLY_OFF',
        settingsBefore: await readNamespace(),
        expectations: {
          mainModel: 'main-model',
          mainEffort: 'high',
          verifierModel: 'main-model',
          verifierEffort: 'none',
          verifierMin: 1,
          statusState: 'passed',
        },
      })

      await setAcceptance('explicit-unsupported', {
        model: { provider: 'bench-alt', model: 'review-limited' },
        effort: 'max',
      })
      await runTurn({
        id: 'T13_EXPLICIT_UNSUPPORTED',
        title:
          'An explicitly selected unsupported effort fails verification without a verifier request or fallback model/effort',
        sessionId: s1.sessionId,
        tag: 'PROBE_T13_EXPLICIT_UNSUPPORTED',
        settingsBefore: await readNamespace(),
        expectations: {
          mainModel: 'main-model',
          mainEffort: 'high',
          verifierExact: 0,
          mainCountExact: 1,
          statusState: 'error',
        },
      })

      await setAcceptance('invalid-model', {
        model: { provider: 'missing-provider', model: 'missing-model' },
        effort: null,
      })
      await runTurn({
        id: 'T14_INVALID_MODEL',
        title:
          'An unavailable provider/model setting fails verification without a verifier request or fallback',
        sessionId: s1.sessionId,
        tag: 'PROBE_T14_INVALID_MODEL',
        settingsBefore: await readNamespace(),
        expectations: {
          mainModel: 'main-model',
          mainEffort: 'high',
          verifierExact: 0,
          mainCountExact: 1,
          statusState: 'error',
        },
      })

      await setAcceptance('clear-then-set-both-for-new-session', { model: null, effort: null })
      await setAcceptance('set-both-for-new-session', {
        model: { provider: 'bench-alt', model: 'review-beta' },
        effort: 'max',
      })
      const s2 = await createSession('s2', { provider: 'bench-primary', model: 'main-model' })
      await runTurn({
        id: 'T15_NEW_SESSION_BOTH_OVERRIDES',
        title:
          'A new ordinary session keeps its own selected model/effort while its verifier uses both overrides',
        sessionId: s2.sessionId,
        tag: 'PROBE_T15_NEW_SESSION_BOTH_OVERRIDES',
        settingsBefore: await readNamespace(),
        expectations: {
          mainModel: 'main-model',
          mainEffort: 'medium',
          verifierModel: 'review-beta',
          verifierEffort: 'max',
          verifierMin: 1,
          statusState: 'passed',
        },
      })
      await setAcceptance('clear-before-active-cache', { model: null, effort: null })

      // Active entry, with a live settings change between the active PASS and
      // the stop-time review. This checks both that a new review takes the new
      // value and that the old PASS is not reused across verifier identity.
      await switchSession(s1.sessionId, { provider: 'bench-primary', model: 'main-model', effort: 'medium' })
      const cacheTag = 'PROBE_T16_ACTIVE_CACHE'
      const gate = { ...Promise.withResolvers(), waiting: false }
      gate.reached = Promise.withResolvers()
      gates.set(cacheTag, gate)
      const cacheStartRequests = model.requests.length
      const cacheBeforeEnd = await endCount(s1.sessionId)
      const cacheNamespaceBefore = await readNamespace()
      await host.prompt(s1.sessionId, `Tag: ${cacheTag}. Use verify_task before the final message.`)
      await withTimeout(
        gate.reached.promise,
        20_000,
        'T16 barrier: the second main request never reached the stub gate',
      )
      const barrierBeforeResolve = model.requests
        .slice(cacheStartRequests)
        .filter((request) => request.kind === 'verifier').length
      const barrierMainBeforeResolve = model.requests
        .slice(cacheStartRequests)
        .filter((request) => request.kind === 'main').length
      const barrierSatisfied =
        gate.waiting === true && barrierMainBeforeResolve === 2 && barrierBeforeResolve === 1
      result.cacheIdentityBarrier = {
        stubWaitingBeforeResolve: gate.waiting === true,
        mainRequestsBeforeResolve: barrierMainBeforeResolve,
        verifierRequestsBeforeResolve: barrierBeforeResolve,
      }
      check(
        'T16.pre-resolve-barrier',
        'The stub is provably blocked on the final main reply and exactly one active verifier request exists before the setting changes',
        barrierSatisfied,
        result.cacheIdentityBarrier,
      )
      await setAcceptance('cache-identity-change-effort', { effort: 'high' })
      // Record the settle used for this within-turn change; a config mirror that
      // is only eventually live is distinguishable from one that never updates.
      result.cacheIdentitySettleMs = 1_000
      await sleep(result.cacheIdentitySettleMs)
      gate.resolve()
      await waitTurnEnd(s1.sessionId, cacheStartRequests, cacheBeforeEnd)
      const cacheStatus = await turnStatus(s1.sessionId)
      const cacheResult = await recordTurnAndCheck({
        id: 'T16_ACTIVE_CACHE_IDENTITY',
        title:
          'Active PASS followed by a settings change does not reuse the old PASS at stop-time review; the second request uses the new effort',
        sessionId: s1.sessionId,
        tag: cacheTag,
        startRequests: cacheStartRequests,
        namespaceBefore: cacheNamespaceBefore,
        status: cacheStatus,
        expectations: {
          mainModel: 'main-model',
          mainEffort: 'medium',
          mainCountExact: 2,
          verifierExact: 2,
          statusState: 'passed',
        },
      })
      gates.delete(cacheTag)
      // The generic check only asserts counts, main, and status for this turn;
      // assert the exact active/passive verifier order here.
      {
        const verifiers = cacheResult.turn.verifierRequests
        const splitOk =
          verifiers.length === 2 &&
          verifiers[0].model === 'main-model' &&
          verifiers[0].reasoning_effort === 'medium' &&
          verifiers[1].model === 'main-model' &&
          verifiers[1].reasoning_effort === 'high'
        check(
          'T16.active-passive-wire-split',
          'Active verification uses the old medium route; stop-time verification uses the new high effort',
          splitOk,
          { verifiers },
        )
        check(
          'T16.status-triggers',
          'FortisLoop status history records both the active and completion entry points',
          cacheStatus.history?.some((entry) => entry.trigger === 'action') === true &&
            cacheStatus.history?.some((entry) => entry.trigger !== 'action' || entry.trigger === null) ===
              true,
          cacheStatus.history,
        )
      }

      await setAcceptance('set-both-before-active-override', {
        model: { provider: 'bench-alt', model: 'review-beta' },
        effort: 'max',
      })
      await runTurn({
        id: 'T17_ACTIVE_OVERRIDE',
        title:
          'Active verify_task entry uses the selected verifier override while the main model/effort stays unchanged',
        sessionId: s1.sessionId,
        tag: 'PROBE_T17_ACTIVE_OVERRIDE',
        settingsBefore: await readNamespace(),
        expectations: {
          mainModel: 'main-model',
          mainEffort: 'medium',
          verifierModel: 'review-beta',
          verifierEffort: 'max',
          verifierMin: 1,
          mainCountExact: 2,
          statusState: 'passed',
        },
      })
      await setAcceptance('set-both-before-restart', {
        model: { provider: 'bench-alt', model: 'review-beta' },
        effort: 'high',
      })
      const beforeRestart = await readNamespace()
      result.persistence = {
        beforeRestart: namespaceSummary({ view: beforeRestart, raw: (await describeSettings()).raw }, true),
        patchBeforeRestart: patchEvidence(),
      }
      await startNewHost()
      const afterRestartSettings = await describeSettings()
      const afterRestart = afterRestartSettings.view
      result.persistence.afterRestart = namespaceSummary(afterRestartSettings)
      check(
        'persistence.host-restart',
        'Both Host overrides survive a Desktop host restart on the same temporary profile',
        afterRestart?.user?.[MODEL_FIELD]?.provider === 'bench-alt' &&
          afterRestart?.user?.[MODEL_FIELD]?.model === 'review-beta' &&
          afterRestart?.user?.[EFFORT_FIELD] === 'high',
        {
          before: beforeRestart?.user ?? null,
          after: afterRestart?.user ?? null,
          patch: result.persistence.patchBeforeRestart,
        },
      )
      const s3 = await createSession('s3', { provider: 'bench-primary', model: 'main-model' })
      await runTurn({
        id: 'T18_AFTER_RESTART',
        title:
          'Requests after a restart still use the persisted verifier overrides and leave the main request unchanged',
        sessionId: s3.sessionId,
        tag: 'PROBE_T18_AFTER_RESTART',
        settingsBefore: afterRestart,
        expectations: {
          mainModel: 'main-model',
          mainEffort: 'medium',
          verifierModel: 'review-beta',
          verifierEffort: 'high',
          verifierMin: 1,
          statusState: 'passed',
        },
      })
      await setAcceptance('clear-before-ui-default', { model: null, effort: null })
      const clearedBeforeUi = await readNamespace()
      check(
        'settings.clear-fields',
        'After unsetting both fields the persisted user section has no acceptance overrides',
        !userHas(clearedBeforeUi, MODEL_FIELD) && !userHas(clearedBeforeUi, EFFORT_FIELD),
        { user: clearedBeforeUi?.user ?? null },
      )

      const uiEnabled = parsed.values['no-ui'] !== true
      if (uiEnabled) {
        try {
          app = await openUiForHost('initial')
          await app.openSettings()
          result.ui.available = true
          const navigation = await app.settingsNavigation()
          result.ui.phases.initial = { navigation }
          const opened = await app.openSection('^FortisLoop$')
          result.ui.phases.initial.section = {
            found: opened.found,
            label: opened.label ?? null,
            reason: opened.reason ?? null,
          }
          await sleep(400)
          const defaultPage = await app.waitForPageReady()
          result.ui.phases.initial.page = defaultPage
          result.ui.screenshots.push(await app.screenshot('ui-default-follow'))
          check(
            'ui.discoverable',
            'FortisLoop is discoverable in Settings navigation',
            navigation.some((label) => /fortisloop/i.test(label)),
            { navigation },
          )
          const followModel =
            defaultPage.model?.selected?.some((option) =>
              /跟随当前会话|Follow current session/i.test(option.text),
            ) === true
          const followEffort =
            defaultPage.reasoning?.selected?.some((option) =>
              /跟随当前会话|Follow current session/i.test(option.text),
            ) === true
          check(
            'ui.default-follow',
            'The Settings page renders both controls and initially shows Follow current session for model and effort',
            opened.found &&
              defaultPage.model !== null &&
              defaultPage.reasoning !== null &&
              followModel &&
              followEffort,
            {
              found: opened.found,
              model: defaultPage.model,
              reasoning: defaultPage.reasoning,
              status: defaultPage.statusValue,
            },
          )

          // Establish a real review before changing settings. All subsequent
          // UI checks use this same session and host, not a replacement session.
          const uiSession = await createSession('ui-live', { provider: 'bench-primary', model: 'main-model' })
          const uiHostPid = host.child.pid
          await runTurn({
            id: 'T19A_UI_EXISTING_BASELINE',
            title: 'Existing session completes a review before the UI change',
            sessionId: uiSession.sessionId,
            tag: 'PROBE_T19A_UI_EXISTING_BASELINE',
            settingsBefore: await readNamespace(),
            expectations: {
              mainModel: 'main-model',
              mainEffort: 'medium',
              verifierModel: 'main-model',
              verifierEffort: 'medium',
              verifierMin: 1,
              statusState: 'passed',
            },
          })

          const chooseModel = await app.choose(
            '[data-fortisloop-settings-model]',
            'Bench Review Beta|review-beta',
          )
          const chooseEffort = await app.choose(
            '[data-fortisloop-settings-reasoning]',
            '^High$|^高$|\\bHigh\\b',
          )
          result.ui.phases.initial.chooseModel = chooseModel
          result.ui.phases.initial.chooseEffort = chooseEffort
          const save = await app.click('[data-fortisloop-settings-save]')
          result.ui.phases.initial.save = save
          const saved = await waitForNamespace(
            (view) =>
              view.user?.[MODEL_FIELD]?.provider === 'bench-alt' &&
              view.user?.[MODEL_FIELD]?.model === 'review-beta' &&
              view.user?.[EFFORT_FIELD] === 'high',
          )
          result.ui.phases.initial.saved = saved.ok
          result.ui.phases.initial.namespace = namespaceSummary({ view: saved.view, raw: null }, true)
          await sleep(300)
          const savedPage = await app.pageSnapshot()
          result.ui.phases.initial.pageAfterSave = savedPage
          result.ui.screenshots.push(await app.screenshot('ui-saved-overrides'))
          check(
            'ui.save-persists',
            'Selecting a model and effort and pressing Save persists both fields through the real settings service',
            chooseModel.ok && chooseEffort.ok && saved.ok,
            {
              chooseModel,
              chooseEffort,
              saved: saved.ok,
              user: saved.view?.user ?? null,
              status: savedPage.statusValue,
            },
          )

          await runTurn({
            id: 'T19_UI_SAVED_OVERRIDE',
            title: 'A review requested after the UI save uses the UI-selected model and effort',
            sessionId: uiSession.sessionId,
            tag: 'PROBE_T19_UI_SAVED_OVERRIDE',
            settingsBefore: saved.view,
            expectations: {
              mainModel: 'main-model',
              mainEffort: 'medium',
              verifierModel: 'review-beta',
              verifierEffort: 'high',
              verifierMin: 1,
              statusState: 'passed',
            },
          })
          const disableClick = await app.click('[data-fortisloop-settings-enabled]')
          const disableSave = await app.click('[data-fortisloop-settings-save]')
          const disabled = await waitForNamespace((view) => view.value?.enabled === false)
          check(
            'ui.enabled-off',
            'UI saves disabled on the live host',
            disableClick.ok && disableSave.ok && disabled.ok && host.child.pid === uiHostPid,
            { disableClick, disableSave, saved: disabled.ok, hostPidUnchanged: host.child.pid === uiHostPid },
          )
          await runTurn({
            id: 'T19B_UI_DISABLED_EXISTING',
            title: 'Disabled setting suppresses stop review in the same session',
            sessionId: uiSession.sessionId,
            tag: 'PROBE_T19B_UI_DISABLED_EXISTING',
            settingsBefore: disabled.view,
            expectations: { mainModel: 'main-model', mainEffort: 'medium', verifierExact: 0 },
          })
          const enableClick = await app.click('[data-fortisloop-settings-enabled]')
          const enableSave = await app.click('[data-fortisloop-settings-save]')
          const enabled = await waitForNamespace((view) => view.value?.enabled === true)
          check(
            'ui.enabled-on',
            'UI re-enables acceptance without replacing the host',
            enableClick.ok && enableSave.ok && enabled.ok && host.child.pid === uiHostPid,
            { enableClick, enableSave, saved: enabled.ok, hostPidUnchanged: host.child.pid === uiHostPid },
          )
          await runTurn({
            id: 'T19C_UI_REENABLED_EXISTING',
            title: 'Re-enabled same session uses the saved verifier model',
            sessionId: uiSession.sessionId,
            tag: 'PROBE_T19C_UI_REENABLED_EXISTING',
            settingsBefore: enabled.view,
            expectations: {
              mainModel: 'main-model',
              mainEffort: 'medium',
              verifierModel: 'review-beta',
              verifierEffort: 'high',
              verifierMin: 1,
              statusState: 'passed',
            },
          })
          await runTurn({
            id: 'T19D_ACTIVE_UI_EXISTING',
            title: 'Isolated active check uses the UI-selected model in the same session',
            sessionId: uiSession.sessionId,
            tag: 'PROBE_T19D_ACTIVE_UI_EXISTING',
            settingsBefore: enabled.view,
            expectations: {
              mainModel: 'main-model',
              mainEffort: 'medium',
              mainCountExact: 2,
              verifierModel: 'review-beta',
              verifierEffort: 'high',
              verifierMin: 1,
              statusState: 'passed',
            },
          })
          await app.click('[data-fortisloop-settings-enabled]')
          await app.click('[data-fortisloop-settings-save]')
          const beforeDisabledRestart = await waitForNamespace((view) => view.value?.enabled === false)
          assert(beforeDisabledRestart.ok, 'UI failed to save disabled before restart')
          await closeApp()
          await startNewHost()
          const initiallyDisabled = await readNamespace()
          check(
            'ui.disabled-restart',
            'A disabled setting survives a host restart',
            initiallyDisabled?.value?.enabled === false,
            { value: initiallyDisabled?.value ?? null },
          )
          app = await openUiForHost('disabled-restart')
          await app.openSettings()
          const disabledSection = await app.openSection('^FortisLoop$')
          assert(disabledSection.found, 'Settings page unavailable after starting disabled')
          await app.waitForPageReady()
          const restartEnableClick = await app.click('[data-fortisloop-settings-enabled]')
          const restartEnableSave = await app.click('[data-fortisloop-settings-save]')
          const restartEnabled = await waitForNamespace((view) => view.value?.enabled === true)
          check(
            'ui.restart-enable',
            'The UI can re-enable a host started disabled',
            restartEnableClick.ok && restartEnableSave.ok && restartEnabled.ok,
            { restartEnableClick, restartEnableSave, saved: restartEnabled.ok },
          )
          const afterDisabledSession = await createSession('after-disabled-restart')
          await runTurn({
            id: 'T19E_ACTIVE_AFTER_DISABLED_RESTART',
            title: 'Isolated active check works after starting disabled and enabling through the UI',
            sessionId: afterDisabledSession.sessionId,
            tag: 'PROBE_T19E_ACTIVE_AFTER_DISABLED_RESTART',
            settingsBefore: restartEnabled.view,
            expectations: {
              mainModel: 'main-model',
              mainEffort: 'medium',
              mainCountExact: 2,
              verifierModel: 'review-beta',
              verifierEffort: 'high',
              verifierMin: 1,
              statusState: 'passed',
            },
          })
          await closeApp()

          await startNewHost()
          app = await openUiForHost('persisted')
          await app.openSettings()
          const persistedOpen = await app.openSection('^FortisLoop$')
          await sleep(400)
          const persistedPage = await app.waitForPageReady()
          result.ui.phases.persisted = {
            section: { found: persistedOpen.found, reason: persistedOpen.reason ?? null },
            page: persistedPage,
          }
          result.ui.screenshots.push(await app.screenshot('ui-persisted-after-restart'))
          const persistedModelText =
            persistedPage.model?.selected?.map((option) => option.text).join(' ') ?? ''
          const persistedEffortText =
            persistedPage.reasoning?.selected?.map((option) => option.text).join(' ') ?? ''
          const persistedHost = await readNamespace()
          check(
            'ui.persisted-display',
            'After a host restart the Settings page still displays the saved model and effort',
            persistedOpen.found &&
              /Bench Review Beta|review-beta/i.test(persistedModelText) &&
              /high|高/i.test(persistedEffortText) &&
              persistedHost?.user?.[MODEL_FIELD]?.model === 'review-beta' &&
              persistedHost?.user?.[EFFORT_FIELD] === 'high',
            {
              selectedModel: persistedPage.model?.selected ?? null,
              selectedEffort: persistedPage.reasoning?.selected ?? null,
              user: persistedHost?.user ?? null,
            },
          )

          const clearModelClick = await app.click('[data-fortisloop-settings-clear-model]')
          const saveAfterClearModel = await app.click('[data-fortisloop-settings-save]')
          result.ui.phases.persisted.clearModelClick = clearModelClick
          result.ui.phases.persisted.saveAfterClearModel = saveAfterClearModel
          const clearModelSaved = await waitForNamespace(
            (view) => !userHas(view, MODEL_FIELD) && view.user?.[EFFORT_FIELD] === 'high',
          )
          result.ui.phases.persisted.clearModelSaved = clearModelSaved.ok
          await sleep(350)
          const afterClearModelPage = await app.pageSnapshot()
          result.ui.phases.persisted.afterClearModelPage = afterClearModelPage
          result.ui.screenshots.push(await app.screenshot('ui-model-cleared'))
          check(
            'ui.clear-model-only',
            'Clearing only the model in the Settings UI persists the clear and keeps the effort override',
            clearModelSaved.ok &&
              !userHas(clearModelSaved.view, MODEL_FIELD) &&
              clearModelSaved.view?.user?.[EFFORT_FIELD] === 'high',
            {
              saved: clearModelSaved.ok,
              user: clearModelSaved.view?.user ?? null,
              pageStatus: afterClearModelPage.statusValue,
            },
          )
          const ui2 = await createSession('ui2', { provider: 'bench-primary', model: 'main-model' })
          await runTurn({
            id: 'T20_UI_MODEL_CLEARED',
            title:
              'After clearing the model in the UI, verification follows the session model while the effort override remains effective',
            sessionId: ui2.sessionId,
            tag: 'PROBE_T20_UI_MODEL_CLEARED',
            settingsBefore: clearModelSaved.view,
            expectations: {
              mainModel: 'main-model',
              mainEffort: 'medium',
              verifierModel: 'main-model',
              verifierEffort: 'high',
              verifierMin: 1,
              statusState: 'passed',
            },
          })

          const clearEffortClick = await app.click('[data-fortisloop-settings-clear-reasoning]')
          const saveAfterClearEffort = await app.click('[data-fortisloop-settings-save]')
          result.ui.phases.persisted.clearEffortClick = clearEffortClick
          result.ui.phases.persisted.saveAfterClearEffort = saveAfterClearEffort
          const clearAllSaved = await waitForNamespace(
            (view) => !userHas(view, MODEL_FIELD) && !userHas(view, EFFORT_FIELD),
          )
          result.ui.phases.persisted.clearAllSaved = clearAllSaved.ok
          await sleep(350)
          const afterClearAllPage = await app.pageSnapshot()
          result.ui.phases.persisted.afterClearAllPage = afterClearAllPage
          result.ui.screenshots.push(await app.screenshot('ui-all-cleared'))
          check(
            'ui.clear-all',
            'Clearing the remaining effort in the UI removes both persisted overrides',
            clearAllSaved.ok &&
              !userHas(clearAllSaved.view, MODEL_FIELD) &&
              !userHas(clearAllSaved.view, EFFORT_FIELD),
            {
              saved: clearAllSaved.ok,
              user: clearAllSaved.view?.user ?? null,
              pageStatus: afterClearAllPage.statusValue,
            },
          )
          const ui3 = await createSession('ui3', { provider: 'bench-primary', model: 'main-model' })
          await runTurn({
            id: 'T21_UI_ALL_CLEARED',
            title:
              'After both UI clears the next verification again follows the current session model and effort',
            sessionId: ui3.sessionId,
            tag: 'PROBE_T21_UI_ALL_CLEARED',
            settingsBefore: clearAllSaved.view,
            expectations: {
              mainModel: 'main-model',
              mainEffort: 'medium',
              verifierModel: 'main-model',
              verifierEffort: 'medium',
              verifierMin: 1,
              statusState: 'passed',
            },
          })
          await closeApp()

          await startNewHost()
          const finalSettings = await readNamespace()
          result.persistence.afterUiClearRestart = namespaceSummary({ view: finalSettings, raw: null }, true)
          check(
            'persistence.clear-after-restart',
            'Clears made in the Settings UI remain cleared after another host restart',
            !userHas(finalSettings, MODEL_FIELD) && !userHas(finalSettings, EFFORT_FIELD),
            { user: finalSettings?.user ?? null },
          )
          app = await openUiForHost('final-cleared')
          await app.openSettings()
          const finalOpen = await app.openSection('^FortisLoop$')
          await sleep(400)
          const finalPage = await app.waitForPageReady()
          result.ui.phases.finalCleared = {
            section: { found: finalOpen.found, reason: finalOpen.reason ?? null },
            page: finalPage,
          }
          result.ui.screenshots.push(await app.screenshot('ui-cleared-persisted'))
          const finalFollowModel =
            finalPage.model?.selected?.some((option) =>
              /跟随当前会话|Follow current session/i.test(option.text),
            ) === true
          const finalFollowEffort =
            finalPage.reasoning?.selected?.some((option) =>
              /跟随当前会话|Follow current session/i.test(option.text),
            ) === true
          check(
            'ui.clear-persisted-display',
            'After restarting again, the Settings page displays Follow current session for both cleared controls',
            finalOpen.found && finalFollowModel && finalFollowEffort,
            {
              found: finalOpen.found,
              model: finalPage.model?.selected ?? null,
              reasoning: finalPage.reasoning?.selected ?? null,
            },
          )
          await closeApp()

          if (parsed.values['no-ui'] !== true) {
            try {
              app = await openUiForHost('english', 'en-US')
              await app.openSettings()
              const enNav = await app.settingsNavigation()
              const enOpen = await app.openSection('^FortisLoop$')
              await sleep(400)
              const enPage = await app.waitForPageReady()
              result.ui.phases.english = {
                navigation: enNav,
                section: { found: enOpen.found, reason: enOpen.reason ?? null },
                page: enPage,
              }
              result.ui.screenshots.push(await app.screenshot('ui-english-default'))
              check(
                'ui.english-labels',
                'In an English browser locale the page still opens with English model/effort labels and follow defaults',
                enOpen.found &&
                  enPage.rootText.includes('Acceptance model') &&
                  enPage.rootText.includes('Reasoning effort'),
                { navigation: enNav, rootText: enPage.rootText },
              )
              await closeApp()
            } catch (error) {
              result.ui.phases.english = { error: error instanceof Error ? error.message : String(error) }
              result.limitations.push(
                `Optional English-locale UI check could not run: ${result.ui.phases.english.error}`,
              )
              await closeApp()
            }
          }
        } catch (error) {
          result.ui.error = error instanceof Error ? error.message : String(error)
          result.limitations.push(`Headless Edge UI phase could not complete: ${result.ui.error}`)
          if (app !== undefined) {
            try {
              result.ui.failureScreenshot = await app.screenshot('ui-failure')
              result.ui.screenshots.push(result.ui.failureScreenshot)
            } catch (_screenshotFailure) {
              // The UI session may already be unusable; the error remains recorded.
            }
          }
          await closeApp()
          check(
            'ui.phase-completed',
            'Headless Edge could open the isolated Settings page and complete the UI flow',
            false,
            { error: result.ui.error },
          )
        }
      } else {
        result.limitations.push('Headless Edge phase skipped by --no-ui.')
      }
    }
  } catch (error) {
    result.error = error instanceof Error ? (error.stack ?? error.message) : String(error)
    check(
      'probe.completed',
      'The isolated probe completed its planned checks without an uncaught error',
      false,
      { error: result.error },
    )
  } finally {
    await closeApp()
    await model.close().catch(() => undefined)
    if (host !== undefined) await host.stop().catch(() => undefined)
  }

  const allChecksPass = checks.length > 0 && checks.every((entry) => entry.ok)
  if (result.status === 'failed' && featureSupported) {
    result.status = allChecksPass && result.error === undefined ? 'verified' : 'failed'
  } else if (result.status === 'failed' && !featureSupported && checks.length > 0 && allChecksPass) {
    result.status = 'failed'
  }
  if (result.status !== 'verified' && result.status !== 'baseline-missing-feature') exitCode = 1
  if (!allChecksPass) exitCode = 1

  if (parsed.values.out !== undefined) {
    const outPath = path.resolve(parsed.values.out)
    fs.mkdirSync(path.dirname(outPath), { recursive: true })
    fs.writeFileSync(outPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8')
  }
  console.log(
    JSON.stringify(
      {
        label,
        status: result.status,
        runtime: result.runtime,
        runDirectoryName: path.basename(runDir),
        screenshotsDir,
        settings: result.settings,
        catalog: result.catalog,
        checkCount: checks.length,
        failedChecks: checks.filter((entry) => !entry.ok).map((entry) => entry.id),
        turns: result.turns.map((turn) => ({
          id: turn.id,
          main: turn.mainRequests.map((request) => `${request.model}/${request.reasoning_effort}`),
          verifier: turn.verifierRequests.map((request) => `${request.model}/${request.reasoning_effort}`),
          status: turn.status.state,
          ok: turn.problems.length === 0,
        })),
        ui: {
          available: result.ui.available,
          navigation: result.ui.phases.initial?.navigation ?? result.ui.phases.baseline?.navigation ?? null,
          screenshots: result.ui.screenshots,
          error: result.ui.error,
        },
        persistence: result.persistence,
        limitations: result.limitations,
        error: result.error,
      },
      null,
      2,
    ),
  )
  process.exitCode = exitCode
}

main().catch((error) => {
  console.error(error instanceof Error ? (error.stack ?? error.message) : String(error))
  process.exitCode = 1
})
