import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { makeSandbox, personalFixture } from './team-test-utils.test.mjs'

test('sandbox copies the aligned 2026-12 fixture and attaches the full annotation stream', async () => {
  const sandbox = await makeSandbox()
  try {
    const snapshot = await sandbox.app.snapshot('memberA')
    assert.equal(snapshot.mode, 'sandbox')
    assert.equal(snapshot.connection, 'sandbox')
    assert.equal(snapshot.members.length, 3)
    assert.deepEqual(snapshot.members.map(member => member.displayName), ['陈明', '林语', '周远'])
    assert.equal(snapshot.clusters.length, 4)
    assert.equal(snapshot.sharedPapers.length, 6)
    assert.equal(snapshot.sharedPapers.filter(paper => paper.claimedByMemberId).length, 2)
    assert.ok(snapshot.annotations.length >= 8)
    assert.ok(snapshot.sharedPapers.find(paper => paper.id === 'tp-1').annotations.length >= 2)
    assert.ok(snapshot.clusters.every(cluster => ['#818CF8', '#5EEAD4', '#C4B5FD', '#7DD3FC'].includes(cluster.accentColor)))
    assert.ok(snapshot.annotations.every(annotation => annotation.createdAt.startsWith('2026-12')))
    assert.match(snapshot.syncMessage, /非真实组会记录/)
    const next = await sandbox.app.snapshot()
    assert.ok(Date.parse(next.lastSyncAt) >= Date.parse(snapshot.lastSyncAt))
  } finally { await sandbox.cleanup() }
})

test('annotations persist independently of the immutable sample and are validated', async () => {
  const sandbox = await makeSandbox()
  const persistedPath = resolve(sandbox.dataRoot, 'sandbox', 'team-state.json')
  assert.ok(persistedPath.endsWith('team-state.json'))
  try {
    const originalSample = await readFile(new URL('../samples/sandbox/team.json', import.meta.url), 'utf8')
    await sandbox.app.snapshot()
    const created = await sandbox.app.annotate('memberC', 'tp-6', '新的离线检查批注：请核对增强采样的收敛性。')
    assert.equal(created.memberId, 'memberC')
    assert.equal(created.memberName, '周远')
    assert.ok(Date.parse(created.createdAt))
    await assert.rejects(sandbox.app.annotate('memberC', 'tp-6', 'x'.repeat(4001)), /长度/)
    await assert.rejects(sandbox.app.annotate('../memberC', 'tp-6', '不安全成员'), /成员 ID/)
    const second = sandbox.makeAnother()
    const restored = await second.snapshot()
    assert.ok(restored.annotations.some(annotation => annotation.id === created.id))
    assert.ok(restored.sharedPapers.find(paper => paper.id === 'tp-6').annotations.some(annotation => annotation.id === created.id))
    assert.equal(await readFile(new URL('../samples/sandbox/team.json', import.meta.url), 'utf8'), originalSample)
  } finally { await sandbox.cleanup() }
})

test('two application instances produce exactly one claim winner and only that member can cancel', async () => {
  const sandbox = await makeSandbox()
  try {
    await sandbox.app.snapshot()
    const other = sandbox.makeAnother()
    await other.snapshot()
    const [left, right] = await Promise.all([
      sandbox.app.claim('memberA', 'tp-2', true),
      other.claim('memberB', 'tp-2', true),
    ])
    assert.equal([left.ok, right.ok].filter(Boolean).length, 1)
    assert.equal([left.ok, right.ok].filter(value => !value).length, 1)
    const winner = left.ok ? 'memberA' : 'memberB'
    const loser = winner === 'memberA' ? 'memberB' : 'memberA'
    const busy = left.ok ? right : left
    assert.match(busy.message, /busy/)
    assert.equal(busy.claimedByMemberId, winner)
    const persisted = await sandbox.app.snapshot()
    assert.equal(persisted.sharedPapers.find(paper => paper.id === 'tp-2').claimedByMemberId, winner)
    const refused = await sandbox.app.claim(loser, 'tp-2', false)
    assert.equal(refused.ok, false)
    assert.match(refused.message, /busy/)
    assert.equal((await sandbox.app.claim(winner, 'tp-2', false)).ok, true)
    assert.equal((await sandbox.app.snapshot()).sharedPapers.find(paper => paper.id === 'tp-2').claimedByMemberId, null)
    const notOwner = await sandbox.app.claim('memberA', 'tp-1', false)
    assert.equal(notOwner.ok, false)
    assert.equal(notOwner.claimedByMemberId, 'memberB')
  } finally { await sandbox.cleanup() }
})

test('missing DOI uses a normalized-title SHA-256 UID and persists no personal raw fields', async () => {
  const sandbox = await makeSandbox()
  try {
    const snapshot = await sandbox.app.snapshot()
    const personal = personalFixture({
      doi: '',
      title: 'A Novel Method: Spatial RNA—Protein Mapping in Tissues',
      originalUrl: 'https://example.org/fixture-no-doi?private_token=QUERY_MUST_NOT_PERSIST',
    })
    const paper = await sandbox.app.share(personal, snapshot.members[0], '无 DOI 的标题去重测试', 'rna-proximity')
    assert.match(paper.paperUid, /^title:sha256:[0-9a-f]{64}$/)
    const duplicate = await sandbox.app.share(personalFixture({
      doi: '',
      title: '  a novel method spatial rna protein mapping in tissues  ',
      originalUrl: 'https://example.org/fixture-no-doi',
    }), snapshot.members[1], '重复标题不应覆盖', 'crispr-nucleic')
    assert.equal(duplicate.id, paper.id)
    assert.equal((await sandbox.app.snapshot()).sharedPapers.length, 7)
    const persisted = await readFile(resolve(sandbox.dataRoot, 'sandbox', 'team-state.json'), 'utf8')
    for (const forbidden of ['RAW_MAIL_EXPORT_FORBIDDEN', 'SOURCE_TOKEN_FORBIDDEN', 'SESSION_ID_EXPORT_FORBIDDEN', 'QUERY_MUST_NOT_PERSIST']) {
      assert.ok(!persisted.includes(forbidden), `team state must not contain ${forbidden}`)
    }
  } finally { await sandbox.cleanup() }
})

test('share persists once for DOI-equivalent inputs and adds one share-note annotation', async () => {
  const sandbox = await makeSandbox()
  try {
    const initial = await sandbox.app.snapshot()
    const members = new Map(initial.members.map(member => [member.id, member]))
    const first = await sandbox.app.share(personalFixture(), members.get('memberA'), '团队分享备注', 'rna-proximity')
    const duplicate = await sandbox.makeAnother().share(
      personalFixture({ id: 'another-personal-row', doi: 'DOI: 10.9999/test.123', rawMail: 'ANOTHER_RAW_MUST_NOT_UPLOAD' }),
      members.get('memberB'),
      '不应重复生成的批注',
      'crispr-nucleic',
    )
    assert.equal(duplicate.id, first.id)
    assert.equal(duplicate.paperUid, 'doi:10.9999/test.123')
    assert.equal(duplicate.sharedByMemberId, 'memberA', 'dedupe must not overwrite original sharer')
    assert.equal(duplicate.claimedByMemberId, null)
    assert.ok(!duplicate.originalUrl.includes('access_token'))
    const after = await sandbox.app.snapshot()
    assert.equal(after.sharedPapers.length, 7)
    assert.equal(after.sharedPapers.filter(paper => paper.paperUid === 'doi:10.9999/test.123').length, 1)
    assert.equal(after.annotations.filter(annotation => annotation.paperId === first.id && annotation.content === '团队分享备注').length, 1)
    const restarted = await sandbox.makeAnother().snapshot()
    assert.ok(restarted.sharedPapers.some(paper => paper.id === first.id))
  } finally { await sandbox.cleanup() }
})
