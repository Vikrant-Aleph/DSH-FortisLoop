import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

import { CURRENT_TAG, REPO_ROOT } from './helpers.js'

interface Step {
  name?: string
  uses?: string
  run?: string
  with?: Record<string, unknown>
  env?: Record<string, string>
}

interface Job {
  name?: string
  'runs-on'?: string
  permissions?: Record<string, string>
  steps?: Step[]
}

interface Workflow {
  name?: string
  on?: Record<string, unknown>
  permissions?: Record<string, string>
  concurrency?: Record<string, unknown> | string
  env?: Record<string, string>
  jobs?: Record<string, Job>
}

interface LoadedWorkflow {
  text: string
  workflow: Workflow
  steps: Step[]
  runs: string[]
  jobs: Record<string, Job>
}

async function loadWorkflow(fileName: string): Promise<LoadedWorkflow> {
  const text = await readFile(path.join(REPO_ROOT, '.github', 'workflows', fileName), 'utf8')
  // `parse` throws for syntax errors, so every assertion below runs only on valid YAML.
  const workflow = parse(text) as Workflow
  const jobs = workflow.jobs ?? {}
  const steps = Object.values(jobs).flatMap((job) => job.steps ?? [])
  const runs = steps.flatMap((step) => (typeof step.run === 'string' ? [step.run] : []))
  return { text, workflow, steps, runs, jobs }
}

function runIndex(runs: string[], command: string): number {
  return runs.indexOf(command)
}

function expectStepAt(runs: string[], command: string): number {
  const index = runIndex(runs, command)
  expect(index, `missing required step: ${command}`).toBeGreaterThanOrEqual(0)
  return index
}

function envOf(step: Step | undefined): Record<string, string> {
  return step?.env ?? {}
}

function stepByRun(runs: string[], steps: Step[], command: string): Step {
  expectStepAt(runs, command)
  return steps.find((step) => step.run === command) as Step
}

const REQUIRED_CHECKS = [
  'pnpm format:check',
  'pnpm lint',
  'pnpm typecheck',
  'pnpm build',
  'pnpm test:coverage',
  'pnpm test:docs',
  'pnpm test:host',
  'pnpm pack:check',
  'pnpm docs:render',
] as const

const BUILTIN_TOKEN = ['$', '{{ github.token }}'].join('')
const TAG_EXPRESSION = ['$', '{{ github.ref_name }}'].join('')

function expectChecksAfterBuild(runs: string[]): void {
  for (const check of REQUIRED_CHECKS) expectStepAt(runs, check)
  const build = expectStepAt(runs, 'pnpm build')
  for (const check of [
    'pnpm test:coverage',
    'pnpm test:docs',
    'pnpm test:host',
    'pnpm pack:check',
    'pnpm docs:render',
  ]) {
    expect(expectStepAt(runs, check), `${check} must run after pnpm build`).toBeGreaterThan(build)
  }
  expect(expectStepAt(runs, 'pnpm typecheck')).toBeLessThan(build)
  expect(expectStepAt(runs, 'pnpm format:check')).toBeLessThan(build)
}

describe('workflow YAML syntax', () => {
  it.each(['ci.yml', 'release.yml'])(
    '%s parses as valid YAML with the expected top-level keys',
    async (fileName) => {
      const loaded = await loadWorkflow(fileName)
      expect(loaded.workflow.name).toBeTruthy()
      expect(loaded.workflow.on).toBeTypeOf('object')
      expect(loaded.workflow.jobs).toBeTypeOf('object')
      expect(Object.keys(loaded.workflow.jobs ?? {}).length).toBeGreaterThan(0)
      expect(loaded.workflow.permissions).toEqual({ contents: 'read' })
      expect(loaded.workflow.concurrency).toBeDefined()
      expect(loaded.runs.length).toBeGreaterThan(0)
    },
  )
})

describe('CI workflow (ci.yml)', () => {
  it('runs on pull_request and pushes to main only, ignoring v* tags', async () => {
    const { workflow } = await loadWorkflow('ci.yml')
    const on = workflow.on ?? {}
    expect(Object.keys(on).sort()).toEqual(['pull_request', 'push'])
    expect('pull_request_target' in on).toBe(false)
    expect('workflow_dispatch' in on).toBe(false)
    expect('workflow_run' in on).toBe(false)
    expect('schedule' in on).toBe(false)
    const push = on['push'] as Record<string, unknown>
    expect(Object.keys(push).sort()).toEqual(['branches', 'tags-ignore'])
    expect(push['branches']).toEqual(['main'])
    expect(push['tags-ignore']).toEqual(['v*'])
    expect('tags' in push).toBe(false)
    expect('pull_request' in on).toBe(true)
  })

  it('has read-only permissions and cancels stale runs per ref', async () => {
    const { workflow, jobs } = await loadWorkflow('ci.yml')
    expect(workflow.permissions).toEqual({ contents: 'read' })
    for (const job of Object.values(jobs)) {
      if (job.permissions !== undefined) {
        expect(job.permissions['contents']).toBe('read')
        expect(JSON.stringify(job.permissions)).not.toContain('write')
      }
    }
    const concurrency = workflow.concurrency as Record<string, unknown>
    expect(String(concurrency['group'])).toContain('github.ref')
    expect('cancel-in-progress' in concurrency).toBe(true)
    expect(JSON.stringify(jobs)).not.toContain('"write"')
  })

  it('pins Node 24.22.3 and pnpm 11.28.5 with pnpm cache and a frozen lockfile', async () => {
    const { steps, runs } = await loadWorkflow('ci.yml')
    const pnpmSetup = steps.find((step) => step.uses === 'pnpm/action-setup@v4')
    expect(pnpmSetup).toBeDefined()
    expect(String(pnpmSetup?.with?.['version'])).toBe('11.28.5')
    const nodeSetup = steps.find((step) => step.uses === 'actions/setup-node@v4')
    expect(nodeSetup).toBeDefined()
    expect(String(nodeSetup?.with?.['node-version'])).toBe('24.22.3')
    expect(nodeSetup?.with?.['cache']).toBe('pnpm')
    expect(nodeSetup?.with?.['cache-dependency-path']).toBe('pnpm-lock.yaml')
    expect(steps.some((step) => step.uses === 'actions/checkout@v4')).toBe(true)

    const install = expectStepAt(runs, 'pnpm install --frozen-lockfile')
    const pnpmIndex = steps.findIndex((step) => step.uses === 'pnpm/action-setup@v4')
    const nodeIndex = steps.findIndex((step) => step.uses === 'actions/setup-node@v4')
    expect(pnpmIndex).toBeLessThan(nodeIndex)
    expect(nodeIndex).toBeLessThan(steps.findIndex((step) => step.run === 'pnpm install --frozen-lockfile'))
    expect(install).toBeGreaterThanOrEqual(0)
    expect(runs.some((run) => /pnpm (install|i)\b/.test(run) && !run.includes('--frozen-lockfile'))).toBe(
      false,
    )
    expect(String(nodeSetup?.with?.['node-version'])).not.toContain('latest')
    expect(String(pnpmSetup?.with?.['version'])).not.toContain('latest')
  })

  it('runs formatting, lint, typecheck, build, coverage, docs, host, pack, render, and offline release checks in order', async () => {
    const { runs } = await loadWorkflow('ci.yml')
    expectChecksAfterBuild(runs)
    const build = expectStepAt(runs, 'pnpm build')
    expect(expectStepAt(runs, 'pnpm test:coverage')).toBeGreaterThan(build)
    expect(expectStepAt(runs, 'pnpm test:docs')).toBeGreaterThan(build)
    expect(expectStepAt(runs, 'pnpm test:host')).toBeGreaterThan(build)
    expect(expectStepAt(runs, 'pnpm pack:check')).toBeGreaterThan(build)
    expect(expectStepAt(runs, 'pnpm lint')).toBeGreaterThan(expectStepAt(runs, 'pnpm format:check'))

    const verify = expectStepAt(runs, 'pnpm release:verify')
    const preview = expectStepAt(runs, 'pnpm release:preview --out-dir dist/release-preview')
    expect(verify).toBeGreaterThan(expectStepAt(runs, 'pnpm docs:render'))
    expect(preview).toBeGreaterThan(verify)
    expect(runs.some((run) => run.includes(`release:preview ${CURRENT_TAG} --out-dir`))).toBe(false)
  })

  it('skips the browser download, has no publish path, and uploads the preview notes artifact', async () => {
    const { workflow, steps, runs, text } = await loadWorkflow('ci.yml')
    expect(workflow.env?.['PUPPETEER_SKIP_DOWNLOAD']).toBe('true')
    expect(
      runs.some((run) =>
        /release:publish|release\.mjs\s+publish|gh\s+release|npm publish|pnpm publish/.test(run),
      ),
    ).toBe(false)
    expect(text).not.toContain('secrets.')
    expect(text).not.toContain('contents: write')
    expect(text).not.toContain('GH_TOKEN')
    expect(text).not.toContain('GITHUB_TOKEN')

    const artifactStep = steps.find((step) => step.uses === 'actions/upload-artifact@v4')
    expect(artifactStep).toBeDefined()
    expect(artifactStep?.with?.['name']).toBeTruthy()
    const artifactPath = String(artifactStep?.with?.['path'])
    expect(artifactPath).toContain('dist/release-preview/release-notes.md')
    expect(artifactPath).toContain('dist/release-preview/release-plan.json')
    expect(artifactStep?.with?.['if-no-files-found']).toBe('error')
  })

  it('uses only official setup/checkout/artifact actions and no mutable local scripts for notes', async () => {
    const { steps, runs } = await loadWorkflow('ci.yml')
    const allowed = [
      'actions/checkout@v4',
      'actions/setup-node@v4',
      'actions/upload-artifact@v4',
      'pnpm/action-setup@v4',
    ]
    for (const step of steps) {
      if (step.uses !== undefined) expect(allowed, `unexpected action ${step.uses}`).toContain(step.uses)
      if (step.run !== undefined) {
        expect(step.run).not.toMatch(/\$\(|`/)
        expect(step.run).not.toContain('CHANGELOG')
      }
    }
    expect(runs.filter((run) => run.startsWith('pnpm preview'))).toHaveLength(0)
  })
})

describe('Release workflow (release.yml)', () => {
  it('is triggered only by pushed v* tags, never by branches or manual dispatch', async () => {
    const { workflow, text } = await loadWorkflow('release.yml')
    const on = workflow.on ?? {}
    expect(Object.keys(on)).toEqual(['push'])
    const push = on['push'] as Record<string, unknown>
    expect(Object.keys(push)).toEqual(['tags'])
    expect(push['tags']).toEqual(['v*'])
    expect('branches' in push).toBe(false)
    expect('branches-ignore' in push).toBe(false)
    expect('paths' in push).toBe(false)
    expect('tags-ignore' in push).toBe(false)
    expect('workflow_dispatch' in on).toBe(false)
    expect('pull_request' in on).toBe(false)
    expect('schedule' in on).toBe(false)
    expect('workflow_run' in on).toBe(false)
    expect(text).not.toContain('workflow_dispatch')
    expect(text).not.toContain('pull_request')
  })

  it('keeps top-level permissions read-only and grants contents write only to the single publish job', async () => {
    const { workflow, jobs } = await loadWorkflow('release.yml')
    expect(workflow.permissions).toEqual({ contents: 'read' })
    expect(Object.keys(jobs)).toEqual(['publish'])
    const publish = jobs['publish']
    expect(publish?.permissions).toEqual({ contents: 'write' })
    expect(publish?.['runs-on']).toBe('ubuntu-latest')
    for (const [name, job] of Object.entries(jobs)) {
      if (name !== 'publish') expect(job.permissions?.['contents']).toBe('read')
      expect(JSON.stringify(job)).not.toContain('secrets.')
    }
  })

  it('serializes on tags without cancelling in-progress runs', async () => {
    const { workflow } = await loadWorkflow('release.yml')
    const concurrency = workflow.concurrency as Record<string, unknown>
    expect(concurrency['group']).toBe(`release-${TAG_EXPRESSION}`)
    expect(concurrency['cancel-in-progress']).toBe(false)
    expect(String(concurrency['group'])).toContain('github.ref_name')
  })

  it('checks out the tagged commit with full history/tags and the same pinned toolchain and lockfile', async () => {
    const { steps, runs } = await loadWorkflow('release.yml')
    const checkout = steps.find((step) => step.uses === 'actions/checkout@v4')
    expect(checkout).toBeDefined()
    expect(String(checkout?.with?.['ref'])).toContain('github.ref')
    expect(checkout?.with?.['fetch-depth']).toBe(0)
    expect(checkout?.with?.['fetch-tags']).toBe(true)

    const pnpmSetup = steps.find((step) => step.uses === 'pnpm/action-setup@v4')
    expect(String(pnpmSetup?.with?.['version'])).toBe('11.28.5')
    const nodeSetup = steps.find((step) => step.uses === 'actions/setup-node@v4')
    expect(String(nodeSetup?.with?.['node-version'])).toBe('24.22.3')
    expect(nodeSetup?.with?.['cache']).toBe('pnpm')
    expect(nodeSetup?.with?.['cache-dependency-path']).toBe('pnpm-lock.yaml')

    expectStepAt(runs, 'pnpm install --frozen-lockfile')
    expect(runs.some((run) => /pnpm (install|i)\b/.test(run) && !run.includes('--frozen-lockfile'))).toBe(
      false,
    )
    expect(steps.findIndex((step) => step.uses === 'actions/checkout@v4')).toBe(0)
  })

  it('re-runs every check before publishing, in build-then-test order', async () => {
    const { runs } = await loadWorkflow('release.yml')
    expectChecksAfterBuild(runs)
    const publish = expectStepAt(
      runs,
      'pnpm release:publish --tag "$TAG" --notes-file dist/release/release-notes.md --release-dir dist/release',
    )
    for (const check of REQUIRED_CHECKS) {
      expect(expectStepAt(runs, check), `${check} must run before publishing`).toBeLessThan(publish)
    }
    expect(expectStepAt(runs, 'pnpm release:preview "$TAG" --out-dir dist/release')).toBeLessThan(publish)
    expect(expectStepAt(runs, 'gh --version')).toBeLessThan(publish)
    expect(expectStepAt(runs, 'git fetch --force --tags origin')).toBeLessThan(publish)
  })

  it('packs the tarball into dist/release, writes notes and checksum from the tagged version, then publishes', async () => {
    const { steps, runs } = await loadWorkflow('release.yml')
    const pack = expectStepAt(runs, 'pnpm pack --pack-destination dist/release')
    const previewCommand = 'pnpm release:preview "$TAG" --out-dir dist/release'
    const preview = expectStepAt(runs, previewCommand)
    const checksumCommand = 'node scripts/release.mjs checksum --tag "$TAG" --release-dir dist/release'
    const checksum = expectStepAt(runs, checksumCommand)
    const publish = expectStepAt(
      runs,
      'pnpm release:publish --tag "$TAG" --notes-file dist/release/release-notes.md --release-dir dist/release',
    )
    expect(pack).toBeLessThan(preview)
    expect(preview).toBeLessThan(checksum)
    expect(checksum).toBeLessThan(publish)

    // The tarball must be packed before preview writes extra files into dist/release (a `files: dist` package would otherwise pack them).
    expect(pack).toBeLessThan(checksum)

    const previewStep = stepByRun(runs, steps, previewCommand)
    expect(envOf(previewStep)['TAG']).toBe(TAG_EXPRESSION)
    const checksumStep = stepByRun(runs, steps, checksumCommand)
    expect(envOf(checksumStep)['TAG']).toBe(TAG_EXPRESSION)
    for (const run of runs) {
      expect(run).not.toMatch(/\$\(|`/)
      expect(run).not.toContain('CHANGELOG')
    }
  })

  it('publishes through the shared script with the built-in token, tag env, and notes file', async () => {
    const { steps, runs, text } = await loadWorkflow('release.yml')
    const publishCommand =
      'pnpm release:publish --tag "$TAG" --notes-file dist/release/release-notes.md --release-dir dist/release'
    const publishStep = stepByRun(runs, steps, publishCommand)
    const env = envOf(publishStep)
    expect(env['TAG']).toBe(TAG_EXPRESSION)
    expect(env['GH_TOKEN']).toBe(BUILTIN_TOKEN)
    expect(env['GITHUB_TOKEN']).toBeUndefined()
    expect(Object.keys(env).sort()).toEqual(['GH_TOKEN', 'TAG'])
    expect(text).not.toContain('secrets.')
    expect(text).not.toMatch(/PERSONAL_ACCESS_TOKEN|NPM_TOKEN|RELEASE_TOKEN/)
    expect(text).not.toContain('actions/create-release')
    expect(text).not.toContain('softprops/action-gh-release')
    expect(text.toLowerCase()).not.toContain('npm publish')
    expect(text.toLowerCase()).not.toContain('pnpm publish')
  })

  it('delegates gh to the shared script, never interpolates notes into shell, and never edits or deletes releases', async () => {
    const { text, runs, steps } = await loadWorkflow('release.yml')
    // The workflow itself never runs a raw `gh release create/edit/delete`; publish.mjs builds the argument array.
    expect(text).not.toMatch(/gh\s+release\s+(create|edit|delete|upload)/)
    expect(text).not.toContain('--notes-file "$(cat')
    for (const run of runs) expect(run).not.toContain('CHANGELOG')
    expect(text).not.toContain('--notes-file <(cat')

    const publishStep = steps.find((step) => step.run?.startsWith('pnpm release:publish'))
    expect(publishStep?.run).toContain('--notes-file dist/release/release-notes.md')
    expect(publishStep?.run).toContain('--tag "$TAG"')

    const lib = await readFile(path.join(REPO_ROOT, 'scripts', 'release-lib.mjs'), 'utf8')
    // Runtime argument arrays are asserted in publish.test.ts; here we only pin the literal guard flags.
    expect(lib).toContain("'--verify-tag'")
    expect(lib).toContain("'--notes-file'")
    expect(lib).toContain("'--prerelease'")
    expect(lib).toContain("'gh'")
    expect(lib).toContain('shell: false')
  })

  it('uses only the official pinned actions and never uploads artifacts from the release job', async () => {
    const { steps } = await loadWorkflow('release.yml')
    const allowed = ['actions/checkout@v4', 'actions/setup-node@v4', 'pnpm/action-setup@v4']
    for (const step of steps) {
      if (step.uses !== undefined) expect(allowed, `unexpected action ${step.uses}`).toContain(step.uses)
    }
    expect(steps.some((step) => step.uses === 'actions/upload-artifact@v4')).toBe(false)
  })
})
