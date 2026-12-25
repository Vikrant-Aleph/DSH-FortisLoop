import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { readFile, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import {
  RELEASE_VIEW_FIELDS,
  assertTagMatchesHead,
  buildReleasePlan,
  publishRelease,
} from '../../scripts/release-lib.mjs'
import { changelogPair, makeTempDir, removeDir, writeProject, writeReleaseAssets } from './helpers.js'

interface CommandCall {
  command: string
  args: string[]
  options: { cwd?: string; env?: NodeJS.ProcessEnv } | undefined
}

interface CommandResult {
  status: number | null
  stdout: string
  stderr: string
}

interface FakeState {
  tagExists: boolean
  showRefStatus: number | null | undefined
  showRefStderr: string
  tagSha: string
  headSha: string
  tagRevStatus: number | null | undefined
  tagRevStdout: string | undefined
  tagRevStderr: string
  headRevStatus: number | null | undefined
  headRevStderr: string
  existingRelease: Record<string, unknown> | null
  viewRaw: CommandResult | null
  downloadFiles: Record<string, Buffer | string> | null
  downloadResult: CommandResult | null
  createResult: CommandResult
  onCreate: ((args: string[], options: CommandCall['options']) => void) | null
}

interface Fake {
  state: FakeState
  calls: CommandCall[]
  runner: (command: string, args: string[], options?: CommandCall['options']) => CommandResult
  ghCalls: () => CommandCall[]
}

const SHA_A = 'a'.repeat(40)

function createFake(overrides: Partial<FakeState> = {}): Fake {
  const state: FakeState = {
    tagExists: true,
    showRefStatus: undefined,
    showRefStderr: '',
    tagSha: SHA_A,
    headSha: SHA_A,
    tagRevStatus: undefined,
    tagRevStdout: undefined,
    tagRevStderr: '',
    headRevStatus: undefined,
    headRevStderr: '',
    existingRelease: null,
    viewRaw: null,
    downloadFiles: null,
    downloadResult: null,
    createResult: { status: 0, stdout: 'https://example.test/releases/v0.1.0\n', stderr: '' },
    onCreate: null,
  }
  Object.assign(state, overrides)
  const calls: CommandCall[] = []

  const git = (args: string[]): CommandResult => {
    if (args[0] === 'show-ref') {
      if (state.showRefStatus !== undefined) {
        return { status: state.showRefStatus, stdout: '', stderr: state.showRefStderr }
      }
      return { status: state.tagExists ? 0 : 1, stdout: '', stderr: '' }
    }
    if (args[0] === 'rev-parse') {
      const revision = args[3]
      if (revision === 'HEAD') {
        if (state.headRevStatus !== undefined) {
          return { status: state.headRevStatus, stdout: '', stderr: state.headRevStderr }
        }
        return { status: 0, stdout: state.headSha, stderr: '' }
      }
      if (state.tagRevStatus !== undefined) {
        return {
          status: state.tagRevStatus,
          stdout: state.tagRevStdout ?? '',
          stderr: state.tagRevStderr,
        }
      }
      return { status: 0, stdout: state.tagRevStdout ?? state.tagSha, stderr: '' }
    }
    return { status: 1, stdout: '', stderr: `unexpected git arguments: ${args.join(' ')}` }
  }

  const gh = (args: string[], options: CommandCall['options']): CommandResult => {
    if (args[0] !== 'release')
      return { status: 1, stdout: '', stderr: `unexpected gh arguments: ${args.join(' ')}` }
    if (args[1] === 'view') {
      if (state.viewRaw !== null) return state.viewRaw
      if (state.existingRelease === null) return { status: 1, stdout: '', stderr: 'release not found' }
      return { status: 0, stdout: JSON.stringify(state.existingRelease), stderr: '' }
    }
    if (args[1] === 'download') {
      if (state.downloadResult !== null) return state.downloadResult
      if (state.downloadFiles === null) return { status: 1, stdout: '', stderr: 'download not stubbed' }
      const dir = args[args.indexOf('--dir') + 1] ?? ''
      mkdirSync(dir, { recursive: true })
      for (const [name, content] of Object.entries(state.downloadFiles)) {
        writeFileSync(path.join(dir, name), content)
      }
      return { status: 0, stdout: '', stderr: '' }
    }
    if (args[1] === 'create') {
      state.onCreate?.(args, options)
      return state.createResult
    }
    return { status: 1, stdout: '', stderr: `unexpected gh release subcommand: ${args[1] ?? ''}` }
  }

  const runner = (command: string, args: string[], options?: CommandCall['options']): CommandResult => {
    calls.push({ command, args, options })
    if (command === 'git') return git(args)
    if (command === 'gh') return gh(args, options)
    return { status: 1, stdout: '', stderr: `unexpected command: ${command}` }
  }

  return { state, calls, runner, ghCalls: () => calls.filter((call) => call.command === 'gh') }
}

interface Project {
  dir: string
  version: string
  tag: string
  assets: Awaited<ReturnType<typeof writeReleaseAssets>>
  notes: string
  notesPath: string
  plan: Awaited<ReturnType<typeof buildReleasePlan>>['plan']
}

const tempDirs: string[] = []

async function newTempDir(): Promise<string> {
  const dir = await makeTempDir()
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(removeDir))
})

async function createProject(
  options: { version?: string; bodyEn?: string; bodyZh?: string; releaseDir?: string } = {},
): Promise<Project> {
  const dir = await newTempDir()
  const version = options.version ?? '0.1.0'
  const pair = changelogPair(
    version,
    options.bodyEn ?? '- Added the release preview.',
    options.bodyZh ?? '- 新增发布预览。',
  )
  await writeProject(dir, { version, english: pair.english, chinese: pair.chinese })
  const assets = await writeReleaseAssets(dir, version, { releaseDir: options.releaseDir })
  const planResult = await buildReleasePlan({ cwd: dir })
  const notesPath = path.join(assets.releaseDir, 'release-notes.md')
  await writeFile(notesPath, planResult.notes, 'utf8')
  return {
    dir,
    version,
    tag: `v${version}`,
    assets,
    notes: planResult.notes,
    notesPath,
    plan: planResult.plan,
  }
}

function publish(project: Project, fake: Fake, extra: Record<string, unknown> = {}) {
  return publishRelease({
    cwd: project.dir,
    tag: project.tag,
    notesFile: project.notesPath,
    env: { GH_TOKEN: 'ghs_test_token' },
    runner: fake.runner,
    ...extra,
  })
}

function viewFor(project: Project, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: project.plan.title,
    isDraft: false,
    isPrerelease: project.plan.prerelease,
    tagName: project.plan.tag,
    body: project.notes,
    url: `https://example.test/releases/tag/${project.plan.tag}`,
    assets: project.plan.assets.map((name) => ({ name, size: 123 })),
    ...overrides,
  }
}

function downloadFilesFor(project: Project): Record<string, Buffer | string> {
  return {
    [project.assets.tarballName]: project.assets.tarballContent,
    [project.assets.checksumName]: project.assets.checksumText,
  }
}

describe('publishRelease create path', () => {
  it('validates before any GitHub call, then creates with exact argument arrays', async () => {
    const project = await createProject()
    const fake = createFake()
    const env = { ...process.env, GH_TOKEN: 'ghs_test_token', TAG: 'v9.9.9' }
    const outcome = await publishRelease({
      cwd: project.dir,
      tag: project.tag,
      notesFile: project.notesPath,
      env,
      runner: fake.runner,
    })
    expect(outcome).toEqual({
      action: 'created',
      tag: 'v0.1.0',
      title: 'DSH-FortisLoop v0.1.0',
      prerelease: false,
      url: null,
    })
    expect(fake.calls.map((call) => call.command)).toEqual(['git', 'git', 'git', 'gh', 'gh'])
    expect(fake.calls[0]?.args).toEqual(['show-ref', '--verify', '--quiet', 'refs/tags/v0.1.0'])
    expect(fake.calls[1]?.args).toEqual(['rev-parse', '--verify', '--quiet', 'refs/tags/v0.1.0^{commit}'])
    expect(fake.calls[2]?.args).toEqual(['rev-parse', '--verify', '--quiet', 'HEAD'])
    expect(fake.calls[3]?.args).toEqual(['release', 'view', 'v0.1.0', '--json', RELEASE_VIEW_FIELDS])
    const create = fake.calls[4]
    expect(create?.args).toEqual([
      'release',
      'create',
      'v0.1.0',
      '--verify-tag',
      '--title',
      'DSH-FortisLoop v0.1.0',
      '--notes-file',
      project.notesPath,
      project.assets.assetPath,
      project.assets.checksumPath,
    ])
    expect(create?.args).not.toContain('--prerelease')
    expect(create?.options?.env).toBe(env)
    expect(create?.options?.env?.GH_TOKEN).toBe('ghs_test_token')
    expect(create?.options?.cwd).toBe(project.dir)
    expect(fake.calls[3]?.options?.env).toBe(env)
    // Notes text is passed only through --notes-file, never as an argv value or shell string.
    expect(create?.args.join('\n')).not.toContain('Added the release preview')
    expect(
      fake.ghCalls().filter((call) => ['edit', 'delete', 'upload'].includes(call.args[1] ?? '')),
    ).toHaveLength(0)
  })

  it('uses TAG from the environment and generates temporary notes when notesFile is omitted', async () => {
    const project = await createProject()
    const fake = createFake()
    let observedNotesPath = ''
    let observedNotes = ''
    fake.state.onCreate = (args) => {
      observedNotesPath = args[args.indexOf('--notes-file') + 1] ?? ''
      observedNotes = observedNotesPath === '' ? '' : readFileSync(observedNotesPath, 'utf8')
    }
    const outcome = await publishRelease({
      cwd: project.dir,
      env: { ...process.env, TAG: project.tag, GH_TOKEN: 'ghs_test_token' },
      runner: fake.runner,
    })
    expect(outcome.action).toBe('created')
    expect(observedNotesPath).not.toBe('')
    expect(observedNotes).toBe(project.notes)
    expect(observedNotesPath).not.toBe(project.notesPath)
    expect(path.resolve(observedNotesPath).startsWith(path.resolve(tmpdir()))).toBe(true)
    expect(existsSync(observedNotesPath)).toBe(false)
  })

  it('accepts an explicit tag over TAG and defaults env to process.env', async () => {
    const project = await createProject()
    const fake = createFake()
    const previousTag = process.env.TAG
    process.env.TAG = 'v9.9.9'
    try {
      const outcome = await publishRelease({
        cwd: project.dir,
        tag: project.tag,
        notesFile: project.notesPath,
        runner: fake.runner,
      })
      expect(outcome.tag).toBe('v0.1.0')
    } finally {
      if (previousTag === undefined) delete process.env.TAG
      else process.env.TAG = previousTag
    }
    const view = fake.ghCalls().find((call) => call.args[1] === 'view')
    expect(view?.options?.env).toBe(process.env)
  })

  it('requires a tag from --tag or TAG before running any command', async () => {
    const project = await createProject()
    const fake = createFake()
    const env: NodeJS.ProcessEnv = { ...process.env }
    delete env.TAG
    await expect(publishRelease({ cwd: project.dir, env, runner: fake.runner })).rejects.toThrow(
      /Publishing requires a tag: pass --tag <tag> or set the TAG environment variable/,
    )
    expect(fake.calls).toHaveLength(0)
  })

  it('adds --prerelease for a SemVer prerelease tag', async () => {
    const project = await createProject({ version: '0.2.0-rc.1' })
    const fake = createFake()
    const outcome = await publishRelease({
      cwd: project.dir,
      tag: project.tag,
      notesFile: project.notesPath,
      env: { GH_TOKEN: 'ghs_test_token' },
      runner: fake.runner,
    })
    expect(outcome).toMatchObject({
      action: 'created',
      tag: 'v0.2.0-rc.1',
      prerelease: true,
      title: 'DSH-FortisLoop v0.2.0-rc.1',
    })
    const create = fake.ghCalls().find((call) => call.args[1] === 'create')
    expect(create?.args).toEqual([
      'release',
      'create',
      'v0.2.0-rc.1',
      '--verify-tag',
      '--title',
      'DSH-FortisLoop v0.2.0-rc.1',
      '--notes-file',
      project.notesPath,
      '--prerelease',
      project.assets.assetPath,
      project.assets.checksumPath,
    ])
  })

  it('honours explicit asset, checksum, notes-file, and release-dir paths', async () => {
    const dir = await newTempDir()
    const pair = changelogPair('0.1.0', '- Change.', '- 变更。')
    await writeProject(dir, { version: '0.1.0', english: pair.english, chinese: pair.chinese })
    const assets = await writeReleaseAssets(dir, '0.1.0', { releaseDir: 'artifacts' })
    const planResult = await buildReleasePlan({ cwd: dir })
    const notesPath = path.join(dir, 'notes-copy.md')
    await writeFile(notesPath, planResult.notes, 'utf8')
    const fake = createFake()
    const outcome = await publishRelease({
      cwd: dir,
      tag: 'v0.1.0',
      asset: 'artifacts/dsh-fortisloop-0.1.0.tgz',
      checksum: 'artifacts/dsh-fortisloop-0.1.0.tgz.sha256',
      notesFile: 'notes-copy.md',
      releaseDir: 'unused-dir',
      env: { GH_TOKEN: 'ghs_test_token' },
      runner: fake.runner,
    })
    expect(outcome.action).toBe('created')
    const create = fake.ghCalls().find((call) => call.args[1] === 'create')
    expect(create?.args.slice(-2)).toEqual([assets.assetPath, assets.checksumPath])
    expect(create?.args[create.args.indexOf('--notes-file') + 1]).toBe(notesPath)
  })

  it('defaults asset and checksum lookups to the chosen release directory', async () => {
    const project = await createProject({ releaseDir: 'dist/custom-release' })
    const fake = createFake()
    const outcome = await publishRelease({
      cwd: project.dir,
      tag: project.tag,
      notesFile: project.notesPath,
      releaseDir: 'dist/custom-release',
      env: { GH_TOKEN: 'ghs_test_token' },
      runner: fake.runner,
    })
    expect(outcome.action).toBe('created')
    const create = fake.ghCalls().find((call) => call.args[1] === 'create')
    expect(create?.args.slice(-2)).toEqual([project.assets.assetPath, project.assets.checksumPath])
  })
})

describe('publishRelease validation failures never call gh', () => {
  it('rejects bad tags, mismatched package versions, and wrong asset filenames before git/gh', async () => {
    const cases: Array<{
      name: string
      extra: (project: Project) => Record<string, unknown>
      error: RegExp
    }> = [
      { name: 'bad tag', extra: () => ({ tag: 'v0.1' }), error: /Release tag "v0\.1" is invalid/ },
      {
        name: 'package version mismatch',
        extra: () => ({ tag: 'v0.2.0' }),
        error: /package\.json version "0\.1\.0" does not match release tag "v0\.2\.0"/,
      },
      {
        name: 'wrong asset basename',
        extra: (project) => ({ asset: path.join(project.dir, 'not-the-asset.tgz') }),
        error: /Release asset filename must be dsh-fortisloop-0\.1\.0\.tgz/,
      },
      {
        name: 'wrong checksum basename',
        extra: (project) => ({ checksum: path.join(project.dir, 'not-the-checksum.sha256') }),
        error: /Checksum filename must be dsh-fortisloop-0\.1\.0\.tgz\.sha256/,
      },
    ]
    for (const testCase of cases) {
      const project = await createProject()
      const fake = createFake()
      await expect(publish(project, fake, testCase.extra(project)), testCase.name).rejects.toThrow(
        testCase.error,
      )
      expect(fake.calls, testCase.name).toHaveLength(0)
      expect(fake.ghCalls(), testCase.name).toHaveLength(0)
    }
  })

  it('rejects missing tags, unreadable tags, and a tag that does not point at HEAD without calling gh', async () => {
    const cases: Array<{
      name: string
      overrides: Partial<FakeState>
      error: RegExp
    }> = [
      { name: 'missing tag', overrides: { tagExists: false }, error: /Git tag v0\.1\.0 is missing locally/ },
      {
        name: 'show-ref error',
        overrides: { showRefStatus: 128 },
        error: /Unable to inspect local Git tag v0\.1\.0: exit status 128/,
      },
      {
        name: 'show-ref error detail',
        overrides: { showRefStatus: 2, showRefStderr: 'fatal: permission denied' },
        error: /Unable to inspect local Git tag v0\.1\.0: fatal: permission denied/,
      },
      {
        name: 'tag resolution error',
        overrides: { tagRevStatus: 128, tagRevStderr: 'fatal: bad tag object' },
        error: /Unable to resolve Git tag v0\.1\.0: fatal: bad tag object/,
      },
      {
        name: 'empty tag hash',
        overrides: { tagRevStatus: 0, tagRevStdout: '' },
        error: /Unable to resolve Git tag v0\.1\.0: git returned no commit hash/,
      },
      {
        name: 'HEAD resolution error',
        overrides: { headRevStatus: 128, headRevStderr: 'fatal: bad HEAD' },
        error: /Unable to resolve HEAD: fatal: bad HEAD/,
      },
      {
        name: 'tag at another commit',
        overrides: { tagSha: 'b'.repeat(40) },
        error: /Git tag v0\.1\.0 points at b{40}, but the checked-out HEAD is a{40}/,
      },
    ]
    for (const testCase of cases) {
      const project = await createProject()
      const fake = createFake(testCase.overrides)
      await expect(publish(project, fake), testCase.name).rejects.toThrow(testCase.error)
      expect(fake.ghCalls(), testCase.name).toHaveLength(0)
    }
  })

  it('rejects inconsistent, missing, duplicate, or empty changelog sections without calling gh', async () => {
    const onlyUnreleased = '# Changelog\n\n## [Unreleased]\n\nNone.\n'
    const cases: Array<{
      name: string
      mutate: (project: Project) => Promise<void>
      error: RegExp
    }> = [
      {
        name: 'missing target in both languages',
        mutate: async (project) => {
          await writeFile(path.join(project.dir, 'CHANGELOG.en.md'), onlyUnreleased)
          await writeFile(path.join(project.dir, 'CHANGELOG.md'), onlyUnreleased)
        },
        error: /Release notes for version 0\.1\.0 are missing from CHANGELOG\.en\.md and CHANGELOG\.md/,
      },
      {
        name: 'inconsistent headings',
        mutate: async (project) => {
          await writeFile(
            path.join(project.dir, 'CHANGELOG.en.md'),
            `${await readFile(path.join(project.dir, 'CHANGELOG.en.md'), 'utf8')}\n## [0.2.0]\n\n- English only.\n`,
          )
        },
        error: /Changelog headings are inconsistent between CHANGELOG\.en\.md and CHANGELOG\.md/,
      },
      {
        name: 'empty target section',
        mutate: async (project) => {
          await writeFile(
            path.join(project.dir, 'CHANGELOG.en.md'),
            '# Changelog\n\n## [Unreleased]\n\nNone.\n\n## [0.1.0]\n\n',
          )
          await writeFile(
            path.join(project.dir, 'CHANGELOG.md'),
            '# 更新日志\n\n## [Unreleased]\n\n无。\n\n## [0.1.0]\n\n',
          )
        },
        error: /Changelog section \[0\.1\.0\] is empty in CHANGELOG\.en\.md/,
      },
      {
        name: 'duplicate target section',
        mutate: async (project) => {
          await writeFile(
            path.join(project.dir, 'CHANGELOG.en.md'),
            `${await readFile(path.join(project.dir, 'CHANGELOG.en.md'), 'utf8')}\n## [0.1.0]\n\n- Again.\n`,
          )
        },
        error: /Duplicate changelog heading for \[0\.1\.0\]/,
      },
    ]
    for (const testCase of cases) {
      const project = await createProject()
      await testCase.mutate(project)
      const fake = createFake()
      await expect(publish(project, fake), testCase.name).rejects.toThrow(testCase.error)
      expect(fake.ghCalls(), testCase.name).toHaveLength(0)
    }
  })

  it('rejects stale/missing notes, missing or tampered tarballs, and bad checksums without calling gh', async () => {
    const cases: Array<{
      name: string
      mutate: (project: Project) => Promise<void>
      extra?: (project: Project) => Record<string, unknown>
      error: RegExp
    }> = [
      {
        name: 'stale notes file',
        mutate: async (project) => {
          await writeFile(project.notesPath, `${project.notes}edited\n`)
        },
        error:
          /Release notes file .* is stale or differs from the notes generated from CHANGELOG\.en\.md and CHANGELOG\.md/,
      },
      {
        name: 'missing notes file',
        mutate: async () => {},
        extra: (project) => ({ notesFile: path.join(project.dir, 'missing-notes.md') }),
        error: /Cannot read release notes file .*missing-notes\.md/,
      },
      {
        name: 'missing tarball',
        mutate: async (project) => {
          await unlink(project.assets.assetPath)
        },
        error: /Release tarball not found at .*dsh-fortisloop-0\.1\.0\.tgz/,
      },
      {
        name: 'missing checksum file',
        mutate: async (project) => {
          await unlink(project.assets.checksumPath)
        },
        error: /Checksum file not found at .*dsh-fortisloop-0\.1\.0\.tgz\.sha256/,
      },
      {
        name: 'tampered tarball',
        mutate: async (project) => {
          await writeFile(project.assets.assetPath, 'tampered tarball')
        },
        error: /records [0-9a-f]{64}, but .* hashes to/,
      },
      {
        name: 'malformed checksum',
        mutate: async (project) => {
          await writeFile(project.assets.checksumPath, 'garbage\n', 'utf8')
        },
        error: /Checksum file must contain exactly one line/,
      },
      {
        name: 'checksum names another file',
        mutate: async (project) => {
          await writeFile(project.assets.checksumPath, `${'a'.repeat(64)}  other.tgz\n`, 'utf8')
        },
        error: /Checksum file names "other\.tgz" but "dsh-fortisloop-0\.1\.0\.tgz" was expected/,
      },
    ]
    for (const testCase of cases) {
      const project = await createProject()
      await testCase.mutate(project)
      const fake = createFake()
      const extra = testCase.extra?.(project) ?? {}
      await expect(publish(project, fake, extra), testCase.name).rejects.toThrow(testCase.error)
      expect(fake.ghCalls(), testCase.name).toHaveLength(0)
    }
  })
})

describe('publishRelease existing-release idempotency', () => {
  it('skips an identical complete release after verifying downloaded asset contents', async () => {
    const project = await createProject()
    const fake = createFake({ existingRelease: viewFor(project), downloadFiles: downloadFilesFor(project) })
    const outcome = await publish(project, fake)
    expect(outcome).toEqual({
      action: 'skipped',
      tag: 'v0.1.0',
      title: 'DSH-FortisLoop v0.1.0',
      prerelease: false,
      url: 'https://example.test/releases/tag/v0.1.0',
    })
    expect(fake.calls.filter((call) => call.command === 'git')).toHaveLength(3)
    expect(fake.ghCalls().map((call) => call.args[1])).toEqual(['view', 'download'])
    const download = fake.ghCalls().find((call) => call.args[1] === 'download')
    expect(download?.args.slice(0, 3)).toEqual(['release', 'download', 'v0.1.0'])
    expect(download?.args).toContain('--dir')
    expect(download?.args.filter((arg) => arg === '--pattern')).toHaveLength(2)
    expect(download?.args).toContain(project.assets.tarballName)
    expect(download?.args).toContain(project.assets.checksumName)
    expect(
      fake.ghCalls().filter((call) => ['create', 'edit', 'delete', 'upload'].includes(call.args[1] ?? '')),
    ).toHaveLength(0)
  })

  it('tolerates trailing whitespace in the existing body and missing tagName/url fields', async () => {
    const project = await createProject()
    const view = viewFor(project, { body: `${project.notes.replace(/\n$/, '')}   ` })
    delete view['tagName']
    delete view['url']
    const fake = createFake({ existingRelease: view, downloadFiles: downloadFilesFor(project) })
    const outcome = await publish(project, fake)
    expect(outcome).toMatchObject({ action: 'skipped', url: null })
  })

  it.each([
    {
      name: 'draft release',
      overrides: { isDraft: true },
      error: /it is a draft or its draft state is missing/,
    },
    {
      name: 'missing draft flag',
      overrides: { isDraft: undefined },
      error: /it is a draft or its draft state is missing/,
    },
    { name: 'wrong tag name', overrides: { tagName: 'v0.2.0' }, error: /it belongs to tag v0\.2\.0/ },
    {
      name: 'wrong title',
      overrides: { name: 'DSH-FortisLoop' },
      error: /its title is "DSH-FortisLoop", expected "DSH-FortisLoop v0\.1\.0"/,
    },
    {
      name: 'wrong prerelease flag',
      overrides: { isPrerelease: true },
      error: /its prerelease flag is true/,
    },
    {
      name: 'different notes',
      overrides: { body: '## English\n\nSomething else.\n' },
      error: /its release notes differ from the notes generated from the changelogs/,
    },
    { name: 'non-string notes', overrides: { body: null }, error: /its release notes differ/ },
    { name: 'uninspectable assets', overrides: { assets: null }, error: /its assets could not be inspected/ },
  ])('refuses to overwrite or edit an existing release: $name', async ({ overrides, error }) => {
    const project = await createProject()
    const fake = createFake({
      existingRelease: viewFor(project, overrides),
      downloadFiles: downloadFilesFor(project),
    })
    await expect(publish(project, fake)).rejects.toThrow(
      /Existing GitHub Release v0\.1\.0 conflicts with the generated release: /,
    )
    await expect(publish(project, fake)).rejects.toThrow(error)
    expect(fake.ghCalls().filter((call) => call.args[1] === 'create')).toHaveLength(0)
    expect(
      fake.ghCalls().filter((call) => ['edit', 'delete', 'upload'].includes(call.args[1] ?? '')),
    ).toHaveLength(0)
  })

  it('detects missing or extra assets before downloading anything', async () => {
    const cases: Array<{
      name: string
      assets: (project: Project) => Array<{ name: string }>
      error: RegExp
    }> = [
      {
        name: 'missing checksum asset',
        assets: (project) => [{ name: project.assets.tarballName }],
        error: /missing: dsh-fortisloop-0\.1\.0\.tgz\.sha256/,
      },
      {
        name: 'missing tarball asset',
        assets: (project) => [{ name: project.assets.checksumName }],
        error: /missing: dsh-fortisloop-0\.1\.0\.tgz(?!\.)/,
      },
      {
        name: 'extra asset',
        assets: (project) => [
          { name: project.assets.tarballName },
          { name: project.assets.checksumName },
          { name: 'extra.txt' },
        ],
        error: /unexpected: extra\.txt/,
      },
      {
        name: 'duplicate and wrong assets',
        assets: (project) => [{ name: project.assets.tarballName }, { name: 'wrong.tgz' }],
        error: /unexpected: wrong\.tgz/,
      },
    ]
    for (const testCase of cases) {
      const project = await createProject()
      const fake = createFake({
        existingRelease: viewFor(project, { assets: testCase.assets(project) }),
        downloadFiles: downloadFilesFor(project),
      })
      await expect(publish(project, fake), testCase.name).rejects.toThrow(testCase.error)
      expect(
        fake.ghCalls().map((call) => call.args[1]),
        testCase.name,
      ).toEqual(['view'])
      expect(
        fake.ghCalls().filter((call) => call.args[1] === 'create'),
        testCase.name,
      ).toHaveLength(0)
    }
  })

  it('rejects existing assets whose downloaded content or checksum is invalid', async () => {
    const tamperedChecksum = `${'0'.repeat(64)}  dsh-fortisloop-0.1.0.tgz\n`
    const cases: Array<{
      name: string
      fake: (project: Project) => Partial<FakeState>
      error: RegExp
    }> = [
      {
        name: 'download command fails',
        fake: () => ({ downloadResult: { status: 1, stdout: '', stderr: 'HTTP 500: nope' } }),
        error: /its assets could not be downloaded for content verification: HTTP 500: nope/,
      },
      {
        name: 'download command fails with stdout only',
        fake: () => ({ downloadResult: { status: 1, stdout: 'partial download failed', stderr: '' } }),
        error: /its assets could not be downloaded for content verification: partial download failed/,
      },
      {
        name: 'files are missing after download',
        fake: () => ({ downloadFiles: {} }),
        error: /its assets could not be read after download: /,
      },
      {
        name: 'remote checksum is malformed',
        fake: (project) => ({
          downloadFiles: {
            [project.assets.tarballName]: project.assets.tarballContent,
            [project.assets.checksumName]: 'garbage',
          },
        }),
        error: /its checksum asset is malformed: Checksum file must contain exactly one line/,
      },
      {
        name: 'remote checksum names another file',
        fake: (project) => ({
          downloadFiles: {
            [project.assets.tarballName]: project.assets.tarballContent,
            [project.assets.checksumName]: `${project.assets.hex}  other.tgz\n`,
          },
        }),
        error:
          /its checksum asset is malformed: Checksum file names "other\.tgz" but "dsh-fortisloop-0\.1\.0\.tgz" was expected/,
      },
      {
        name: 'remote tarball has different content',
        fake: (project) => ({
          downloadFiles: {
            [project.assets.tarballName]: Buffer.from('different remote tarball'),
            [project.assets.checksumName]: project.assets.checksumText,
          },
        }),
        error: /its tarball asset hashes to [0-9a-f]{64}, expected [0-9a-f]{64}/,
      },
      {
        name: 'remote checksum disagrees with its tarball',
        fake: (project) => ({
          downloadFiles: {
            [project.assets.tarballName]: project.assets.tarballContent,
            [project.assets.checksumName]: tamperedChecksum,
          },
        }),
        error: /its checksum asset does not match its own tarball asset/,
      },
    ]
    for (const testCase of cases) {
      const project = await createProject()
      const fake = createFake({
        existingRelease: viewFor(project),
        downloadFiles: downloadFilesFor(project),
        ...testCase.fake(project),
      })
      await expect(publish(project, fake), testCase.name).rejects.toThrow(testCase.error)
      expect(
        fake.ghCalls().map((call) => call.args[1]),
        testCase.name,
      ).toEqual(['view', 'download'])
      expect(
        fake.ghCalls().filter((call) => call.args[1] === 'create'),
        testCase.name,
      ).toHaveLength(0)
    }
  })

  it('reports unreadable or malformed gh release-view responses without publishing', async () => {
    const cases: Array<{ name: string; raw: CommandResult; error: RegExp }> = [
      {
        name: 'invalid JSON',
        raw: { status: 0, stdout: 'not json', stderr: '' },
        error: /gh release view v0\.1\.0 returned invalid JSON\. Refusing to publish; nothing was changed/,
      },
      {
        name: 'unexpected JSON shape',
        raw: { status: 0, stdout: '[]', stderr: '' },
        error: /gh release view v0\.1\.0 returned unexpected JSON\. Refusing to publish/,
      },
      {
        name: 'non-404 API failure',
        raw: { status: 1, stdout: '', stderr: 'HTTP 401: Bad credentials' },
        error:
          /Could not check whether a GitHub Release for v0\.1\.0 already exists: HTTP 401: Bad credentials\. Nothing was published/,
      },
    ]
    for (const testCase of cases) {
      const project = await createProject()
      const fake = createFake({ viewRaw: testCase.raw })
      await expect(publish(project, fake), testCase.name).rejects.toThrow(testCase.error)
      expect(
        fake.ghCalls().map((call) => call.args[1]),
        testCase.name,
      ).toEqual(['view'])
    }
  })
})

describe('publishRelease failure behavior', () => {
  it('reports gh create failure and refuses to overwrite the partial release on rerun', async () => {
    const project = await createProject()
    const fake = createFake({
      createResult: { status: 1, stdout: '', stderr: 'HTTP 500: upload failed' },
    })
    await expect(publish(project, fake)).rejects.toThrow(
      /gh release create v0\.1\.0 failed: HTTP 500: upload failed\.[\s\S]*recovery steps in CONTRIBUTING\.md[\s\S]*never overwrites or edits an existing release/,
    )
    const createCalls = () => fake.ghCalls().filter((call) => call.args[1] === 'create')
    expect(createCalls()).toHaveLength(1)
    expect(
      fake.ghCalls().filter((call) => ['edit', 'delete', 'upload'].includes(call.args[1] ?? '')),
    ).toHaveLength(0)

    // GitHub may have created the release without all assets. A rerun must detect it and refuse to continue.
    fake.state.existingRelease = viewFor(project, { assets: [{ name: project.assets.tarballName }] })
    await expect(publish(project, fake)).rejects.toThrow(
      /Existing GitHub Release v0\.1\.0 conflicts with the generated release: its assets are incomplete or different/,
    )
    expect(createCalls()).toHaveLength(1)
    expect(
      fake.ghCalls().filter((call) => ['edit', 'delete', 'upload'].includes(call.args[1] ?? '')),
    ).toHaveLength(0)
  })

  it('summarizes gh create failure from stdout or the exit status when stderr is empty', async () => {
    const withStdout = await createProject()
    const stdoutFake = createFake({
      createResult: { status: 1, stdout: 'upload error text', stderr: '' },
    })
    await expect(publish(withStdout, stdoutFake)).rejects.toThrow(
      /gh release create v0\.1\.0 failed: upload error text\./,
    )

    const withStatusOnly = await createProject()
    const statusFake = createFake({ createResult: { status: null, stdout: '', stderr: '' } })
    await expect(publish(withStatusOnly, statusFake)).rejects.toThrow(
      /gh release create v0\.1\.0 failed: exit status null\./,
    )
  })
})

describe('assertTagMatchesHead', () => {
  it('returns both commit hashes when the local tag equals the checked-out HEAD', () => {
    const fake = createFake()
    const result = assertTagMatchesHead({ tag: 'v0.1.0', cwd: '/repo', runner: fake.runner })
    expect(result).toEqual({ tagCommit: SHA_A, head: SHA_A })
    expect(fake.calls.map((call) => call.args[0])).toEqual(['show-ref', 'rev-parse', 'rev-parse'])
  })

  it('reports a tag lookup that resolves to an empty commit hash', () => {
    const fake = createFake({ tagRevStatus: 0, tagRevStdout: '   ' })
    expect(() => assertTagMatchesHead({ tag: 'v0.1.0', cwd: '/repo', runner: fake.runner })).toThrow(
      /Unable to resolve Git tag v0\.1\.0: git returned no commit hash/,
    )
    expect(fake.ghCalls()).toHaveLength(0)
  })
})
