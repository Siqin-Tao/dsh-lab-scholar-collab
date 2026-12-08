import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { SAMPLES_DIR, hostConfig, loadTeam, makeSandbox, personalFixture } from './team-test-utils.test.mjs'

const labSpaceId = 'rce-lab-2026'
const anonKey = 'offline-unit-test-anon-key-only'
const supabaseUrl = 'https://offline-unit-test.supabase.co'
const now = '2026-12-03T10:00:00.000Z'
const memberId = 'memberA'
const paperId = '11111111-1111-4111-8111-111111111111'

function memberFixture() {
  return {
    id: memberId, labSpaceId, displayName: '离线成员', avatarChar: '离', avatarColor: '#2563EB',
    researchFocus: 'RNA 成像', createdAt: now, updatedAt: now,
  }
}

function paperFixture(overrides = {}) {
  return {
    id: paperId, labSpaceId, paperUid: 'doi:10.1000/offline.test', title: 'Offline REST contract paper',
    authors: 'Example Author', correspondingAuthor: 'Example Author', journal: 'Offline Journal', publishedAt: '2026',
    paperType: 'Research', score: 88, originalUrl: 'https://doi.org/10.1000/offline.test', doi: '10.1000/offline.test',
    aiSummary: '摘要', coreBackground: '背景', coreMethod: '方法', coreFindings: '发现', keywords: ['RNA'],
    sharedByMemberId: memberId, sharedByName: '离线成员', shareNote: '分享说明', clusterKey: 'unassigned',
    claimedByMemberId: null, claimedByName: null, claimedAt: null, createdAt: now, annotations: [], ...overrides,
  }
}

function annotationFixture() {
  return {
    id: '22222222-2222-4222-8222-222222222222', labSpaceId, paperId, memberId,
    memberName: '离线成员', content: '核对批注', createdAt: now,
  }
}

function jsonResponse(data, options = {}) {
  return new Response(JSON.stringify(data), {
    status: options.status ?? 200,
    headers: { 'content-type': 'application/json', ...(options.count !== undefined ? { 'content-range': `*/${options.count}` } : {}) },
  })
}

function recorder(handler) {
  const calls = []
  const fetch = async (input, init = {}) => {
    const url = new URL(input)
    const body = init.body ? JSON.parse(init.body) : undefined
    calls.push({ url, init, body })
    return handler({ url, init, body }, calls.length - 1)
  }
  return { calls, fetch: /** @type {typeof globalThis.fetch} */ (fetch) }
}

async function makeStore(fetch) {
  const { SupabaseTeamStore } = await loadTeam()
  return new SupabaseTeamStore({ url: supabaseUrl, anonKey, labSpaceId, fetch })
}

function cloudConfig(overrides = {}) {
  return hostConfig({ mode: 'cloud', labSpaceId, supabaseUrl, supabaseAnonKey: anonKey, clusterRefreshOnShare: false, ...overrides })
}

async function withMockFetch(fetch, operation) {
  const original = globalThis.fetch
  globalThis.fetch = fetch
  try { return await operation() } finally { globalThis.fetch = original }
}

test('连接探测返回成员/论文计数，所有请求携带 anon 鉴权与空间请求头', async () => {
  const transport = recorder(({ url }) => jsonResponse([], { count: url.pathname.endsWith('lab_members') ? 7 : 11 }))
  const store = await makeStore(transport.fetch)
  const result = await store.probe()
  assert.deepEqual(result, { ok: true, memberCount: 7, paperCount: 11, message: '连接成功 · 当前空间已有 7 位成员、11 篇共享文献' })
  assert.equal(transport.calls.length, 2)
  for (const call of transport.calls) {
    assert.equal(call.init.headers.apikey, anonKey)
    assert.equal(call.init.headers.Authorization, `Bearer ${anonKey}`)
    assert.equal(call.init.headers['x-lab-space-id'], labSpaceId)
    assert.equal(call.url.searchParams.get('lab_space_id'), `eq.${labSpaceId}`)
    assert.equal(call.init.cache, 'no-store')
  }
})

test('云端 snapshot 映射 UUID、updated_at、sort_order、keywords 与派生 paperCount', async () => {
  const { toSnakeMember, toSnakePaper, toSnakeAnnotation } = await import('../src/team/store.ts')
  const clusterRow = {
    id: '33333333-3333-4333-8333-333333333333', lab_space_id: labSpaceId, cluster_key: 'unassigned',
    title: '待聚类', subtitle: '等待 Agent', accent_color: '#818CF8', sort_order: 2, updated_at: now,
  }
  const transport = recorder(({ url }) => {
    if (url.pathname.endsWith('lab_members')) return jsonResponse([toSnakeMember(memberFixture())])
    if (url.pathname.endsWith('team_topic_clusters')) return jsonResponse([clusterRow])
    if (url.pathname.endsWith('shared_papers')) return jsonResponse([toSnakePaper(paperFixture())])
    if (url.pathname.endsWith('paper_annotations')) return jsonResponse([toSnakeAnnotation(annotationFixture())])
    throw new Error('unexpected table ' + url.pathname)
  })
  const snapshot = await (await makeStore(transport.fetch)).snapshot()
  assert.equal(snapshot.members[0].updatedAt, now)
  assert.equal(snapshot.clusters[0].sortOrder, 2)
  assert.equal(snapshot.clusters[0].paperCount, 1)
  assert.deepEqual(snapshot.sharedPapers[0].keywords, ['RNA'])
  assert.equal(snapshot.sharedPapers[0].annotations.length, 1)
  assert.equal(snapshot.sharedPapers[0].annotations[0].content, '核对批注')
})

test('分享通过 ignore-duplicates upsert 去重，不覆盖原分享者或认领状态', async () => {
  const { toSnakePaper } = await import('../src/team/store.ts')
  const original = paperFixture({ sharedByMemberId: 'memberB', sharedByName: '原分享者', claimedByMemberId: 'memberC', claimedByName: '已认领成员', claimedAt: now })
  const transport = recorder(({ url, init }) => {
    if (url.pathname.endsWith('shared_papers') && init.method === 'POST') return jsonResponse([])
    if (url.pathname.endsWith('shared_papers') && init.method === 'GET') return jsonResponse([toSnakePaper(original)])
    throw new Error('unexpected request')
  })
  const result = await (await makeStore(transport.fetch)).upsertPaper(paperFixture())
  assert.equal(result.inserted, false)
  assert.equal(result.paper.sharedByMemberId, 'memberB')
  assert.equal(result.paper.claimedByMemberId, 'memberC')
  const [post, read] = transport.calls
  assert.equal(post.url.pathname, '/rest/v1/shared_papers')
  assert.equal(post.url.searchParams.get('on_conflict'), 'lab_space_id,paper_uid')
  assert.match(post.init.headers.Prefer, /resolution=ignore-duplicates/)
  assert.match(post.init.headers.Prefer, /return=representation/)
  for (const field of ['id', 'created_at', 'claimed_by_member_id', 'claimed_by_name', 'claimed_at']) assert.equal(post.body[field], undefined)
  assert.equal(read.url.searchParams.get('paper_uid'), `eq.${paperFixture().paperUid}`)
})

test('云端条件认领与取消：0 行更新会报告实际认领者，并带精确过滤条件', async () => {
  const { toSnakeMember, toSnakePaper } = await import('../src/team/store.ts')
  const owned = paperFixture({ claimedByMemberId: 'memberB', claimedByName: '另一名成员', claimedAt: now })
  const transport = recorder(({ url, init }) => {
    if (url.pathname.endsWith('lab_members')) return jsonResponse([toSnakeMember(memberFixture())])
    if (url.pathname.endsWith('shared_papers') && init.method === 'PATCH') return jsonResponse([])
    if (url.pathname.endsWith('shared_papers')) return jsonResponse([toSnakePaper(owned)])
    throw new Error('unexpected request')
  })
  const store = await makeStore(transport.fetch)
  const claim = await store.claim(memberId, paperId, true)
  assert.equal(claim.ok, false)
  assert.equal(claim.claimedByMemberId, 'memberB')
  assert.match(claim.message, /抢先认领.*最新状态/)
  const claimPatch = transport.calls.find(call => call.init.method === 'PATCH')
  assert.equal(claimPatch.url.searchParams.get('id'), `eq.${paperId}`)
  assert.equal(claimPatch.url.searchParams.get('claimed_by_member_id'), 'is.null')
  assert.equal(claimPatch.url.searchParams.get('lab_space_id'), `eq.${labSpaceId}`)

  const cancel = await store.claim(memberId, paperId, false)
  assert.equal(cancel.ok, false)
  assert.equal(cancel.claimedByMemberId, 'memberB')
  const patches = transport.calls.filter(call => call.init.method === 'PATCH')
  assert.equal(patches[1].url.searchParams.get('claimed_by_member_id'), `eq.${memberId}`)
  assert.deepEqual(patches[1].body, { claimed_by_member_id: null, claimed_by_name: null, claimed_at: null })
})

test('批注直接 INSERT，聚类批量 upsert 并更新每篇 cluster_key', async () => {
  const { toSnakeMember, toSnakePaper } = await import('../src/team/store.ts')
  const transport = recorder(({ url, init, body }) => {
    if (url.pathname.endsWith('paper_annotations') && init.method === 'POST') return jsonResponse([body])
    if (url.pathname.endsWith('paper_annotations')) return jsonResponse([])
    if (url.pathname.endsWith('lab_members')) return jsonResponse([toSnakeMember(memberFixture())])
    if (url.pathname.endsWith('team_topic_clusters') && init.method === 'POST') return jsonResponse(body)
    if (url.pathname.endsWith('team_topic_clusters')) return jsonResponse([])
    if (url.pathname.endsWith('shared_papers') && init.method === 'PATCH') return jsonResponse([toSnakePaper(paperFixture({ clusterKey: body.cluster_key }))])
    if (url.pathname.endsWith('shared_papers')) return jsonResponse([toSnakePaper(paperFixture())])
    throw new Error('unexpected request ' + url.pathname)
  })
  const store = await makeStore(transport.fetch)
  const saved = await store.addAnnotation(annotationFixture())
  assert.equal(saved.content, '核对批注')
  const annotationPost = transport.calls.find(call => call.url.pathname.endsWith('paper_annotations'))
  assert.equal(annotationPost.init.method, 'POST')
  assert.equal(annotationPost.body.lab_space_id, labSpaceId)

  await store.replaceClusters({
    clusters: [{ clusterKey: 'rna-methods', title: 'RNA 方法', subtitle: '中文副标题', accentColor: '#818CF8' }],
    assignments: [{ paperUid: paperFixture().paperUid, clusterKey: 'rna-methods' }],
    sessionId: 'offline-test-session', generatedAt: now, analysisMethod: 'DSH Agent',
  })
  const clusterPost = transport.calls.find(call => call.url.pathname.endsWith('team_topic_clusters') && call.init.method === 'POST')
  assert.equal(clusterPost.url.searchParams.get('on_conflict'), 'lab_space_id,cluster_key')
  assert.equal(clusterPost.body[0].sort_order, 0)
  assert.equal(clusterPost.body[0].title, 'RNA 方法')
  assert.equal(clusterPost.body[0].id, undefined)
  const assignment = transport.calls.find(call => call.url.pathname.endsWith('shared_papers') && call.init.method === 'PATCH')
  assert.equal(assignment.url.searchParams.get('paper_uid'), `eq.${paperFixture().paperUid}`)
  assert.deepEqual(assignment.body, { cluster_key: 'rna-methods' })
})

test('连接错误明确区分密钥、建表、RLS 与 URL/网络问题', async (t) => {
  const cases = [
    { name: '密钥', payload: { message: 'Invalid API key' }, status: 401, match: /密钥无效/ },
    { name: '建表', payload: { code: 'PGRST205', message: 'table not found' }, status: 404, match: /表未创建/ },
    { name: 'RLS', payload: { code: '42501', message: 'row level security' }, status: 403, match: /RLS/ },
  ]
  for (const item of cases) {
    await t.test(item.name, async () => {
      const store = await makeStore(async () => jsonResponse(item.payload, { status: item.status }))
      await assert.rejects(store.probe(), item.match)
    })
  }
  await t.test('URL/网络', async () => {
    const store = await makeStore(async () => { throw new TypeError('fetch failed') })
    await assert.rejects(store.probe(), /URL\/网络连接错误/)
  })
})

test('未填任何 Supabase 配置时保持 cloud 未配置状态，绝不回退沙盒演示数据', async (t) => {
  const temporaryRoot = await mkdtemp(join(tmpdir(), 'dsh-collab-empty-cloud-'))
  const dataRoot = join(temporaryRoot, 'plugin', 'data')
  await mkdir(dataRoot, { recursive: true })
  const { LabCollabApplication } = await import('../src/application.ts')
  const app = new LabCollabApplication({}, hostConfig({ mode: 'cloud' }), dataRoot, SAMPLES_DIR)
  t.after(async () => { await app.stop(); await rm(temporaryRoot, { recursive: true, force: true }) })
  const snapshot = await app.action({ action: 'snapshot' })
  assert.equal(snapshot.mode, 'cloud')
  assert.equal(snapshot.team.connection, 'unconfigured')
  assert.equal(snapshot.team.sharedPapers.length, 0)
  assert.equal(snapshot.team.members.length, 0)
  assert.equal(snapshot.personal.papers.length, 0)
  await assert.rejects(app.action({ action: 'setMode', mode: 'cloud' }), /尚未配置.*未切换云端模式/)
  assert.equal((await app.action({ action: 'snapshot' })).mode, 'cloud')
})

test('分页被截断时拒绝将不完整数据用于团队快照', async () => {
  const { toSnakeMember } = await import('../src/team/store.ts')
  const transport = recorder(({ url, init }) => {
    if (url.pathname.endsWith('lab_members')) {
      const offset = Number(url.searchParams.get('offset') || 0)
      return jsonResponse(offset === 0 ? [toSnakeMember(memberFixture())] : [], { count: 2 })
    }
    return jsonResponse([], { count: 0 })
  })
  await assert.rejects((await makeStore(transport.fetch)).snapshot(), /截断数据/)
})

test('声明总数完整时按 offset 合并多页而不是只取首页', async () => {
  const { toSnakeMember } = await import('../src/team/store.ts')
  const transport = recorder(({ url }) => {
    if (url.pathname.endsWith('lab_members')) {
      const offset = Number(url.searchParams.get('offset') || 0)
      const member = offset === 0 ? memberFixture() : { ...memberFixture(), id: 'memberB', displayName: '第二页成员' }
      return jsonResponse([toSnakeMember(member)], { count: 2 })
    }
    return jsonResponse([], { count: 0 })
  })
  const snapshot = await (await makeStore(transport.fetch)).snapshot()
  assert.equal(snapshot.members.length, 2)
  assert.deepEqual(snapshot.members.map(member => member.id), ['memberA', 'memberB'])
  const offsets = transport.calls.filter(call => call.url.pathname.endsWith('lab_members')).map(call => call.url.searchParams.get('offset'))
  assert.deepEqual(offsets, ['0', '1'])
})

test('云端失败保留最近成功视图，并拒绝导出空包或过期成功记录', async () => {
  const { toSnakeMember, toSnakePaper } = await import('../src/team/store.ts')
  let fail = false
  const transport = recorder(({ url }) => {
    if (fail) return jsonResponse({ message: 'offline temporary outage' }, { status: 500 })
    if (url.pathname.endsWith('lab_members')) return jsonResponse([toSnakeMember(memberFixture())], { count: 1 })
    if (url.pathname.endsWith('shared_papers')) return jsonResponse([toSnakePaper(paperFixture())], { count: 1 })
    return jsonResponse([], { count: 0 })
  })
  const sandbox = await makeSandbox({}, { mode: 'cloud', config: cloudConfig() })
  try {
    await withMockFetch(transport.fetch, async () => {
      const good = await sandbox.app.snapshot()
      assert.equal(good.connection, 'connected')
      assert.equal(good.sharedPapers.length, 1)
      fail = true
      const degraded = await sandbox.app.snapshot()
      assert.equal(degraded.connection, 'error')
      assert.match(degraded.syncMessage, /保留最近一次成功视图/)
      assert.equal(degraded.sharedPapers.length, 1)
      assert.equal(degraded.members.length, 1)
      await assert.rejects(sandbox.app.exportArtifact(), /云端导出已取消/)
    })
  } finally { await sandbox.cleanup() }
})

test('长作者在写入前被拒绝，批注不能引用当前空间不存在的论文', async () => {
  const { toSnakeMember, toSnakePaper } = await import('../src/team/store.ts')
  const annotationPosts = []
  const paperPosts = []
  const transport = recorder(({ url, init }) => {
    if (url.pathname.endsWith('lab_members')) return jsonResponse([toSnakeMember(memberFixture())], { count: 1 })
    if (url.pathname.endsWith('shared_papers') && init.method === 'POST') { paperPosts.push(true); return jsonResponse([]) }
    if (url.pathname.endsWith('shared_papers')) return jsonResponse([toSnakePaper(paperFixture())], { count: 1 })
    if (url.pathname.endsWith('paper_annotations') && init.method === 'POST') { annotationPosts.push(true); return jsonResponse([]) }
    return jsonResponse([], { count: 0 })
  })
  const sandbox = await makeSandbox({}, { mode: 'cloud', config: cloudConfig() })
  try {
    await withMockFetch(transport.fetch, async () => {
      const longAuthors = Array.from({ length: 11 }, () => 'a'.repeat(300))
      await assert.rejects(sandbox.app.share(personalFixture({ authors: longAuthors }), memberFixture(), 'note', 'unassigned'), /论文作者总长度/)
      assert.equal(paperPosts.length, 0)
      await assert.rejects(sandbox.app.annotate(memberId, '44444444-4444-4444-8444-444444444444', 'cross-space'), /当前 lab space/)
      assert.equal(annotationPosts.length, 0)
    })
  } finally { await sandbox.cleanup() }
})

test('云端行成员 ID 带空间前缀，同一逻辑成员可以加入多个 lab', async () => {
  const { toSnakeMember, fromSnakeMember, cloudMemberRowId } = await import('../src/team/store.ts')
  const other = { ...memberFixture(), labSpaceId: 'another-lab' }
  const left = toSnakeMember(memberFixture())
  const right = toSnakeMember(other)
  assert.notEqual(left.id, right.id)
  assert.equal(cloudMemberRowId(memberId, labSpaceId), `${labSpaceId}:${memberId}`)
  assert.equal(fromSnakeMember(left).id, memberId)
  assert.equal(fromSnakeMember(right).id, memberId)
  assert.equal(fromSnakeMember(left).labSpaceId, labSpaceId)
  assert.equal(fromSnakeMember(right).labSpaceId, 'another-lab')
})

test('分享论文成功但首条批注失败后，同分享者重试会补写且再次重试不重复', async () => {
  const { toSnakeMember } = await import('../src/team/store.ts')
  const state = { paper: null, annotations: [] }
  let failAnnotation = true
  let annotationWrites = 0
  const transport = recorder(({ url, init, body }) => {
    if (url.pathname.endsWith('lab_members')) return jsonResponse([toSnakeMember(memberFixture())], { count: 1 })
    if (url.pathname.endsWith('team_topic_clusters')) return jsonResponse([], { count: 0 })
    if (url.pathname.endsWith('shared_papers') && init.method === 'POST') {
      if (state.paper) return jsonResponse([])
      state.paper = { ...body, id: paperId, created_at: now, claimed_by_member_id: null, claimed_by_name: null, claimed_at: null }
      return jsonResponse([state.paper])
    }
    if (url.pathname.endsWith('shared_papers')) return jsonResponse(state.paper ? [state.paper] : [], { count: state.paper ? 1 : 0 })
    if (url.pathname.endsWith('paper_annotations') && init.method === 'POST') {
      annotationWrites++
      if (failAnnotation) { failAnnotation = false; return jsonResponse({ message: 'offline annotation failure' }, { status: 500 }) }
      state.annotations.push(body)
      return jsonResponse([body])
    }
    if (url.pathname.endsWith('paper_annotations')) return jsonResponse(state.annotations, { count: state.annotations.length })
    throw new Error('unexpected request ' + url.pathname)
  })
  const sandbox = await makeSandbox({}, { mode: 'cloud', config: cloudConfig() })
  try {
    await withMockFetch(transport.fetch, async () => {
      const share = () => sandbox.app.share(personalFixture(), memberFixture(), '首次分享说明', 'unassigned')
      await assert.rejects(share(), /批注/)
      assert.ok(state.paper)
      assert.equal(state.annotations.length, 0)
      await share()
      assert.equal(state.annotations.length, 1)
      assert.equal(state.annotations[0].content, '首次分享说明')
      await share()
      assert.equal(state.annotations.length, 1)
      assert.equal(annotationWrites, 2, 'only the first failed attempt and the repair INSERT are attempted')
    })
  } finally { await sandbox.cleanup() }
})

test('云端成员 upsert 失败不会提前生效新空间配置', async () => {
  const sandbox = await makeSandbox({}, { mode: 'cloud', config: cloudConfig() })
  const initialInput = { labSpaceId, supabaseUrl, supabaseAnonKey: anonKey }
  const nextInput = { labSpaceId: 'another-lab', supabaseUrl: 'https://another-offline.supabase.co', supabaseAnonKey: 'another-offline-key' }
  try {
    await sandbox.app.saveConfiguration(initialInput, memberFixture(), false)
    const failingFetch = async () => jsonResponse({ message: 'offline member upsert rejected' }, { status: 500 })
    await withMockFetch(failingFetch, async () => {
      const nextMember = { ...memberFixture(), labSpaceId: 'another-lab', displayName: '新空间成员' }
      await assert.rejects(sandbox.app.saveConfiguration(nextInput, nextMember, true), /upsert 成员/)
    })
    assert.equal(sandbox.app.getConfig().labSpaceId, labSpaceId)
    assert.equal(sandbox.app.getConfig().supabaseUrl, supabaseUrl)
    const persisted = JSON.parse(await readFile(join(sandbox.dataRoot, '..', 'config', 'cloud_config.local.json'), 'utf8'))
    assert.equal(persisted.labSpaceId, labSpaceId)
    assert.equal(persisted.supabaseAnonKey, anonKey)
  } finally { await sandbox.cleanup() }
})

test('回收站顶层动作返回完整工作台快照和 revision', async (t) => {
  const temporaryRoot = await mkdtemp(join(tmpdir(), 'dsh-collab-root-actions-'))
  const dataRoot = join(temporaryRoot, 'plugin', 'data')
  await mkdir(dataRoot, { recursive: true })
  const { LabCollabApplication } = await import('../src/application.ts')
  const app = new LabCollabApplication({}, hostConfig(), dataRoot, SAMPLES_DIR)
  t.after(async () => { await app.stop(); await rm(temporaryRoot, { recursive: true, force: true }) })
  const initial = await app.snapshot()
  const id = initial.personal.papers[0].id
  for (const action of ['dismissPaper', 'restorePaper']) {
    const result = await app.action({ action, paperId: id })
    assert.equal(typeof result.revision, 'number')
    assert.equal(result.personal.memberId, 'memberA')
    assert.equal(result.team.connection, 'sandbox')
    assert.equal(result.actionResult.paperId ?? result.actionResult.undoId, id)
  }
})

test('密钥不会硬编码或进入 Client，真实本地配置被打包规则忽略', async () => {
  const root = new URL('..', import.meta.url)
  const packageJson = JSON.parse(await readFile(new URL('package.json', root), 'utf8'))
  assert.equal(packageJson.dependencies['@supabase/supabase-js'], undefined)
  const ignore = await readFile(new URL('.gitignore', root), 'utf8')
  assert.match(ignore, /config\/cloud_config\.local\.json/)
  const clientSource = await readFile(new URL('templates/workbench.js', root), 'utf8')
  assert.ok(!clientSource.includes(anonKey))
  assert.ok(!clientSource.includes('https://offline-unit-test.supabase.co'))
})
