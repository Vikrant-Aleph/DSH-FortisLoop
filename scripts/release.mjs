#!/usr/bin/env node
/**
 * DSH-FortisLoop release command line.
 *
 *   preview  offline preview of the bilingual Release Notes and asset manifest
 *   verify   strict offline validation of tag, package version, and changelogs
 *   publish  CI-only idempotent GitHub Release publishing through `gh`
 *   checksum write the standard `<sha256>  <tarball filename>` checksum file
 *
 * All heavy lifting lives in `release-lib.mjs`, which is shared with the tests
 * and imported by the release workflow through this shell.
 */

import path from 'node:path'
import process from 'node:process'
import { parseArgs } from 'node:util'

import {
  DEFAULT_RELEASE_DIR,
  ReleaseError,
  assertTagMatchesHead,
  buildReleasePlan,
  formatReleasePreview,
  publishRelease,
  writeReleaseChecksum,
  writeReleasePreview,
} from './release-lib.mjs'

const USAGE = `Usage:
  node scripts/release.mjs preview [tag] [--out-dir <dir>]
  node scripts/release.mjs verify [tag] [--require-tag]
  node scripts/release.mjs checksum [tarball] [--tag <tag>] [--release-dir <dir>]
  node scripts/release.mjs publish --tag <tag> [--notes-file <path>] [--asset <path>]
                                      [--checksum <path>] [--release-dir <dir>]

The tag defaults to v<package.json version>. A tag must be vX.Y.Z with an optional
SemVer prerelease (for example v0.2.0-rc.1); build metadata is rejected.

preview and verify are offline: they read package.json and both changelogs and
never call git or gh. preview --out-dir writes release-notes.md and
release-plan.json. verify --require-tag additionally proves that the local tag
points at the checked-out HEAD.

publish is allowed only inside CI (CI=true) and needs the pushed tag at HEAD,
the built tarball, its .sha256 file, and the generated notes file. It uses the
GitHub CLI with the built-in token from GH_TOKEN/GITHUB_TOKEN (or gh's own
login). An identical complete release is skipped; a draft, partial, or
different release is reported as a conflict and is never overwritten.
`

const OPTIONS = {
  'out-dir': { type: 'string' },
  tag: { type: 'string' },
  'notes-file': { type: 'string' },
  asset: { type: 'string' },
  checksum: { type: 'string' },
  'release-dir': { type: 'string' },
  'require-tag': { type: 'boolean', default: false },
  help: { type: 'boolean', short: 'h', default: false },
}

function rejectOptions(command, values, allowed) {
  for (const [key, value] of Object.entries(values)) {
    if (key === 'help' || value === undefined) continue
    if (typeof value === 'boolean' && value === false) continue
    if (!allowed.includes(key)) {
      throw new ReleaseError(`Option --${key} is not valid for "${command}"`)
    }
  }
}

function assertAtMostOnePositional(command, rest) {
  if (rest.length > 1) {
    throw new ReleaseError(
      `"${command}" accepts at most one positional tag argument; unexpected: ${rest.slice(1).join(' ')}`,
    )
  }
}

function verifySummary(plan) {
  return [
    'verify: OK',
    `tag: ${plan.tag}`,
    `package version: ${plan.version}`,
    `prerelease: ${plan.prerelease}`,
    `title: ${plan.title}`,
    'assets:',
    ...plan.assets.map((asset) => `- ${asset}`),
    'release notes: English and 简体中文 present and consistent',
    '',
  ].join('\n')
}

async function runPreview(rest, values) {
  rejectOptions('preview', values, ['out-dir'])
  assertAtMostOnePositional('preview', rest)
  const cwd = process.cwd()
  const result = await buildReleasePlan({ cwd, tag: rest[0] })
  let files = null
  if (values['out-dir'] !== undefined) {
    files = await writeReleasePreview(path.resolve(cwd, values['out-dir']), result)
  }
  process.stdout.write(formatReleasePreview(result))
  if (files !== null) {
    process.stdout.write(`\nwrote ${files.notesPath}\nwrote ${files.planPath}\n`)
  }
}

async function runVerify(rest, values) {
  rejectOptions('verify', values, ['require-tag'])
  assertAtMostOnePositional('verify', rest)
  const cwd = process.cwd()
  const { plan } = await buildReleasePlan({ cwd, tag: rest[0] })
  if (values['require-tag']) assertTagMatchesHead({ tag: plan.tag, cwd })
  process.stdout.write(verifySummary(plan))
}

async function runChecksum(rest, values) {
  rejectOptions('checksum', values, ['tag', 'release-dir'])
  assertAtMostOnePositional('checksum', rest)
  const result = await writeReleaseChecksum({
    cwd: process.cwd(),
    tag: values.tag,
    releaseDir: values['release-dir'] ?? DEFAULT_RELEASE_DIR,
    tarball: rest[0],
  })
  process.stdout.write(result.text)
  process.stdout.write(`wrote ${result.checksumPath}\n`)
}

async function runPublish(rest, values) {
  rejectOptions('publish', values, ['tag', 'notes-file', 'asset', 'checksum', 'release-dir'])
  if (rest.length > 0) {
    throw new ReleaseError('publish takes no positional arguments; pass --tag <tag>')
  }
  // GitHub Actions sets CI=true for every job. This guard keeps a local
  // checkout from accidentally spending a maintainer's gh credentials.
  if (process.env.CI !== 'true') {
    throw new ReleaseError(
      'publish is only allowed inside CI (CI=true). Push a v* tag to let the release workflow publish; preview and verify never publish',
    )
  }
  const outcome = await publishRelease({
    cwd: process.cwd(),
    tag: values.tag,
    notesFile: values['notes-file'],
    asset: values.asset,
    checksum: values.checksum,
    releaseDir: values['release-dir'] ?? DEFAULT_RELEASE_DIR,
  })
  if (outcome.action === 'skipped') {
    const suffix = outcome.url === null ? '' : ` (${outcome.url})`
    process.stdout.write(
      `release: ${outcome.tag} already exists with identical notes and assets; skipped${suffix}\n`,
    )
    return
  }
  const prerelease = outcome.prerelease ? ' as a prerelease' : ''
  process.stdout.write(`release: published ${outcome.title} (${outcome.tag})${prerelease}\n`)
}

async function main() {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    options: OPTIONS,
    allowPositionals: true,
    strict: true,
  })
  if (values.help === true) {
    process.stdout.write(USAGE)
    return
  }
  const [command, ...rest] = positionals
  if (command === undefined) {
    process.stderr.write(USAGE)
    process.exitCode = 1
    return
  }
  switch (command) {
    case 'preview':
      await runPreview(rest, values)
      break
    case 'verify':
      await runVerify(rest, values)
      break
    case 'checksum':
      await runChecksum(rest, values)
      break
    case 'publish':
      await runPublish(rest, values)
      break
    default:
      throw new ReleaseError(`Unknown command "${command}"\n\n${USAGE}`)
  }
}

main().catch((error) => {
  const usageError =
    error instanceof Error && typeof error.code === 'string' && error.code.startsWith('ERR_PARSE_ARGS')
  const detail =
    error instanceof ReleaseError || usageError
      ? error.message
      : error instanceof Error
        ? (error.stack ?? error.message)
        : String(error)
  process.stderr.write(`release: ${detail}\n`)
  process.exitCode = 1
})
