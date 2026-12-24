/**
 * Pack the actual npm tarball, unpack it, and import its built Host entry.
 * Host tests therefore exercise the packaged artifact, not src/.
 */

import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const tempRoot = join(repoRoot, 'tests', '.tmp')

export interface PackedFortisLoopPlugin {
  name?: string
  inject?: readonly string[]
  Config?: unknown
  apply: (ctx: Context, config?: { enabled?: boolean; timeoutMs?: number }) => void
}

export interface PackedPlugin {
  module: PackedFortisLoopPlugin
  tarball: string
  tarballName: string
  entry: string
  cleanup: () => void
}

function run(command: string, args: readonly string[], cwd: string): string {
  const windows = process.platform === 'win32'
  const executable = windows ? (process.env.ComSpec ?? 'cmd.exe') : command
  const argv = windows
    ? [
        '/d',
        '/s',
        '/c',
        [command, ...args]
          .map((argument) => (/[\s"]/.test(argument) ? `"${argument.replaceAll('"', '\\"')}"` : argument))
          .join(' '),
      ]
    : [...args]
  const result = spawnSync(executable, argv, { cwd, encoding: 'utf8' })
  if (result.error !== undefined) throw result.error
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed (${String(result.status)}): ${result.stderr}`)
  }
  return result.stdout
}

export async function loadPackedPlugin(): Promise<PackedPlugin> {
  mkdirSync(tempRoot, { recursive: true })
  const packDir = mkdtempSync(join(tempRoot, 'host-pack-'))
  try {
    run('npm', ['pack', '--silent', '--pack-destination', packDir], repoRoot)
    const tarballName = readdirSync(packDir).find((name) => name.endsWith('.tgz'))
    if (tarballName === undefined) throw new Error('npm pack produced no .tgz file')
    const tarball = join(packDir, tarballName)
    const extractDir = join(packDir, 'extracted')
    mkdirSync(extractDir, { recursive: true })
    run('tar', ['-xzf', tarball, '-C', extractDir], repoRoot)
    const entry = join(extractDir, 'package', 'dist', 'index.js')
    const imported: unknown = await import(pathToFileURL(entry).href)
    const module = imported as PackedFortisLoopPlugin
    if (typeof module.apply !== 'function') {
      throw new Error('the packed plugin does not export apply()')
    }
    return {
      module,
      tarball,
      tarballName,
      entry,
      cleanup: () => {
        rmSync(packDir, { recursive: true, force: true })
      },
    }
  } catch (error) {
    rmSync(packDir, { recursive: true, force: true })
    throw error
  }
}
