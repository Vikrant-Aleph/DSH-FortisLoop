/**
 * Best-effort secret scrubbing applied before any evidence reaches a verifier,
 * a log line, or a steering message. It is deliberately pattern-based: it
 * cannot guarantee that every secret format is caught.
 */

const PRIVATE_KEY_BLOCK =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g
const BEARER_CREDENTIAL = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi
const URL_CREDENTIAL = /\b([a-z][a-z0-9+.-]*:\/\/)([^/\s:@]+):([^/\s@]+)@/gi
const KEY_VALUE_SECRET =
  /\b((?:aws[_-]?)?(?:api[_-]?key|apikey|access[_-]?token|auth[_-]?token|token|secret|client[_-]?secret|password|passwd|pwd|authorization|private[_-]?key))(["']?\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s,;]+)/gi

const TOKEN_PATTERNS: readonly RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{12,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bnpm_[A-Za-z0-9]{20,}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}\b/g,
]

/** Replace likely secrets with a visible placeholder. Never returns a partial match. */
export function redactSecrets(text: string): string {
  let result = text
    .replace(PRIVATE_KEY_BLOCK, '[REDACTED PRIVATE KEY]')
    .replace(BEARER_CREDENTIAL, '$1 [REDACTED]')
    .replace(URL_CREDENTIAL, '$1[REDACTED]@')
  for (const pattern of TOKEN_PATTERNS) {
    result = result.replace(pattern, '[REDACTED]')
  }
  result = result.replace(
    KEY_VALUE_SECRET,
    (_match: string, key: string, separator: string) => `${key}${separator}[REDACTED]`,
  )
  return result
}
