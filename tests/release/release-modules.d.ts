declare module '*/release-lib.mjs' {
  export class ReleaseError extends Error {}
  export const PACKAGE_NAME: string
  export const RELEASE_TITLE_PREFIX: string
  export const DEFAULT_RELEASE_DIR: string
  export const NOTES_FILE_NAME: string
  export const PLAN_FILE_NAME: string
  export const CHANGELOG_EN_FILE: string
  export const CHANGELOG_ZH_FILE: string
  export const RELEASE_VIEW_FIELDS: string
  export interface CommandResult {
    status: number | null
    stdout: string
    stderr: string
  }
  export interface CommandOptions {
    cwd?: string
    env?: NodeJS.ProcessEnv
  }
  export type CommandRunner = (command: string, args: string[], options?: CommandOptions) => CommandResult
  export interface ReleaseTag {
    tag: string
    version: string
    prerelease: boolean
  }
  export interface ParsedVersion {
    version: string
    prerelease: boolean
  }
  export interface ChangelogEntry {
    label: string
    version: string | null
    unreleased: boolean
    date: string | null
    line: number
    body: string
  }
  export interface ExtractedNotes {
    version: string
    prerelease: boolean
    english: string
    chinese: string
    notes: string
  }
  export interface ReleasePlan {
    package: string
    version: string
    tag: string
    prerelease: boolean
    title: string
    notesFile: string
    assets: string[]
  }
  export interface ReleasePlanResult {
    plan: ReleasePlan
    notes: string
    english: string
    chinese: string
  }
  export interface ChecksumFile {
    assetPath: string
    checksumPath: string
    filename: string
    hex: string
    text: string
  }
  export interface PublishOptions {
    cwd?: string
    tag?: string
    asset?: string
    checksum?: string
    notesFile?: string
    releaseDir?: string
    env?: NodeJS.ProcessEnv
    runner?: CommandRunner
  }
  export interface PublishOutcome {
    action: 'created' | 'skipped'
    tag: string
    title: string
    prerelease: boolean
    url: string | null
  }
  export function normalizeNewlines(text: string): string
  export function parseReleaseVersion(version: string, label?: string): ParsedVersion
  export function parseReleaseTag(tag: string): ReleaseTag
  export function releaseAssetNames(version: string): { tarball: string; checksum: string }
  export function parseChangelog(text: string, file?: string): ChangelogEntry[]
  export function composeReleaseNotes(englishBody: string, chineseBody: string): string
  export function extractReleaseNotes(options: {
    version: string
    english: string
    chinese: string
    englishFile?: string
    chineseFile?: string
  }): ExtractedNotes
  export function readPackageJson(cwd: string): Promise<Record<string, unknown>>
  export function assertPackageMatchesTag(pkg: Record<string, unknown>, tagInfo: ReleaseTag): string
  export function buildReleasePlan(options?: { cwd?: string; tag?: string }): Promise<ReleasePlanResult>
  export function formatReleasePreview(result: ReleasePlanResult): string
  export function writeReleasePreview(
    outDir: string,
    result: ReleasePlanResult,
  ): Promise<{ notesPath: string; planPath: string }>
  export function sha256Hex(data: string | Uint8Array): string
  export function formatChecksumLine(hex: string, filename: string): string
  export function parseChecksum(
    text: string,
    expectedFilename?: string,
  ): { hex: string; filename: string; text: string }
  export function writeChecksumFile(assetPath: string): Promise<ChecksumFile>
  export function readAndVerifyChecksum(
    assetPath: string,
    checksumPath: string,
    expectedFilename: string,
  ): Promise<{ asset: Buffer; assetHex: string; checksumText: string; filename: string }>
  export function writeReleaseChecksum(options?: {
    cwd?: string
    tag?: string
    releaseDir?: string
    tarball?: string
  }): Promise<ChecksumFile>
  export function runCommand(command: string, args: string[], options?: CommandOptions): CommandResult
  export function assertTagMatchesHead(options: { tag: string; cwd?: string; runner?: CommandRunner }): {
    tagCommit: string
    head: string
  }
  export function publishRelease(options?: PublishOptions): Promise<PublishOutcome>
}

declare module '*/verify-pack.mjs' {
  export interface PackedEntry {
    name: string
    size: number
    data: Buffer
  }
  export function readTarballEntries(gzipBuffer: Uint8Array): PackedEntry[]
  export function validateSvg(text: string, label?: string): string
  export function validateWebp(
    data: Buffer | Uint8Array,
    label?: string,
  ): { width: number; height: number; hasAlpha: boolean }
  export function validatePackedEntries(
    entries: PackedEntry[],
    rootPackage: Record<string, unknown>,
  ): { fileCount: number; files: string[] }
  export function verifyPack(options?: {
    cwd?: string
    tarball?: string
  }): Promise<{ tarball: string; fileCount: number; files: string[] }>
}
