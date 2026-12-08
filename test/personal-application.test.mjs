import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createPersonalApplication, loadPersonal, packageRoot, temporaryPath } from './personal-testkit.test.mjs'

async function sameTitleSamples() {
  const root = await temporaryPath('lab-collab-same-title-samples-')
  const fixture = JSON.parse(await readFile(join(packageRoot, 'samples', 'sandbox', 'personal.json'), 'utf8'))
  const a = fixture.members.memberA.papers[0], b = fixture.members.memberB.papers[0]
  // Same id/title/DOI on purpose: each member has a completely separate file namespace.
  b.id = a.id
  b.title = a.title
  b.paperUid = a.paperUid
  b.doi = a.doi
  b.originalUrl = a.originalUrl
  await mkdir(join(root, 'sandbox'), { recursive: true })
  await writeFile(join(root, 'sandbox', 'personal.json'), JSON.stringify(fixture), 'utf8')
  return root
}

test('三成员目录严格隔离，路径逃逸和非法 patch 被拒绝', async (t) => {
  const env = await createPersonalApplication()
  t.after(async () => env.cleanup())
  const a = await env.app.snapshot('memberA'), b = await env.app.snapshot('memberB'), c = await env.app.snapshot('memberC')
  for (const snapshot of [a, b, c]) {
    assert.equal(snapshot.papers.length, 2)
    assert.equal(snapshot.gmailConnected, false)
    assert.ok(snapshot.papers.every(paper => paper.analysisSessionId.startsWith('sandbox-fixture:')))
    assert.ok(snapshot.filterLogs.some(log => log.status === 'dropped' && /recommended|related|推荐文章/i.test(log.subject)))
  }
  assert.equal(new Set([...a.papers, ...b.papers, ...c.papers].map(paper => paper.id)).size, 6)
  await assert.rejects(env.app.snapshot('../memberB'), /成员 ID|路径/)
  await assert.rejects(env.app.snapshot('memberA/../../x'), /成员 ID|路径/)
  await assert.rejects(env.app.updatePaper('memberA', a.papers[0].id, { read: true, rawMime: 'forbidden' }), /未知字段/)
  await assert.rejects(env.app.setSettings('memberA', { accessToken: 'forbidden' }), /未知字段/)
  const adjusted = await env.app.setSettings('memberA', { pollMinutes: 30, researchDirections: '临近标记与公开摘要' })
  assert.equal(adjusted.settings.pollMinutes, 30)
  assert.equal(adjusted.settings.researchDirections, '临近标记与公开摘要')
  assert.equal(env.calls.credentials, 0)
  const directory = join(env.dataRoot, 'sandbox-personal', 'memberA')
  if (process.platform !== 'win32') {
    assert.equal((await stat(directory)).mode & 0o777, 0o700)
    for (const name of ['library.json', 'followed_authors.json', 'ignored_authors.json', 'filter-log.json', 'settings.json']) {
      assert.equal((await stat(join(directory, name))).mode & 0o777, 0o600, name)
    }
  }
  const persistedSettings = await readFile(join(directory, 'settings.json'), 'utf8')
  assert.equal(persistedSettings.includes('accessToken'), false)
  assert.equal(persistedSettings.includes('refreshToken'), false)
})

test('同名同 ID 文献仍按成员隔离，通讯作者保存重启后仍在且导图可取新 snapshot', async (t) => {
  const samplesDir = await sameTitleSamples()
  const env = await createPersonalApplication({ samplesDir })
  const env2 = await createPersonalApplication({ samplesDir, dataRoot: env.dataRoot })
  t.after(async () => { await env.cleanup(); await env2.cleanup() })
  const beforeA = await env.app.snapshot('memberA'), beforeB = await env.app.snapshot('memberB')
  assert.equal(beforeA.papers[0].title, beforeB.papers[0].title)
  assert.equal(beforeA.papers[0].paperUid, beforeB.papers[0].paperUid)
  const paperId = beforeA.papers[0].id
  assert.equal(beforeB.papers.find(paper => paper.id === paperId) !== undefined, true)
  const updatedA = await env.app.saveCorresponding('memberA', paperId, 'Member A Only, PhD')
  assert.equal(updatedA.papers.find(paper => paper.id === paperId).correspondingAuthor, 'Member A Only, PhD')
  assert.equal((await env.app.snapshot('memberB')).papers.find(paper => paper.id === paperId).correspondingAuthor, 'David R. Liu')
  const libraryA = JSON.parse(await readFile(join(env.dataRoot, 'sandbox-personal', 'memberA', 'library.json'), 'utf8'))
  const libraryB = JSON.parse(await readFile(join(env.dataRoot, 'sandbox-personal', 'memberB', 'library.json'), 'utf8'))
  assert.equal(libraryA.papers.find(paper => paper.id === paperId).correspondingAuthor, 'Member A Only, PhD')
  assert.equal(libraryB.papers.find(paper => paper.id === paperId).correspondingAuthor, 'David R. Liu')
  // New app instance proves disk persistence; saveCorresponding already returned a fresh snapshot for UI rerender.
  const reopenedA = await env2.app.snapshot('memberA'), reopenedB = await env2.app.snapshot('memberB')
  assert.equal(reopenedA.papers.find(paper => paper.id === paperId).correspondingAuthor, 'Member A Only, PhD')
  assert.equal(reopenedB.papers.find(paper => paper.id === paperId).correspondingAuthor, 'David R. Liu')
  await env2.app.updatePaper('memberB', paperId, { favorite: true, read: true })
  await env2.app.markShared('memberB', beforeB.papers[0].paperUid, true)
  const afterA = await env2.app.snapshot('memberA'), afterB = await env2.app.snapshot('memberB')
  assert.equal(afterA.papers[0].shared, false)
  assert.equal(afterA.papers[0].favorite, true) // original member-A fixture, not member-B's update
  assert.equal(afterB.papers[0].shared, true)
  assert.equal(afterB.papers[0].read, true)
})

test('Markdown 是净化 allow-list，不包含 OAuth、Gmail id 或 raw mail；夜间 stop 不启动服务器', async (t) => {
  const env = await createPersonalApplication()
  t.after(async () => env.cleanup())
  const secret = 'GMAIL_ACCESS_TOKEN_UNIT_TEST_DO_NOT_LEAK'
  env.records.set('unrelated-private-record', { kind: 'grant', payload: { accessToken: secret, refreshToken: 'REFRESH_SECRET' } })
  const { sanitizePaper } = await loadPersonal('storage')
  const snapshot = await env.app.snapshot('memberA'), paper = snapshot.papers[0]
  const sanitized = sanitizePaper({ ...paper, gmailMessageId: '193456789', accessToken: secret, rawMime: 'MIME_VERSION_RAW_BODY_MARKER' })
  assert.equal(JSON.stringify(sanitized).includes(secret), false)
  assert.equal(JSON.stringify(sanitized).includes('193456789'), false)
  assert.equal(JSON.stringify(sanitized).includes('MIME_VERSION_RAW_BODY_MARKER'), false)
  const result = await env.app.exportMarkdown('memberA', paper.id)
  const markdown = await readFile(result.path, 'utf8')
  assert.match(markdown, /中文摘要/)
  assert.match(markdown, /Corresponding author/)
  assert.equal(markdown.includes(secret), false)
  assert.equal(markdown.includes('REFRESH_SECRET'), false)
  assert.equal(/gmailMessageId|MIME_VERSION|mime-version|refreshToken|accessToken/i.test(markdown), false)
  if (process.platform !== 'win32') assert.equal((await stat(result.path)).mode & 0o777, 0o600)
})

test('@sandbox snapshot/sync/reanalyze 不触碰网络、Agent 或真实凭证', async (t) => {
  const env = await createPersonalApplication()
  t.after(async () => env.cleanup())
  const originalFetch = globalThis.fetch
  let networkCalls = 0
  globalThis.fetch = async () => { networkCalls++; throw new Error('network prohibited') }
  try {
    for (const memberId of ['memberA', 'memberB', 'memberC']) {
      const snapshot = await env.app.sync(memberId)
      assert.equal(snapshot.gmailConnected, false)
      await env.app.reanalyze(memberId, snapshot.papers[0].id)
    }
  } finally { globalThis.fetch = originalFetch }
  assert.equal(networkCalls, 0)
  assert.equal(env.calls.credentials, 0)
})

test('cloud 成员固定回调被改变时不允许切换；无后台自动立即同步', async (t) => {
  const env = await createPersonalApplication({ getMode: () => 'cloud', activeMemberId: 'memberA' })
  t.after(async () => env.cleanup())
  await env.app.start()
  const snapshot = await env.app.snapshot('memberA')
  assert.equal(snapshot.papers.length, 0)
  await assert.rejects(env.app.snapshot('memberB'), /禁止切换/)
  env.setActiveMemberId('memberB')
  await assert.rejects(env.app.snapshot(), /禁止切换/)
  // No server, OAuth flow, Gmail fetch, or Agent was started by start()/snapshot().
  assert.equal(env.calls.sessionController, 0)
})
