import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { CHANGELOG_EN_FILE, CHANGELOG_ZH_FILE, sha256Hex } from '../../scripts/release-lib.mjs'
import { PACKAGE_VERSION } from '../../scripts/doc-version.mjs'

export const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url))
export const CHANGELOG_EN = path.join(REPO_ROOT, CHANGELOG_EN_FILE)
export const CHANGELOG_ZH = path.join(REPO_ROOT, CHANGELOG_ZH_FILE)
export const CURRENT_VERSION = PACKAGE_VERSION
export const CURRENT_TAG = `v${CURRENT_VERSION}`
export const NOTES_SNAPSHOT = path.join(REPO_ROOT, `tests/release/fixtures/${CURRENT_TAG}-release-notes.md`)
export const PREVIOUS_VERSION = '0.1.0'
export const PREVIOUS_TAG = `v${PREVIOUS_VERSION}`
export const PREVIOUS_RELEASE_DATE = '2026-12-28'
export const PREVIOUS_NOTES_SNAPSHOT = path.join(
  REPO_ROOT,
  `tests/release/fixtures/${PREVIOUS_TAG}-release-notes.md`,
)
export const RELEASE_SCRIPT = path.join(REPO_ROOT, 'scripts/release.mjs')
export const VERIFY_PACK_SCRIPT = path.join(REPO_ROOT, 'scripts/verify-pack.mjs')

export async function makeTempDir(prefix = 'fortisloop-release-test-'): Promise<string> {
  return mkdtemp(path.join(tmpdir(), prefix))
}

export async function removeDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true })
}

export function changelogPair(
  version: string,
  englishBody: string,
  chineseBody: string,
  unreleasedEnglish = 'No unreleased changes.',
  unreleasedChinese = '暂无未发布变更。',
): { english: string; chinese: string } {
  return {
    english: `# Changelog\n\n## [Unreleased]\n\n${unreleasedEnglish}\n\n## [${version}]\n\n${englishBody}\n`,
    chinese: `# 更新日志\n\n## [Unreleased]\n\n${unreleasedChinese}\n\n## [${version}]\n\n${chineseBody}\n`,
  }
}

export interface ProjectFixture {
  version?: string
  name?: string
  english: string
  chinese: string
}

export async function writeProject(dir: string, fixture: ProjectFixture): Promise<void> {
  await mkdir(dir, { recursive: true })
  const version = fixture.version ?? CURRENT_VERSION
  await writeFile(
    path.join(dir, 'package.json'),
    `${JSON.stringify({ name: fixture.name ?? 'dsh-fortisloop', version }, null, 2)}\n`,
    'utf8',
  )
  await writeFile(path.join(dir, CHANGELOG_EN_FILE), fixture.english, 'utf8')
  await writeFile(path.join(dir, CHANGELOG_ZH_FILE), fixture.chinese, 'utf8')
}

export interface ReleaseAssets {
  releaseDir: string
  assetPath: string
  checksumPath: string
  tarballName: string
  checksumName: string
  tarballContent: Buffer
  hex: string
  checksumText: string
}

export function checksumTextFor(content: Uint8Array, filename: string): string {
  return `${sha256Hex(content)}  ${filename}\n`
}

export async function writeReleaseAssets(
  projectDir: string,
  version: string,
  options: { releaseDir?: string | undefined; content?: Buffer | string } = {},
): Promise<ReleaseAssets> {
  const releaseDir = path.join(projectDir, options.releaseDir ?? 'dist/release')
  await mkdir(releaseDir, { recursive: true })
  const tarballName = `dsh-fortisloop-${version}.tgz`
  const checksumName = `${tarballName}.sha256`
  const tarballContent = Buffer.from(options.content ?? `fake tarball for DSH-FortisLoop ${version}\n`)
  const hex = sha256Hex(tarballContent)
  const checksumText = `${hex}  ${tarballName}\n`
  const assetPath = path.join(releaseDir, tarballName)
  const checksumPath = path.join(releaseDir, checksumName)
  await writeFile(assetPath, tarballContent)
  await writeFile(checksumPath, checksumText, 'utf8')
  return {
    releaseDir,
    assetPath,
    checksumPath,
    tarballName,
    checksumName,
    tarballContent,
    hex,
    checksumText,
  }
}
