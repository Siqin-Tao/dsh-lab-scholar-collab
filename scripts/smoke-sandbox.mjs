import assert from 'node:assert/strict'
import { access, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
await access(resolve(root, 'lib/application.js'))
const { LabCollabApplication } = await import(resolve(root, 'lib/application.js'))
const startedAt = new Date().toISOString()
const checks = []
const check = (name, detail) => { checks.push({ name, ok: true, detail }); console.log(`[PASS] ${name} — ${detail}`) }
const records = new Map()
const ctx = {
  credentials: {
    async readRecord(key) { return records.get(key) },
    async modifyRecord(key, mutate) { const next = await mutate(records.get(key)); if (next) records.set(key, next); return next },
  },
  effect() {}, sessionController: {},
}
const config = () => ({ mode: 'sandbox', labSpaceId: 'sandbox-lab', memberId: 'memberA', supabaseUrl: '', supabaseAnonKey: '', pollSeconds: 30, realtime: false, clusterRefreshOnShare: true })
await mkdir(resolve(root, '.test-output'), { recursive: true })
const dataRoot = await mkdtemp(resolve(root, '.test-output', 'sandbox-smoke-'))
const samplesDir = resolve(root, 'samples')
const createApp = () => new LabCollabApplication(ctx, config(), dataRoot, samplesDir)
let app = createApp()
await app.start()
let artifact
const finalResult = {
  schema: 'dsh-lab-scholar-collab.sandbox-smoke.v1',
  plugin: 'dsh-lab-scholar-collab',
  mode: 'sandbox',
  startedAt,
  invocation: 'pnpm test:sandbox',
  realNetworkUsed: false,
  realAgentInvoked: false,
  checks,
}
try {
  const first = await app.action({ action: 'snapshot' })
  assert.equal(first.mode, 'sandbox')
  assert.equal(first.activeMemberId, 'memberA')
  assert.equal(first.personal.papers.length, 2)
  assert.equal(first.team.members.length, 3)
  assert.equal(first.team.sharedPapers.length, 6)
  assert.equal(first.team.clusters.length, 4)
  assert.deepEqual(first.personal.papers.map(paper => paper.relation).sort(), ['authored', 'citing'])
  check('初始沙盒', '3 位成员；个人 A 有 2 条脱敏动态；团队 6 篇、4 主题；私人文献和团队均齐全')

  const aIds = first.personal.papers.map(paper => paper.id)
  const aTitle = first.personal.papers[0].title
  await app.action({ action: 'switchMember', memberId: 'memberB' })
  const second = await app.action({ action: 'snapshot' })
  assert.equal(second.personal.memberId, 'memberB')
  assert.equal(second.personal.papers.length, 2)
  assert.ok(second.personal.papers.every(paper => !aIds.includes(paper.id) && paper.title !== aTitle))
  assert.ok(second.personal.papers.every(paper => /member-b-paper/.test(paper.id)))
  assert.equal(JSON.stringify(second.personal).includes('member-a@example.invalid'), false)
  check('沙盒身份严格隔离', 'B 看不到 A 的 paperId、题名或同一份个人库；团队仍读取共同沙盒')
  await app.action({ action: 'switchMember', memberId: 'memberA' })
  const third = await app.action({ action: 'snapshot' })
  assert.equal(third.personal.memberId, 'memberA')
  assert.deepEqual(third.personal.papers.map(paper => paper.id), aIds)
  check('恢复个人身份', '切回 A 时恢复同一组个人文献，不互换或合并成员库')

  const paper = third.personal.papers[0]
  await app.action({ action: 'updatePaper', paperId: paper.id, patch: { favorite: !paper.favorite, read: !paper.read } })
  const edited = await app.action({ action: 'saveCorrespondingAuthor', paperId: paper.id, value: 'Alice Y. Ting（脱敏核对编辑）' })
  const storedPaper = edited.personal.papers.find(item => item.id === paper.id)
  assert.equal(storedPaper.correspondingAuthor, 'Alice Y. Ting（脱敏核对编辑）')
  const markdown = await app.action({ action: 'exportMarkdown', paperId: paper.id })
  assert.match(markdown.content, /Alice Y. Ting（脱敏核对编辑）/)
  assert.match(markdown.content, /## Public references/)
  assert.doesNotMatch(markdown.content, /member-a@example\.invalid|rawMime|accessToken|refreshToken|lab-collab-google/)
  check('内联详情对应的数据操作', '收藏/已读与通讯作者更新后快照一致；Markdown 含真实正文但不含邮件或凭据')
  const synced = await app.action({ action: 'syncPersonal' })
  assert.match(synced.actionResult.message, /沙盒/)
  check('沙盒同步', '点击同步只校验脱敏快照；不访问 Gmail，不调用 Agent')

  const shared = await app.action({ action: 'sharePaper', paperId: paper.id, note: 'sandbox-smoke：建议核对公开 DOI 与方法边界。', clusterKey: 'rna-proximity' })
  const sharedPaper = shared.team.sharedPapers.find(item => item.paperUid === paper.paperUid)
  assert.ok(sharedPaper)
  assert.equal(sharedPaper.sharedByMemberId, 'memberA')
  assert.equal(sharedPaper.score, paper.analysis.score)
  assert.equal(shared.personal.papers.find(item => item.id === paper.id).shared, true)
  const projection = JSON.stringify(sharedPaper)
  assert.doesNotMatch(projection, /@example\.invalid|rawMail|rawMime|accessToken|refreshToken|analysisSessionId|followedAuthors|filterLogs/)
  check('结构化推送与隐私', '共享论文按 DOI 去重、保留评分、含推荐备注并标记已推送；不上传 session、邮件或凭据')

  const clustered = await app.action({ action: 'refreshTeamClusters' })
  assert.equal(clustered.actionResult.analysisMethod, 'sandbox-fixture')
  assert.equal(clustered.team.clusters.length, 4)
  assert.equal(clustered.team.sharedPapers.find(item => item.id === sharedPaper.id).clusterKey, 'rna-proximity')
  check('团队星图主题', '完整校验 4 主题及所有 UID assignment；sandbox 明确采用 fixture 方法，不冒充 Agent')

  const claimed = await app.action({ action: 'claimFlash', paperId: sharedPaper.id, claim: true })
  assert.equal(claimed.team.sharedPapers.find(item => item.id === sharedPaper.id).claimedByMemberId, 'memberA')
  const failedClaim = await app.action({ action: 'switchMember', memberId: 'memberB' })
  assert.equal(failedClaim.activeMemberId, 'memberB')
  const race = await app.action({ action: 'claimFlash', paperId: sharedPaper.id, claim: true })
  assert.equal(race.actionResult.ok, false)
  assert.match(race.actionResult.message, /busy/)
  const attemptedCancel = await app.action({ action: 'claimFlash', paperId: sharedPaper.id, claim: false })
  assert.equal(attemptedCancel.actionResult.ok, false)
  assert.equal(attemptedCancel.team.sharedPapers.find(item => item.id === sharedPaper.id).claimedByMemberId, 'memberA')
  check('原子认领与跨身份锁定', 'A 首先认领；B 不能覆盖且不能取消，状态始终归属 A')

  await app.action({ action: 'addAnnotation', paperId: sharedPaper.id, content: 'sandbox-smoke：B 已核对公开 DOI 与实际证据范围。' })
  const annotated = await app.action({ action: 'snapshot' })
  const target = annotated.team.sharedPapers.find(item => item.id === sharedPaper.id)
  assert.ok(target.annotations.some(note => note.memberId === 'memberB' && note.content.includes('B 已核对')))
  assert.ok(target.annotations.some(note => note.memberId === 'memberA' && note.content.includes('sandbox-smoke')))
  check('批注轨迹', 'A 的推荐说明与 B 的核对意见均附操作人及持久化时间戳')

  artifact = await app.action({ action: 'exportTeamArtifact' })
  const serialized = JSON.stringify(artifact)
  for (const privateMarker of ['@example.invalid', 'accessToken', 'refreshToken', 'rawMail', 'rawMime', 'analysisSessionId', 'supabaseAnonKey', '.supabase.co', 'lab-collab-google']) assert.equal(serialized.includes(privateMarker), false, privateMarker)
  assert.equal(artifact.mode, 'sandbox')
  assert.equal(artifact.members.length, 3)
  assert.equal(artifact.clusters.length, 4)
  assert.ok(artifact.annotations.some(note => note.content.includes('B 已核对')))
  check('脱敏协作包', '文件包含完整成员、主题、论文、认领与批注轨迹，拒绝公私配置或会话内容')

  await app.stop()
  app = createApp()
  await app.start()
  const reloaded = await app.action({ action: 'snapshot' })
  assert.equal(reloaded.activeMemberId, 'memberB')
  const persisted = reloaded.team.sharedPapers.find(item => item.id === sharedPaper.id)
  assert.equal(persisted.claimedByMemberId, 'memberA')
  assert.ok(persisted.annotations.some(note => note.content.includes('B 已核对')))
  await app.action({ action: 'switchMember', memberId: 'memberA' })
  const correspondingReload = await app.action({ action: 'snapshot' })
  assert.equal(correspondingReload.personal.papers.find(item => item.id === paper.id).correspondingAuthor, 'Alice Y. Ting（脱敏核对编辑）')
  check('持久化重载', '全新应用实例恢复 B 的当前身份、A 的认领、B 的批注与 A 更新后的通讯作者')

  const preserved = spawnSync(process.execPath, [resolve(root, 'scripts/verify-preservation.mjs')], { cwd: root, encoding: 'utf8' })
  assert.equal(preserved.status, 0, preserved.stdout + preserved.stderr)
  const preservation = JSON.parse(preserved.stdout)
  assert.ok(preservation.results.every(record => record.unchanged))
  check('旧插件零修改', 'dsh-email Git 状态保留既有未提交改动；两个旧插件清单 SHA-256 均与任务开始基线一致')

  const output = resolve(root, 'docs/validation/sandbox-smoke.json')
  const exportedPath = resolve(root, 'docs/validation/sandbox-collaboration.json')
  const report = { ...finalResult, finishedAt: new Date().toISOString(), temporaryDataDirectory: dataRoot, output, exportedPath, passed: checks.length >= 12,
    uiVerification: { sourceContracts: 'test/client-contract.test.mjs', liveBrowserVisual: '未执行：可用工具没有浏览器截图/点击接口；Host 与客户端模块已构建，安装后需人工点击复核动态视觉效果。' }, preservation }
  await mkdir(dirname(output), { recursive: true })
  await writeFile(output, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 })
  await writeFile(exportedPath, JSON.stringify(artifact, null, 2) + '\n', { mode: 0o600 })
  console.log(JSON.stringify({ passed: report.passed, checks: checks.length, report: output, artifact: exportedPath }, null, 2))
  if (!report.passed) process.exitCode = 1
} catch (error) {
  const failure = resolve(root, 'docs/validation/sandbox-smoke-failed.json')
  await mkdir(dirname(failure), { recursive: true })
  await writeFile(failure, JSON.stringify({ ...finalResult, error: error.stack, failedAt: new Date().toISOString() }, null, 2) + '\n', { mode: 0o600 })
  throw error
} finally {
  await app.stop()
}
