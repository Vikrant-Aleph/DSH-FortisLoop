import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import {
  ReleaseError,
  assertPackageMatchesTag,
  buildReleasePlan,
  formatChecksumLine,
  formatReleasePreview,
  normalizeNewlines,
  parseChecksum,
  parseReleaseTag,
  parseReleaseVersion,
  readAndVerifyChecksum,
  readPackageJson,
  releaseAssetNames,
  runCommand,
  sha256Hex,
  writeChecksumFile,
  writeReleaseChecksum,
  writeReleasePreview,
} from '../../scripts/release-lib.mjs'
import {
  CURRENT_TAG,
  CURRENT_VERSION,
  NOTES_SNAPSHOT,
  REPO_ROOT,
  changelogPair,
  makeTempDir,
  removeDir,
  writeProject,
  writeReleaseAssets,
} from './helpers.js'

const tempDirs: string[] = []

async function newTempDir(): Promise<string> {
  const dir = await makeTempDir()
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(removeDir))
})

describe('release tag validation', () => {
  it.each([
    ['v0.1.0', '0.1.0', false],
    ['v1.2.3', '1.2.3', false],
    ['v0.2.0-rc.1', '0.2.0-rc.1', true],
    ['v10.20.30-alpha.beta.1', '10.20.30-alpha.beta.1', true],
    ['v1.0.0-0', '1.0.0-0', true],
  ])('accepts %s', (tag, version, prerelease) => {
    expect(parseReleaseTag(tag)).toEqual({ tag, version, prerelease })
  })

  it.each([
    ['0.1.0'],
    ['v'],
    [''],
    ['v0.1'],
    ['v0.1.0.1'],
    ['v01.0.0'],
    ['v0.1.0-01'],
    ['v0.1.0-rc.01'],
    ['v0.1.0+build'],
    ['v1.0.0-alpha+build.5'],
    ['v1.0.0-'],
    ['v1.0.0-alpha..1'],
    ['V0.1.0'],
    [' v0.1.0'],
    ['v0.1.0 '],
    ['v1.0.0-α'],
  ])('rejects malformed tag %j', (tag) => {
    expect(() => parseReleaseTag(tag)).toThrow(ReleaseError)
    expect(() => parseReleaseTag(tag)).toThrow(/invalid/i)
  })

  it('explains why build metadata is rejected', () => {
    expect(() => parseReleaseTag('v0.1.0+build.1')).toThrow(/build metadata is not supported/)
    expect(() => parseReleaseTag('0.1.0')).toThrow(/expected "v"/)
  })

  it('validates full versions separately from tags', () => {
    expect(parseReleaseVersion('0.1.0')).toEqual({ version: '0.1.0', prerelease: false })
    expect(parseReleaseVersion('0.2.0-rc.1')).toEqual({ version: '0.2.0-rc.1', prerelease: true })
    expect(() => parseReleaseVersion(undefined as unknown as string)).toThrow(/full SemVer version/)
    expect(() => parseReleaseVersion('0.1.0+meta')).toThrow(/build metadata/)
    expect(() => parseReleaseVersion('v0.1.0', 'Tag value')).toThrow(/Tag value "v0\.1\.0"/)
  })

  it('derives asset names only from the package name and version', () => {
    expect(releaseAssetNames('0.2.0-rc.1')).toEqual({
      tarball: 'dsh-fortisloop-0.2.0-rc.1.tgz',
      checksum: 'dsh-fortisloop-0.2.0-rc.1.tgz.sha256',
    })
  })

  it('normalizes CRLF and lone CR line endings', () => {
    expect(normalizeNewlines('a\r\nb\rc\n')).toBe('a\nb\nc\n')
  })
})

describe('package.json checks', () => {
  const tag = parseReleaseTag('v0.1.0')

  it('accepts a matching package name and version', () => {
    expect(assertPackageMatchesTag({ name: 'dsh-fortisloop', version: '0.1.0' }, tag)).toBe('0.1.0')
  })

  it('rejects the wrong name, missing version, invalid version, and tag mismatch', () => {
    expect(() => assertPackageMatchesTag({ name: 'FortisLoop', version: '0.1.0' }, tag)).toThrow(
      /name must be "dsh-fortisloop"/,
    )
    expect(() => assertPackageMatchesTag({ name: 'dsh-fortisloop' }, tag)).toThrow(/string "version"/)
    expect(() => assertPackageMatchesTag({ name: 'dsh-fortisloop', version: '0.1' }, tag)).toThrow(
      /package\.json version "0\.1" is invalid/,
    )
    expect(() => assertPackageMatchesTag({ name: 'dsh-fortisloop', version: '0.2.0' }, tag)).toThrow(
      /does not match release tag "v0\.1\.0"/,
    )
  })

  it('reads package.json and reports unreadable or malformed files clearly', async () => {
    const dir = await newTempDir()
    await writeFile(path.join(dir, 'package.json'), '{"name":"dsh-fortisloop","version":"0.1.0"}', 'utf8')
    expect(await readPackageJson(dir)).toMatchObject({ name: 'dsh-fortisloop', version: '0.1.0' })

    await writeFile(path.join(dir, 'package.json'), '{"name":', 'utf8')
    await expect(readPackageJson(dir)).rejects.toThrow(/not valid JSON/)

    await writeFile(path.join(dir, 'package.json'), '[]', 'utf8')
    await expect(readPackageJson(dir)).rejects.toThrow(/must contain a JSON object/)

    await expect(readPackageJson(path.join(dir, 'missing'))).rejects.toThrow(/Cannot read package\.json/)
  })

  it('keeps the stable release identity, compatibility range, and compiled core selection', async () => {
    const pkg = await readPackageJson(REPO_ROOT)
    expect(pkg).toMatchObject({
      name: 'dsh-fortisloop',
      version: CURRENT_VERSION,
      type: 'module',
      license: 'MIT',
      engines: {
        node: '^24.22.3 || >=26.13.1',
        dsh: '^0.3.0-alpha.1 || >=0.4.0-alpha.1',
      },
    })
    expect(pkg.files).toEqual(
      expect.arrayContaining([
        'dist/index.js',
        'dist/core/**',
        'client/client.js',
        'README.md',
        'README.en.md',
        'CHANGELOG.md',
        'CHANGELOG.en.md',
        'LICENSE',
      ]),
    )
  })
})

describe('checksum helpers', () => {
  it('hashes with node:crypto SHA-256 and formats the standard line', () => {
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(sha256Hex(Buffer.from('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    )
    expect(formatChecksumLine('a'.repeat(64), 'file.tgz')).toBe(`${'a'.repeat(64)}  file.tgz\n`)
  })

  it('parses a strict checksum line and enforces the expected filename', () => {
    const hex = sha256Hex('tarball')
    const parsed = parseChecksum(`${hex}  dsh-fortisloop-0.1.0.tgz\n`, 'dsh-fortisloop-0.1.0.tgz')
    expect(parsed).toEqual({
      hex,
      filename: 'dsh-fortisloop-0.1.0.tgz',
      text: `${hex}  dsh-fortisloop-0.1.0.tgz\n`,
    })
    expect(parseChecksum(`${hex}  other.tgz\n`)).toMatchObject({ hex, filename: 'other.tgz' })
    expect(parseChecksum(`${hex}  dsh-fortisloop-0.1.0.tgz\r\n`)).toMatchObject({
      filename: 'dsh-fortisloop-0.1.0.tgz',
    })
    expect(() => parseChecksum(`${hex}  other.tgz\n`, 'expected.tgz')).toThrow(
      /names "other\.tgz" but "expected\.tgz"/,
    )
    for (const bad of [
      `${hex}  dsh-fortisloop-0.1.0.tgz`,
      `${hex} dsh-fortisloop-0.1.0.tgz\n`,
      `${hex} *dsh-fortisloop-0.1.0.tgz\n`,
      `${hex.toUpperCase()}  dsh-fortisloop-0.1.0.tgz\n`,
      `${hex}  a.tgz\n${hex}  b.tgz\n`,
      `short  a.tgz\n`,
    ]) {
      expect(() => parseChecksum(bad)).toThrow(/Checksum file must contain exactly one line/)
    }
  })

  it('writes and verifies the checksum file for a real tarball', async () => {
    const dir = await newTempDir()
    const assetPath = path.join(dir, 'dsh-fortisloop-0.1.0.tgz')
    const content = Buffer.from('release tarball bytes')
    await writeFile(assetPath, content)
    const written = await writeChecksumFile(assetPath)
    expect(written.hex).toBe(sha256Hex(content))
    expect(written.checksumPath).toBe(`${assetPath}.sha256`)
    expect(await readFile(written.checksumPath, 'utf8')).toBe(`${written.hex}  dsh-fortisloop-0.1.0.tgz\n`)

    const verified = await readAndVerifyChecksum(assetPath, written.checksumPath, 'dsh-fortisloop-0.1.0.tgz')
    expect(verified.assetHex).toBe(written.hex)
    expect(verified.filename).toBe('dsh-fortisloop-0.1.0.tgz')

    await writeFile(assetPath, 'tampered tarball bytes')
    await expect(
      readAndVerifyChecksum(assetPath, written.checksumPath, 'dsh-fortisloop-0.1.0.tgz'),
    ).rejects.toThrow(/Checksum mismatch|Checksum file .* records/)
    await expect(
      readAndVerifyChecksum(assetPath, written.checksumPath, 'dsh-fortisloop-0.2.0.tgz'),
    ).rejects.toThrow(/names "dsh-fortisloop-0\.1\.0\.tgz" but/)
    await expect(
      readAndVerifyChecksum(path.join(dir, 'missing.tgz'), written.checksumPath, 'dsh-fortisloop-0.1.0.tgz'),
    ).rejects.toThrow(/Release tarball not found/)
    await expect(
      readAndVerifyChecksum(dir, written.checksumPath, 'dsh-fortisloop-0.1.0.tgz'),
    ).rejects.toThrow(/not a regular file/)
    await expect(readAndVerifyChecksum(assetPath, dir, 'dsh-fortisloop-0.1.0.tgz')).rejects.toThrow(
      /Checksum file at .* is not a regular file/,
    )
  })

  it('writeReleaseChecksum locates the expected tarball by tag or explicit path', async () => {
    const dir = await newTempDir()
    const pair = changelogPair('0.2.0-rc.1', '- English change', '- 中文变更')
    await writeProject(dir, { version: '0.2.0-rc.1', english: pair.english, chinese: pair.chinese })
    const assets = await writeReleaseAssets(dir, '0.2.0-rc.1')
    // Remove the pre-written checksum so the command must create it.
    await removeDir(assets.checksumPath)

    const byDefaultTag = await writeReleaseChecksum({ cwd: dir })
    expect(byDefaultTag.assetPath).toBe(assets.assetPath)
    expect(byDefaultTag.hex).toBe(assets.hex)
    expect(await readFile(assets.checksumPath, 'utf8')).toBe(assets.checksumText)

    const explicit = await writeReleaseChecksum({ cwd: dir, tag: 'v0.2.0-rc.1', tarball: assets.assetPath })
    expect(explicit.checksumPath).toBe(assets.checksumPath)

    const wrong = path.join(dir, 'wrong-name.tgz')
    await writeFile(wrong, 'x')
    await expect(writeReleaseChecksum({ cwd: dir, tag: 'v0.2.0-rc.1', tarball: wrong })).rejects.toThrow(
      /Checksum input must be dsh-fortisloop-0\.2\.0-rc\.1\.tgz/,
    )
    await expect(writeReleaseChecksum({ cwd: dir, releaseDir: 'nowhere' })).rejects.toThrow(
      /Release tarball not found/,
    )

    const bare = await newTempDir()
    await writeFile(path.join(bare, 'package.json'), '{"name":"dsh-fortisloop"}', 'utf8')
    await expect(writeReleaseChecksum({ cwd: bare })).rejects.toThrow(/no version/)
  })
})

describe('release plan and offline preview', () => {
  it('builds the actual release plan with the checked-in notes snapshot', async () => {
    const result = await buildReleasePlan({ cwd: REPO_ROOT, tag: CURRENT_TAG })
    expect(result.plan).toEqual({
      package: 'dsh-fortisloop',
      version: CURRENT_VERSION,
      tag: CURRENT_TAG,
      prerelease: false,
      title: `DSH-FortisLoop ${CURRENT_TAG}`,
      notesFile: 'release-notes.md',
      assets: [`dsh-fortisloop-${CURRENT_VERSION}.tgz`, `dsh-fortisloop-${CURRENT_VERSION}.tgz.sha256`],
    })
    expect(result.notes).toBe(await readFile(NOTES_SNAPSHOT, 'utf8'))
    const preview = formatReleasePreview(result)
    expect(preview).toContain(`tag: ${CURRENT_TAG}`)
    expect(preview).toContain(`package version: ${CURRENT_VERSION}`)
    expect(preview).toContain('prerelease: false')
    expect(preview).toContain(`title: DSH-FortisLoop ${CURRENT_TAG}`)
    expect(preview).toContain(`- dsh-fortisloop-${CURRENT_VERSION}.tgz`)
    expect(preview).toContain(`- dsh-fortisloop-${CURRENT_VERSION}.tgz.sha256`)
    expect(preview.endsWith(`release notes:\n${result.notes}`)).toBe(true)

    // The default tag comes from package.json.
    expect((await buildReleasePlan({ cwd: REPO_ROOT })).plan.tag).toBe(CURRENT_TAG)
  })

  it('writes release-notes.md and release-plan.json to a new output directory', async () => {
    const dir = await newTempDir()
    const result = await buildReleasePlan({ cwd: REPO_ROOT, tag: CURRENT_TAG })
    const outDir = path.join(dir, 'nested', 'release')
    const files = await writeReleasePreview(outDir, result)
    expect(files.notesPath).toBe(path.join(outDir, 'release-notes.md'))
    expect(files.planPath).toBe(path.join(outDir, 'release-plan.json'))
    expect(await readFile(files.notesPath, 'utf8')).toBe(await readFile(NOTES_SNAPSHOT, 'utf8'))
    const planText = await readFile(files.planPath, 'utf8')
    expect(planText.endsWith('\n')).toBe(true)
    expect(JSON.parse(planText)).toEqual(result.plan)
  })

  it('handles a prerelease fixture, default tag, and mismatched package version', async () => {
    const dir = await newTempDir()
    const pair = changelogPair('0.2.0-rc.1', '- New preview.', '- 新增预发布。')
    await writeProject(dir, { version: '0.2.0-rc.1', english: pair.english, chinese: pair.chinese })
    const result = await buildReleasePlan({ cwd: dir })
    expect(result.plan).toMatchObject({
      version: '0.2.0-rc.1',
      tag: 'v0.2.0-rc.1',
      prerelease: true,
      title: 'DSH-FortisLoop v0.2.0-rc.1',
      assets: ['dsh-fortisloop-0.2.0-rc.1.tgz', 'dsh-fortisloop-0.2.0-rc.1.tgz.sha256'],
    })
    expect(result.notes).toBe('## English\n\n- New preview.\n\n## 简体中文\n\n- 新增预发布。\n')
    expect((await buildReleasePlan({ cwd: dir, tag: 'v0.2.0-rc.1' })).plan.tag).toBe('v0.2.0-rc.1')

    await expect(buildReleasePlan({ cwd: dir, tag: 'v0.2.0' })).rejects.toThrow(
      /does not match release tag "v0\.2\.0"/,
    )
    await expect(buildReleasePlan({ cwd: dir, tag: 'v9.9.9' })).rejects.toThrow(/does not match release tag/)
  })

  it('reports missing changelogs, missing package.json, and missing versions', async () => {
    const empty = await newTempDir()
    await expect(buildReleasePlan({ cwd: empty })).rejects.toThrow(/Cannot read package\.json/)

    const onlyPackage = await newTempDir()
    await writeFile(path.join(onlyPackage, 'package.json'), '{"name":"dsh-fortisloop","version":"0.1.0"}')
    await expect(buildReleasePlan({ cwd: onlyPackage })).rejects.toThrow(/Cannot read CHANGELOG\.en\.md/)

    const noZh = await newTempDir()
    const pair = changelogPair('0.1.0', '- x', '- x')
    await writeFile(path.join(noZh, 'package.json'), '{"name":"dsh-fortisloop","version":"0.1.0"}')
    await writeFile(path.join(noZh, 'CHANGELOG.en.md'), pair.english)
    await expect(buildReleasePlan({ cwd: noZh })).rejects.toThrow(/Cannot read CHANGELOG\.md/)

    const noVersion = await newTempDir()
    await writeFile(path.join(noVersion, 'package.json'), '{"name":"dsh-fortisloop"}')
    await expect(buildReleasePlan({ cwd: noVersion })).rejects.toThrow(/no version/)
  })
})

describe('default command runner', () => {
  it('returns stdout, stderr, and exit status from real child processes', async () => {
    const ok = runCommand(process.execPath, ['-e', 'process.stdout.write("ok")'])
    expect(ok).toEqual({ status: 0, stdout: 'ok', stderr: '' })

    const failed = runCommand(process.execPath, ['-e', 'process.stderr.write("boom"); process.exit(7)'])
    expect(failed.status).toBe(7)
    expect(failed.stderr).toBe('boom')

    const missing = runCommand('dsh-fortisloop-command-that-does-not-exist', [])
    expect(missing.status).toBeNull()
    expect(missing.stderr).toMatch(/ENOENT|not found/i)

    const dir = await newTempDir()
    const env = { ...process.env, FORTISLOOP_RUNNER_TEST: 'yes' }
    const inspected = runCommand(
      process.execPath,
      ['-e', 'process.stdout.write(process.cwd() + "|" + process.env.FORTISLOOP_RUNNER_TEST)'],
      {
        cwd: dir,
        env,
      },
    )
    expect(inspected.stdout.endsWith('|yes')).toBe(true)
    expect(path.resolve(inspected.stdout.slice(0, inspected.stdout.lastIndexOf('|')))).toBe(path.resolve(dir))
  })
})
