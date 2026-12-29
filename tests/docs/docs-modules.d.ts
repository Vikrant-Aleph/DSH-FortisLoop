declare module '*/validate-docs.mjs' {
  export const DOC_FILES: string[]
  export const BILINGUAL_PAIRS: string[][]
  export const ENGLISH_DOC_FILES: string[]
  export const EN_INTRO: string
  export const ZH_INTRO: string
  export const EN_TAGLINE: string
  export const ZH_TAGLINE: string
  export const EN_DESCRIPTION: string
  export const ZH_DESCRIPTION: string
  export const OFFICIAL_REPOSITORY_URL: string
  export const NPM_PACKAGE_URL: string
  export const README_BLOB_BASE_URL: string
  export const README_RAW_BASE_URL: string
  export const README_LOGO_URL: string
  export const STALE_BUDGET_PATTERNS: RegExp[]
  export const STALE_STATUS_PATTERNS: RegExp[]
  export const STALE_VERIFIER_PATTERNS: RegExp[]
  export const STALE_ACTIVITY_PATTERNS: RegExp[]
  export const STALE_RELEASE_PATTERNS: RegExp[]
  export const STALE_VERIFY_TASK_PATTERNS: RegExp[]
  export const STALE_SETTINGS_PATTERNS: RegExp[]
  export function linesOutsideFences(markdown: string): string[]
  export function extractFencedBlocks(markdown: string): { info: string; body: string }[]
  export function headings(markdown: string, level?: number): string[]
  export function githubSlug(text: string): string
  export function collectAnchors(markdown: string): Set<string>
  export function extractLinkDestinations(markdown: string): { kind: string; destination: string }[]
  export function remoteUrls(markdown: string): string[]
  export function findStaleBudgetPhrases(text: string): string[]
  export function validateStaleBudgetWording(root: string, files?: string[]): string[]
  export function findStaleStatusPhrases(text: string): string[]
  export function validateStaleStatusWording(root: string, files?: string[]): string[]
  export function findStaleVerifierPhrases(text: string): string[]
  export function validateStaleVerifierWording(root: string, files?: string[]): string[]
  export function findStaleActivityPhrases(text: string): string[]
  export function validateStaleActivityWording(root: string, files?: string[]): string[]
  export function findStaleReleasePhrases(text: string): string[]
  export function validateStaleReleaseWording(root: string, files?: string[]): string[]
  export function findStaleVerifyTaskPhrases(text: string): string[]
  export function validateStaleVerifyTaskWording(root: string, files?: string[]): string[]
  export function findStaleSettingsPhrases(text: string): string[]
  export function validateStaleSettingsWording(root: string, files?: string[]): string[]
  export function findHanCharacters(text: string): string[]
  export function validateEnglishDocsHaveNoHan(root: string, files?: string[]): string[]
  export function validateRelativeLinks(root: string, files?: string[]): string[]
  export function isAllowedReadmeRemoteUrl(url: string): boolean
  export function validateReadmeAbsoluteLinks(root: string, file: string): string[]
  export function validateReadme(root: string, file: string): string[]
  export function validateBilingualPairs(root: string, pairs?: string[][]): string[]
  export function validateMetadataAndAssets(root: string): string[]
  export function validateDocs(root: string): string[]
}

declare module '*/doc-version.mjs' {
  export const PACKAGE_VERSION: string
  export const DOC_VERSION_FILES: { template: string; output: string }[]
  export function renderDocVersion(template: string, version?: string): string
  export function validateDocVersionFiles(root?: string): string[]
}

declare module '*/render-diagrams.mjs' {
  export const README_FILES: string[]
  export const DIAGRAMS_PER_README: number
  export const MERMAID_CLI_RELATIVE_PATH: string
  export const MERMAID_CLI_PACKAGE: string
  export const MIN_PNG_BYTES: number
  export interface DiagramJob {
    readmeFile: string
    index: number
    source: string
    previewName: string
  }
  export interface RenderedDiagram {
    readmeFile: string
    figure: number
    previewName: string
    width: number
    height: number
    bytes: number
    outputPath: string | null
  }
  export function extractMermaidBlocks(markdown: string): string[]
  export function browserCandidates(platform?: NodeJS.Platform | string, env?: NodeJS.ProcessEnv): string[]
  export function detectBrowserExecutable(options?: {
    env?: NodeJS.ProcessEnv
    platform?: NodeJS.Platform | string
    exists?: (candidate: string) => boolean
  }): string
  export function artifactName(readmeFile: string, index: number): string
  export function inspectPngBuffer(
    buffer: Buffer,
    label?: string,
  ): { width: number; height: number; bytes: number }
  export function validatePngFile(filePath: string): { width: number; height: number; bytes: number }
  export function readDiagramJobs(root?: string): DiagramJob[]
  export function renderReadmeDiagrams(options?: Record<string, unknown>): RenderedDiagram[]
}
