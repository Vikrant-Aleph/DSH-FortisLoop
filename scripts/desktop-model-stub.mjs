/**
 * Deterministic local OpenAI-compatible model for desktop performance probes.
 *
 * The stub binds only to 127.0.0.1 and makes no outbound requests. It records
 * the exact wire request (minus authentication headers), including tool
 * definitions and messages assembled by the real DeepSeek Harness Host. The
 * token counts in its responses are synthetic values chosen by a scenario, not
 * tokenizer measurements from a paid or remote model.
 */

import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'

/** The short, valid FortisLoop verdict used by the performance scenarios. */
export const SHORT_PASS = Object.freeze({
  verdict: 'PASS',
  summary: 'ok',
  evidence: ['ok'],
  issues: [],
  clarifications: [],
})

export function messageText(message) {
  if (typeof message?.content === 'string') return message.content
  if (!Array.isArray(message?.content)) return ''
  return message.content
    .map((block) =>
      block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string'
        ? block.text
        : '',
    )
    .join('\n')
}

/** Concatenate the message texts of an OpenAI chat-completions request. */
export function requestText(body) {
  return (Array.isArray(body?.messages) ? body.messages : [])
    .map((message) => messageText(message))
    .join('\n')
}

/**
 * Classify one real wire request without relying on a session ID (the provider
 * body has none). The FortisLoop fence and the title system prompt are stable
 * across the baseline and candidate. Other tool-less requests are auxiliary.
 */
export function classifyRequest(body) {
  const text = requestText(body)
  const tools = Array.isArray(body?.tools) ? body.tools : []
  const first = messageText(body?.messages?.[0])
  if (text.includes('<fortisloop-verification-input>')) return 'verifier'
  if (tools.length === 0 && /^Create a concise title\b/.test(first.trim())) return 'auxiliary'
  if (tools.length > 0) return 'main'
  return 'auxiliary'
}

/**
 * Create a local model endpoint.
 *
 * `setPolicy({ scenario, respond })` installs the current deterministic
 * scenario. `respond({ body, raw, kind, n, receivedAt })` returns:
 *   { content?, reasoning?, toolCalls?, finishReason?, delayMs?, usage? }
 * The returned usage is passed through to the provider verbatim.
 */
export async function createLocalModelStub(options = {}) {
  const runDir = options.runDir
  if (typeof runDir !== 'string' || runDir.length === 0) {
    throw new Error('createLocalModelStub requires runDir')
  }
  const requestDir = path.join(runDir, 'wire-requests')
  fs.mkdirSync(requestDir, { recursive: true })
  const requests = []
  let currentPolicy = { scenario: 'unassigned', respond: () => ({ content: 'unused' }) }
  let requestNumber = 0
  let closing = false

  const reply = async (res, body, spec, id, created) => {
    const model = typeof body.model === 'string' && body.model.length > 0 ? body.model : 'bench-model'
    const delayMs = Number.isFinite(spec?.delayMs) ? Math.max(0, spec.delayMs) : (options.delayMs ?? 50)
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs))
    const usage = spec?.usage ??
      options.usage ?? {
        prompt_tokens: 1000,
        completion_tokens: 20,
        total_tokens: 1020,
      }
    if (body.stream === true) {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
      })
      const send = (value) => res.write(`data: ${JSON.stringify(value)}\n\n`)
      const base = { id, object: 'chat.completion.chunk', created, model }
      const toolCalls = Array.isArray(spec?.toolCalls)
        ? spec.toolCalls.map((call, index) => ({
            index,
            id: call.id ?? `call_bench_${requestNumber}_${index}`,
            type: 'function',
            function: {
              name: call.name,
              arguments:
                typeof call.arguments === 'string' ? call.arguments : JSON.stringify(call.arguments ?? {}),
            },
          }))
        : undefined
      const delta = {
        role: 'assistant',
        content: spec?.content ?? null,
        ...(spec?.reasoning === undefined ? {} : { reasoning_content: spec.reasoning }),
        ...(toolCalls === undefined ? {} : { tool_calls: toolCalls }),
      }
      const finish = spec?.finishReason ?? (toolCalls === undefined ? 'stop' : 'tool_calls')
      send({ ...base, choices: [{ index: 0, delta, finish_reason: null }] })
      send({ ...base, choices: [{ index: 0, delta: {}, finish_reason: finish }] })
      send({ ...base, choices: [], usage })
      res.write('data: [DONE]\n\n')
      res.end()
    } else {
      res.writeHead(200, { 'content-type': 'application/json' })
      const message = { role: 'assistant', content: spec?.content ?? '' }
      if (spec?.reasoning !== undefined) message.reasoning_content = spec.reasoning
      if (Array.isArray(spec?.toolCalls)) {
        message.tool_calls = spec.toolCalls.map((call, index) => ({
          id: call.id ?? `call_bench_${requestNumber}_${index}`,
          type: 'function',
          function: {
            name: call.name,
            arguments:
              typeof call.arguments === 'string' ? call.arguments : JSON.stringify(call.arguments ?? {}),
          },
        }))
      }
      res.end(
        JSON.stringify({
          id,
          object: 'chat.completion',
          created,
          model,
          choices: [{ index: 0, message, finish_reason: spec?.finishReason ?? 'stop' }],
          usage,
        }),
      )
    }
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (req.method === 'GET' && /\/models$/.test(url.pathname)) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          object: 'list',
          data: [{ id: 'bench-model', object: 'model' }],
        }),
      )
      return
    }
    if (req.method !== 'POST' || !/\/chat\/completions$/.test(url.pathname)) {
      res.writeHead(404, { 'content-type': 'text/plain' })
      res.end('not found')
      return
    }
    const receivedAt = Date.now()
    let raw = ''
    for await (const chunk of req) raw += chunk
    let body
    try {
      body = JSON.parse(raw)
    } catch {
      res.writeHead(400, { 'content-type': 'text/plain' })
      res.end('invalid JSON')
      return
    }
    const n = ++requestNumber
    const kind = classifyRequest(body)
    const scenario = currentPolicy.scenario
    const record = {
      n,
      scenario,
      kind,
      path: url.pathname,
      receivedAt,
      finishedAt: undefined,
      requestBytes: Buffer.byteLength(raw),
      raw,
      body,
      reply: undefined,
      error: undefined,
    }
    requests.push(record)
    const rawFile = `request-${String(n).padStart(3, '0')}.json`
    try {
      // Raw files live only under the system temporary run directory. They can
      // contain local absolute paths but never credentials: auth headers are
      // not recorded and this stub has no credential-bearing request fields.
      fs.writeFileSync(
        path.join(requestDir, rawFile),
        JSON.stringify(
          {
            n,
            scenario,
            kind,
            receivedAt,
            path: url.pathname,
            body,
          },
          null,
          2,
        ),
        'utf8',
      )
      record.rawFile = rawFile
      const spec = await currentPolicy.respond({
        body,
        raw,
        kind,
        n,
        scenario,
        receivedAt,
      })
      const id = `chatcmpl-bench-${n}`
      const created = Math.floor(receivedAt / 1000)
      record.reply = {
        content: spec?.content,
        reasoning: spec?.reasoning,
        toolCalls: spec?.toolCalls,
        finishReason: spec?.finishReason,
        usage: spec?.usage ??
          options.usage ?? {
            prompt_tokens: 1000,
            completion_tokens: 20,
            total_tokens: 1020,
          },
        delayMs: Number.isFinite(spec?.delayMs) ? Math.max(0, spec.delayMs) : (options.delayMs ?? 50),
      }
      await reply(res, body, spec, id, created)
    } catch (error) {
      record.error = error instanceof Error ? error.message : String(error)
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'text/plain' })
      if (!res.writableEnded) res.end('local stub failure')
    } finally {
      record.finishedAt = Date.now()
    }
  })

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (address === null || typeof address === 'string') {
    server.close()
    throw new Error('local model stub did not acquire a TCP port')
  }

  return {
    port: address.port,
    baseURL: `http://127.0.0.1:${address.port}/v1`,
    requests,
    setPolicy(policy) {
      currentPolicy = policy
    },
    count(scenario, kind) {
      return requests.filter((request) => request.scenario === scenario && request.kind === kind).length
    },
    async close() {
      if (closing) return
      closing = true
      await new Promise((resolve) => server.close(resolve))
    },
  }
}
