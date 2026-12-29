#!/usr/bin/env node
/**
 * Render release-version references in documentation from package.json.
 *
 * GitHub and npm display committed Markdown as static text. Source templates
 * therefore use {{VERSION}}, and the generated Markdown is checked in.
 */
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const TEMPLATE_ROOT = 'docs/templates'
const VERSION_TOKEN = '{{VERSION}}'

export const DOC_VERSION_FILES = [
  ['README.md', 'README.md'],
  ['README.en.md', 'README.en.md'],
  ['docs/usage.md', 'usage.md'],
  ['docs/usage.en.md', 'usage.en.md'],
  ['docs/DETAIL.md', 'DETAIL.md'],
  ['docs/DETAIL.en.md', 'DETAIL.en.md'],
  ['CONTRIBUTING.md', 'CONTRIBUTING.md'],
  ['CONTRIBUTING.en.md', 'CONTRIBUTING.en.md'],
].map(([output, template]) => ({
  template: path.posix.join(TEMPLATE_ROOT, `${template}.tmpl`),
  output,
}))

export const PACKAGE_VERSION = (() => {
  const manifest = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'))
  if (typeof manifest.version !== 'string' || manifest.version.length === 0) {
    throw new Error('package.json must declare a non-empty version')
  }
  return manifest.version
})()

export function renderDocVersion(template, version = PACKAGE_VERSION) {
  const unknown = [...template.matchAll(/\{\{([^{}]+)\}\}/g)]
    .map((match) => match[0])
    .filter((token) => token !== VERSION_TOKEN)
  if (unknown.length > 0) {
    throw new Error(`Unknown documentation template token: ${[...new Set(unknown)].join(', ')}`)
  }
  return template.replaceAll(VERSION_TOKEN, version)
}

function readText(file) {
  return fs.readFileSync(file, 'utf8').replace(/\r\n?/g, '\n')
}

/** Return issues for missing templates or generated documents that differ from them. */
export function validateDocVersionFiles(root = REPO_ROOT) {
  const issues = []
  for (const { template, output } of DOC_VERSION_FILES) {
    const templatePath = path.join(root, template)
    const outputPath = path.join(root, output)
    if (!fs.existsSync(templatePath) || !fs.existsSync(outputPath)) {
      issues.push(`${output} or its documentation template is missing`)
      continue
    }
    if (readText(outputPath) !== renderDocVersion(readText(templatePath))) {
      issues.push(`${output} is out of sync with ${template}; run pnpm docs:version`)
    }
  }
  return issues
}

function main() {
  const check = process.argv.slice(2).includes('--check')
  const issues = validateDocVersionFiles()
  if (check) {
    if (issues.length > 0) {
      for (const issue of issues) console.error(issue)
      process.exitCode = 1
      return
    }
    console.log(`docs: current version references match package.json (${PACKAGE_VERSION})`)
    return
  }
  for (const { template, output } of DOC_VERSION_FILES) {
    const rendered = renderDocVersion(readText(path.join(REPO_ROOT, template)))
    const outputPath = path.join(REPO_ROOT, output)
    if (readText(outputPath) !== rendered) fs.writeFileSync(outputPath, rendered, 'utf8')
  }
  console.log(`docs: rendered current version references from package.json (${PACKAGE_VERSION})`)
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
}
