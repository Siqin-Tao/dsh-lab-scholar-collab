import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPersonalApplication, loadPersonal } from './personal-testkit.test.mjs'

const { sanitizePublicEvidence, cleanPaperTitle, parsePaperAnalysisJson, assertEvidenceClaims } = await loadPersonal('analysis')
const { parsePersonalClusterResponse, fixturePersonalClusters } = await loadPersonal('clusters')

const analysis = () => ({
  oneSentence: '这是一项基于公开摘要的保守分析。', background: '仅核对公开元数据。', scientificQuestion: '如何保守归类？',
  findings: ['仍可给出有边界的结论。'], methodsAndEvidence: ['只基于摘要方法概括。'],
  experimentIdeas: ['先独立复现公开方法。'], keywords: ['RNA'], limitations: ['未获取论文全文，仅使用现有摘要。'], score: 62,
})

test('证据清洗与文献追踪兼容的 JSON/否定声明不会掩盖完整分析', () => {
  const source = '[PDF] A public methods paper about spatial transcriptomics\nAbstract body\n保存\n速读重点\nGoogle 学术搜索发送此邮件，是因为您关注了作者。\n列出快讯\n取消快讯'
  const sanitized = sanitizePublicEvidence(source)
  assert.match(sanitized, /Abstract body/)
  assert.doesNotMatch(sanitized, /速读重点|Google 学术搜索|取消快讯/)
  assert.equal(cleanPaperTitle('[PDF] A methods paper'), 'A methods paper')
  const before = analysis()
  const output = parsePaperAnalysisJson('```json\n' + JSON.stringify(before) + '\n```')
  assert.equal(output.keywords[0], 'RNA')
  assert.doesNotThrow(() => assertEvidenceClaims({ ...before, limitations: ['只有摘要；没有获取全文，详细实验步骤未核对。'] }, 'abstract'))
  assert.throws(() => assertEvidenceClaims({ ...before, limitations: ['我已阅读全文，实验步骤完全准确。'] }, 'abstract'))
  assert.throws(() => assertEvidenceClaims({ ...before, limitations: ['read the full text and confirmed every detail.'] }, 'metadata'))
})

test('完整 ID 归属、异常 UID 与空主题均不能污染个人聚类', () => {
  const papers = [{ id: 'personal:memberA:a', title: 'A' }, { id: 'personal:memberA:b', title: 'B' }]
  const valid = { clusters: [{ key: 'rna-methods', title: 'RNA 方法', subtitle: '统一证据边界', accentColor: '#818CF8', paperIds: ['personal:memberA:a', 'personal:memberA:b'] }] }
  const result = parsePersonalClusterResponse(JSON.stringify(valid), papers)
  assert.equal(result.clusters[0].paperIds.length, 2)
  assert.throws(() => parsePersonalClusterResponse(JSON.stringify({ clusters: [{ ...valid.clusters[0], paperIds: ['personal:memberB:a'] }] }), papers), /不属于当前成员/)
  assert.throws(() => parsePersonalClusterResponse(JSON.stringify({ clusters: [{ ...valid.clusters[0], paperIds: [] }] }), papers), /空主题/)
  const fixture = fixturePersonalClusters([])
  assert.deepEqual(fixture.clusters, [])
  assert.equal(fixture.analysisMethod, 'sandbox-fixture')
})

test('固定分组超过四组也不漏文献，分析或编辑后旧聚类会过期', async () => {
  const papers = Array.from({ length: 6 }, (_, index) => ({
    id: 'personal:memberA:' + index, title: `Research ${index}`,
    analysis: { keywords: [(index === 5 ? '临近标记'.repeat(30) : '主题-' + index)] },
  }))
  const result = fixturePersonalClusters(papers)
  const assigned = result.clusters.flatMap(cluster => cluster.paperIds)
  assert.equal(result.clusters.length <= 4, true)
  assert.deepEqual([...assigned].sort(), papers.map(paper => paper.id).sort())
  assert.equal(new Set(assigned).size, papers.length)
  assert.ok(result.clusters.every(cluster => /^[a-z0-9-]{1,64}$/.test(cluster.key)))

  const env = await createPersonalApplication()
  try {
    await env.app.refreshClusters('memberA')
    const first = (await env.app.snapshot('memberA')).papers[0]
    await env.app.updatePaper('memberA', first.id, { favorite: true })
    const updated = await env.app.snapshot('memberA')
    assert.ok(updated.personalClusters.length > 0)
    assert.ok(updated.personalClusters.every(cluster => cluster.stale))
  } finally { await env.cleanup() }
})

test('软删除恢复保留备注，永久删除与清空使用墓碑并防止复活', async () => {
  const env = await createPersonalApplication()
  const first = (await env.app.snapshot('memberA')).papers[0]
  const second = (await env.app.snapshot('memberA')).papers[1]
  try {
    await env.app.savePaperNote('memberA', first.id, '  核对 Figure 2 <并不上传>。 ')
    assert.equal((await env.app.dismissPaper('memberA', first.id)).trashCount, 1)
    let snapshot = await env.app.snapshot('memberA')
    assert.equal(snapshot.papers.some(paper => paper.id === first.id), false)
    assert.equal(snapshot.personalClusters.length, 0)
    await env.app.refreshClusters('memberA')
    snapshot = await env.app.snapshot('memberA')
    assert.ok(snapshot.personalClusters.every(cluster => !cluster.paperIds.includes(first.id)))
    assert.equal((await env.app.restorePaper('memberA', first.id)).trashCount, 0)
    assert.equal((await env.app.snapshot('memberA')).papers.find(paper => paper.id === first.id).note, '核对 Figure 2 <并不上传>。')
    const markdown = await env.app.exportMarkdown('memberA', first.id)
    const body = await import('node:fs/promises').then(({ readFile }) => readFile(markdown.path, 'utf8'))
    assert.match(body, /## 个人备注/)
    assert.match(body, /&lt;并不上传&gt;/)

    await env.app.dismissPaper('memberA', first.id)
    await assert.rejects(env.app.deletePaperPermanently('memberA', second.id), /先移入回收站/)
    await env.app.deletePaperPermanently('memberA', first.id)
    assert.equal(await env.app.storage.hasTombstone('memberA', first), true)
    const reopened = await createPersonalApplication({ dataRoot: env.dataRoot })
    try {
      const restored = await reopened.app.snapshot('memberA')
      assert.equal(restored.trashCount, 0)
      assert.equal(restored.papers.length, 1)
      assert.equal(restored.papers[0].id, second.id)
      assert.ok((restored.personalClusters || []).every(cluster => !cluster.paperIds.includes(first.id)))
    } finally { await reopened.cleanup() }
    await env.app.dismissPaper('memberA', second.id)
    await env.app.emptyTrash('memberA')
    assert.equal((await env.app.snapshot('memberA')).papers.length, 0)
    assert.equal((await env.app.snapshot('memberA')).trashCount, 0)
    assert.equal(await env.app.storage.hasTombstone('memberA', second), true)
  } finally { await env.cleanup() }
})

test('云端个人聚类经独立 Agent 校验后持久化，异常响应不会覆盖原结果', async () => {
  const seed = await createPersonalApplication()
  const fixture = await seed.app.snapshot('memberA')
  await seed.cleanup()
  const papers = fixture.papers.map((paper, index) => ({
    ...paper,
    id: 'personal:memberA:cloud-test-' + index,
    title: paper.title + ' (cloud test ' + index + ')',
    analysisSessionId: '',
    analysisStatus: 'done',
    sources: (paper.sources || []).map(source => ({ ...source, provider: 'google-scholar-email' })),
  }))
  const valid = {
    clusters: [{ key: 'rna-proximity', title: 'RNA 临近标记', subtitle: '按公开摘要的相近方法归类', accentColor: '#818CF8', paperIds: papers.map(paper => paper.id) }],
  }
  const options = { getMode: () => 'cloud', dataRoot: seed.dataRoot, clusterRunner: { async run(input) { return { sessionId: 'offline-personal-cluster-test', text: JSON.stringify(valid) } } } }
  const env = await createPersonalApplication(options)
  try {
    const state = await env.app.storage.state('memberA')
    state.papers = papers
    state.followedAuthors = []
    state.ignoredAuthors = []
    await env.app.storage.writeState('memberA', state)
    const snapshot = await env.app.refreshClusters('memberA')
    assert.equal(snapshot.personalClusters.length, 1)
    assert.equal(snapshot.personalClusters[0].analysisMethod, 'DSH Agent')
    assert.deepEqual(snapshot.personalClusters[0].paperIds.sort(), papers.map(paper => paper.id).sort())
    assert.equal(env.calls.sessionController, 0)
    const reopened = await createPersonalApplication({ dataRoot: env.dataRoot, getMode: () => 'cloud' })
    try {
      const restored = await reopened.app.snapshot('memberA')
      assert.equal(restored.personalClusters.length, 1)
      assert.equal(restored.personalClusters[0].title, 'RNA 临近标记')
    } finally { await reopened.cleanup() }
  } finally { await env.cleanup() }
})
