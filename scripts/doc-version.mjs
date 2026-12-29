#!/usr/bin/env node
/**
 * Single source for the release version referenced by documentation checks.
 *
 * GitHub and npm render committed Markdown as static text, so documents still
 * contain the resolved version. The validator and tests compare those copies
 * with package.json instead of maintaining independent version constants.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

export const PACKAGE_VERSION = (() => {
  const manifest = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'))
  if (typeof manifest.version !== 'string' || manifest.version.length === 0) {
    throw new Error('package.json must declare a non-empty version')
  }
  return manifest.version
})()
