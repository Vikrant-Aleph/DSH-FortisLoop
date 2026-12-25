import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { buildReleasePlan, formatReleasePreview, sha256Hex } from '../../scripts/release-lib.mjs'
import {
  CURRENT_TAG,
  CURRENT_VERSION,
  NOTES_SNAPSHOT,
  RELEASE_SCRIPT,
  REPO_ROOT,
  changelogPair,
  makeTempDir,
  removeDir,
  writeProject,
} from './helpers.js'

const tempDirs: string[] = []

async function newTempDir(): Promise<string> {
  const dir = await makeTempDir('fortisloop-release-cli-')
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(removeDir))
})

interface CliResult {
  status: number | null
  stdout: string
  stderr: string
}

function runCli(args: string[], options: { cwd?: string; env?: NodeJS.ProcessEnv } = {}): CliResult {
  const result = spawnSync(process.execPath, [RELEASE_SCRIPT, ...args], {
    cwd: options.cwd ?? REPO_ROOT,
    env: options.env ?? process.env,
    encoding: 'utf8',
  })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

function environmentWithoutCi(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  delete env.CI
  delete env.TAG
  delete env.GH_TOKEN
  delete env.GITHUB_TOKEN
  return env
}

async function createCliProject(version = '0.2.0-rc.1'): Promise<string> {
  const dir = await newTempDir()
  const pair = changelogPair(
    version,
    '- Added the CLI release preview.\n\n### Fixed\n\n- Fixed a CLI detail.',
    '- 新增命令行发布预览。\n\n### 修复\n\n- 修复一处命令行细节。',
  )
  await writeProject(dir, { version, english: pair.english, chinese: pair.chinese })
  return dir
}

describe('release.mjs preview', () => {
  it('prints the complete offline preview for the default tag and exits 0', async () => {
    const result = await buildReleasePlan({ cwd: REPO_ROOT })
    const cli = runCli(['preview'])
    expect(cli.status).toBe(0)
    expect(cli.stderr).toBe('')
    expect(cli.stdout).toBe(formatReleasePreview(result))
    expect(cli.stdout).toContain(`tag: ${CURRENT_TAG}`)
    expect(cli.stdout).toContain(`package version: ${CURRENT_VERSION}`)
    expect(cli.stdout).toContain('prerelease: true')
    expect(cli.stdout).toContain(`title: DSH-FortisLoop ${CURRENT_TAG}`)
    expect(cli.stdout).toContain(`- dsh-fortisloop-${CURRENT_VERSION}.tgz`)
    expect(cli.stdout).toContain(`- dsh-fortisloop-${CURRENT_VERSION}.tgz.sha256`)
    expect(cli.stdout.endsWith(result.notes)).toBe(true)
    expect(cli.stdout).toContain(await readFile(NOTES_SNAPSHOT, 'utf8'))
    expect(cli.stdout).not.toContain('[Unreleased]')
  })

  it('writes release-notes.md and release-plan.json with --out-dir and never publishes', async () => {
    const dir = await newTempDir()
    const outDir = path.join(dir, 'nested', 'release-preview')
    const cli = runCli(['preview', CURRENT_TAG, '--out-dir', outDir])
    expect(cli.status).toBe(0)
    expect(cli.stderr).toBe('')
    expect(cli.stdout).toContain(`wrote ${path.join(outDir, 'release-notes.md')}`)
    expect(cli.stdout).toContain(`wrote ${path.join(outDir, 'release-plan.json')}`)
    expect(cli.stdout).not.toContain('release: published')
    expect(await readFile(path.join(outDir, 'release-notes.md'), 'utf8')).toBe(
      await readFile(NOTES_SNAPSHOT, 'utf8'),
    )
    const plan = JSON.parse(await readFile(path.join(outDir, 'release-plan.json'), 'utf8')) as Record<
      string,
      unknown
    >
    expect(plan).toEqual((await buildReleasePlan({ cwd: REPO_ROOT })).plan)
    expect((await readdir(outDir)).sort()).toEqual(['release-notes.md', 'release-plan.json'])
  })

  it('previews a prerelease fixture with its default tag, prerelease flag, and asset names', async () => {
    const dir = await createCliProject()
    const cli = runCli(['preview'], { cwd: dir })
    expect(cli.status).toBe(0)
    expect(cli.stderr).toBe('')
    expect(cli.stdout).toContain('tag: v0.2.0-rc.1')
    expect(cli.stdout).toContain('package version: 0.2.0-rc.1')
    expect(cli.stdout).toContain('prerelease: true')
    expect(cli.stdout).toContain('title: DSH-FortisLoop v0.2.0-rc.1')
    expect(cli.stdout).toContain('- dsh-fortisloop-0.2.0-rc.1.tgz')
    expect(cli.stdout).toContain('- dsh-fortisloop-0.2.0-rc.1.tgz.sha256')
    expect(cli.stdout).toContain('## English\n\n- Added the CLI release preview.')
    expect(cli.stdout).toContain('## 简体中文\n\n- 新增命令行发布预览。')
    expect(cli.stdout).not.toContain('release: published')
  })

  it('fails clearly for a bad tag, package version mismatch, extra argument, or inapplicable option', async () => {
    const dir = await newTempDir()
    const badTag = runCli(['preview', 'v0.1', '--out-dir', path.join(dir, 'preview')])
    expect(badTag.status).toBe(1)
    expect(badTag.stdout).toBe('')
    expect(badTag.stderr).toContain('release: Release tag "v0.1" is invalid')
    expect(existsSync(path.join(dir, 'preview'))).toBe(false)

    const mismatch = runCli(['preview', 'v1.0.0'])
    expect(mismatch.status).toBe(1)
    expect(mismatch.stderr).toContain(
      `package.json version "${CURRENT_VERSION}" does not match release tag "v1.0.0"`,
    )

    const extra = runCli(['preview', CURRENT_TAG, 'extra'])
    expect(extra.status).toBe(1)
    expect(extra.stderr).toContain('"preview" accepts at most one positional tag argument')

    const option = runCli(['preview', '--notes-file', 'notes.md'])
    expect(option.status).toBe(1)
    expect(option.stderr).toContain('Option --notes-file is not valid for "preview"')
  })
})

describe('release.mjs verify', () => {
  it('verifies the actual release metadata offline', () => {
    const cli = runCli(['verify'])
    expect(cli.status).toBe(0)
    expect(cli.stderr).toBe('')
    expect(cli.stdout).toContain('verify: OK')
    expect(cli.stdout).toContain(`tag: ${CURRENT_TAG}`)
    expect(cli.stdout).toContain(`package version: ${CURRENT_VERSION}`)
    expect(cli.stdout).toContain('prerelease: true')
    expect(cli.stdout).toContain(`title: DSH-FortisLoop ${CURRENT_TAG}`)
    expect(cli.stdout).toContain(`- dsh-fortisloop-${CURRENT_VERSION}.tgz`)
    expect(cli.stdout).toContain(`- dsh-fortisloop-${CURRENT_VERSION}.tgz.sha256`)
    expect(cli.stdout).not.toContain('## English')
  })

  it('fails for an invalid tag or missing changelog section', async () => {
    const badTag = runCli(['verify', 'v0.1'])
    expect(badTag.status).toBe(1)
    expect(badTag.stderr).toContain('Release tag "v0.1" is invalid')

    const dir = await newTempDir()
    await writeProject(dir, {
      version: '0.1.0',
      english: '# Changelog\n\n## [Unreleased]\n\nNone.\n',
      chinese: '# 更新日志\n\n## [Unreleased]\n\n无。\n',
    })
    const missing = runCli(['verify'], { cwd: dir })
    expect(missing.status).toBe(1)
    expect(missing.stderr).toContain(
      'Release notes for version 0.1.0 are missing from CHANGELOG.md and CHANGELOG.zh-CN.md',
    )
  })

  it('--require-tag fails clearly outside a git checkout and never publishes', async () => {
    const dir = await createCliProject(CURRENT_VERSION)
    const env = environmentWithoutCi()
    const cli = runCli(['verify', '--require-tag'], { cwd: dir, env })
    expect(cli.status).toBe(1)
    expect(cli.stderr).toContain('release:')
    expect(cli.stderr).toContain(`Git tag ${CURRENT_TAG}`)
    expect(cli.stdout).toBe('')
    expect(cli.stdout).not.toContain('release: published')
  })

  it('--require-tag succeeds offline in a local git checkout when the tag points at HEAD', async () => {
    const dir = await createCliProject(CURRENT_VERSION)
    const git = (args: string[]) => {
      const result = spawnSync('git', args, { cwd: dir, encoding: 'utf8' })
      if (result.status !== 0) {
        throw new Error(`git ${args.join(' ')} failed: ${result.stderr || result.stdout}`)
      }
    }
    git(['init', '-q'])
    git(['add', '-A'])
    git([
      '-c',
      'user.name=Release Test',
      '-c',
      'user.email=release-test@example.test',
      'commit',
      '-q',
      '-m',
      'fixture',
    ])
    git(['tag', CURRENT_TAG])
    const env = environmentWithoutCi()
    const cli = runCli(['verify', '--require-tag'], { cwd: dir, env })
    expect(cli.status).toBe(0)
    expect(cli.stdout).toContain('verify: OK')
    expect(cli.stdout).toContain(`tag: ${CURRENT_TAG}`)

    git(['tag', '--force', CURRENT_TAG, 'HEAD~0'])
    await writeFile(path.join(dir, 'later.txt'), 'later\n')
    git(['add', 'later.txt'])
    git([
      '-c',
      'user.name=Release Test',
      '-c',
      'user.email=release-test@example.test',
      'commit',
      '-q',
      '-m',
      'later',
    ])
    const mismatch = runCli(['verify', '--require-tag'], { cwd: dir, env })
    expect(mismatch.status).toBe(1)
    expect(mismatch.stderr).toContain(`Git tag ${CURRENT_TAG} points at`)
    expect(mismatch.stderr).toContain('but the checked-out HEAD is')
  })
})

describe('release.mjs publish guard', () => {
  it('refuses to publish outside CI before calling any release code', () => {
    const cli = runCli(['publish', '--tag', CURRENT_TAG, '--release-dir', 'dist/release'], {
      env: environmentWithoutCi(),
    })
    expect(cli.status).toBe(1)
    expect(cli.stdout).toBe('')
    expect(cli.stderr).toContain('publish is only allowed inside CI (CI=true)')
    expect(cli.stderr).not.toContain('release: published')
  })

  it('rejects positional arguments and inapplicable options before the CI check', () => {
    const positional = runCli(['publish', CURRENT_TAG], { env: environmentWithoutCi() })
    expect(positional.status).toBe(1)
    expect(positional.stderr).toContain('publish takes no positional arguments')
    const option = runCli(['publish', '--tag', CURRENT_TAG, '--out-dir', 'x'], {
      env: environmentWithoutCi(),
    })
    expect(option.status).toBe(1)
    expect(option.stderr).toContain('Option --out-dir is not valid for "publish"')
  })
})

describe('release.mjs checksum', () => {
  it('writes the standard checksum file for the release tarball derived from the tag', async () => {
    const dir = await createCliProject()
    const releaseDir = path.join(dir, 'dist', 'custom-release')
    await mkdir(releaseDir, { recursive: true })
    const tarballName = 'dsh-fortisloop-0.2.0-rc.1.tgz'
    const tarballPath = path.join(releaseDir, tarballName)
    const content = Buffer.from('packed tarball bytes for the CLI checksum test')
    await writeFile(tarballPath, content)
    const env = environmentWithoutCi()
    const cli = runCli(['checksum', '--tag', 'v0.2.0-rc.1', '--release-dir', 'dist/custom-release'], {
      cwd: dir,
      env,
    })
    expect(cli.status).toBe(0)
    expect(cli.stderr).toBe('')
    const hex = sha256Hex(content)
    expect(cli.stdout).toBe(`${hex}  ${tarballName}\nwrote ${tarballPath}.sha256\n`)
    expect(await readFile(`${tarballPath}.sha256`, 'utf8')).toBe(`${hex}  ${tarballName}\n`)
    expect(await readFile(tarballPath)).toEqual(content)

    await rm(`${tarballPath}.sha256`)
    const positional = runCli(['checksum', 'dist/custom-release/' + tarballName, '--tag', 'v0.2.0-rc.1'], {
      cwd: dir,
      env,
    })
    expect(positional.status).toBe(0)
    expect(await readFile(`${tarballPath}.sha256`, 'utf8')).toBe(`${hex}  ${tarballName}\n`)
  })

  it('defaults the tag from package.json and rejects a wrongly named tarball', async () => {
    const dir = await createCliProject()
    const releaseDir = path.join(dir, 'dist', 'release')
    await mkdir(releaseDir, { recursive: true })
    const tarballName = 'dsh-fortisloop-0.2.0-rc.1.tgz'
    const content = Buffer.from('another tarball')
    await writeFile(path.join(releaseDir, tarballName), content)
    const env = environmentWithoutCi()
    const ok = runCli(['checksum'], { cwd: dir, env })
    expect(ok.status).toBe(0)
    expect(ok.stdout.startsWith(`${sha256Hex(content)}  ${tarballName}\n`)).toBe(true)

    await writeFile(path.join(dir, 'wrong-name.tgz'), 'wrong')
    const wrong = runCli(['checksum', 'wrong-name.tgz'], { cwd: dir, env })
    expect(wrong.status).toBe(1)
    expect(wrong.stderr).toContain('Checksum input must be dsh-fortisloop-0.2.0-rc.1.tgz for tag v0.2.0-rc.1')
  })
})

describe('release.mjs command line basics', () => {
  it('prints usage for --help and exits 0', () => {
    const cli = runCli(['--help'])
    expect(cli.status).toBe(0)
    expect(cli.stderr).toBe('')
    expect(cli.stdout).toContain('Usage:')
    expect(cli.stdout).toContain('preview')
    expect(cli.stdout).toContain('verify')
    expect(cli.stdout).toContain('checksum')
    expect(cli.stdout).toContain('publish')
  })

  it('rejects a missing or unknown command and unknown options with exit code 1', () => {
    const missing = runCli([])
    expect(missing.status).toBe(1)
    expect(missing.stderr).toContain('Usage:')
    expect(missing.stdout).toBe('')

    const unknown = runCli(['frobnicate'])
    expect(unknown.status).toBe(1)
    expect(unknown.stderr).toContain('Unknown command "frobnicate"')

    const unknownOption = runCli(['preview', '--definitely-not-an-option'])
    expect(unknownOption.status).toBe(1)
    expect(unknownOption.stderr).toContain('release:')
    expect(unknownOption.stderr).toMatch(/Unknown option|not valid/i)
  })
})
