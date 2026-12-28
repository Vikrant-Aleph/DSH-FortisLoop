/**
 * Isolated real-Desktop host harness for DSH-FortisLoop benchmarks.
 *
 * It launches the installed `@deepseek-ai/dsh-desktop-host` Node-mode process
 * carried by the Windows Electron app, using a fresh system-temporary DSH_HOME
 * and an isolated desktop profile. It never reads or writes the user's real
 * profile, never installs network dependencies, and never opens a window.
 *
 * The native Desktop shell renders the client bundle; this harness verifies
 * the real host process, profile composition, model request assembly, tool
 * registration, Session events, and the FortisLoop status route. GUI pixels
 * are outside this harness.
 */

import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
export const REPO_ROOT = path.resolve(scriptDir, '..')
export const API_KEY_ENV = 'BENCH_LOCAL_API_KEY'
export const API_KEY_PLACEHOLDER = 'local-bench-no-secret'

function sha256(value) {
  return createHash('sha256').update(value).digest('hex')
}

function requireDirectory(directory, label) {
  if (!fs.existsSync(directory) || !fs.statSync(directory).isDirectory()) {
    throw new Error(`${label} is not a directory: ${directory}`)
  }
}

/** Locate the installed Windows Desktop runtime without any network lookup. */
export function resolveRuntime(env = process.env) {
  if (!env.DSH_NODE_EXECUTABLE || !env.DSH_INSTALL_DIR) {
    throw new Error(
      'Run this script from the DSH session (DSH_NODE_EXECUTABLE and DSH_INSTALL_DIR are required).',
    )
  }
  const executable = env.DSH_NODE_EXECUTABLE
  const installDir = env.DSH_INSTALL_DIR
  if (!fs.existsSync(executable)) throw new Error(`DSH_NODE_EXECUTABLE does not exist: ${executable}`)
  const runtimeDir = path.resolve(installDir, '..', '..', '..')
  const primaryRuntime = path.resolve(runtimeDir, '..', '..', 'runtime', 'primary-runtime')
  const desktopHostEntry = path.join(
    runtimeDir,
    'node_modules',
    '@deepseek-ai',
    'dsh-desktop-host',
    'lib',
    'index.js',
  )
  const pnpmMjs = path.join(primaryRuntime, 'dependencies', 'pnpm', 'bin', 'pnpm.mjs')
  const nodeBin = path.join(primaryRuntime, '..', 'bin')
  // Entry points inside app.asar are not visible to the ordinary Node fs
  // check; the Electron-as-Node host below resolves them ASAR-aware.
  return {
    executable,
    installDir,
    runtimeDir,
    primaryRuntime,
    desktopHostEntry,
    pnpmMjs,
    nodeBin,
  }
}

/**
 * Read a packaged JSON file through the Electron runtime's ASAR-aware
 * filesystem. The ordinary Node executable cannot traverse `app.asar`.
 */
export function readPackagedJson(runtime, packagedPath) {
  const code = [
    "const fs=require('node:fs');",
    `const value=JSON.parse(fs.readFileSync(${JSON.stringify(packagedPath)},'utf8'));`,
    'console.log(JSON.stringify(value));',
  ].join('')
  const result = spawnSync(runtime.executable, ['-e', code], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    encoding: 'utf8',
    windowsHide: true,
    timeout: 20_000,
  })
  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(`Packaged JSON read failed (${String(result.status)}): ${result.stderr.slice(0, 800)}`)
  }
  try {
    return JSON.parse(result.stdout.trim())
  } catch {
    throw new Error(`Packaged JSON read returned an unexpected value: ${result.stdout.slice(0, 500)}`)
  }
}

export function readRuntimeVersion(runtime) {
  const manifest = readPackagedJson(runtime, path.join(runtime.installDir, 'package.json'))
  const desktop = readPackagedJson(runtime, path.resolve(runtime.runtimeDir, '..', 'package.json'))
  return {
    dsh: manifest.version,
    desktop: desktop.version,
    desktopName: desktop.name,
  }
}

export function createRunDirectory(label) {
  const safeLabel = String(label).replace(/[^A-Za-z0-9._-]/g, '-')
  const runDir = fs.mkdtempSync(path.join(os.tmpdir(), `dsh-fortisloop-bench-${safeLabel}-`))
  fs.mkdirSync(path.join(runDir, 'workspaces'), { recursive: true })
  return runDir
}

function copyIfPresent(sourceRoot, staging, relative) {
  const from = path.join(sourceRoot, relative)
  if (!fs.existsSync(from)) return false
  const to = path.join(staging, relative)
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.cpSync(from, to, { recursive: true })
  return true
}

function digestTree(root, relative = 'src') {
  const base = path.join(root, relative)
  if (!fs.existsSync(base)) return null
  const hash = createHash('sha256')
  const files = []
  const visit = (directory) => {
    for (const entry of fs
      .readdirSync(directory, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(directory, entry.name)
      if (entry.isDirectory()) visit(full)
      else if (entry.isFile()) {
        const rel = path.relative(root, full).replaceAll('\\', '/')
        const bytes = fs.readFileSync(full)
        files.push({ path: rel, bytes: bytes.length, sha256: sha256(bytes) })
        hash.update(rel)
        hash.update('\0')
        hash.update(bytes)
        hash.update('\0')
      }
    }
  }
  visit(base)
  return { sha256: hash.digest('hex'), files }
}

/**
 * Copy one frozen source tree into a fresh temporary plugin package, build it
 * with the repository's offline TypeScript compiler, and return its identity.
 */
export function preparePluginPackage({ sourceRoot, repoRoot = REPO_ROOT, stagingRoot }) {
  requireDirectory(sourceRoot, 'plugin source')
  const staging = fs.mkdtempSync(path.join(stagingRoot, 'plugin-package-'))
  const assetFallbacks = []
  for (const name of [
    'src',
    'package.json',
    'tsconfig.json',
    'tsconfig.build.json',
    'cordis.patch.yml',
    'client',
    'locale',
    'docs',
    'icon.webp',
    'icon.svg',
    'LICENSE',
  ]) {
    copyIfPresent(sourceRoot, staging, name)
  }
  // The frozen baseline identity covers src/ and the root build configuration;
  // its UI bundle was deliberately not part of that snapshot. The real
  // Desktop host requires the client artifact to compose, so non-src runtime
  // assets missing from the snapshot come from the untouched repository
  // package. They do not affect host-side request assembly or verdict logic
  // and are recorded as fallback evidence.
  if (!fs.existsSync(path.join(staging, 'client', 'client.js'))) {
    for (const name of ['client', 'locale', 'docs', 'icon.webp', 'icon.svg', 'LICENSE']) {
      if (copyIfPresent(repoRoot, staging, name)) assetFallbacks.push(name)
    }
  }
  const packageJson = JSON.parse(fs.readFileSync(path.join(staging, 'package.json'), 'utf8'))
  const before = digestTree(sourceRoot)
  if (before === null) throw new Error(`plugin source has no src/ directory: ${sourceRoot}`)
  const stagingBefore = digestTree(staging)
  if (stagingBefore === null || stagingBefore.sha256 !== before.sha256) {
    throw new Error('the copied source differs from the frozen source tree')
  }

  const repoNodeModules = path.join(repoRoot, 'node_modules')
  if (!fs.existsSync(path.join(repoNodeModules, 'typescript', 'bin', 'tsc'))) {
    throw new Error(`TypeScript compiler not installed at ${repoNodeModules}`)
  }
  fs.symlinkSync(repoNodeModules, path.join(staging, 'node_modules'), 'junction')
  const build = spawnSync(
    process.execPath,
    [path.join(repoNodeModules, 'typescript', 'bin', 'tsc'), '-p', path.join(staging, 'tsconfig.build.json')],
    {
      cwd: staging,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 120_000,
    },
  )
  if (build.error) throw build.error
  if (build.status !== 0) {
    throw new Error(`frozen baseline/candidate build failed:\n${build.stdout}\n${build.stderr}`)
  }
  const dist = digestTree(staging, 'dist')
  if (dist === null || !fs.existsSync(path.join(staging, 'dist', 'index.js'))) {
    throw new Error('the build produced no dist/index.js')
  }
  const unsupported = ['fortisloop_action_review', 'verify_task'].filter((name) =>
    fs.readFileSync(path.join(staging, 'dist', 'index.js'), 'utf8').includes(name),
  )
  return {
    dir: staging,
    version: packageJson.version,
    name: packageJson.name,
    engines: packageJson.engines,
    sourceTreeSha256: before.sha256,
    distTreeSha256: dist.sha256,
    distFiles: dist.files,
    sourceFiles: before.files,
    hasVerifyTask: unsupported.includes('verify_task'),
    hasActionReviewTool: unsupported.includes('fortisloop_action_review'),
    detectedToolNames: unsupported,
    assetFallbacks,
    builtAt: new Date().toISOString(),
  }
}

export class RpcError extends Error {
  constructor(endpoint, error) {
    super(
      `DSH RPC ${endpoint} failed: ${error?.code ?? 'unknown'} ${error?.message ?? JSON.stringify(error)}`,
    )
    this.name = 'RpcError'
    this.endpoint = endpoint
    this.code = error?.code
    this.details = error?.details
  }
}

/**
 * One isolated Desktop host process backed by a local model stub.
 *
 * The native host accepts the same private IPC authentication handshake that
 * the Electron shell performs. The harness only speaks its public `/api` RPC
 * once ready; it does not patch or replace installed packages.
 */
export class DesktopHost {
  constructor({ runtime, runDir, plugin, modelBaseURL, label }) {
    this.runtime = runtime
    this.runDir = runDir
    this.plugin = plugin
    this.modelBaseURL = modelBaseURL
    this.label = label
    this.homeDir = path.join(runDir, 'home')
    this.profileDir = path.join(this.homeDir, 'profiles', 'desktop')
    this.patchPath = path.join(this.profileDir, 'cordis.patch.yml')
    this.child = undefined
    this.baseURL = undefined
    this.secret = randomBytes(32).toString('base64url')
    this.stderr = []
    this.stderrBytes = 0
    this.exited = false
    this.startedAt = undefined
    this.readyAt = undefined
    this.readyInjections = undefined
    this.patchWriteAt = undefined
    this.patchEnabled = true
  }

  renderPatch(enabled) {
    // The provider is a real installed DSH model provider configured against
    // the loopback stub. All persisted Session data remains under this
    // temporary DSH_HOME.
    return [
      '- id: llm-pi-ai',
      '  config:',
      '    providers:',
      '      bench-local:',
      '        displayName: Bench Local',
      `        apiKeyEnv: ${API_KEY_ENV}`,
      '        api: openai-completions',
      `        baseURL: ${JSON.stringify(this.modelBaseURL)}`,
      '        models:',
      '          - id: bench-model',
      '            input: [text]',
      '            contextWindow: 131072',
      '            maxTokens: 8192',
      '- id: agent-default-model',
      '  config:',
      '    provider: bench-local',
      '    model: bench-model',
      '- id: auxiliary-model',
      '  config:',
      '    model:',
      '      provider: bench-local',
      '      model: bench-model',
      '- id: session-title-llm',
      '  disabled: true',
      '- id: fortisloop',
      '  config:',
      `    enabled: ${enabled ? 'true' : 'false'}`,
      '',
    ].join('\n')
  }

  initializeProfile() {
    fs.mkdirSync(path.join(this.profileDir, 'node_modules'), { recursive: true })
    const link = path.join(this.profileDir, 'node_modules', this.plugin.name)
    if (!fs.existsSync(link)) fs.symlinkSync(this.plugin.dir, link, 'junction')
    const manifest = {
      name: 'dsh-profile-desktop',
      private: true,
      dependencies: {
        [this.plugin.name]: `file:${this.plugin.dir.replaceAll('\\', '/')}`,
      },
      dsh: {
        profile: {
          bundles: [
            '@deepseek-ai/dsh-base',
            '@deepseek-ai/dsh-web-app',
            this.plugin.name,
            '@deepseek-ai/dsh-desktop-host',
          ],
        },
      },
    }
    fs.writeFileSync(
      path.join(this.profileDir, 'package.json'),
      `${JSON.stringify(manifest, null, 2)}\n`,
      'utf8',
    )
    fs.writeFileSync(
      path.join(this.profileDir, 'pnpm-workspace.yaml'),
      'packages:\n  - .\n\nnodeLinker: hoisted\nautoInstallPeers: false\n',
      'utf8',
    )
    // Only the profile patch and the temporary plugin link compose this run.
    // No package installation is performed and therefore no registry is used.
    this.writeEnabled(true)
  }

  async start() {
    this.initializeProfile()
    const childEnv = {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      DSH_HOME: this.homeDir,
      DSH_PROFILE: 'desktop',
      DSH_PROFILE_DIR: this.profileDir,
      DSH_NODE_EXECUTABLE: this.runtime.executable,
      DSH_SESSION_ID: '',
      DSH_WEB_URL: '',
      DSH_SHELL: '',
      [API_KEY_ENV]: API_KEY_PLACEHOLDER,
    }
    const args = [
      '--expose-internals',
      this.runtime.desktopHostEntry,
      this.runtime.runtimeDir,
      this.profileDir,
      this.runtime.primaryRuntime,
      this.runtime.pnpmMjs,
      this.runtime.nodeBin,
    ]
    this.startedAt = Date.now()
    this.child = spawn(this.runtime.executable, args, {
      cwd: this.profileDir,
      env: childEnv,
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      windowsHide: true,
    })
    this.child.stderr.on('data', (chunk) => {
      const text = String(chunk)
      this.stderr.push(text)
      this.stderrBytes += Buffer.byteLength(text)
      while (this.stderrBytes > 128 * 1024 && this.stderr.length > 1) {
        const removed = this.stderr.shift()
        this.stderrBytes -= Buffer.byteLength(removed)
      }
    })
    this.child.once('exit', (code, signal) => {
      this.exited = true
      this.exitCode = code
      this.exitSignal = signal
    })
    // Closing the private IPC channel can race an asynchronous send. Keep a
    // listener so EPIPE is reported in diagnostics instead of crashing the
    // benchmark while it is winding down.
    this.child.on('error', (error) => {
      this.childError = error instanceof Error ? error.message : String(error)
    })
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(
          new Error(`Desktop host did not become ready within 30s.\n${this.stderr.join('').slice(-5000)}`),
        )
      }, 30_000)
      let fatalDiagnostic
      this.child.on('message', (message) => {
        if (message === null || typeof message !== 'object') return
        if (message.type === 'starting') {
          this.child.send({ type: 'desktop-auth', secret: this.secret })
          return
        }
        if (message.type === 'ready') {
          this.baseURL = message.url
          this.readyInjections = Array.isArray(message.injections)
            ? message.injections.map((entry) => ({
                kind: entry.kind,
                name: entry.name,
                placement: entry.placement,
              }))
            : []
          this.readyAt = Date.now()
          clearTimeout(timer)
          resolve()
          return
        }
        if (message.type === 'fatal') {
          fatalDiagnostic = message.diagnostic ?? message.message
          clearTimeout(timer)
          reject(new Error(`Desktop host fatal startup failure: ${String(fatalDiagnostic).slice(0, 5000)}`))
        }
      })
      this.child.once('exit', (code) => {
        clearTimeout(timer)
        reject(
          new Error(
            `Desktop host exited before ready (code ${String(code)}).\n${this.stderr.join('').slice(-5000)}`,
          ),
        )
      })
    })
  }

  writeEnabled(enabled) {
    fs.writeFileSync(this.patchPath, this.renderPatch(enabled), 'utf8')
    this.patchWriteAt = Date.now()
    this.patchEnabled = enabled
  }

  async rpc(endpoint, args = {}, options = {}) {
    if (typeof this.baseURL !== 'string') throw new Error('Desktop host is not ready')
    const timeoutMs = options.timeoutMs ?? 20_000
    const body = {
      type: 'client-request',
      rpcId: randomUUID(),
      method: endpoint,
      payload: { args },
    }
    const response = await fetch(new URL(`/api/${endpoint}`, this.baseURL), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: `dsh-desktop-session=${this.secret}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    })
    const text = await response.text()
    if (!response.ok) {
      throw new Error(
        `Desktop RPC transport failure for ${endpoint}: HTTP ${response.status} ${text.slice(0, 500)}`,
      )
    }
    let envelope
    try {
      envelope = JSON.parse(text)
    } catch {
      throw new Error(`Desktop RPC ${endpoint} returned non-JSON: ${text.slice(0, 500)}`)
    }
    if (envelope?.type !== 'server-response' || typeof envelope.rpcId !== 'string') {
      throw new Error(`Desktop RPC ${endpoint} returned an invalid envelope`)
    }
    if (envelope.result?.ok !== true) throw new RpcError(endpoint, envelope.result?.error)
    return envelope.result.value
  }

  async fetch(pathname) {
    const response = await fetch(new URL(pathname, this.baseURL), {
      headers: { cookie: `dsh-desktop-session=${this.secret}` },
      signal: AbortSignal.timeout(10_000),
    })
    const text = await response.text()
    let json
    try {
      json = JSON.parse(text)
    } catch {
      json = undefined
    }
    return { status: response.status, contentType: response.headers.get('content-type'), text, json }
  }

  async createSession({ cwd, agentPreset, permissionPreset = 'danger-full-access' }) {
    const created = await this.rpc('session/create', {
      request: { cwd, agentPreset },
    })
    const sessionId = created.sessionId
    if (typeof sessionId !== 'string') throw new Error('session/create returned no sessionId')
    await this.rpc('session/selectModel', {
      request: { sessionId, provider: 'bench-local', model: 'bench-model' },
    })
    if (permissionPreset !== null) {
      await this.rpc('permissionPresets/set', {
        request: { sessionId, preset: permissionPreset },
      })
    }
    return sessionId
  }

  async prompt(sessionId, text) {
    return this.rpc('session/prompt', {
      request: {
        requestId: randomUUID(),
        sessionId,
        mode: 'queue',
        content: [{ type: 'text', text }],
      },
    })
  }

  async events(sessionId) {
    return this.rpc('session/events', {
      request: { address: { kind: 'session', sessionId } },
    })
  }

  async childEvents(parentSessionId, childSessionId, mode = 'continuable') {
    return this.rpc('session/events', {
      request: {
        address: {
          kind: 'subagent',
          parentSessionId,
          childSessionId,
          mode,
        },
      },
    })
  }

  async state(sessionId) {
    return this.rpc('session/state', { request: { sessionId } })
  }

  async status(sessionId, turn) {
    const query = new URLSearchParams({ sessionId })
    if (Number.isSafeInteger(turn)) query.set('turn', String(turn))
    return this.fetch(`/api/fortisloop.status?${query.toString()}`)
  }

  async plugins() {
    return this.rpc('pluginManager/listPlugins')
  }

  async stop() {
    const child = this.child
    if (child === undefined) return
    if (!this.exited && child.connected) {
      try {
        child.send({ type: 'shutdown' }, () => undefined)
      } catch {
        // The child may have closed its IPC channel between the checks.
      }
    }
    const exited = new Promise((resolve) => {
      if (this.exited) resolve()
      else child.once('exit', resolve)
    })
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5_000))])
    if (!this.exited) {
      child.kill()
      await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 2_000))])
    }
    fs.writeFileSync(path.join(this.runDir, 'host-stderr.txt'), this.stderr.join(''), 'utf8')
  }
}

/** Wait until recent Session activity has settled and the expected wire work arrived. */
export async function waitForTurn({ host, model, sessionId, scenario, expected = {}, timeoutMs = 45_000 }) {
  const wanted = { main: expected.main ?? 1, verifier: expected.verifier ?? 0 }
  const started = Date.now()
  let lastSignature = ''
  let stableSince = Date.now()
  let state
  let events
  while (Date.now() - started < timeoutMs) {
    state = await host.state(sessionId)
    events = await host.events(sessionId)
    const counts = {
      main: model.count(scenario, 'main'),
      verifier: model.count(scenario, 'verifier'),
    }
    const records = events?.records ?? []
    const hasStart = records.some((entry) => entry.event.type === 'turn/start')
    const hasEnd = records.some((entry) => entry.event.type === 'turn/end')
    const signature = `${state?.cursor ?? -1}:${counts.main}:${counts.verifier}:${state?.running}`
    if (signature !== lastSignature) {
      stableSince = Date.now()
      lastSignature = signature
    }
    if (
      state?.running === false &&
      hasStart &&
      hasEnd &&
      counts.main >= wanted.main &&
      counts.verifier >= wanted.verifier &&
      Date.now() - stableSince >= 150
    ) {
      return { state, events, counts, elapsedMs: Date.now() - started, settled: true }
    }
    await new Promise((resolve) => setTimeout(resolve, 60))
  }
  return {
    state,
    events,
    counts: {
      main: model.count(scenario, 'main'),
      verifier: model.count(scenario, 'verifier'),
    },
    elapsedMs: Date.now() - started,
    settled: false,
  }
}

export { sha256 }
