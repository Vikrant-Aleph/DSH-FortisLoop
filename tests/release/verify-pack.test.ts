import { spawnSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { gzipSync } from 'node:zlib'

import {
  readTarballEntries,
  validatePackedEntries,
  validateSvg,
  validateWebp,
  verifyPack,
} from '../../scripts/verify-pack.mjs'
import { REPO_ROOT, VERIFY_PACK_SCRIPT, makeTempDir, removeDir } from './helpers.js'

interface RootPackage {
  name?: unknown
  version?: unknown
  type?: unknown
  main?: unknown
  exports: Record<string, unknown>
  dsh: { bundle?: { patch?: unknown }; [key: string]: unknown }
  engines: Record<string, unknown>
  [key: string]: unknown
}

interface PackedEntry {
  name: string
  size: number
  data: Buffer
}

const tempDirs: string[] = []

async function newTempDir(): Promise<string> {
  const dir = await makeTempDir('fortisloop-pack-test-')
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(removeDir))
})

const VALID_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><g><path d="M0 0h24v24H0z"/></g></svg>'
const VALID_WEBP_ALPHA = Buffer.from(
  'UklGRloAAABXRUJQVlA4WAoAAAAQAAAAAgAAAQAAQUxQSAcAAAAAgICAgICAAFZQOCAsAAAAsAEAnQEqAwACAAFAJiWgAnS6AASqAADxj/cdgbrxb/9zgf92T/+2T/1IAAA=',
  'base64',
)
const VALID_WEBP_OPAQUE = Buffer.from(
  'UklGRjgAAABXRUJQVlA4ICwAAACwAQCdASoDAAIAAUAmJaACdLoABKoAAPGP9x2BuvFv/3OB/3ZP/7ZP/UgAAA==',
  'base64',
)

async function loadRootPackage(): Promise<RootPackage> {
  return JSON.parse(await readFile(path.join(REPO_ROOT, 'package.json'), 'utf8')) as RootPackage
}

function entriesFor(
  root: RootPackage,
  options: { distIndex?: string; omit?: string[]; extra?: Array<{ name: string; content: string }> } = {},
): PackedEntry[] {
  const files: Array<[string, string | Buffer]> = [
    ['package.json', JSON.stringify(root, null, 2)],
    [
      'dist/index.js',
      options.distIndex ?? "import { helper } from './core/helper.js'\nexport const value = helper\n",
    ],
    ['dist/core/helper.js', 'export const helper = 1\n'],
    ['client/client.js', 'console.log("client")\n'],
    ['cordis.patch.yml', '- insert: []\n'],
    ['locale/en.json', '{}\n'],
    ['locale/zh.json', '{}\n'],
    ['docs/DETAIL.md', '# 详情\n'],
    ['docs/DETAIL.en.md', '# Detail\n'],
    ['docs/architecture.md', '# 架构\n'],
    ['docs/architecture.en.md', '# Architecture\n'],
    ['docs/usage.md', '# 使用\n'],
    ['docs/usage.en.md', '# Usage\n'],
    ['CONTRIBUTING.md', '# 贡献\n'],
    ['CONTRIBUTING.en.md', '# Contributing\n'],
    ['assets/fortisloop.svg', VALID_SVG],
    ['icon.webp', VALID_WEBP_ALPHA],
    ['README.md', '# 说明\n'],
    ['README.en.md', '# README\n'],
    ['CHANGELOG.md', '# 更新日志\n'],
    ['CHANGELOG.en.md', '# Changelog\n'],
    ['LICENSE', 'MIT License\n'],
  ]
  const omitted = new Set(options.omit ?? [])
  const extras = (options.extra ?? []).map((entry): [string, string] => [entry.name, entry.content])
  return [...files, ...extras]
    .filter(([relative]) => !omitted.has(relative))
    .map(([relative, content]) => {
      const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')
      return { name: `package/${relative}`, size: data.length, data }
    })
}

/** Build an uncompressed tar archive for exercising the tar reader. */
function tarHeader(name: string, size: number, type = '0', prefix = ''): Buffer {
  const header = Buffer.alloc(512)
  header.write(name, 0, 100, 'utf8')
  header.write('0000644\0', 100, 8, 'ascii')
  header.write('0000000\0', 108, 8, 'ascii')
  header.write('0000000\0', 116, 8, 'ascii')
  header.write(`${size.toString(8).padStart(11, '0')}\0`, 124, 12, 'ascii')
  header.write('00000000000\0', 136, 12, 'ascii')
  header.fill(0x20, 148, 156)
  header[156] = type.charCodeAt(0)
  header.write('ustar\0', 257, 6, 'ascii')
  header.write('00', 263, 2, 'ascii')
  if (prefix !== '') header.write(prefix, 345, 155, 'utf8')
  let checksum = 0
  for (const byte of header) checksum += byte
  header.write(`${checksum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii')
  return header
}

interface TarSpec {
  name: string
  content?: string | Buffer
  type?: string
  prefix?: string
}

function buildTar(specs: TarSpec[]): Buffer {
  const chunks: Buffer[] = []
  for (const spec of specs) {
    const content = Buffer.isBuffer(spec.content) ? spec.content : Buffer.from(spec.content ?? '', 'utf8')
    chunks.push(tarHeader(spec.name, content.length, spec.type ?? '0', spec.prefix ?? ''))
    chunks.push(content)
    const padding = (512 - (content.length % 512)) % 512
    if (padding > 0) chunks.push(Buffer.alloc(padding))
  }
  chunks.push(Buffer.alloc(1024))
  return Buffer.concat(chunks)
}

function runVerifyPack(args: string[]): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(process.execPath, [VERIFY_PACK_SCRIPT, ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  })
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

function tarBuffer(entries: PackedEntry[]): Buffer {
  return buildTar(entries.map((entry) => ({ name: entry.name, content: entry.data })))
}

describe('tar reader', () => {
  it('reads regular files, skips directories and end markers, and handles ustar prefixes', () => {
    const archive = buildTar([
      { name: 'package/package.json', content: '{"name":"x"}' },
      { name: 'package/dist', type: '5' },
      { name: 'file.txt', prefix: 'package/some-dir', content: 'prefixed content' },
      { name: 'package/comment.txt', content: 'zero-length or padded'.repeat(40) },
    ])
    const entries = readTarballEntries(gzipSync(archive))
    expect(entries.map((entry) => entry.name)).toEqual([
      'package/package.json',
      'package/some-dir/file.txt',
      'package/comment.txt',
    ])
    expect(entries[0]?.data.toString('utf8')).toBe('{"name":"x"}')
    expect(entries[1]?.data.toString('utf8')).toBe('prefixed content')
    expect(entries[2]?.size).toBe(Buffer.byteLength('zero-length or padded'.repeat(40)))
  })

  it('supports GNU long names and PAX path records', () => {
    const longName = `package/${'nested/'.repeat(12)}long-name.txt`
    const paxPath = 'package/pax-name.txt'
    const paxBody = ` path=${paxPath}\n`
    let paxLength = Buffer.byteLength(paxBody) + 1
    while (Buffer.byteLength(`${paxLength}${paxBody}`) !== paxLength) {
      paxLength = Buffer.byteLength(`${paxLength}${paxBody}`)
    }
    const paxData = Buffer.from(`${paxLength}${paxBody}`, 'utf8')
    const archive = buildTar([
      { name: '././@LongLink', type: 'L', content: `${longName}\0` },
      { name: 'long/truncated-name', content: 'long content' },
      { name: 'PaxHeaders/file', type: 'x', content: paxData },
      { name: 'pax/truncated-name', content: 'pax content' },
    ])
    const entries = readTarballEntries(gzipSync(archive))
    expect(entries.map((entry) => entry.name)).toEqual([longName, paxPath])
    expect(entries[0]?.data.toString('utf8')).toBe('long content')
    expect(entries[1]?.data.toString('utf8')).toBe('pax content')
  })

  it('rejects invalid gzip data and non-octal size fields', () => {
    expect(() => readTarballEntries(Buffer.from('definitely not gzip'))).toThrow(
      /Tarball is not valid gzip data/,
    )
    const header = tarHeader('package/broken.txt', 0)
    header.fill(0, 124, 136)
    header.write('not-octal\0', 124, 12, 'ascii')
    const archive = Buffer.concat([header, Buffer.alloc(1024)])
    expect(() => readTarballEntries(gzipSync(archive))).toThrow(/unsupported size field "not-octal"/)
  })
})

describe('SVG XML-ish validation', () => {
  it('accepts a well-formed svg with declaration, doctype, comments, attributes containing >, and CDATA', () => {
    const svg = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!-- original logo -->',
      '<!DOCTYPE svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" data-note="a > b &amp; c">',
      '  <title>DSH-FortisLoop</title>',
      '  <g><path d="M0 0h24v24H0z" /></g>',
      '  <style><![CDATA[.a { fill: #2366A0; }]]></style>',
      '  <text x="1">文本</text>',
      '</svg>',
    ].join('\n')
    expect(validateSvg(svg)).toBe('svg')
    expect(validateSvg('\uFEFF<svg/>', 'icon')).toBe('svg')
    expect(validateSvg('<svg:svg xmlns:svg="http://www.w3.org/2000/svg"/>')).toBe('svg:svg')
  })

  it.each([
    ['<html/>', /must have an <svg> root element; found <html>/],
    ['<svg><g></svg>', /closes <\/svg> without a matching open tag/],
    ['<svg><g></g>', /unclosed element <svg>/],
    ['<svg><g>', /unclosed element <g>/],
    ['<svg></svg><svg></svg>', /more than one root element/],
    ['hello <svg></svg>', /text before its root <svg> element/],
    ['<svg></svg>trailing', /text outside its root <svg> element/],
    ['<svg><!-- oops</svg>', /unterminated XML comment/],
    ['<svg><![CDATA[x</svg>', /unterminated CDATA section/],
    ['<![CDATA[x]]><svg/>', /CDATA outside its root <svg> element/],
    ['<?xml version="1.0"', /unterminated XML processing instruction/],
    ['<!DOCTYPE svg', /unterminated declaration/],
    ['<svg attr="x"', /unterminated tag/],
    ['<svg><1x></1x></svg>', /malformed tag <1x>/],
    ['<svg><g></h></svg>', /closes <\/h> without a matching open tag/],
    ['', /has no root element/],
  ])('rejects malformed SVG %j', (svg, error) => {
    expect(() => validateSvg(svg as string, 'icon')).toThrow(error as RegExp)
  })
})

describe('WebP container validation', () => {
  it('reads canvas dimensions and the alpha flag for extended and simple files', () => {
    expect(validateWebp(VALID_WEBP_ALPHA, 'icon')).toEqual({ width: 3, height: 2, hasAlpha: true })
    expect(validateWebp(VALID_WEBP_OPAQUE, 'icon')).toEqual({ width: 3, height: 2, hasAlpha: false })
  })

  it('rejects malformed headers, truncated chunks, and an ALPH chunk without its VP8X flag', () => {
    expect(() => validateWebp(Buffer.from('not a webp'), 'icon')).toThrow(/shorter than a RIFF header/)
    expect(() => validateWebp(Buffer.from('NOPE0000WEBP'), 'icon')).toThrow(/must start with a RIFF/)
    expect(() => validateWebp(Buffer.from('RIFF\0\0\0\0WEBX'), 'icon')).toThrow(/RIFF form must be WEBP/)
    expect(() => validateWebp(VALID_WEBP_OPAQUE.subarray(0, VALID_WEBP_OPAQUE.length - 4), 'icon')).toThrow(
      /RIFF size/,
    )
    const truncated = Buffer.from(VALID_WEBP_OPAQUE)
    truncated.writeUInt32LE(0xffff, 16)
    expect(() => validateWebp(truncated, 'icon')).toThrow(/extends past the RIFF payload/)
    const hiddenAlpha = Buffer.from(VALID_WEBP_ALPHA)
    hiddenAlpha.writeUInt8(hiddenAlpha.readUInt8(20) & ~0x10, 20)
    expect(() => validateWebp(hiddenAlpha, 'icon')).toThrow(/ALPH chunk but no VP8X alpha flag/)
  })
})

describe('packed entry validation', () => {
  it('accepts a complete synthetic tarball whose dist entry imports a packed module', async () => {
    const root = await loadRootPackage()
    const entries = entriesFor(root)
    const result = validatePackedEntries(entries, root)
    expect(result.fileCount).toBe(entries.length)
    expect(result.files).toContain('dist/index.js')
    expect(result.files).toContain('dist/core/helper.js')
    expect(result.files).toContain('assets/fortisloop.svg')
    expect(result.files).toContain('icon.webp')
    expect(result.files).toEqual([...result.files].sort())
  })

  it.each([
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
  ])('reports the required file %s when it is missing', async (relative) => {
    const root = await loadRootPackage()
    const entries = entriesFor(root, { omit: [relative] })
    expect(() => validatePackedEntries(entries, root)).toThrow(
      new RegExp(`required file is missing from the tarball: package/${relative.replace(/[./]/g, '\\$&')}`),
    )
  })

  it('rejects development files, caches, lockfiles, generated archives, and release preview files', async () => {
    const root = await loadRootPackage()
    const forbidden = [
      'src/index.ts',
      'tests/unit/example.test.ts',
      'tests/.tmp/out.json',
      'scripts/release.mjs',
      '.github/workflows/ci.yml',
      'node_modules/pkg/index.js',
      'coverage/index.html',
      '.tmp/cache.txt',
      'tmp/cache.txt',
      '.vitest/cache.txt',
      '.git/config',
      'dist/release/release-notes.md',
      'dist/release-preview/release-notes.md',
      'docs/previews/diagram.svg',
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
      `dsh-fortisloop-${String(root.version)}.tgz`,
      'archive.tgz.sha256',
    ]
    for (const relative of forbidden) {
      const entries = entriesFor(root, { extra: [{ name: relative, content: 'forbidden' }] })
      expect(() => validatePackedEntries(entries, root), relative).toThrow(
        new RegExp(`development file must not be packed: package/${relative.replace(/[./]/g, '\\$&')}`),
      )
    }
  })

  it('rejects duplicate entries, entries outside package/, and unsafe paths', async () => {
    const root = await loadRootPackage()
    const base = entriesFor(root)
    expect(() =>
      validatePackedEntries(
        [...base, { name: 'package/dist/core/helper.js', size: 1, data: Buffer.from('x') }],
        root,
      ),
    ).toThrow(/duplicate tar entry: package\/dist\/core\/helper\.js/)
    expect(() =>
      validatePackedEntries([...base, { name: 'loose.txt', size: 1, data: Buffer.from('x') }], root),
    ).toThrow(/tar entry is outside package\/: loose\.txt/)
    for (const unsafe of [
      'package/../evil.js',
      'package/dist//evil.js',
      'package/dist\\evil.js',
      'package/',
      'package/./x',
    ]) {
      expect(
        () => validatePackedEntries([...base, { name: unsafe, size: 1, data: Buffer.from('x') }], root),
        unsafe,
      ).toThrow(/unsafe tar entry path/)
    }
  })

  it('checks that every relative import from dist/index.js is packed and stays inside dist', async () => {
    const root = await loadRootPackage()
    const missing = entriesFor(root, { omit: ['dist/core/helper.js'] })
    expect(() => validatePackedEntries(missing, root)).toThrow(
      /package\/dist\/index\.js imports \.\/core\/helper\.js, but package\/dist\/core\/helper\.js is missing from the tarball/,
    )

    const unsafeIndex = "import './../../src/index.js'\nexport const value = 1\n"
    const unsafe = entriesFor(root, { distIndex: unsafeIndex })
    expect(() => validatePackedEntries(unsafe, root)).toThrow(
      /package\/dist\/index\.js imports unsafe path \.\/\.\.\/\.\.\/src\/index\.js/,
    )

    const chain = entriesFor(root, {
      distIndex: "import './a.js'\nexport * from './b.js'\n",
      extra: [
        { name: 'dist/a.js', content: "export { value } from './b.js'\n" },
        { name: 'dist/b.js', content: 'export const value = 1\n' },
      ],
    })
    expect(validatePackedEntries(chain, root).files).toContain('dist/b.js')
  })

  it('validates packed package name, version, module type, main, exports, dsh, and engines against the repository', async () => {
    const root = await loadRootPackage()

    const wrongName = structuredClone(root)
    wrongName.name = 'FortisLoop'
    expect(() => validatePackedEntries(entriesFor(wrongName), root)).toThrow(
      /packed package name must be "dsh-fortisloop", found "FortisLoop"/,
    )

    const missingVersion = structuredClone(root)
    delete missingVersion.version
    expect(() => validatePackedEntries(entriesFor(missingVersion), root)).toThrow(
      /packed package\.json is missing a string "version"/,
    )

    const invalidVersion = structuredClone(root)
    invalidVersion.version = '0.1'
    expect(() => validatePackedEntries(entriesFor(invalidVersion), root)).toThrow(
      /packed package\.json version "0\.1" is invalid/,
    )

    const otherVersion = structuredClone(root)
    otherVersion.version = '0.2.0'
    expect(() => validatePackedEntries(entriesFor(otherVersion), root)).toThrow(
      /packed package version "0\.2\.0" differs from the repository package\.json version/,
    )

    const wrongType = structuredClone(root)
    wrongType.type = 'commonjs'
    expect(() => validatePackedEntries(entriesFor(wrongType), root)).toThrow(/"type" must be "module"/)

    const wrongMain = structuredClone(root)
    wrongMain.main = 'dist/index.js'
    expect(() => validatePackedEntries(entriesFor(wrongMain), root)).toThrow(
      /"main" must be "\.\/dist\/index\.js"/,
    )

    const wrongDescription = structuredClone(root)
    wrongDescription.description = 'English only'
    expect(() => validatePackedEntries(entriesFor(wrongDescription), root)).toThrow(
      /"description" differs from the repository/,
    )

    const wrongExports = structuredClone(root)
    wrongExports.exports = { ...wrongExports.exports, '.': './dist/other.js' }
    expect(() => validatePackedEntries(entriesFor(wrongExports), root)).toThrow(
      /"exports" differs from the repository/,
    )

    const wrongDsh = structuredClone(root)
    wrongDsh.dsh = { ...wrongDsh.dsh, bundle: { patch: './other.yml' } }
    expect(() => validatePackedEntries(entriesFor(wrongDsh), root)).toThrow(
      /"dsh" metadata differs from the repository/,
    )

    const wrongFiles = structuredClone(root)
    wrongFiles.files = ['dist']
    expect(() => validatePackedEntries(entriesFor(wrongFiles), root)).toThrow(
      /"files" list differs from the repository/,
    )

    const wrongEngines = structuredClone(root)
    wrongEngines.engines = { ...wrongEngines.engines, node: '>=18' }
    expect(() => validatePackedEntries(entriesFor(wrongEngines), root)).toThrow(
      /"engines" differs from the repository/,
    )
  })

  it('checks export targets, wildcard export patterns, and the dsh bundle patch target exist in the tarball', async () => {
    const root = await loadRootPackage()
    const extraExport = structuredClone(root)
    extraExport.exports = {
      ...extraExport.exports,
      './missing': './missing.js',
      './other/*.json': './other/*.json',
    }
    expect(() => validatePackedEntries(entriesFor(extraExport), extraExport)).toThrow(
      /export target "\.\/missing\.js" is missing from the tarball/,
    )
    expect(() => validatePackedEntries(entriesFor(extraExport), extraExport)).toThrow(
      /export pattern "\.\/other\/\*\.json" matches no packed file/,
    )

    const missingPatch = structuredClone(root)
    missingPatch.dsh = { ...missingPatch.dsh, bundle: { patch: './missing.yml' } }
    expect(() => validatePackedEntries(entriesFor(missingPatch), missingPatch)).toThrow(
      /dsh\.bundle\.patch target "\.\/missing\.yml" is missing from the tarball/,
    )

    const malformed = entriesFor(root, { extra: [{ name: 'package.json', content: 'not-json' }] })
    expect(() => validatePackedEntries(malformed, root)).toThrow(
      /duplicate tar entry: package\/package\.json/,
    )
    const invalidJson = entriesFor(root).map((entry) =>
      entry.name === 'package/package.json' ? { ...entry, size: 8, data: Buffer.from('not-json') } : entry,
    )
    expect(() => validatePackedEntries(invalidJson, root)).toThrow(/package\/package\.json is not valid JSON/)
    const arrayJson = entriesFor(root).map((entry) =>
      entry.name === 'package/package.json' ? { ...entry, size: 2, data: Buffer.from('[]') } : entry,
    )
    expect(() => validatePackedEntries(arrayJson, root)).toThrow(
      /package\/package\.json must contain a JSON object/,
    )
  })

  it('rejects oversized or invalid icon assets and malformed SVG brand assets', async () => {
    const root = await loadRootPackage()
    const huge = Buffer.concat([VALID_WEBP_ALPHA, Buffer.alloc(256 * 1024, 0x20)])
    expect(huge.length).toBeGreaterThan(256 * 1024)
    const oversized = entriesFor(root).map((entry) =>
      entry.name === 'package/icon.webp' ? { ...entry, size: huge.length, data: huge } : entry,
    )
    expect(() => validatePackedEntries(oversized, root)).toThrow(
      /package\/icon\.webp is \d+ bytes, above the 262144-byte \(256 KiB\) limit/,
    )

    const broken = entriesFor(root).map((entry) =>
      entry.name === 'package/assets/fortisloop.svg'
        ? { ...entry, size: 12, data: Buffer.from('<svg><g></svg>') }
        : entry,
    )
    expect(() => validatePackedEntries(broken, root)).toThrow(
      /package\/assets\/fortisloop\.svg closes <\/svg>/,
    )

    const opaque = entriesFor(root).map((entry) =>
      entry.name === 'package/icon.webp'
        ? { ...entry, size: VALID_WEBP_OPAQUE.length, data: VALID_WEBP_OPAQUE }
        : entry,
    )
    expect(() => validatePackedEntries(opaque, root)).toThrow(
      /package\/icon\.webp must preserve an alpha channel/,
    )

    const invalid = entriesFor(root).map((entry) =>
      entry.name === 'package/icon.webp' ? { ...entry, data: Buffer.from('not a webp') } : entry,
    )
    expect(() => validatePackedEntries(invalid, root)).toThrow(
      /package\/icon\.webp is shorter than a RIFF header/,
    )
  })
})

describe('verify-pack CLI with an existing tarball', () => {
  it('validates a synthetic tarball by filename and reports the packed file count', async () => {
    const root = await loadRootPackage()
    const dir = await newTempDir()
    const fileName = `dsh-fortisloop-${String(root.version)}.tgz`
    const tarballPath = path.join(dir, fileName)
    const entries = entriesFor(root)
    await writeFile(tarballPath, gzipSync(tarBuffer(entries)))

    const result = await verifyPack({ tarball: tarballPath })
    expect(result.tarball).toBe(fileName)
    expect(result.fileCount).toBe(entries.length)
    expect(result.files).toContain('dist/index.js')

    const cli = runVerifyPack(['--tarball', tarballPath])
    expect(cli.status).toBe(0)
    expect(cli.stderr).toBe('')
    expect(cli.stdout).toContain(`verify-pack: OK — ${fileName} (${entries.length} files)`)
    expect(cli.stdout).toContain('files: ')
    expect(cli.stdout).toContain('dist/index.js')
    expect(cli.stdout).toContain('package.json')
  })

  it('rejects wrong tarball filenames and missing required files with a clear error', async () => {
    const root = await loadRootPackage()
    const dir = await newTempDir()
    const wrongPath = path.join(dir, 'wrong.tgz')
    await writeFile(wrongPath, gzipSync(tarBuffer(entriesFor(root))))
    const wrong = runVerifyPack(['--tarball', wrongPath])
    expect(wrong.status).toBe(1)
    expect(wrong.stderr).toContain(
      `verify-pack: Unexpected tarball filename "wrong.tgz"; expected "dsh-fortisloop-${String(root.version)}.tgz" from package.json`,
    )

    const otherDir = await newTempDir()
    const incompletePath = path.join(otherDir, `dsh-fortisloop-${String(root.version)}.tgz`)
    await writeFile(incompletePath, gzipSync(tarBuffer(entriesFor(root, { omit: ['README.en.md'] }))))
    const incomplete = runVerifyPack(['--tarball', incompletePath])
    expect(incomplete.status).toBe(1)
    expect(incomplete.stderr).toContain('verify-pack: Pack verification failed:')
    expect(incomplete.stderr).toContain('required file is missing from the tarball: package/README.en.md')
  })

  it('prints usage for --help and rejects unknown or incomplete arguments', async () => {
    const root = await loadRootPackage()
    const help = runVerifyPack(['--help'])
    expect(help.status).toBe(0)
    expect(help.stdout).toContain('Usage: node scripts/verify-pack.mjs [--tarball <path>]')

    const unknown = runVerifyPack(['--unexpected'])
    expect(unknown.status).toBe(1)
    expect(unknown.stderr).toContain('Unknown argument "--unexpected"')

    const missingValue = runVerifyPack(['--tarball'])
    expect(missingValue.status).toBe(1)
    expect(missingValue.stderr).toContain('--tarball requires a file path')

    const missingFile = runVerifyPack([
      '--tarball',
      path.join(await newTempDir(), `dsh-fortisloop-${String(root.version)}.tgz`),
    ])
    expect(missingFile.status).toBe(1)
    expect(missingFile.stderr).toContain('verify-pack:')
    expect(missingFile.stderr).toMatch(/ENOENT|no such file/i)
  })
})
