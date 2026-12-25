/**
 * Shared, offline-testable release helpers for DSH-FortisLoop.
 *
 * Everything here is host-agnostic and side-effect free unless its name says
 * otherwise. `scripts/release.mjs` is the thin command-line shell; the CI and
 * release workflows call that shell, and tests exercise this module directly
 * with injected command runners instead of a real `git` or `gh`.
 */

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import semver from 'semver'

export const PACKAGE_NAME = 'dsh-fortisloop'
export const RELEASE_TITLE_PREFIX = 'DSH-FortisLoop'
export const DEFAULT_RELEASE_DIR = 'dist/release'
export const NOTES_FILE_NAME = 'release-notes.md'
export const PLAN_FILE_NAME = 'release-plan.json'
export const CHANGELOG_EN_FILE = 'CHANGELOG.en.md'
export const CHANGELOG_ZH_FILE = 'CHANGELOG.md'
/** Fields requested from `gh release view --json` when checking an existing release. */
export const RELEASE_VIEW_FIELDS = 'name,isDraft,isPrerelease,tagName,body,assets,url'

/** A validation or release-flow failure with a message that is safe to show to a maintainer. */
export class ReleaseError extends Error {
  constructor(message) {
    super(message)
    this.name = 'ReleaseError'
  }
}

function describeError(error) {
  return error instanceof Error ? error.message : String(error)
}

/** Release versions are `X.Y.Z` with an optional SemVer prerelease; build metadata is not supported. */
const RELEASE_VERSION_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?$/

function versionProblem(version) {
  if (typeof version !== 'string' || version.length === 0) {
    return 'expected a full SemVer version such as 0.1.0 or 0.2.0-rc.1'
  }
  if (version.includes('+')) {
    return 'build metadata is not supported for release versions or tags; use X.Y.Z or X.Y.Z-prerelease'
  }
  if (!RELEASE_VERSION_PATTERN.test(version) || semver.valid(version) !== version) {
    return 'expected X.Y.Z with an optional SemVer prerelease (for example 0.1.0 or 0.2.0-rc.1), without a "v" prefix, leading-zero identifiers, extra components, or build metadata'
  }
  return null
}

/**
 * Validate one full release version. Prereleases such as `0.2.0-rc.1` are valid
 * and flagged with `semver.prerelease`; build metadata is rejected explicitly
 * because release tags and asset names must identify exactly one release.
 */
export function parseReleaseVersion(version, label = 'Release version') {
  const problem = versionProblem(version)
  if (problem !== null) {
    throw new ReleaseError(`${label} ${JSON.stringify(version)} is invalid: ${problem}`)
  }
  return { version, prerelease: semver.prerelease(version) !== null }
}

/** Validate a `vX.Y.Z[-prerelease]` tag and return its version and prerelease flag. */
export function parseReleaseTag(tag) {
  if (typeof tag !== 'string' || !tag.startsWith('v') || tag.length < 2) {
    throw new ReleaseError(
      `Release tag ${JSON.stringify(tag)} is invalid: expected "v" followed by a full SemVer version (for example v0.1.0 or v0.2.0-rc.1)`,
    )
  }
  const version = tag.slice(1)
  const problem = versionProblem(version)
  if (problem !== null) {
    throw new ReleaseError(`Release tag "${tag}" is invalid: ${problem}`)
  }
  return { tag, version, prerelease: semver.prerelease(version) !== null }
}

/** Release asset names are derived only from the package name and the validated version. */
export function releaseAssetNames(version) {
  const tarball = `${PACKAGE_NAME}-${version}.tgz`
  return { tarball, checksum: `${tarball}.sha256` }
}

/** Normalize CRLF and lone CR line endings to LF. */
export function normalizeNewlines(text) {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

function isBlankLine(line) {
  return line.trim() === ''
}

function trimBlankEdges(lines) {
  let start = 0
  let end = lines.length
  while (start < end && isBlankLine(lines[start])) start += 1
  while (end > start && isBlankLine(lines[end - 1])) end -= 1
  return lines.slice(start, end)
}

/** CommonMark reference-link definitions such as `[Unreleased]: https://example.test/compare`. */
const REFERENCE_DEFINITION_PATTERN =
  /^ {0,3}\[[^\]\n]+\]:[ \t]*(?:<[^>\n]*>|\S+)(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?[ \t]*$/

/**
 * Remove trailing footer reference-link definitions from the end of a section
 * body. Such definitions are Markdown plumbing, not release-note content.
 */
function stripFooterReferenceDefinitions(lines) {
  const body = [...lines]
  // Only definitions outside code fences are footer plumbing; fenced text is content.
  const outsideFence = new Array(body.length).fill(true)
  let fence = null
  for (let index = 0; index < body.length; index += 1) {
    const line = body[index]
    if (fence !== null) {
      outsideFence[index] = false
      if (closesFence(line, fence)) fence = null
      continue
    }
    const opened = openingFence(line)
    if (opened !== null) {
      fence = opened
      outsideFence[index] = false
    }
  }
  let end = body.length
  while (end > 0 && isBlankLine(body[end - 1])) end -= 1
  for (;;) {
    let candidate = end
    while (candidate > 0 && isBlankLine(body[candidate - 1])) candidate -= 1
    if (
      candidate === 0 ||
      outsideFence[candidate - 1] !== true ||
      !REFERENCE_DEFINITION_PATTERN.test(body[candidate - 1])
    ) {
      break
    }
    end = candidate - 1
  }
  while (end > 0 && isBlankLine(body[end - 1])) end -= 1
  return body.slice(0, end)
}

function isLevelTwoHeading(line) {
  return /^ {0,3}##(?:[ \t]|$)/.test(line)
}

function openingFence(line) {
  const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
  if (match === null) return null
  const marker = match[1]
  // CommonMark: a backtick fence's info string may not contain backticks.
  if (marker[0] === '`' && match[2].includes('`')) return null
  return { char: marker[0], length: marker.length }
}

function closesFence(line, fence) {
  const trimmed = line.replace(/^ {0,3}/, '').replace(/[ \t]+$/, '')
  if (trimmed.length < fence.length) return false
  for (const char of trimmed) {
    if (char !== fence.char) return false
  }
  return true
}

/**
 * Parse a release heading outside code fences. Returns `null` for ordinary H2
 * headings; throws for malformed release-like headings. Labels are matched
 * verbatim: `0.1.0`, `0.1.00`, and `0.1.0-rc.1` can never stand in for one
 * another.
 */
function parseReleaseHeading(line, file, lineNumber) {
  const headingText = line.replace(/^ {0,3}##[ \t]+/, '').trimEnd()
  if (!headingText.startsWith('[')) return null
  const match = /^\[([^\]\n]+)\](?:[ \t]+-[ \t]+(\d{4}-\d{2}-\d{2}))?[ \t]*$/.exec(headingText)
  if (match === null) {
    throw new ReleaseError(
      `Malformed changelog release heading at ${file}:${lineNumber}: expected "## [Unreleased]" or "## [X.Y.Z] - YYYY-MM-DD" (the date is optional)`,
    )
  }
  const label = match[1]
  const date = match[2] ?? null
  if (date !== null) {
    const parsedDate = new Date(`${date}T00:00:00.000Z`)
    if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) {
      throw new ReleaseError(
        `Invalid date "${date}" in changelog heading at ${file}:${lineNumber}; use a real calendar date written as YYYY-MM-DD`,
      )
    }
  }
  if (label === 'Unreleased') {
    if (date !== null) {
      throw new ReleaseError(`Changelog heading [Unreleased] at ${file}:${lineNumber} must not have a date`)
    }
    return { label, version: null, unreleased: true, date: null }
  }
  const problem = versionProblem(label)
  if (problem !== null) {
    throw new ReleaseError(
      `Invalid version heading [${label}] at ${file}:${lineNumber}: ${problem}. Use the exact release version without a "v" prefix`,
    )
  }
  return { label, version: label, unreleased: false, date }
}

/**
 * Parse one changelog into its release entries. Only H2 headings outside code
 * fences delimit sections; section bodies keep their original Markdown with
 * only outer blank lines and trailing footer reference definitions removed.
 */
export function parseChangelog(text, file = 'changelog') {
  const normalized = normalizeNewlines(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)
  const lines = normalized.split('\n')
  const entries = []
  const seen = new Map()
  let fence = null
  let current = null

  const finish = () => {
    if (current === null) return
    const body = trimBlankEdges(stripFooterReferenceDefinitions(current.lines)).join('\n')
    entries.push({
      label: current.label,
      version: current.version,
      unreleased: current.unreleased,
      date: current.date,
      line: current.line,
      body,
    })
    current = null
  }

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    if (fence !== null) {
      if (current !== null) current.lines.push(line)
      if (closesFence(line, fence)) fence = null
      continue
    }
    const opened = openingFence(line)
    if (opened !== null) {
      fence = opened
      if (current !== null) current.lines.push(line)
      continue
    }
    if (!isLevelTwoHeading(line)) {
      if (current !== null) current.lines.push(line)
      continue
    }
    const heading = parseReleaseHeading(line, file, index + 1)
    finish()
    if (heading === null) continue
    const firstLine = seen.get(heading.label)
    if (firstLine !== undefined) {
      throw new ReleaseError(
        `Duplicate changelog heading for [${heading.label}] at ${file}:${index + 1}; the first occurrence is at line ${firstLine}`,
      )
    }
    seen.set(heading.label, index + 1)
    current = { ...heading, line: index + 1, lines: [] }
  }
  finish()
  return entries
}

/**
 * Compose the final Release Notes body verbatim from the two changelog
 * sections. The only added text is the two language headings; the result ends
 * with exactly one newline.
 */
export function composeReleaseNotes(englishBody, chineseBody) {
  const english = trimBlankEdges(
    normalizeNewlines(typeof englishBody === 'string' ? englishBody : '').split('\n'),
  ).join('\n')
  const chinese = trimBlankEdges(
    normalizeNewlines(typeof chineseBody === 'string' ? chineseBody : '').split('\n'),
  ).join('\n')
  if (english.trim() === '')
    throw new ReleaseError('English release notes are empty; refusing to compose half notes')
  if (chinese.trim() === '')
    throw new ReleaseError('Chinese release notes are empty; refusing to compose half notes')
  return `## English\n\n${english}\n\n## 简体中文\n\n${chinese}\n`
}

/**
 * Extract the target version from both changelogs and compose the final
 * bilingual notes. Missing sections, empty sections, duplicate headings,
 * inconsistent heading sets between languages, and invalid versions all fail
 * before any notes are returned.
 */
export function extractReleaseNotes({
  version,
  english,
  chinese,
  englishFile = CHANGELOG_EN_FILE,
  chineseFile = CHANGELOG_ZH_FILE,
}) {
  const target = parseReleaseVersion(version)
  const englishEntries = parseChangelog(english, englishFile)
  const chineseEntries = parseChangelog(chinese, chineseFile)
  const englishEntry = englishEntries.find((entry) => entry.version === target.version)
  const chineseEntry = chineseEntries.find((entry) => entry.version === target.version)
  if (englishEntry === undefined || chineseEntry === undefined) {
    const missingFrom = []
    if (englishEntry === undefined) missingFrom.push(englishFile)
    if (chineseEntry === undefined) missingFrom.push(chineseFile)
    throw new ReleaseError(
      `Release notes for version ${target.version} are missing from ${missingFrom.join(' and ')}. Add the same "## [${target.version}]" heading with notes to both ${englishFile} and ${chineseFile}`,
    )
  }
  const englishLabels = new Set(englishEntries.map((entry) => entry.label))
  const chineseLabels = new Set(chineseEntries.map((entry) => entry.label))
  const onlyEnglish = [...englishLabels].filter((label) => !chineseLabels.has(label))
  const onlyChinese = [...chineseLabels].filter((label) => !englishLabels.has(label))
  if (onlyEnglish.length > 0 || onlyChinese.length > 0) {
    const parts = []
    if (onlyEnglish.length > 0) parts.push(`only in ${englishFile}: ${onlyEnglish.join(', ')}`)
    if (onlyChinese.length > 0) parts.push(`only in ${chineseFile}: ${onlyChinese.join(', ')}`)
    throw new ReleaseError(
      `Changelog headings are inconsistent between ${englishFile} and ${chineseFile} (${parts.join('; ')}). Every release section and Unreleased must exist in both languages with the same headings`,
    )
  }
  for (const [entries, file] of [
    [englishEntries, englishFile],
    [chineseEntries, chineseFile],
  ]) {
    for (const entry of entries) {
      if (entry.version !== null && entry.body.trim() === '') {
        throw new ReleaseError(
          `Changelog section [${entry.label}] is empty in ${file}. Release notes cannot be generated from an empty section`,
        )
      }
    }
  }
  const notes = composeReleaseNotes(englishEntry.body, chineseEntry.body)
  return {
    version: target.version,
    prerelease: target.prerelease,
    english: englishEntry.body,
    chinese: chineseEntry.body,
    notes,
  }
}

/** Read and validate the top-level package.json object. */
export async function readPackageJson(cwd) {
  const file = path.join(cwd, 'package.json')
  let raw
  try {
    raw = await readFile(file, 'utf8')
  } catch (error) {
    throw new ReleaseError(`Cannot read package.json at ${file}: ${describeError(error)}`)
  }
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new ReleaseError(`package.json at ${file} is not valid JSON`)
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ReleaseError(`package.json at ${file} must contain a JSON object`)
  }
  return parsed
}

/** The package name must be the lowercase package id and its version must equal the tag version. */
export function assertPackageMatchesTag(pkg, tagInfo) {
  if (pkg.name !== PACKAGE_NAME) {
    throw new ReleaseError(
      `package.json name must be "${PACKAGE_NAME}" because release assets are named from it; found ${JSON.stringify(pkg.name)}`,
    )
  }
  if (typeof pkg.version !== 'string') {
    throw new ReleaseError('package.json is missing a string "version" field')
  }
  const packageVersion = parseReleaseVersion(pkg.version, 'package.json version').version
  if (packageVersion !== tagInfo.version) {
    throw new ReleaseError(
      `package.json version "${packageVersion}" does not match release tag "${tagInfo.tag}" (expected "${tagInfo.version}"). Update package.json or use the matching tag`,
    )
  }
  return packageVersion
}

function requestedReleaseTag(pkg, tag) {
  if (tag !== undefined) return tag
  if (typeof pkg.version !== 'string' || pkg.version.length === 0) {
    throw new ReleaseError('No release tag was provided and package.json has no version to derive one from')
  }
  return `v${pkg.version}`
}

async function readChangelog(cwd, file) {
  try {
    return await readFile(path.join(cwd, file), 'utf8')
  } catch (error) {
    throw new ReleaseError(`Cannot read ${file}: ${describeError(error)}`)
  }
}

/**
 * Build the complete offline release plan from package.json and both
 * changelogs. This never calls git, gh, or the network; it is the single
 * source of truth shared by preview, verify, and publish.
 */
export async function buildReleasePlan({ cwd = process.cwd(), tag } = {}) {
  const pkg = await readPackageJson(cwd)
  const requestedTag = requestedReleaseTag(pkg, tag)
  const tagInfo = parseReleaseTag(requestedTag)
  assertPackageMatchesTag(pkg, tagInfo)
  // Read English first so a project with neither file gets the same clear
  // error every time instead of racing two rejected reads.
  const english = await readChangelog(cwd, CHANGELOG_EN_FILE)
  const chinese = await readChangelog(cwd, CHANGELOG_ZH_FILE)
  const extracted = extractReleaseNotes({ version: tagInfo.version, english, chinese })
  const names = releaseAssetNames(tagInfo.version)
  const plan = {
    package: PACKAGE_NAME,
    version: tagInfo.version,
    tag: tagInfo.tag,
    prerelease: tagInfo.prerelease,
    title: `${RELEASE_TITLE_PREFIX} ${tagInfo.tag}`,
    notesFile: NOTES_FILE_NAME,
    assets: [names.tarball, names.checksum],
  }
  return { plan, notes: extracted.notes, english: extracted.english, chinese: extracted.chinese }
}

/** Human-readable text printed by `release.mjs preview`; includes the full notes verbatim. */
export function formatReleasePreview({ plan, notes }) {
  const header = [
    'DSH-FortisLoop release preview (offline; nothing is published)',
    `tag: ${plan.tag}`,
    `package version: ${plan.version}`,
    `prerelease: ${plan.prerelease}`,
    `title: ${plan.title}`,
    'assets:',
    ...plan.assets.map((asset) => `- ${asset}`),
  ].join('\n')
  return `${header}\n\nrelease notes:\n${notes}`
}

/** Write release-notes.md and release-plan.json into an output directory for CI artifacts. */
export async function writeReleasePreview(outDir, { plan, notes }) {
  const directory = path.resolve(outDir)
  await mkdir(directory, { recursive: true })
  const notesPath = path.join(directory, plan.notesFile)
  const planPath = path.join(directory, PLAN_FILE_NAME)
  await writeFile(notesPath, notes, 'utf8')
  await writeFile(planPath, `${JSON.stringify(plan, null, 2)}\n`, 'utf8')
  return { notesPath, planPath }
}

/** SHA-256 of a file or string, as lowercase hex. */
export function sha256Hex(data) {
  return createHash('sha256').update(data).digest('hex')
}

/** Standard sha256sum-style line: `<64 lowercase hex>  <filename>\n`. */
export function formatChecksumLine(hex, filename) {
  return `${hex}  ${filename}\n`
}

/** Parse one checksum line and optionally require its exact filename. */
export function parseChecksum(text, expectedFilename) {
  const match = /^([0-9a-f]{64}) {2}([^\r\n]+)\n$/.exec(normalizeNewlines(text))
  if (match === null) {
    throw new ReleaseError(
      'Checksum file must contain exactly one line of "<64 lowercase hex>  <filename>" followed by a newline',
    )
  }
  const hex = match[1]
  const filename = match[2]
  if (expectedFilename !== undefined && filename !== expectedFilename) {
    throw new ReleaseError(`Checksum file names "${filename}" but "${expectedFilename}" was expected`)
  }
  return { hex, filename, text: formatChecksumLine(hex, filename) }
}

async function readRegularFile(filePath, label) {
  let info
  try {
    info = await stat(filePath)
  } catch (error) {
    throw new ReleaseError(`${label} not found at ${filePath}: ${describeError(error)}`)
  }
  if (!info.isFile()) {
    throw new ReleaseError(`${label} at ${filePath} is not a regular file`)
  }
  return readFile(filePath)
}

/** Hash one packed tarball and write `<tarball>.sha256` next to it. */
export async function writeChecksumFile(assetPath) {
  const data = await readRegularFile(assetPath, 'Release tarball')
  const filename = path.basename(assetPath)
  const hex = sha256Hex(data)
  const text = formatChecksumLine(hex, filename)
  const checksumPath = `${assetPath}.sha256`
  await writeFile(checksumPath, text, 'utf8')
  return { assetPath, checksumPath, filename, hex, text }
}

/**
 * Read a tarball and its checksum file and prove that the checksum describes
 * exactly that tarball under the expected asset filename.
 */
export async function readAndVerifyChecksum(assetPath, checksumPath, expectedFilename) {
  const asset = await readRegularFile(assetPath, 'Release tarball')
  const checksumBuffer = await readRegularFile(checksumPath, 'Checksum file')
  const checksumText = checksumBuffer.toString('utf8')
  const parsed = parseChecksum(checksumText, expectedFilename)
  const assetHex = sha256Hex(asset)
  if (parsed.hex !== assetHex) {
    throw new ReleaseError(
      `Checksum file ${checksumPath} records ${parsed.hex}, but ${assetPath} hashes to ${assetHex}. Rebuild the checksum from the packed tarball before publishing`,
    )
  }
  return { asset, assetHex, checksumText, filename: parsed.filename }
}

/**
 * CLI helper for `release.mjs checksum`: locate the expected tarball for a tag
 * (explicit path or inside the release directory), verify its filename, and
 * write its `.sha256` sibling.
 */
export async function writeReleaseChecksum({
  cwd = process.cwd(),
  tag,
  releaseDir = DEFAULT_RELEASE_DIR,
  tarball,
} = {}) {
  const pkg = await readPackageJson(cwd)
  const requestedTag = requestedReleaseTag(pkg, tag)
  const tagInfo = parseReleaseTag(requestedTag)
  assertPackageMatchesTag(pkg, tagInfo)
  const names = releaseAssetNames(tagInfo.version)
  const target =
    tarball === undefined ? path.resolve(cwd, releaseDir, names.tarball) : path.resolve(cwd, tarball)
  if (path.basename(target) !== names.tarball) {
    throw new ReleaseError(
      `Checksum input must be ${names.tarball} for tag ${tagInfo.tag}; found ${path.basename(target)}`,
    )
  }
  return writeChecksumFile(target)
}

function summarizeCommandResult(result) {
  const stderr = typeof result.stderr === 'string' ? result.stderr.trim() : ''
  if (stderr.length > 0) return stderr
  const stdout = typeof result.stdout === 'string' ? result.stdout.trim() : ''
  if (stdout.length > 0) return stdout
  return `exit status ${String(result.status)}`
}

/**
 * Default synchronous command runner. Commands are always `spawnSync` argument
 * arrays with `shell: false`; changelog or notes text is never interpolated
 * into a shell string.
 */
export function runCommand(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    env: options.env ?? process.env,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    shell: false,
  })
  if (result.error) {
    return { status: null, stdout: '', stderr: String(result.error.message ?? result.error) }
  }
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

function resolveGitRevision(runner, cwd, revision, label) {
  const result = runner('git', ['rev-parse', '--verify', '--quiet', revision], { cwd })
  if (result.status !== 0) {
    throw new ReleaseError(`Unable to ${label}: ${summarizeCommandResult(result)}`)
  }
  const sha = result.stdout.trim()
  if (sha.length === 0) {
    throw new ReleaseError(`Unable to ${label}: git returned no commit hash`)
  }
  return sha
}

/**
 * Publishing is only allowed from the checked-out commit that the local tag
 * points at. Annotated tags are dereferenced to their commit first.
 */
export function assertTagMatchesHead({ tag, cwd = process.cwd(), runner = runCommand }) {
  const showRef = runner('git', ['show-ref', '--verify', '--quiet', `refs/tags/${tag}`], { cwd })
  if (showRef.status === 1) {
    throw new ReleaseError(
      `Git tag ${tag} is missing locally. Publishing requires ${tag} to exist and point at the checked-out commit; push the tag from that commit before running the release workflow`,
    )
  }
  if (showRef.status !== 0) {
    throw new ReleaseError(`Unable to inspect local Git tag ${tag}: ${summarizeCommandResult(showRef)}`)
  }
  const tagCommit = resolveGitRevision(runner, cwd, `refs/tags/${tag}^{commit}`, `resolve Git tag ${tag}`)
  const head = resolveGitRevision(runner, cwd, 'HEAD', 'resolve HEAD')
  if (tagCommit !== head) {
    throw new ReleaseError(
      `Git tag ${tag} points at ${tagCommit}, but the checked-out HEAD is ${head}. Check out the tagged commit and re-run; the release script never publishes from a different commit`,
    )
  }
  return { tagCommit, head }
}

function normalizeNotesForComparison(text) {
  return typeof text === 'string' ? normalizeNewlines(text).replace(/[ \t\n]+$/, '') : null
}

function parseExistingRelease(tag, result) {
  if (result.status === 0) {
    let parsed
    try {
      parsed = JSON.parse(result.stdout)
    } catch {
      throw new ReleaseError(
        `gh release view ${tag} returned invalid JSON. Refusing to publish; nothing was changed`,
      )
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new ReleaseError(
        `gh release view ${tag} returned unexpected JSON. Refusing to publish; nothing was changed`,
      )
    }
    return parsed
  }
  const detail = summarizeCommandResult(result)
  if (/release not found|not found|HTTP 404/i.test(detail)) return null
  throw new ReleaseError(
    `Could not check whether a GitHub Release for ${tag} already exists: ${detail}. Nothing was published. Check GitHub CLI authentication and repository access, then retry`,
  )
}

async function verifyExistingRelease({
  view,
  plan,
  notes,
  tarballName,
  checksumName,
  expectedAssetHex,
  cwd,
  env,
  runner,
}) {
  const conflict = (detail) =>
    new ReleaseError(
      `Existing GitHub Release ${plan.tag} conflicts with the generated release: ${detail}. Nothing was changed. Inspect it with "gh release view ${plan.tag}" and follow the recovery steps in CONTRIBUTING.md; this workflow never overwrites or edits an existing release`,
    )
  if (view.isDraft !== false) throw conflict('it is a draft or its draft state is missing')
  if (view.tagName !== undefined && view.tagName !== plan.tag) {
    throw conflict(`it belongs to tag ${String(view.tagName)}`)
  }
  if (view.name !== plan.title) {
    throw conflict(`its title is ${JSON.stringify(view.name)}, expected ${JSON.stringify(plan.title)}`)
  }
  if (view.isPrerelease !== plan.prerelease) {
    throw conflict(`its prerelease flag is ${String(view.isPrerelease)}, expected ${String(plan.prerelease)}`)
  }
  if (normalizeNotesForComparison(view.body) !== normalizeNotesForComparison(notes)) {
    throw conflict('its release notes differ from the notes generated from the changelogs')
  }
  if (!Array.isArray(view.assets)) throw conflict('its assets could not be inspected')
  const names = view.assets.map((asset) =>
    asset !== null && typeof asset === 'object' ? asset.name : undefined,
  )
  const expectedNames = [tarballName, checksumName]
  const missing = expectedNames.filter((name) => !names.includes(name))
  const unexpected = names.filter((name) => !expectedNames.includes(name))
  if (missing.length > 0 || unexpected.length > 0) {
    throw conflict(
      `its assets are incomplete or different (missing: ${missing.join(', ') || 'none'}; unexpected: ${unexpected.map(String).join(', ') || 'none'})`,
    )
  }

  const downloadDir = await mkdtemp(path.join(tmpdir(), 'fortisloop-release-verify-'))
  try {
    const download = runner(
      'gh',
      [
        'release',
        'download',
        plan.tag,
        '--dir',
        downloadDir,
        '--pattern',
        tarballName,
        '--pattern',
        checksumName,
      ],
      { cwd, env },
    )
    if (download.status !== 0) {
      throw conflict(
        `its assets could not be downloaded for content verification: ${summarizeCommandResult(download)}`,
      )
    }
    let downloadedAsset
    let downloadedChecksum
    try {
      downloadedAsset = await readFile(path.join(downloadDir, tarballName))
      downloadedChecksum = await readFile(path.join(downloadDir, checksumName), 'utf8')
    } catch (error) {
      throw conflict(`its assets could not be read after download: ${describeError(error)}`)
    }
    let parsedChecksum
    try {
      parsedChecksum = parseChecksum(downloadedChecksum, tarballName)
    } catch (error) {
      throw conflict(`its checksum asset is malformed: ${describeError(error)}`)
    }
    const downloadedHex = sha256Hex(downloadedAsset)
    if (downloadedHex !== expectedAssetHex) {
      throw conflict(`its tarball asset hashes to ${downloadedHex}, expected ${expectedAssetHex}`)
    }
    if (parsedChecksum.hex !== downloadedHex) {
      throw conflict('its checksum asset does not match its own tarball asset')
    }
    return { url: typeof view.url === 'string' ? view.url : null }
  } finally {
    await rm(downloadDir, { recursive: true, force: true })
  }
}

/**
 * Publish one GitHub Release idempotently. All local validation (tag syntax,
 * package version, both changelogs, tag-at-HEAD, notes file, tarball, checksum,
 * asset names) runs before any `gh` command. An existing release is only ever
 * inspected and downloaded: complete identical releases are skipped, while
 * drafts, partial releases, and conflicts raise an explicit error without
 * editing or overwriting anything.
 */
export async function publishRelease({
  cwd = process.cwd(),
  tag,
  asset,
  checksum,
  notesFile,
  releaseDir = DEFAULT_RELEASE_DIR,
  env = process.env,
  runner = runCommand,
} = {}) {
  const resolvedTag = tag ?? env.TAG
  if (typeof resolvedTag !== 'string' || resolvedTag.length === 0) {
    throw new ReleaseError('Publishing requires a tag: pass --tag <tag> or set the TAG environment variable')
  }
  const { plan, notes } = await buildReleasePlan({ cwd, tag: resolvedTag })
  const tarballName = plan.assets[0]
  const checksumName = plan.assets[1]
  const baseDir = path.resolve(cwd, releaseDir)
  const assetPath = asset === undefined ? path.join(baseDir, tarballName) : path.resolve(cwd, asset)
  const checksumPath = checksum === undefined ? path.join(baseDir, checksumName) : path.resolve(cwd, checksum)
  if (path.basename(assetPath) !== tarballName) {
    throw new ReleaseError(
      `Release asset filename must be ${tarballName} for tag ${plan.tag}; found ${path.basename(assetPath)}`,
    )
  }
  if (path.basename(checksumPath) !== checksumName) {
    throw new ReleaseError(
      `Checksum filename must be ${checksumName} for tag ${plan.tag}; found ${path.basename(checksumPath)}`,
    )
  }

  // Git identity is checked before any GitHub API call.
  assertTagMatchesHead({ tag: plan.tag, cwd, runner })

  let temporaryNotesDir = null
  try {
    let notesPath
    if (notesFile !== undefined) {
      notesPath = path.resolve(cwd, notesFile)
      let onDisk
      try {
        onDisk = await readFile(notesPath, 'utf8')
      } catch (error) {
        throw new ReleaseError(`Cannot read release notes file ${notesPath}: ${describeError(error)}`)
      }
      if (onDisk !== notes) {
        throw new ReleaseError(
          `Release notes file ${notesPath} is stale or differs from the notes generated from ${CHANGELOG_EN_FILE} and ${CHANGELOG_ZH_FILE}. Re-run the offline preview and use its release-notes.md without editing it`,
        )
      }
    } else {
      temporaryNotesDir = await mkdtemp(path.join(tmpdir(), 'fortisloop-release-notes-'))
      notesPath = path.join(temporaryNotesDir, NOTES_FILE_NAME)
      await writeFile(notesPath, notes, 'utf8')
    }

    const verified = await readAndVerifyChecksum(assetPath, checksumPath, tarballName)

    const viewResult = runner('gh', ['release', 'view', plan.tag, '--json', RELEASE_VIEW_FIELDS], {
      cwd,
      env,
    })
    const existing = parseExistingRelease(plan.tag, viewResult)
    if (existing !== null) {
      const outcome = await verifyExistingRelease({
        view: existing,
        plan,
        notes,
        tarballName,
        checksumName,
        expectedAssetHex: verified.assetHex,
        cwd,
        env,
        runner,
      })
      return {
        action: 'skipped',
        tag: plan.tag,
        title: plan.title,
        prerelease: plan.prerelease,
        url: outcome.url,
      }
    }

    const createArgs = [
      'release',
      'create',
      plan.tag,
      '--verify-tag',
      '--title',
      plan.title,
      '--notes-file',
      notesPath,
    ]
    if (plan.prerelease) createArgs.push('--prerelease')
    createArgs.push(assetPath, checksumPath)
    const created = runner('gh', createArgs, { cwd, env })
    if (created.status !== 0) {
      throw new ReleaseError(
        `gh release create ${plan.tag} failed: ${summarizeCommandResult(created)}. If GitHub partially created the release, inspect it with "gh release view ${plan.tag}" and follow the recovery steps in CONTRIBUTING.md; this script never overwrites or edits an existing release, and re-running is safe only when the existing release is complete and identical`,
      )
    }
    return { action: 'created', tag: plan.tag, title: plan.title, prerelease: plan.prerelease, url: null }
  } finally {
    if (temporaryNotesDir !== null) await rm(temporaryNotesDir, { recursive: true, force: true })
  }
}
