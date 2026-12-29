import { describe, expect, it } from 'vitest'
import {
  buildVerificationSnapshot,
  detectIrreversibleRequirement,
  fitRequirementText,
  MAX_VERIFICATION_REQUIREMENTS_TOTAL_CHARS,
} from '../../src/core/evidence-unified.js'
import type { EvidenceSnapshot, IrreversibleKind } from '../../src/core/types.js'
import { Events } from '../helpers/fixtures.js'

const SESSION = 'session-classification'
const PROJECT = 'D:/repo'
const DEFAULT_REQUEST = '请检查当前代码与文档。'

interface ToolCallInput {
  name?: string
  args: string
  output?: string
  isError?: boolean
}

function buildFrom(
  calls: readonly ToolCallInput[],
  request = DEFAULT_REQUEST,
  pending?: string,
): EvidenceSnapshot {
  const b = new Events().turnStart(1).user(request)
  calls.forEach((call, index) => {
    const callId = `classification-${index}`
    b.toolCall(1, index + 1, callId, call.name ?? 'pwsh', call.args)
    b.toolResult(
      1,
      index + 1,
      callId,
      call.output ?? '[exit code: 0]',
      call.isError === true ? { isError: true } : {},
    )
  })
  b.turnEnd(1)
  const snapshot = buildVerificationSnapshot({
    events: b.build(),
    turn: 1,
    sessionId: SESSION,
    projectRoot: PROJECT,
    ...(pending === undefined ? {} : { pendingAction: { description: pending } }),
  })
  if (snapshot === null) throw new Error('expected a verification snapshot')
  return snapshot
}

/** Run one shell command as a successful pwsh call; actual action kinds come from the tool result. */
function commandSnapshot(
  command: string,
  options: { request?: string; isError?: boolean; output?: string; pending?: string } = {},
): EvidenceSnapshot {
  return buildFrom(
    [
      {
        args: JSON.stringify({ command }),
        ...(options.isError === true ? { isError: true, output: 'command failed\n[exit code: 1]' } : {}),
        ...(options.output === undefined ? {} : { output: options.output }),
      },
    ],
    options.request,
    options.pending,
  )
}

describe('detectIrreversibleRequirement', () => {
  it.each<[string, readonly IrreversibleKind[]]>([
    ['请发布正式版本。', ['release']],
    ['请发布 npm 包。', ['release', 'publish']],
    ['publish the package.', ['release', 'publish']],
    ['发布到 npm registry。', ['release', 'publish']],
    ['请部署到生产环境。', ['deploy']],
    ['deploy the service.', ['deploy']],
    ['请推送代码到远端。', ['push']],
    ['Push the branch.', ['push']],
    ['请发送邮件通知用户。', ['send']],
    ['Send the report.', ['send']],
    ['请上传附件。', ['upload']],
    ['Upload the archive.', ['upload']],
    ['请删除线上数据库表。', ['delete']],
    ['Delete the production bucket.', ['delete']],
    ['请支付账单。', ['payment']],
    ['Pay the invoice.', ['payment']],
    ['请处理不可逆操作。', ['other']],
    ['This is hard to reverse.', ['other']],
    ['请执行 release 并 publish 到 registry。', ['release', 'publish']],
    ['send the scripts.', ['send']],
    ['upload the scripts.', ['upload']],
    ['upload script.', ['upload']],
    ['Please upload the guide.', ['upload']],
  ])('keeps positive requirements: %s', (text, expected) => {
    expect(detectIrreversibleRequirement([text])).toEqual(expected)
  })

  it.each<[string, readonly IrreversibleKind[]]>([
    ['不要发布，也不要部署。', []],
    ['不要发布、只检查发布脚本。', []],
    ['不要忘了发布正式版本。', ['release']],
    ['别漏掉发布正式版。', ['release']],
    ['只检查发布脚本。', []],
    ['只检查发布脚本，然后发布。', ['release']],
    ['未取得 PASS 前不得发布。', []],
    ['Before the tests pass, do not deploy.', []],
    ['do not publish the package; only check the release script', []],
    ['never push the branch', []],
    ['不要删除本地文件。', []],
    ['无需上传脚本，也不要发布版本。', []],
    ['请发布版本，但不要部署。', ['release']],
    ['请在测试通过后发布版本。', ['release']],
    ['发布脚本和发布计划不需要执行。', []],
    ['deploy the config file.', []],
    ['push the scripts.', []],
    ['release the docs.', []],
    ['只查看发布配置。', []],
    ['模拟运行发布流程。', []],
    ['只检查发布脚本，然后部署。', ['deploy']],
    ['Do not forget to release the package.', ['release']],
    ['Release the release script.', []],
    ['不要上传，也不要发送。', []],
    ['请发送给测试用户。', ['send']],
    ['请清空远程存储桶。', ['delete']],
    ['Please pay the bill.', ['payment']],
    ['请检查不可逆文档。', []],
    ['这是无法撤销的删除，请确认。', ['delete', 'other']],
    ['这是无法撤销的远程删除，请确认。', ['delete', 'other']],
  ])('distinguishes negations, reminders and non-actions: %s', (text, expected) => {
    expect(detectIrreversibleRequirement([text])).toEqual(expected)
  })

  it('combines later clauses with earlier effective requirements and handles empty input', () => {
    expect(detectIrreversibleRequirement([])).toEqual([])
    expect(detectIrreversibleRequirement(['不要发布。', '最终发布版本。'])).toEqual(['release'])
    expect(detectIrreversibleRequirement(['请部署。', '不要部署。'])).toEqual([])
    expect(detectIrreversibleRequirement(['只检查发布脚本，然后发布并部署。'])).toEqual(['release', 'deploy'])
  })
})

describe('shell invocation and action classification', () => {
  it.each<[string, readonly IrreversibleKind[]]>([
    ['git push origin main', ['push']],
    ['git push --tags', ['push']],
    ['git push origin v1.2.3', ['push']],
    ['git push origin refs/tags/v1.2.3', ['push']],
    ['git push origin tag', ['push']],
    ['git push --delete origin old', ['push', 'delete']],
    ['git push --follow-tags origin main', ['push']],
    ['git push --mirror origin', ['push']],
    ['git -C repo push origin main', ['push']],
    ['git -c user.name=a push origin main', ['push']],
    ['git --git-dir .git push origin main', ['push']],
    ['git --work-tree . push origin main', ['push']],
    ['git --namespace ns push origin main', ['push']],
    ['git --config-env a=b push origin main', ['push']],
    ['git --no-pager push origin main', ['push']],
    ['git send-email user@example.com', ['send']],
    ['git push origin main && echo done', ['push']],
    ['git push origin main || echo done', ['push']],
    ['git push origin main; echo done', ['push']],
    ['git push origin main; ; echo done', ['push']],
    ['; git push origin main', ['push']],
    ['git push origin main | cat', ['push']],
    ['git push origin main\necho done', ['push']],
    ["git push origin 'a;b'", ['push']],
    ['git push origin "a # not comment"', ['push']],
    ["git push origin 'a\\b'", ['push']],
    ['git push origin `a # not comment`', ['push']],
    ['git push origin main # trailing comment', ['push']],
    ['git push origin main#suffix', ['push']],
    ['git push origin main\\', ['push']],
    ['git push origin main\\ branch', ['push']],
    ['git push origin "a\\"b;c"', ['push']],
    ['git push origin "unterminated', ['push']],
    ['echo a\\ b && git push origin main', ['push']],
    ['printf "%s" "# not comment" && git push origin main', ['push']],
    ['FOO=bar git push origin main', ['push']],
    ['FOO="a;b" git push origin main', ['push']],
    ['sudo git push origin main', ['push']],
    ['sudo -u root git push origin main', ['push']],
    ['sudo -k git push origin main', ['push']],
    ['env -i git push origin main', ['push']],
    ['command git push origin main', ['push']],
    ['nohup git push origin main', ['push']],
    ['time git push origin main', ['push']],
    ['& git push origin main', ['push']],
    ['. git push origin main', ['push']],
    ['call git push origin main', ['push']],
    ['bash -c "git push origin main"', ['push']],
    ['bash -lc "git push origin main"', ['push']],
    ['cmd /c "git push origin main"', ['push']],
    ['pwsh -Command "git push origin main"', ['push']],
    ['powershell -CommandWithArgs "git push origin main"', ['push']],
    ['C:/Git/git.exe push origin main', ['push']],
    ['git.cmd push origin main', ['push']],
    ['npm.cmd publish', ['publish']],
    ['kubectl.exe apply -f x', ['deploy']],
    ['npx -p pkg git push origin main', ['push']],
    ['npx --yes git push origin main', ['push']],
    ['npx -c "git push origin main"', ['push']],
    ['npx git push origin main', ['push']],
    ['pnpx git push origin main', ['push']],
    ['bunx git push origin main', ['push']],
    ['npm exec git push origin main', ['push']],
    ['npm x git push origin main', ['push']],
    ['npm exec --silent git push origin main', ['push']],
    ['pnpm exec git push origin main', ['push']],
    ['pnpm exec --filter pkg git push origin main', ['push']],
    ['pnpm dlx git push origin main', ['push']],
    ['pnpm x git push origin main', ['push']],
    ['yarn dlx git push origin main', ['push']],
    ['bun x git push origin main', ['push']],
    ['bash -c "bash -c \\"git push origin main\\""', ['push']],
  ])('detects actual shell actions through wrappers: %s', (command, expected) => {
    const snapshot = commandSnapshot(command)
    expect(snapshot.scope?.stage).toBe('completion')
    expect(snapshot.irreversible?.required).toBe(false)
    expect(snapshot.irreversible?.executedKinds ?? []).toEqual(expected)
  })

  it.each([
    'echo "git push origin main"',
    'printf "%s" "gh release create v1"',
    'echo "pnpm test"',
    "echo 'a; git push'",
    'cat README.md',
    'grep release README.md',
    'git push --help',
    'git push -n origin main',
    'git push --dry-run origin main',
    'git push --dry-run=client origin main',
    'git ls-remote origin',
    'git send-email --dry-run user@example.com',
    'git',
    'git --git-dir',
    'git --help',
    'gh release view v1',
    'gh release --help create',
    'gh release create --help',
    'gh release create --dry-run',
    'gh release --yes',
    'gh release --yes list',
    'gh pr --help create',
    'gh pr merge 1',
    'gh api -X GET /x',
    'gh api -X',
    'gh api',
    'gh',
    'gh issue --help create',
    'npm publish --dry-run',
    'npm publish --plan-only',
    'npm deploy --check',
    'npm deploy --what-if',
    'npm run --dry-run deploy',
    'npm run deploy --dry-run',
    'npm release --dry-run',
    'npm --prefix',
    'npm --silent',
    'npm',
    'npm run',
    'npm foo',
    'npm --silent run --dry-run deploy',
    'npm --filter pkg publish --dry-run',
    'pnpm exec --filter',
    'pnpm exec',
    'npx',
    'bash -c ""',
    'bash -c \'""\'',
    'bash -c "\'\'"',
    'bash -c "echo hi"',
    'bash -c',
    'bash -n script',
    'sudo -u',
    'pnpm exec --filter pkg',
    'npx -p',
    'kubectl --help',
    'kubectl apply --dry-run=client -f x',
    'kubectl apply --what-if -f x',
    'kubectl get pods',
    'kubectl unknownverb',
    'helm install --dry-run rel chart',
    'helm list',
    'helm status rel',
    'terraform apply --check',
    'terraform --help',
    'terraform plan',
    'terraform refresh',
    'tofu destroy --plan-only',
    'serverless deploy --dry-run',
    'vercel list',
    'aws s3 cp --dry-run local s3://bucket/key',
    'aws s3 rm --dry-run s3://bucket/key',
    'aws ecs deploy --check',
    'aws s3 ls',
    'aws',
    'gcloud deploy --dry-run',
    'az deploy --what-if',
    'docker push --dry-run image',
    'docker build .',
    'twine upload --dry-run dist/*',
    'twine upload dist/* --help',
    'twine check dist/*',
    'scp --help file host:/tmp',
    'scp file dest',
    'curl --help',
    'curl -X',
    'curl -X GET https://example.test',
    'curl --request get https://example.test',
    'curl https://example.test',
    'irm --help',
    'irm -Method',
    'irm https://example.test',
    'stripe --help',
    'mail --help user',
  ])('never flags mention-only, help, dry-run or unsupported invocations: %s', (command) => {
    const snapshot = commandSnapshot(command)
    expect(snapshot.irreversible).toBeUndefined()
  })

  it.each<[string, readonly IrreversibleKind[]]>([
    ['gh release create v1.0.0', ['release']],
    ['gh release publish v1.0.0', ['release']],
    ['gh release edit v1.0.0', ['release']],
    ['gh release upload v1.0.0 file.tgz', ['upload']],
    ['gh release delete v1.0.0', ['delete']],
    ['gh release --yes create v1.0.0', ['release']],
    ['gh pr create --title x', ['send']],
    ['gh pr comment 1 --body x', ['send']],
    ['gh pr review 1 --approve', ['send']],
    ['gh pr close 1', ['send']],
    ['gh issue create --title x', ['send']],
    ['gh issue comment 1 --body x', ['send']],
    ['gh issue review 1', ['send']],
    ['gh issue close 1', ['send']],
    ['gh api -X POST /repos/x', ['send']],
    ['gh api --method PUT /repos/x', ['send']],
    ['gh api --method PATCH /repos/x', ['send']],
    ['gh api -X DELETE /repos/x', ['send']],
    ['npm publish', ['publish']],
    ['npm --silent publish', ['publish']],
    ['npm --prefix . publish', ['publish']],
    ['npm -C . deploy', ['deploy']],
    ['npm --workspace pkg publish', ['publish']],
    ['pnpm --filter pkg deploy', ['deploy']],
    ['pnpm -C . publish', ['publish']],
    ['yarn --cwd . deploy', ['deploy']],
    ['bun --cwd . publish', ['publish']],
    ['npm deploy', ['deploy']],
    ['npm release', ['release']],
    ['npm run release', ['release']],
    ['npm run-script deploy', ['deploy']],
    ['npm run --silent deploy', ['deploy']],
    ['npm --silent run release', ['release']],
    ['npm run publish', ['publish']],
    ['npm run build', []],
    ['npm --silent build', []],
    ['glab release create v1', ['release']],
    ['glab release list', []],
    ['glab mr create', []],
    ['kubectl apply -f deploy.yaml', ['deploy']],
    ['kubectl create -f x', ['deploy']],
    ['kubectl replace -f x', ['deploy']],
    ['kubectl patch deployment x', ['deploy']],
    ['kubectl set image x', ['deploy']],
    ['kubectl rollout restart deployment/x', ['deploy']],
    ['kubectl delete pod x', ['delete']],
    ['helm install rel chart', ['deploy']],
    ['helm upgrade rel chart', ['deploy']],
    ['helm rollback rel 1', ['deploy']],
    ['helm uninstall rel', ['delete']],
    ['terraform apply', ['deploy']],
    ['terraform import x y', ['deploy']],
    ['terraform destroy', ['delete']],
    ['tofu apply', ['deploy']],
    ['tofu destroy', ['delete']],
    ['serverless deploy', ['deploy']],
    ['sls publish', ['deploy']],
    ['vercel up', ['deploy']],
    ['netlify deploy', ['deploy']],
    ['firebase deploy', ['deploy']],
    ['fly deploy', ['deploy']],
    ['flyctl deploy', ['deploy']],
    ['wrangler publish', ['deploy']],
    ['render deploy', ['deploy']],
    ['railway up', ['deploy']],
    ['serverless destroy', ['delete']],
    ['sls delete', ['delete']],
    ['vercel unpublish', ['delete']],
    ['aws s3 cp local s3://bucket/key', ['upload']],
    ['aws s3 cp s3://bucket/key local', ['deploy']],
    ['aws s3 sync local s3://bucket', ['upload']],
    ['aws s3 mv s3://bucket/a local', ['deploy']],
    ['aws s3 rm s3://bucket/key', ['delete']],
    ['aws ecs deploy', ['deploy']],
    ['aws something publish', ['deploy']],
    ['aws something create', []],
    ['gcloud deploy', ['deploy']],
    ['gcloud publish', ['deploy']],
    ['gcloud app deploy', ['deploy']],
    ['gcloud list', []],
    ['az deploy', ['deploy']],
    ['az publish', ['deploy']],
    ['az webapp deploy', ['deploy']],
    ['az list', []],
    ['docker push image', ['upload']],
    ['podman push image', ['upload']],
    ['docker build .', []],
    ['twine upload dist/*', ['upload']],
    ['scp file host:/tmp', ['upload']],
    ['rsync -av file host:/tmp', ['upload']],
  ])('detects supported CLI verbs: %s', (command, expected) => {
    expect(commandSnapshot(command).irreversible?.executedKinds ?? []).toEqual(expected)
  })

  it.each<[string, readonly IrreversibleKind[]]>([
    ['curl -X POST https://example.test', ['send']],
    ['curl --request put https://example.test', ['send']],
    ['curl -XPATCH https://example.test', ['send']],
    ['curl -X DELETE https://example.test', ['send']],
    ['curl -d key=value https://example.test', ['send']],
    ['curl --data x https://example.test', ['send']],
    ['curl --data-raw x https://example.test', ['send']],
    ['curl --data-binary x https://example.test', ['send']],
    ['curl --data=x https://example.test', ['send']],
    ['curl -F file=@a https://example.test', ['send']],
    ['curl --form file=@a https://example.test', ['send']],
    ['curl --form=file=@a https://example.test', ['send']],
    ['Invoke-RestMethod -Method Post https://example.test', ['send']],
    ['Invoke-WebRequest -Method Put https://example.test', ['send']],
    ['irm -Method Patch https://example.test', ['send']],
    ['iwr -Method Delete https://example.test', ['send']],
    ['irm -Body x https://example.test', ['send']],
    ['irm -Body', ['send']],
    ['irm -Form x https://example.test', ['send']],
    ['irm -Body x -Method GET https://example.test', ['send']],
    ['mail -s hi user', ['send']],
    ['mailx user', ['send']],
    ['sendmail user', ['send']],
    ['Send-MailMessage -To user', ['send']],
    ['stripe charges create', ['payment', 'other']],
    ['unknown-tool deploy', []],
  ])('detects network, mail and payment commands: %s', (command, expected) => {
    expect(commandSnapshot(command).irreversible?.executedKinds ?? []).toEqual(expected)
  })

  it.each<[string, readonly IrreversibleKind[]]>([
    ['release', ['release']],
    ['release_create', ['release']],
    ['deploy_run', ['deploy']],
    ['publish_execute', ['publish']],
    ['upload_trigger', ['upload']],
    ['send_email', ['send']],
    ['send_email_create', ['send']],
    ['payment', ['payment']],
    ['pay_start', ['payment']],
    ['charge_submit', ['payment']],
    ['send', []],
    ['release_view', []],
    ['deploying', []],
    ['publishx', []],
  ])('falls back to tool-name actions when no command argument exists: %s', (name, expected) => {
    const snapshot = buildFrom([{ name, args: '{}' }])
    expect(snapshot.irreversible?.executedKinds ?? []).toEqual(expected)
  })

  it('reads command aliases, rejects malformed arguments and honours tool-name boundaries', () => {
    for (const args of [
      '{"cmd":"git push origin main"}',
      '{"script":"git push origin main"}',
      '{"code":"git push origin main"}',
      '{"command":"","cmd":"git push origin main"}',
      '{"command":42,"cmd":"git push origin main"}',
    ]) {
      expect(buildFrom([{ args }]).irreversible?.executedKinds ?? []).toEqual(['push'])
    }
    for (const args of ['not json', '[]', 'null', '"text"', '{"command":42}', '']) {
      expect(buildFrom([{ args }]).irreversible, args).toBeUndefined()
    }
    expect(
      buildFrom([{ name: 'custom_tool', args: '{"command":"git push origin main"}' }]).irreversible
        ?.executedKinds,
    ).toEqual(['push'])
    expect(
      buildFrom([{ name: 'run_code', args: '{"command":"git push origin main"}' }]).irreversible
        ?.executedKinds,
    ).toEqual(['push'])
    expect(
      buildFrom([{ name: 'command_runner', args: '{"command":"git push origin main"}' }]).irreversible
        ?.executedKinds,
    ).toEqual(['push'])
    expect(
      buildFrom([{ name: 'terminal_tool', args: '{"command":"git push origin main"}' }]).irreversible
        ?.executedKinds,
    ).toEqual(['push'])
  })

  it('keeps mention-only quoted commands out of test/change classification for shell tools but uses the legacy fallback elsewhere', () => {
    const request = '请运行测试并确认结果。'
    const shellMention = buildFrom([{ args: JSON.stringify({ command: 'echo "pnpm test"' }) }], request)
    expect(shellMention.evidence.some((record) => record.kind === 'tool' && record.test)).toBe(false)
    expect(shellMention.gate.required).toBe(true)
    expect(shellMention.gate.satisfied).toBe(false)

    for (const name of ['command_runner', 'terminal_tool', 'run_code', 'pwsh']) {
      const snapshot = buildFrom([{ name, args: JSON.stringify({ command: 'echo "pnpm test"' }) }], request)
      expect(
        snapshot.evidence.some((record) => record.kind === 'tool' && record.test),
        name,
      ).toBe(false)
    }
    const fallback = buildFrom(
      [{ name: 'custom_tool', args: JSON.stringify({ command: 'echo "pnpm test"' }) }],
      request,
    )
    expect(fallback.evidence.some((record) => record.kind === 'tool' && record.test)).toBe(true)

    const nested = buildFrom([{ args: JSON.stringify({ command: 'bash -c "pnpm test"' }) }], request)
    expect(nested.evidence.find((record) => record.kind === 'tool' && record.test)?.kind).toBe('tool')
    expect(nested.gate.satisfied).toBe(true)

    const changeMention = buildFrom([{ args: JSON.stringify({ command: 'echo "rm -rf src/demo.ts"' }) }])
    expect(changeMention.evidence.some((record) => record.kind === 'tool' && record.change)).toBe(false)
    const changeFallback = buildFrom([
      { name: 'custom_tool', args: JSON.stringify({ command: 'echo "rm -rf src/demo.ts"' }) },
    ])
    expect(changeFallback.evidence.some((record) => record.kind === 'tool' && record.change)).toBe(true)
    const nestedChange = buildFrom([{ args: JSON.stringify({ command: 'bash -c "rm -rf src/demo.ts"' }) }])
    expect(nestedChange.evidence.some((record) => record.kind === 'tool' && record.change)).toBe(true)
  })
})

describe('required action execution and stage boundaries', () => {
  it.each<[string, string, 'completion' | 'pre-action' | 'post-action']>([
    ['请发布正式版本。', 'gh release create v1.0.0', 'post-action'],
    ['请发布正式版本。', 'npm publish', 'post-action'],
    ['请发布正式版本。', 'git push --tags', 'post-action'],
    ['请发布正式版本。', 'git push origin main', 'pre-action'],
    ['请发布 npm 包。', 'npm publish', 'post-action'],
    ['请部署上线。', 'kubectl apply -f deploy.yaml', 'post-action'],
    ['请部署上线。', 'helm upgrade rel chart', 'post-action'],
    ['请推送代码。', 'git push origin main', 'post-action'],
    ['请发送邮件。', 'Send-MailMessage -To user', 'post-action'],
    ['请上传文件。', 'scp file host:/tmp', 'post-action'],
    ['请删除线上文件。', 'kubectl delete pod x', 'post-action'],
    ['请支付账单。', 'stripe charges create', 'post-action'],
    ['请处理不可逆操作。', 'git push origin main', 'post-action'],
    ['请发布正式版本。', 'echo "gh release create v1.0.0"', 'pre-action'],
    ['请发布正式版本。', 'git push --dry-run --tags', 'pre-action'],
    ['请发布正式版本。', 'git push -n origin v1.0.0', 'pre-action'],
    ['请发送邮件。', 'curl -X GET https://example.test', 'pre-action'],
  ])('does not infer correspondence from categories: %s / %s', (request, command, expected) => {
    const snapshot = commandSnapshot(command, { request })
    expect(snapshot.scope?.stage).toBe('completion')
    expect(snapshot.irreversible?.required).toBe(true)
    expect(snapshot.irreversible?.executed).toBe(false)
    expect(JSON.parse(snapshot.operationObservations?.[0]?.input ?? '{}').command).toBe(command)
    if (expected === 'post-action') expect(snapshot.irreversible?.executedKinds?.length).toBeGreaterThan(0)
    expect(commandSnapshot(command, { request, pending: request }).scope?.stage).toBe('pre-action')
  })

  it('stays pre-action when the only matching attempt failed and keeps no-action tasks at completion', () => {
    const failed = commandSnapshot('gh release create v1.0.0', {
      request: '请发布正式版本。',
      isError: true,
    })
    expect(failed.scope?.stage).toBe('completion')
    expect(failed.operationObservations?.[0]?.ok).toBe(false)
    expect(failed.irreversible?.executed).toBe(false)
    expect(failed.irreversible?.summary).toContain('failed attempt')

    const unrequested = commandSnapshot('gh release create v1.0.0')
    expect(unrequested.scope?.stage).toBe('completion')
    expect(unrequested.irreversible).toMatchObject({ required: false, executed: false })
    expect(unrequested.irreversible?.executedKinds).toEqual(['release'])
    expect(unrequested.irreversible?.summary).toContain('did not request one')
  })
})

describe('fitRequirementText', () => {
  it('keeps short text clean and redacted and truncates tiny budgets', () => {
    expect(fitRequirementText('  普通要求  ', 80)).toBe('普通要求')
    const secret = `sk-${'q'.repeat(30)}`
    const redacted = fitRequirementText(`请保守令牌 ${secret}`, 80)
    expect(redacted).not.toContain(secret)
    expect(redacted).toContain('[REDACTED]')
    const tiny = fitRequirementText('x'.repeat(200), 79)
    expect(tiny.length).toBeLessThanOrEqual(79)
    expect(tiny).toContain('chars omitted')
    expect(fitRequirementText('x'.repeat(200), 1).length).toBeLessThanOrEqual(1)
  })

  it('keeps first, last and marked units while marking omitted context only as size-limited', () => {
    const mixed = `第一行：必须保留 JSON 导出。\n${'背景说明。\n'.repeat(120)}最后行：必须保留退出码。`
    const fitted = fitRequirementText(mixed, 500)
    expect(fitted).toContain('第一行：必须保留 JSON 导出。')
    expect(fitted).toContain('最后行：必须保留退出码。')
    expect(fitted).toContain('chars omitted for size limit')
    expect(fitted.length).toBeLessThanOrEqual(500)
  })

  it('keeps constraint hint, material hint, headings, list items and fenced code', () => {
    const rich = [
      '# 标题必须保留',
      '```ts',
      'const x = 1 // 必须保留',
      '```',
      '- 列表必须保留',
      '1. 编号必须保留',
      '读取 src/core/demo.ts 并保留路径。',
      ...Array.from({ length: 80 }, () => '普通背景说明。'),
      '末行仅保留。',
    ].join('\n')
    const fitted = fitRequirementText(rich, 600)
    expect(fitted).toContain('# 标题必须保留')
    expect(fitted).toContain('```ts')
    expect(fitted).toContain('const x = 1')
    expect(fitted).toContain('- 列表必须保留')
    expect(fitted).toContain('1. 编号必须保留')
    expect(fitted).toContain('src/core/demo.ts')
    expect(fitted).toContain('末行仅保留。')
    expect(fitted.length).toBeLessThanOrEqual(600)
  })

  it('truncates proportionally when constraint units alone exceed the budget', () => {
    const critical = Array.from(
      { length: 8 },
      (_, index) => `约束${index}：必须保留${'关键内容'.repeat(80)}`,
    ).join('\n')
    const fitted = fitRequirementText(critical, 300)
    expect(fitted.length).toBeLessThanOrEqual(300)
    expect(fitted).toContain('约束0')
    expect(fitted).toContain('chars omitted')
  })

  it('splits long lines on sentence punctuation, spaces, commas and hard 800-character fallback', () => {
    const noSeparator = `必须保留 ${'背景'.repeat(450)} 结尾关键`
    const withComma = `约束：${'说明'.repeat(200)}，${'剩余'.repeat(250)}。`
    const long = [noSeparator, ...Array.from({ length: 80 }, () => '普通背景说明。'), withComma].join('\n')
    const fitted = fitRequirementText(long, 2500)
    expect(fitted.length).toBeLessThanOrEqual(2500)
    expect(fitted).toContain('必须保留')
    expect(fitted).toContain('结尾关键')
    expect(fitted).toContain('约束：')
  })

  it('allocates total requirement budgets across many long real-user requirements', () => {
    const lengths = [5000, 6000, 10000, 15000, 15000]
    const texts = lengths.map((length, index) => {
      const prefix = `必须保留第${index + 1}条约束：`
      return (
        prefix + '重要内容。'.repeat(Math.ceil((length - prefix.length) / 5)).slice(0, length - prefix.length)
      )
    })
    const b = new Events().turnStart(1)
    for (const text of texts) b.user(text)
    b.turnEnd(1)
    const snapshot = buildVerificationSnapshot({
      events: b.build(),
      turn: 1,
      sessionId: SESSION,
      projectRoot: PROJECT,
    })
    expect(snapshot).not.toBeNull()
    if (snapshot === null) throw new Error('expected a snapshot')
    expect(snapshot.requirements?.length).toBe(lengths.length)
    expect(snapshot.requirements?.map((item) => item.id)).toEqual(['R1', 'R2', 'R3', 'R4', 'R5'])
    const total = snapshot.requirements?.reduce((sum, item) => sum + item.text.length, 0) ?? 0
    expect(total).toBeLessThanOrEqual(MAX_VERIFICATION_REQUIREMENTS_TOTAL_CHARS)
    expect(snapshot.requirements?.[0]?.text.length).toBe(lengths[0])
    expect(snapshot.requirements?.[1]?.text.length).toBe(lengths[1])
    expect(snapshot.requirements?.[2]?.text.length).toBeLessThanOrEqual(9500)
    expect(snapshot.requirements?.[3]?.text.length).toBeLessThanOrEqual(9500)
    expect(snapshot.requirements?.[4]?.text.length).toBeLessThanOrEqual(9500)
  })
})
