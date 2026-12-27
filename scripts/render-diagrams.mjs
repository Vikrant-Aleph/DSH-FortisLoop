#!/usr/bin/env node
/**
 * Render every Mermaid block in the two READMEs and prove the PNG output is real.
 *
 * Default: read README.md (Chinese default) and README.en.md (English), expect exactly four mermaid blocks
 * in each (eight total), render each with Mermaid CLI in a headless Chrome/Edge,
 * validate the PNG signature/IHDR/IEND and delete the temp files. The CLI is
 * fetched on demand with `pnpm dlx` unless a local installation is present.
 * `--out-dir <dir>` keeps copies of the rendered PNGs (for example docs/previews,
 * which is git-ignored) after validation.
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

export const README_FILES = ['README.md', 'README.en.md']
export const DIAGRAMS_PER_README = 4
export const MERMAID_CLI_RELATIVE_PATH = 'node_modules/@mermaid-js/mermaid-cli/src/cli.js'
export const MERMAID_CLI_PACKAGE = '@mermaid-js/mermaid-cli@11.17.1'
export const MIN_PNG_BYTES = 1024

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const defaultRoot = path.resolve(scriptDir, '..')

/**
 * Extract every fenced mermaid block. Fences of either kind are respected, so a
 * mermaid-looking example inside another code block is not counted. Returned
 * sources are trimmed and do not include the fences.
 */
export function extractMermaidBlocks(markdown) {
  const lines = String(markdown).replace(/\r\n?/g, '\n').split('\n')
  const blocks = []
  let fence = null
  let buffer = []
  for (const line of lines) {
    if (fence === null) {
      const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
      if (open === null) continue
      const info = open[2].trim()
      fence = {
        char: open[1][0],
        length: open[1].length,
        mermaid: info.split(/\s+/)[0] === 'mermaid',
      }
      buffer = []
      continue
    }
    const close = new RegExp(`^ {0,3}\\${fence.char}{${fence.length},}[ \\t]*$`)
    if (close.test(line)) {
      if (fence.mermaid) blocks.push(buffer.join('\n').trim())
      fence = null
      buffer = []
      continue
    }
    if (fence.mermaid) buffer.push(line)
  }
  return blocks
}

/** Candidate browser executables, most specific first, for an OS and environment. */
export function browserCandidates(platform = process.platform, env = process.env) {
  const candidates = []
  const localAppData =
    typeof env.LOCALAPPDATA === 'string' && env.LOCALAPPDATA.length > 0 ? env.LOCALAPPDATA : undefined
  if (platform === 'win32') {
    candidates.push(
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
      'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    )
    if (localAppData !== undefined) {
      candidates.push(
        path.join(localAppData, 'Google/Chrome/Application/chrome.exe'),
        path.join(localAppData, 'Microsoft/Edge/Application/msedge.exe'),
      )
    }
  } else if (platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
    )
  } else {
    candidates.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/microsoft-edge',
      '/opt/google/chrome/google-chrome',
    )
  }
  return candidates
}

/**
 * Resolve a Chrome/Edge executable. An explicit PUPPETEER_EXECUTABLE_PATH wins
 * and must exist; otherwise known paths for the current OS are tried in order.
 */
export function detectBrowserExecutable({
  env = process.env,
  platform = process.platform,
  exists = fs.existsSync,
} = {}) {
  const explicit =
    typeof env.PUPPETEER_EXECUTABLE_PATH === 'string' ? env.PUPPETEER_EXECUTABLE_PATH.trim() : ''
  if (explicit.length > 0) {
    if (!exists(explicit)) {
      throw new Error(`PUPPETEER_EXECUTABLE_PATH does not point to a file: ${explicit}`)
    }
    return explicit
  }
  for (const candidate of browserCandidates(platform, env)) {
    if (exists(candidate)) return candidate
  }
  throw new Error(
    `No Chrome or Edge executable found for ${platform}. Set PUPPETEER_EXECUTABLE_PATH to a Chrome/Edge executable and retry. Tried: ${browserCandidates(platform, env).join(', ')}`,
  )
}

/** Deterministic preview filename for one README diagram. */
export function artifactName(readmeFile, index) {
  const prefix =
    readmeFile === 'README.md'
      ? 'zh'
      : readmeFile === 'README.en.md'
        ? 'en'
        : path.basename(readmeFile, '.md')
  return `${prefix}-figure-${index + 1}.png`
}

/**
 * Validate a PNG buffer without rasterising it: signature, IHDR dimensions,
 * a terminating IEND chunk, and a minimum non-empty size. Returns the dimensions.
 */
export function inspectPngBuffer(buffer, label = 'PNG') {
  if (!Buffer.isBuffer(buffer)) throw new Error(`${label} is not a buffer`)
  if (buffer.length < MIN_PNG_BYTES)
    throw new Error(`${label} is empty or too small (${buffer.length} bytes)`)
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  if (buffer.length < 33 || !buffer.subarray(0, 8).equals(signature)) {
    throw new Error(`${label} does not start with the PNG signature`)
  }
  if (buffer.toString('latin1', 12, 16) !== 'IHDR') throw new Error(`${label} has no leading IHDR chunk`)
  const width = buffer.readUInt32BE(16)
  const height = buffer.readUInt32BE(20)
  if (width === 0 || height === 0 || width > 100_000 || height > 100_000) {
    throw new Error(`${label} has invalid dimensions ${width}x${height}`)
  }
  if (buffer.toString('latin1', buffer.length - 8, buffer.length - 4) !== 'IEND') {
    throw new Error(`${label} has no terminating IEND chunk`)
  }
  return { width, height, bytes: buffer.length }
}

/** Read and validate a rendered PNG from disk. */
export function validatePngFile(filePath) {
  let buffer
  try {
    buffer = fs.readFileSync(filePath)
  } catch (error) {
    throw new Error(`cannot read rendered PNG ${filePath}: ${error.message}`)
  }
  return inspectPngBuffer(buffer, path.basename(filePath))
}

/** Collect the eight diagram jobs (file, index, source, preview filename) from both READMEs. */
export function readDiagramJobs(root = defaultRoot) {
  const jobs = []
  for (const readmeFile of README_FILES) {
    const readmePath = path.join(root, readmeFile)
    let markdown
    try {
      markdown = fs.readFileSync(readmePath, 'utf8')
    } catch (error) {
      throw new Error(`cannot read ${readmeFile}: ${error.message}`)
    }
    const blocks = extractMermaidBlocks(markdown)
    if (blocks.length !== DIAGRAMS_PER_README) {
      throw new Error(
        `${readmeFile} must contain exactly ${DIAGRAMS_PER_README} mermaid blocks; found ${blocks.length}`,
      )
    }
    blocks.forEach((source, index) => {
      if (source.length === 0)
        throw new Error(`${readmeFile} has an empty mermaid block at figure ${index + 1}`)
      jobs.push({ readmeFile, index, source, previewName: artifactName(readmeFile, index) })
    })
  }
  return jobs
}

function summarizeOutput(result) {
  const text = `${result.stderr ?? ''}\n${result.stdout ?? ''}`.trim()
  return text.length > 1600 ? text.slice(-1600) : text
}

/**
 * Render every README Mermaid block. Temporary .mmd, Puppeteer config, and
 * (unless outDir is set) the PNGs live in an OS temp directory that is removed
 * in a finally block. Returns the validated outputs.
 */
export function renderReadmeDiagrams({
  root = defaultRoot,
  outDir,
  env = process.env,
  platform = process.platform,
  exists = fs.existsSync,
  pnpmCli: pnpmCliOption,
  log = (message) => process.stdout.write(`${message}\n`),
  spawn = spawnSync,
} = {}) {
  const browserPath = detectBrowserExecutable({ env, platform, exists })
  const cliPath = path.join(root, MERMAID_CLI_RELATIVE_PATH)
  const pnpmCliCandidate = pnpmCliOption ?? env.npm_execpath
  const pnpmCli = typeof pnpmCliCandidate === 'string' ? pnpmCliCandidate.trim() : ''
  const localCli = exists(cliPath)
  if (!localCli && pnpmCli.length === 0) {
    throw new Error(
      'mermaid-cli is not installed locally and npm_execpath is unavailable; run `pnpm docs:render` (it fetches the pinned Mermaid CLI with pnpm dlx)',
    )
  }
  const cliArgs = localCli ? [cliPath] : [pnpmCli, 'dlx', MERMAID_CLI_PACKAGE]
  const jobs = readDiagramJobs(root)
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fortisloop-diagrams-'))
  const targetDir =
    outDir === undefined || outDir === null || outDir === '' ? null : path.resolve(root, outDir)
  if (targetDir !== null) fs.mkdirSync(targetDir, { recursive: true })
  const rendered = []
  try {
    for (const job of jobs) {
      const sourcePath = path.join(workDir, `${job.previewName.replace(/\.png$/, '')}.mmd`)
      const outputPath = path.join(workDir, job.previewName)
      const configPath = path.join(workDir, 'puppeteer-config.json')
      fs.writeFileSync(sourcePath, `${job.source}\n`, 'utf8')
      fs.writeFileSync(
        configPath,
        `${JSON.stringify({
          executablePath: browserPath,
          args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--hide-scrollbars'],
        })}\n`,
        'utf8',
      )
      const result = spawn(
        process.execPath,
        [...cliArgs, '-i', sourcePath, '-o', outputPath, '-p', configPath, '-b', 'white', '-s', '2'],
        {
          cwd: root,
          env: { ...env, PUPPETEER_SKIP_DOWNLOAD: 'true' },
          encoding: 'utf8',
          timeout: 180_000,
          maxBuffer: 16 * 1024 * 1024,
          windowsHide: true,
        },
      )
      if (result.error !== undefined) throw new Error(`mermaid-cli failed to start: ${result.error.message}`)
      if (result.status !== 0) {
        throw new Error(
          `mermaid-cli exited ${String(result.status)} for ${job.readmeFile} figure ${job.index + 1}:\n${summarizeOutput(result)}`,
        )
      }
      if (!fs.existsSync(outputPath)) {
        throw new Error(
          `mermaid-cli reported success but wrote no PNG for ${job.readmeFile} figure ${job.index + 1}`,
        )
      }
      const info = validatePngFile(outputPath)
      let keptPath = null
      if (targetDir !== null) {
        keptPath = path.join(targetDir, job.previewName)
        fs.copyFileSync(outputPath, keptPath)
        validatePngFile(keptPath)
      }
      rendered.push({
        readmeFile: job.readmeFile,
        figure: job.index + 1,
        previewName: job.previewName,
        width: info.width,
        height: info.height,
        bytes: info.bytes,
        outputPath: keptPath,
      })
      log(
        `docs:render: ${job.readmeFile} figure ${job.index + 1} -> ${info.width}x${info.height} PNG, ${info.bytes} bytes${keptPath === null ? '' : ` (${keptPath})`}`,
      )
    }
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true })
  }
  return rendered
}

function printHelp() {
  process.stdout.write(
    [
      'Usage: node scripts/render-diagrams.mjs [--out-dir <dir>]',
      '',
      'Renders the four Mermaid blocks in README.md (Chinese) and the four in README.en.md (English),',
      'eight diagrams in total, with Mermaid CLI. Validates each PNG and removes the OS temp directory.',
      '--out-dir keeps the eight validated previews in that directory (docs/previews is git-ignored).',
      'Run via `pnpm docs:render`: the CLI is fetched on demand with `pnpm dlx` unless installed locally,',
      'so the first run needs network access. Direct `node` invocation requires npm_execpath or a local CLI.',
      'Set PUPPETEER_EXECUTABLE_PATH to choose a Chrome/Edge executable explicitly.',
      '',
    ].join('\n'),
  )
}

async function main() {
  let values
  try {
    values = parseArgs({
      args: process.argv.slice(2),
      options: { 'out-dir': { type: 'string' }, help: { type: 'boolean', short: 'h', default: false } },
      strict: true,
      allowPositionals: false,
    }).values
  } catch (error) {
    throw new Error(`${error.message}\nRun node scripts/render-diagrams.mjs --help for usage`)
  }
  if (values.help === true) {
    printHelp()
    return
  }
  const rendered = renderReadmeDiagrams({ outDir: values['out-dir'] })
  process.stdout.write(`docs:render: OK — ${rendered.length} diagrams rendered and validated\n`)
}

const invokedAsScript =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
if (invokedAsScript) {
  await main().catch((error) => {
    process.stderr.write(`docs:render: ${error.message}\n`)
    process.exitCode = 1
  })
}
