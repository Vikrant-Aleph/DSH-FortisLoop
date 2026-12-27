import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import {
  artifactName,
  browserCandidates,
  detectBrowserExecutable,
  extractMermaidBlocks,
  inspectPngBuffer,
  readDiagramJobs,
  renderReadmeDiagrams,
  validatePngFile,
} from '../../scripts/render-diagrams.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = (rel: string): string => fs.readFileSync(path.join(root, rel), 'utf8')

/** Synthetic buffer with the PNG signature, IHDR dimensions, and IEND at the end. */
function pngLike(width = 320, height = 480, total = 4096): Buffer {
  const buffer = Buffer.alloc(total)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer, 0)
  buffer.write('IHDR', 12, 'latin1')
  buffer.writeUInt32BE(width, 16)
  buffer.writeUInt32BE(height, 20)
  buffer.write('IEND', total - 8, 'latin1')
  return buffer
}

describe('Mermaid renderer helpers', () => {
  it('extracts only real mermaid fences of either kind and ignores lookalikes', () => {
    const markdown = [
      '# Example',
      '```text',
      '```mermaid',
      'not a real diagram',
      '```',
      '```mermaid',
      'flowchart TD',
      'A --> B',
      '```',
      '~~~mermaid',
      'flowchart LR',
      'X --> Y',
      '~~~',
      '```mermaid',
      'unterminated block is not returned',
    ].join('\r\n')
    expect(extractMermaidBlocks(markdown)).toEqual(['flowchart TD\nA --> B', 'flowchart LR\nX --> Y'])
    expect(extractMermaidBlocks('```mermaid\n```')).toEqual([''])
  })

  it('collects exactly eight jobs from the two READMEs with deterministic preview names', () => {
    const jobs = readDiagramJobs(root)
    expect(jobs.map((job) => job.previewName)).toEqual([
      'zh-figure-1.png',
      'zh-figure-2.png',
      'zh-figure-3.png',
      'zh-figure-4.png',
      'en-figure-1.png',
      'en-figure-2.png',
      'en-figure-3.png',
      'en-figure-4.png',
    ])
    expect(jobs.map((job) => `${job.readmeFile}#${job.index + 1}`)).toEqual([
      'README.md#1',
      'README.md#2',
      'README.md#3',
      'README.md#4',
      'README.en.md#1',
      'README.en.md#2',
      'README.en.md#3',
      'README.en.md#4',
    ])
    for (const job of jobs) {
      expect(job.source).not.toContain('```')
      expect(job.source.length).toBeGreaterThan(20)
    }
    expect(jobs[0]?.source).toContain('用户任务')
    expect(jobs[1]?.source).toContain('独立验收')
    expect(jobs[1]?.source).toContain('启用且满足验收条件？')
    expect(jobs[1]?.source).toContain('仍有遗漏 · 需要修复')
    expect(jobs[2]?.source).toContain('主 Agent 直接调用 verify_task')
    expect(jobs[2]?.source).toContain('FortisLoop 托管验收：同一验收服务与独立 verifier 子 Agent')
    expect(jobs[2]?.source).toContain('调用工具处显示 FortisLoop 状态行')
    expect(jobs[2]?.source).toContain('共享每轮 8 次验收与 7 条自动修复预算')
    expect(jobs[2]?.source).toContain('同范围合流 · 可靠 PASS 复用不计预算')
    expect(jobs[2]?.source).toContain('不自动 steer · 仅主 Agent 可用')
    expect(jobs[2]?.source).toContain('另行明确授权')
    expect(jobs[2]?.source).not.toContain('fortisloop_action_review')
    expect(jobs[2]?.source).not.toContain('未发布开发版')
    expect(jobs[3]?.source).toContain('停止的是根 Agent？')
    expect(jobs[3]?.source).toContain('不调用验收模型')
    expect(jobs[3]?.source).toContain('整体验收通过 · 显示 FortisLoop 行')
    expect(jobs[4]?.source).toContain('User task')
    expect(jobs[5]?.source).toContain('Independent check')
    expect(jobs[5]?.source).toContain('Enabled and eligible?')
    expect(jobs[5]?.source).toContain('Incomplete · gaps remain')
    expect(jobs[6]?.source).toContain('Main Agent calls verify_task directly')
    expect(jobs[6]?.source).toContain(
      'FortisLoop-hosted verification: same verification service and independent verifier subagent',
    )
    expect(jobs[6]?.source).toContain('a FortisLoop status row is shown at the tool call')
    expect(jobs[6]?.source).toContain('Shared 8 reviews and 7 automatic fixes per turn')
    expect(jobs[6]?.source).toContain('same-scope coalescing · reliable PASS reuse costs no budget')
    expect(jobs[6]?.source).toContain('no automatic steer')
    expect(jobs[6]?.source).toContain('stop-time verification still covers all effective requirements')
    expect(jobs[6]?.source).toContain('Separate explicit authorization')
    expect(jobs[6]?.source).not.toContain('fortisloop_action_review')
    expect(jobs[6]?.source).not.toContain('Unreleased development build')
    expect(jobs[7]?.source).toContain('Is the stopping Agent the root Agent?')
    expect(jobs[7]?.source).toContain('no verifier model call')
    expect(jobs[7]?.source).toContain('Overall verification passed · FortisLoop row shown')
    expect(artifactName('README.md', 0)).toBe('zh-figure-1.png')
    expect(artifactName('README.en.md', 1)).toBe('en-figure-2.png')
    expect(artifactName('README.ja.md', 0)).toBe('README.ja-figure-1.png')
  })

  it('resolves an explicit browser path first, then common OS paths', () => {
    const explicit = 'C:/tools/edge.exe'
    expect(
      detectBrowserExecutable({
        env: { PUPPETEER_EXECUTABLE_PATH: explicit },
        platform: 'win32',
        exists: (candidate: string) => candidate === explicit,
      }),
    ).toBe(explicit)
    expect(() =>
      detectBrowserExecutable({
        env: { PUPPETEER_EXECUTABLE_PATH: 'C:/missing.exe' },
        platform: 'win32',
        exists: () => false,
      }),
    ).toThrow(/does not point to a file/)
    expect(
      detectBrowserExecutable({
        env: {},
        platform: 'linux',
        exists: (candidate: string) => candidate === '/usr/bin/google-chrome',
      }),
    ).toBe('/usr/bin/google-chrome')
    expect(
      detectBrowserExecutable({
        env: {},
        platform: 'win32',
        exists: (candidate: string) => candidate.endsWith('msedge.exe'),
      }),
    ).toMatch(/msedge\.exe$/)
    expect(browserCandidates('linux')).toContain('/usr/bin/google-chrome')
    expect(browserCandidates('darwin').join('\n')).toContain('Google Chrome')
    expect(() => detectBrowserExecutable({ env: {}, platform: 'linux', exists: () => false })).toThrow(
      /No Chrome or Edge/,
    )
    expect(() => detectBrowserExecutable({ env: {}, platform: 'linux', exists: () => false })).toThrow(
      /PUPPETEER_EXECUTABLE_PATH/,
    )
  })

  it('rejects empty, malformed, truncated, and wrongly terminated PNG output', () => {
    expect(inspectPngBuffer(pngLike(320, 480), 'sample.png')).toEqual({
      width: 320,
      height: 480,
      bytes: 4096,
    })
    expect(() => inspectPngBuffer(Buffer.alloc(10), 'tiny.png')).toThrow(/empty or too small/)
    const badSignature = pngLike()
    badSignature[0] = 0
    expect(() => inspectPngBuffer(badSignature, 'bad.png')).toThrow(/PNG signature/)
    const zeroWidth = pngLike()
    zeroWidth.writeUInt32BE(0, 16)
    expect(() => inspectPngBuffer(zeroWidth, 'zero.png')).toThrow(/invalid dimensions/)
    const noEnd = pngLike()
    noEnd.fill(0, noEnd.length - 8)
    expect(() => inspectPngBuffer(noEnd, 'truncated.png')).toThrow(/IEND/)
    const noHeader = pngLike()
    noHeader.write('NOPE', 12, 'latin1')
    expect(() => inspectPngBuffer(noHeader, 'noheader.png')).toThrow(/IHDR/)
  })

  it('runs the eight-render pipeline through an injected fake engine and keeps only validated previews', () => {
    const fakeBrowser = 'C:/fake/browser.exe'
    const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fortisloop-render-fake-'))
    const calls: string[][] = []
    const fakeSpawn = (_command: string, args: string[]) => {
      calls.push(args)
      const output = args[args.indexOf('-o') + 1]
      if (output === undefined) throw new Error('fake mermaid-cli received no -o argument')
      fs.writeFileSync(output, pngLike(320, 480), {})
      return { status: 0, stdout: '', stderr: '' }
    }
    try {
      const logs: string[] = []
      const rendered = renderReadmeDiagrams({
        root,
        outDir: outputDir,
        env: { ...process.env, PUPPETEER_EXECUTABLE_PATH: fakeBrowser },
        platform: 'win32',
        exists: (candidate: string) => candidate === fakeBrowser,
        pnpmCli: 'C:/fake/pnpm.mjs',
        spawn: fakeSpawn,
        log: (message: string) => {
          logs.push(message)
        },
      })
      expect(rendered.map((result) => result.previewName)).toEqual([
        'zh-figure-1.png',
        'zh-figure-2.png',
        'zh-figure-3.png',
        'zh-figure-4.png',
        'en-figure-1.png',
        'en-figure-2.png',
        'en-figure-3.png',
        'en-figure-4.png',
      ])
      expect(calls).toHaveLength(8)
      for (const report of rendered) {
        expect(report.width).toBe(320)
        expect(report.height).toBe(480)
        expect(report.bytes).toBe(4096)
        expect(report.outputPath).toBe(path.join(outputDir, report.previewName))
        expect(report.outputPath).not.toBeNull()
        expect(validatePngFile(report.outputPath as string)).toEqual({ width: 320, height: 480, bytes: 4096 })
      }
      expect(fs.readdirSync(outputDir).sort()).toEqual([
        'en-figure-1.png',
        'en-figure-2.png',
        'en-figure-3.png',
        'en-figure-4.png',
        'zh-figure-1.png',
        'zh-figure-2.png',
        'zh-figure-3.png',
        'zh-figure-4.png',
      ])
      expect(calls[0]).toEqual(expect.arrayContaining(['-i', '-o', '-p', '-b', 'white', '-s', '2']))
      expect(calls[0]?.slice(0, 3)).toEqual(['C:/fake/pnpm.mjs', 'dlx', '@mermaid-js/mermaid-cli@11.17.1'])
      expect(calls[0]?.some((argument) => argument.endsWith('puppeteer-config.json'))).toBe(true)
      expect(logs).toHaveLength(8)
      expect(logs[0]).toContain('README.md figure 1')
      expect(logs[2]).toContain('README.md figure 3')
      expect(logs[7]).toContain('README.en.md figure 4')
    } finally {
      fs.rmSync(outputDir, { recursive: true, force: true })
    }
  })

  it('fails when mermaid-cli exits nonzero, writes no PNG, or no browser can be found', () => {
    const fakeBrowser = 'C:/fake/browser.exe'
    const exists = (candidate: string): boolean => candidate === fakeBrowser || fs.existsSync(candidate)
    const base = {
      root,
      env: { ...process.env, PUPPETEER_EXECUTABLE_PATH: fakeBrowser },
      platform: 'win32',
      exists,
      pnpmCli: 'C:/fake/pnpm.mjs',
    }
    expect(() =>
      renderReadmeDiagrams({
        ...base,
        spawn: () => ({ status: 1, stdout: '', stderr: 'mmdc exploded' }),
        log: () => {},
      }),
    ).toThrow(/mermaid-cli exited 1[\s\S]*mmdc exploded/)
    expect(() =>
      renderReadmeDiagrams({
        ...base,
        spawn: () => ({ status: 0, stdout: '', stderr: '' }),
        log: () => {},
      }),
    ).toThrow(/wrote no PNG/)
    expect(() =>
      renderReadmeDiagrams({
        root,
        env: {},
        platform: 'linux',
        exists: () => false,
        pnpmCli: 'C:/fake/pnpm.mjs',
        spawn: () => ({ status: 0, stdout: '', stderr: '' }),
        log: () => {},
      }),
    ).toThrow(/No Chrome or Edge/)
  })

  it('prints usage for --help without launching a browser', () => {
    const result = spawnSync(
      process.execPath,
      [path.join(root, 'scripts', 'render-diagrams.mjs'), '--help'],
      {
        cwd: root,
        encoding: 'utf8',
      },
    )
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('Usage: node scripts/render-diagrams.mjs [--out-dir <dir>]')
    expect(result.stdout).toContain('PUPPETEER_EXECUTABLE_PATH')
    expect(read('README.md')).toContain('```mermaid')
  })
})
