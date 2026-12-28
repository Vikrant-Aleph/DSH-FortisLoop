#!/usr/bin/env node
/**
 * Verify the installable DSH-FortisLoop tarball without leaving artifacts in
 * the repository.
 *
 * `pnpm pack:check` runs this after `pnpm build`. The script packs into a
 * temporary directory, unpacks the tar headers in memory, and checks the
 * filename, manifest metadata, required/forbidden files, exports, the ESM
 * import graph starting at dist/index.js, the SVG brand asset, and the WebP
 * plugin icon. `--tarball
 * <path>` verifies an existing tarball instead of packing a new one.
 */

import { spawnSync } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { gunzipSync } from 'node:zlib'

import { PACKAGE_NAME, parseReleaseVersion } from './release-lib.mjs'

const REPO_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const MAX_ASSET_BYTES = 256 * 1024

const REQUIRED_PACKAGE_FILES = [
  'package.json',
  'dist/index.js',
  'client/client.js',
  'cordis.patch.yml',
  'locale/en.json',
  'locale/zh.json',
  'docs/DETAIL.md',
  'docs/DETAIL.en.md',
  'docs/architecture.md',
  'docs/architecture.en.md',
  'docs/usage.md',
  'docs/usage.en.md',
  'CONTRIBUTING.md',
  'CONTRIBUTING.en.md',
  'assets/fortisloop.svg',
  'icon.webp',
  'README.md',
  'README.en.md',
  'CHANGELOG.md',
  'CHANGELOG.en.md',
  'LICENSE',
]

const FORBIDDEN_PREFIXES = [
  'src/',
  'tests/',
  'scripts/',
  '.github/',
  'node_modules/',
  'coverage/',
  '.tmp/',
  'tmp/',
  '.vitest/',
  '.git/',
  'dist/release/',
  'dist/release-preview/',
  'docs/previews/',
]

const FORBIDDEN_BASENAMES = new Set([
  'biome.json',
  'tsconfig.json',
  'tsconfig.build.json',
  'vitest.config.ts',
  'vitest.host.config.ts',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  '.editorconfig',
  '.gitignore',
  '.gitattributes',
])

function readCString(buffer, start, length) {
  const slice = buffer.subarray(start, start + length)
  const zero = slice.indexOf(0)
  return slice.subarray(0, zero === -1 ? slice.length : zero).toString('utf8')
}

function readPaxPath(data) {
  let position = 0
  let pathValue = null
  while (position < data.length) {
    const space = data.indexOf(0x20, position)
    if (space === -1) break
    const recordLength = Number.parseInt(data.subarray(position, space).toString('ascii'), 10)
    if (!Number.isFinite(recordLength) || recordLength <= 0 || position + recordLength > data.length) break
    const record = data.subarray(space + 1, position + recordLength - 1).toString('utf8')
    if (record.startsWith('path=')) pathValue = record.slice('path='.length)
    position += recordLength
  }
  return pathValue
}

/**
 * Read regular-file entries from a gzipped tar in memory. Ustar prefix,
 * GNU long names, and PAX path records are understood; directory and
 * metadata entries are skipped. Entry safety is checked separately.
 */
export function readTarballEntries(gzipBuffer) {
  let buffer
  try {
    buffer = gunzipSync(gzipBuffer)
  } catch (error) {
    throw new Error(
      `Tarball is not valid gzip data: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  const entries = []
  let offset = 0
  let pendingLongName = null
  let pendingPaxName = null
  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512)
    if (header.every((byte) => byte === 0)) break
    const rawName = readCString(header, 0, 100)
    const prefix = readCString(header, 345, 155)
    const sizeText = readCString(header, 124, 12).trim()
    if (sizeText.length > 0 && !/^[0-7]+$/.test(sizeText)) {
      throw new Error(`Tarball entry ${rawName} has an unsupported size field "${sizeText}"`)
    }
    const size = sizeText.length === 0 ? 0 : Number.parseInt(sizeText, 8)
    const typeFlag = String.fromCharCode(header[156] ?? 0)
    const dataStart = offset + 512
    const data = buffer.subarray(dataStart, dataStart + size)
    offset = dataStart + Math.ceil(size / 512) * 512
    if (typeFlag === 'x') {
      const paxPath = readPaxPath(data)
      if (paxPath !== null) pendingPaxName = paxPath
      continue
    }
    if (typeFlag === 'g') continue
    if (typeFlag === 'L') {
      pendingLongName = readCString(data, 0, data.length)
      continue
    }
    let name = prefix.length > 0 ? `${prefix}/${rawName}` : rawName
    if (pendingLongName !== null) {
      name = pendingLongName
      pendingLongName = null
    }
    if (pendingPaxName !== null) {
      name = pendingPaxName
      pendingPaxName = null
    }
    if (typeFlag === '0' || typeFlag === '\0' || typeFlag === '7') {
      entries.push({ name, size, data: Buffer.from(data) })
    }
  }
  return entries
}

/**
 * Lightweight XML-ish well-formedness check for SVG assets: a single `<svg>`
 * root, balanced tags, quoted attributes, terminated comments/CDATA/PIs, and
 * no non-whitespace text before or after the root element.
 */
export function validateSvg(text, label = 'SVG') {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const stack = []
  let rootName = null
  let closedRoot = false
  let index = 0
  while (index < source.length) {
    const lt = source.indexOf('<', index)
    if (lt === -1) {
      const rest = source.slice(index)
      if (stack.length === 0 && rest.trim() !== '') {
        throw new Error(`${label} has text outside its root <svg> element`)
      }
      break
    }
    const outsideText = source.slice(index, lt)
    if (stack.length === 0 && outsideText.trim() !== '') {
      throw new Error(
        closedRoot
          ? `${label} has content after its root <svg> element`
          : `${label} has text before its root <svg> element`,
      )
    }
    if (source.startsWith('<!--', lt)) {
      const end = source.indexOf('-->', lt + 4)
      if (end === -1) throw new Error(`${label} has an unterminated XML comment`)
      index = end + 3
      continue
    }
    if (source.startsWith('<![CDATA[', lt)) {
      if (stack.length === 0) throw new Error(`${label} has CDATA outside its root <svg> element`)
      const end = source.indexOf(']]>', lt + 9)
      if (end === -1) throw new Error(`${label} has an unterminated CDATA section`)
      index = end + 3
      continue
    }
    if (source.startsWith('<?', lt)) {
      const end = source.indexOf('?>', lt + 2)
      if (end === -1) throw new Error(`${label} has an unterminated XML processing instruction`)
      index = end + 2
      continue
    }
    if (source.startsWith('<!', lt)) {
      const end = source.indexOf('>', lt + 2)
      if (end === -1) throw new Error(`${label} has an unterminated declaration`)
      index = end + 1
      continue
    }
    let cursor = lt + 1
    let quote = null
    while (cursor < source.length) {
      const char = source[cursor]
      if (quote !== null) {
        if (char === quote) quote = null
      } else if (char === '"' || char === "'") {
        quote = char
      } else if (char === '>') {
        break
      }
      cursor += 1
    }
    if (cursor >= source.length) throw new Error(`${label} has an unterminated tag`)
    const raw = source.slice(lt + 1, cursor)
    index = cursor + 1
    if (raw.startsWith('/')) {
      const name = raw.slice(1).trim()
      const open = stack.pop()
      if (open === undefined || open !== name) {
        throw new Error(`${label} closes </${name}> without a matching open tag`)
      }
      if (stack.length === 0) closedRoot = true
      continue
    }
    const selfClosing = /\/\s*$/.test(raw)
    const trimmed = selfClosing ? raw.replace(/\/\s*$/, '').trimStart() : raw.trimStart()
    const nameMatch = /^([A-Za-z_][\w:.-]*)/.exec(trimmed)
    if (nameMatch === null) throw new Error(`${label} has a malformed tag <${raw}>`)
    const name = nameMatch[1]
    if (stack.length === 0) {
      if (rootName !== null) throw new Error(`${label} has more than one root element`)
      rootName = name
    }
    if (selfClosing) {
      if (stack.length === 0) closedRoot = true
    } else {
      stack.push(name)
    }
  }
  if (stack.length > 0) throw new Error(`${label} has an unclosed element <${stack[stack.length - 1]}>`)
  if (rootName === null) throw new Error(`${label} has no root element`)
  const localName = rootName.includes(':') ? rootName.slice(rootName.lastIndexOf(':') + 1) : rootName
  if (localName.toLowerCase() !== 'svg')
    throw new Error(`${label} must have an <svg> root element; found <${rootName}>`)
  return rootName
}

/**
 * Validate the RIFF/WebP container of a plugin icon and read its canvas and
 * alpha metadata. This checks structure rather than decoding pixels; callers
 * that require transparency should inspect the returned `hasAlpha` flag.
 */
export function validateWebp(data, label = 'WebP') {
  const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data)
  if (buffer.length < 12) throw new Error(`${label} is shorter than a RIFF header`)
  if (buffer.toString('ascii', 0, 4) !== 'RIFF') throw new Error(`${label} must start with a RIFF header`)
  if (buffer.toString('ascii', 8, 12) !== 'WEBP') throw new Error(`${label} RIFF form must be WEBP`)
  const riffSize = buffer.readUInt32LE(4)
  if (riffSize !== buffer.length - 8) {
    throw new Error(`${label} RIFF size ${riffSize} does not match its ${buffer.length - 8}-byte payload`)
  }

  let offset = 12
  let width = 0
  let height = 0
  let extended = false
  let alphaFlag = false
  let alphaChunk = false
  let hasImage = false
  let chunks = 0
  while (offset < buffer.length) {
    if (offset + 8 > buffer.length) throw new Error(`${label} has a truncated chunk header`)
    const id = buffer.toString('ascii', offset, offset + 4)
    const size = buffer.readUInt32LE(offset + 4)
    const start = offset + 8
    const end = start + size
    if (end > buffer.length) throw new Error(`${label} chunk ${id} extends past the RIFF payload`)
    chunks += 1
    if (id === 'VP8X') {
      if (extended) throw new Error(`${label} has more than one VP8X chunk`)
      if (size !== 10) throw new Error(`${label} VP8X chunk must be 10 bytes`)
      extended = true
      alphaFlag = (buffer[start] & 0x10) !== 0
      width = buffer.readUIntLE(start + 4, 3) + 1
      height = buffer.readUIntLE(start + 7, 3) + 1
    } else if (id === 'ALPH') {
      alphaChunk = true
    } else if (id === 'VP8 ') {
      if (size < 10) throw new Error(`${label} VP8 chunk is too short for a key frame`)
      if ((buffer[start] & 1) !== 0 || buffer.subarray(start + 3, start + 6).toString('hex') !== '9d012a') {
        throw new Error(`${label} VP8 chunk does not start with a key frame`)
      }
      hasImage = true
      if (!extended) {
        width = buffer.readUInt16LE(start + 6) & 0x3fff
        height = buffer.readUInt16LE(start + 8) & 0x3fff
      }
    } else if (id === 'VP8L') {
      if (size < 5 || buffer[start] !== 0x2f) throw new Error(`${label} VP8L chunk is missing its signature`)
      hasImage = true
      if (!extended) {
        const bits = buffer.readUInt32LE(start + 1)
        width = (bits & 0x3fff) + 1
        height = ((bits >>> 14) & 0x3fff) + 1
        alphaFlag = ((bits >>> 28) & 1) !== 0
      }
    } else if (id === 'ANMF') {
      hasImage = true
    }
    offset = end + (size & 1)
    if (offset > buffer.length) throw new Error(`${label} chunk ${id} is missing its padding byte`)
  }
  if (chunks === 0) throw new Error(`${label} has no image chunks`)
  if (alphaChunk && !alphaFlag) throw new Error(`${label} has an ALPH chunk but no VP8X alpha flag`)
  if (!hasImage) throw new Error(`${label} has no image data`)
  if (width <= 0 || height <= 0) throw new Error(`${label} has no canvas dimensions`)
  return { width, height, hasAlpha: alphaFlag }
}

function collectExportTargets(value, targets) {
  if (typeof value === 'string') {
    targets.add(value)
  } else if (Array.isArray(value)) {
    for (const item of value) collectExportTargets(item, targets)
  } else if (value !== null && typeof value === 'object') {
    for (const item of Object.values(value)) collectExportTargets(item, targets)
  }
}

function exportPatternMatches(pattern, relative) {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]+')
  return new RegExp(`^${escaped}$`).test(relative)
}

/**
 * Validate the in-memory contents of a tarball against the repository's
 * package.json. Throws one aggregated error listing every problem found.
 */
export function validatePackedEntries(entries, rootPackage) {
  const problems = []
  const files = new Map()
  for (const entry of entries) {
    if (files.has(entry.name)) problems.push(`duplicate tar entry: ${entry.name}`)
    files.set(entry.name, entry.data)
  }

  const relativeFiles = []
  for (const name of files.keys()) {
    if (!name.startsWith('package/')) {
      problems.push(`tar entry is outside package/: ${name}`)
      continue
    }
    const relative = name.slice('package/'.length)
    const segments = relative.split('/')
    if (
      relative.length === 0 ||
      name.includes('\\') ||
      segments.some((segment) => segment === '' || segment === '.' || segment === '..')
    ) {
      problems.push(`unsafe tar entry path: ${name}`)
      continue
    }
    relativeFiles.push(relative)
  }
  for (const required of REQUIRED_PACKAGE_FILES) {
    if (!files.has(`package/${required}`))
      problems.push(`required file is missing from the tarball: package/${required}`)
  }
  for (const relative of relativeFiles) {
    const forbiddenPrefix = FORBIDDEN_PREFIXES.find((prefix) => relative.startsWith(prefix))
    if (forbiddenPrefix !== undefined) {
      problems.push(`development file must not be packed: package/${relative}`)
      continue
    }
    if (FORBIDDEN_BASENAMES.has(relative) || /\.tgz(?:\.sha256)?$/.test(relative)) {
      problems.push(`development file must not be packed: package/${relative}`)
    }
  }

  const packageEntry = files.get('package/package.json')
  let packedPackage = null
  if (packageEntry !== undefined) {
    try {
      packedPackage = JSON.parse(packageEntry.toString('utf8'))
    } catch {
      problems.push('package/package.json is not valid JSON')
    }
  }
  if (packedPackage !== null && (typeof packedPackage !== 'object' || Array.isArray(packedPackage))) {
    problems.push('package/package.json must contain a JSON object')
    packedPackage = null
  }
  if (packedPackage !== null) {
    if (packedPackage.name !== PACKAGE_NAME) {
      problems.push(
        `packed package name must be "${PACKAGE_NAME}", found ${JSON.stringify(packedPackage.name)}`,
      )
    }
    if (typeof packedPackage.version !== 'string') {
      problems.push('packed package.json is missing a string "version"')
    } else {
      try {
        parseReleaseVersion(packedPackage.version, 'packed package.json version')
      } catch (error) {
        problems.push(error instanceof Error ? error.message : String(error))
      }
      if (packedPackage.version !== rootPackage.version) {
        problems.push(
          `packed package version "${packedPackage.version}" differs from the repository package.json version "${String(rootPackage.version)}"`,
        )
      }
    }
    if (packedPackage.type !== 'module') problems.push('packed package.json "type" must be "module"')
    if (packedPackage.main !== './dist/index.js')
      problems.push('packed package.json "main" must be "./dist/index.js"')
    if (!isDeepStrictEqual(packedPackage.description, rootPackage.description)) {
      problems.push('packed package.json "description" differs from the repository package.json')
    }
    if (!isDeepStrictEqual(packedPackage.exports, rootPackage.exports)) {
      problems.push('packed package.json "exports" differs from the repository package.json')
    }
    if (!isDeepStrictEqual(packedPackage.dsh, rootPackage.dsh)) {
      problems.push('packed package.json "dsh" metadata differs from the repository package.json')
    }
    if (!isDeepStrictEqual(packedPackage.files, rootPackage.files)) {
      problems.push('packed package.json "files" list differs from the repository package.json')
    }
    if (!isDeepStrictEqual(packedPackage.engines, rootPackage.engines)) {
      problems.push('packed package.json "engines" differs from the repository package.json')
    }

    const targets = new Set()
    collectExportTargets(packedPackage.exports, targets)
    for (const target of targets) {
      if (!target.startsWith('./')) continue
      if (target.includes('*')) {
        const pattern = target.slice(2)
        if (!relativeFiles.some((relative) => exportPatternMatches(pattern, relative))) {
          problems.push(`export pattern ${JSON.stringify(target)} matches no packed file`)
        }
        continue
      }
      if (!files.has(`package/${target.slice(2)}`)) {
        problems.push(`export target ${JSON.stringify(target)} is missing from the tarball`)
      }
    }
    const patch = packedPackage.dsh?.bundle?.patch
    if (typeof patch === 'string' && patch.startsWith('./') && !files.has(`package/${patch.slice(2)}`)) {
      problems.push(`dsh.bundle.patch target ${JSON.stringify(patch)} is missing from the tarball`)
    }
  }

  // The compiled entry and every relative module it imports must be packed.
  const entryName = 'package/dist/index.js'
  const entryData = files.get(entryName)
  if (entryData !== undefined) {
    const queue = [entryName]
    const visited = new Set(queue)
    const importPattern = /(?:from\s*|import\s*\(?\s*)['"](\.[^'"]+)['"]/g
    while (queue.length > 0) {
      const currentName = queue.shift()
      const content = files.get(currentName)?.toString('utf8') ?? ''
      for (const match of content.matchAll(importPattern)) {
        const specifier = match[1]
        const target = path.posix.normalize(path.posix.join(path.posix.dirname(currentName), specifier))
        if (!target.startsWith('package/')) {
          problems.push(`${currentName} imports unsafe path ${specifier}`)
          continue
        }
        if (!files.has(target)) {
          problems.push(`${currentName} imports ${specifier}, but ${target} is missing from the tarball`)
          continue
        }
        if (!visited.has(target)) {
          visited.add(target)
          queue.push(target)
        }
      }
    }
  }

  const brandSvg = files.get('package/assets/fortisloop.svg')
  if (brandSvg !== undefined) {
    if (brandSvg.length > MAX_ASSET_BYTES) {
      problems.push(
        `package/assets/fortisloop.svg is ${brandSvg.length} bytes, above the ${MAX_ASSET_BYTES}-byte (256 KiB) limit`,
      )
    }
    try {
      validateSvg(brandSvg.toString('utf8'), 'package/assets/fortisloop.svg')
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error))
    }
  }
  const icon = files.get('package/icon.webp')
  if (icon !== undefined) {
    if (icon.length > MAX_ASSET_BYTES) {
      problems.push(
        `package/icon.webp is ${icon.length} bytes, above the ${MAX_ASSET_BYTES}-byte (256 KiB) limit`,
      )
    }
    try {
      const info = validateWebp(icon, 'package/icon.webp')
      if (!info.hasAlpha) problems.push('package/icon.webp must preserve an alpha channel')
    } catch (error) {
      problems.push(error instanceof Error ? error.message : String(error))
    }
  }

  if (problems.length > 0) {
    throw new Error(`Pack verification failed:\n- ${problems.join('\n- ')}`)
  }
  return { fileCount: relativeFiles.length, files: relativeFiles.sort() }
}

function resolvePnpmInvocation() {
  const execPath = process.env.npm_execpath
  if (typeof execPath === 'string' && execPath.length > 0) {
    if (/\.[cm]?js$/i.test(execPath)) return { command: process.execPath, args: [execPath], shell: false }
    return { command: execPath, args: [], shell: false }
  }
  return {
    command: process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
    args: [],
    shell: process.platform === 'win32',
  }
}

async function packIntoDirectory(cwd, destination) {
  const invocation = resolvePnpmInvocation()
  const result = spawnSync(
    invocation.command,
    [...invocation.args, 'pack', '--pack-destination', destination],
    {
      cwd,
      env: process.env,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      shell: invocation.shell,
    },
  )
  if (result.error) {
    throw new Error(`Unable to run pnpm pack (${invocation.command}): ${result.error.message}`)
  }
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || '').trim()
    throw new Error(`pnpm pack failed with exit code ${String(result.status)}${detail ? `:\n${detail}` : ''}`)
  }
  const tarballs = (await readdir(destination)).filter((name) => name.endsWith('.tgz'))
  if (tarballs.length !== 1) {
    throw new Error(
      `pnpm pack must create exactly one .tgz in the temporary directory; found: ${tarballs.join(', ') || 'none'}`,
    )
  }
  return path.join(destination, tarballs[0])
}

function parseVerifyPackArgs(argv) {
  let tarball
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--tarball') {
      const value = argv[index + 1]
      if (value === undefined || value.startsWith('--')) throw new Error('--tarball requires a file path')
      tarball = path.resolve(process.cwd(), value)
      index += 1
    } else if (arg === '--help' || arg === '-h') {
      return { help: true, tarball: undefined }
    } else {
      throw new Error(`Unknown argument "${arg}". Usage: node scripts/verify-pack.mjs [--tarball <path>]`)
    }
  }
  return { help: false, tarball }
}

/** Run the complete pack check from the repository root. */
export async function verifyPack({ cwd = REPO_ROOT, tarball } = {}) {
  let workingDirectory = null
  try {
    let tarballPath = tarball
    if (tarballPath === undefined) {
      try {
        const info = await stat(path.join(cwd, 'dist/index.js'))
        if (!info.isFile()) throw new Error('not a regular file')
      } catch {
        throw new Error('dist/index.js is missing; run "pnpm build" before running "pnpm pack:check"')
      }
      workingDirectory = await mkdtemp(path.join(tmpdir(), 'dsh-fortisloop-pack-'))
      tarballPath = await packIntoDirectory(cwd, workingDirectory)
    }
    const rootPackage = JSON.parse(await readFile(path.join(cwd, 'package.json'), 'utf8'))
    const expectedName = `${PACKAGE_NAME}-${String(rootPackage.version)}.tgz`
    if (path.basename(tarballPath) !== expectedName) {
      throw new Error(
        `Unexpected tarball filename "${path.basename(tarballPath)}"; expected "${expectedName}" from package.json`,
      )
    }
    const entries = readTarballEntries(await readFile(tarballPath))
    const result = validatePackedEntries(entries, rootPackage)
    return { tarball: path.basename(tarballPath), ...result }
  } finally {
    if (workingDirectory !== null) await rm(workingDirectory, { recursive: true, force: true })
  }
}

async function main() {
  const options = parseVerifyPackArgs(process.argv.slice(2))
  if (options.help === true) {
    process.stdout.write('Usage: node scripts/verify-pack.mjs [--tarball <path>]\n')
    return
  }
  const result = await verifyPack({ tarball: options.tarball })
  process.stdout.write(`verify-pack: OK — ${result.tarball} (${result.fileCount} files)\n`)
  process.stdout.write(`  files: ${result.files.join(', ')}\n`)
}

const invokedPath = process.argv[1] === undefined ? null : path.resolve(process.argv[1])
if (invokedPath !== null && invokedPath === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`verify-pack: ${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = 1
  })
}
