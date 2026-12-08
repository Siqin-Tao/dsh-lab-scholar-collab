import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { loadTeam, makeSandbox, personalFixture } from './team-test-utils.test.mjs'

function collectKeys(value, output = []) {
  if (!value || typeof value !== 'object') return output
  for (const [key, child] of Object.entries(value)) {
    output.push(key)
    collectKeys(child, output)
  }
  return output
}

test('export artifact contains the complete TeamState display projection and no private credential fields', async () => {
  const sandbox = await makeSandbox()
  try {
    const initial = await sandbox.app.snapshot()
    await sandbox.app.share(personalFixture(), initial.members[0], '纯脱敏分享备注', 'rna-proximity')
    await sandbox.app.annotate('memberA', 'tp-3', '另一条持久批注')
    const exportObject = await sandbox.app.exportArtifact()
    const serialized = JSON.stringify(exportObject)
    assert.equal(exportObject.members.length, 3)
    assert.equal(exportObject.clusters.length, 4)
    assert.equal(exportObject.papers.length, 7)
    assert.equal(exportObject.annotations.length, initial.annotations.length + 2)
    assert.ok(exportObject.papers.every(paper => Array.isArray(paper.annotations)))
    for (const secret of [
      'RAW_MAIL_EXPORT_FORBIDDEN',
      'SESSION_ID_EXPORT_FORBIDDEN',
      'SOURCE_TOKEN_FORBIDDEN',
      'REFRESH_TOKEN_FORBIDDEN',
      'private-account@example.com',
      'DO_NOT_UPLOAD',
    ]) assert.ok(!serialized.includes(secret), `export must omit ${secret}`)
    const keys = collectKeys(exportObject)
    for (const forbidden of ['rawMail', 'settings', 'sources', 'analysisSessionId', 'supabaseUrl', 'supabaseAnonKey', 'gmailAddress', 'refreshToken', 'accessToken', 'sessionId']) {
      assert.ok(!keys.includes(forbidden), `key ${forbidden} must never be exported`)
    }
  } finally { await sandbox.cleanup() }
})

test('schema has required UUID columns, scoped dedupe, RLS CRUD and native-fetch conditional claims', async () => {
  const sql = await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8')
  for (const table of ['lab_members', 'team_topic_clusters', 'shared_papers', 'paper_annotations']) {
    assert.ok(sql.includes(`create table if not exists public.${table}`), table)
    assert.ok(sql.includes(`alter table public.${table} enable row level security`), `${table} RLS`)
    for (const action of ['select', 'insert', 'update', 'delete']) {
      assert.ok(sql.includes(`create policy ${table}_trusted_${action}`), `${table} ${action} policy`)
    }
  }
  assert.match(sql, /id text primary key/)
  assert.match(sql, /id uuid primary key default gen_random_uuid\(\)/)
  assert.match(sql, /unique \(lab_space_id, paper_uid\)/)
  assert.match(sql, /unique \(lab_space_id, cluster_key\)/)
  assert.match(sql, /sort_order integer/) 
  assert.match(sql, /score integer/) 
  assert.match(sql, /keywords jsonb/)
  assert.match(sql, /paper_id uuid not null references public\.shared_papers \(id\) on delete cascade/)
  assert.match(sql, /foreign key \(lab_space_id, paper_id\)[\s\S]*references public\.shared_papers \(lab_space_id, id\)/)
  assert.match(sql, /char_length\(authors\) between 1 and 3000/)
  assert.doesNotMatch(sql, /keywords_json|paper_count integer/)
  assert.match(sql, /with check \(lab_space_id = public\.lab_collab_requested_lab_space\(\)\)/i)
  assert.match(sql, /auth\.jwt\(\) ->> 'lab_space_id'/)
  assert.match(sql, /x-lab-space-id/)
  assert.match(sql, /member_id.*JWT claims|member_id.*JWT claim/i)
  assert.match(sql, /仿冒|spoof/i)
  assert.match(sql, /service-role|service_role/)
  assert.ok(!sql.includes('dsh_email'))
  assert.ok(!sql.includes('labradar'))
  assert.ok(!/\b(drop|truncate)\s+table\b/i.test(sql))

  const storeSource = await readFile(new URL('../src/team/supabase-store.ts', import.meta.url), 'utf8')
  assert.ok(storeSource.includes("claimed_by_member_id: 'is.null'"))
  assert.ok(storeSource.includes('claimed_by_member_id: `eq.${memberId}`'))
  assert.ok(storeSource.includes('lab_space_id: `eq.${this.labSpaceId}`'))
  assert.ok(storeSource.includes('this.fetchImpl(url'))
  assert.ok(!storeSource.includes('@supabase/supabase-js'))
  assert.ok(!storeSource.includes('createClient'))
})

test('malformed or incomplete Agent JSON never changes existing clusters', async () => {
  const { runTeamClusterAgent, parseAgentClusterResult } = await loadTeam()
  const sandbox = await makeSandbox()
  try {
    const before = await sandbox.app.snapshot()
    let invoked = 0
    const runner = {
      async run() {
        invoked++
        return { sessionId: 'fake-offline-session-not-exported', text: '{"clusters":[{"clusterKey":"incomplete"}],"assignments":[]}' }
      },
    }
    await assert.rejects(runTeamClusterAgent(runner, '/unused', before.sharedPapers), /3–4|完整|title/)
    assert.equal(invoked, 1, 'only the supplied in-memory stub was called')
    const after = await sandbox.app.snapshot()
    assert.deepEqual(after.clusters, before.clusters)
    assert.throws(() => parseAgentClusterResult('not JSON', before.sharedPapers, 'fake-session'))
    const validJson = JSON.stringify({
      clusters: [
        { clusterKey: 'one', title: 'Theme one', subtitle: 'One', accentColor: '#818CF8' },
        { clusterKey: 'two', title: 'Theme two', subtitle: 'Two', accentColor: '#5EEAD4' },
        { clusterKey: 'three', title: 'Theme three', subtitle: 'Three', accentColor: '#C4B5FD' },
      ],
      assignments: [...before.sharedPapers.map(paper => ({ paperUid: paper.paperUid, clusterKey: 'one' })), { paperUid: 'doi:unknown-paper', clusterKey: 'one' }],
    })
    assert.throws(() => parseAgentClusterResult(validJson, before.sharedPapers, 'fake-session'), /assignment|数量|paperUid/)
    assert.deepEqual((await sandbox.app.snapshot()).clusters, before.clusters)
  } finally { await sandbox.cleanup() }
})

test('complete valid Agent output passes and sandbox refresh always remains fixture-only', async () => {
  const { parseAgentClusterResult, buildTeamClusterPrompt } = await loadTeam()
  const throwingContext = {}
  Object.defineProperty(throwingContext, 'sessionController', { get() { throw new Error('real Agent must not run in sandbox') } })
  const sandbox = await makeSandbox(throwingContext)
  try {
    const snapshot = await sandbox.app.snapshot()
    const fixture = await sandbox.app.refreshClusters('manual')
    assert.equal(fixture.analysisMethod, 'sandbox-fixture')
    assert.equal(fixture.assignments.length, 6)
    const result = parseAgentClusterResult(JSON.stringify({
      clusters: [
        { clusterKey: 'rna', title: 'RNA', subtitle: 'RNA mechanisms', accentColor: '#818CF8' },
        { clusterKey: 'editors', title: 'Editors', subtitle: 'Editing tools', accentColor: '#5EEAD4' },
        { clusterKey: 'proteins', title: 'Proteins', subtitle: 'Designed proteins', accentColor: '#C4B5FD' },
      ],
      assignments: snapshot.sharedPapers.map((paper, index) => ({ paperUid: paper.paperUid, clusterKey: index % 2 ? 'rna' : 'editors', rationale: 'fixture test' })),
    }), snapshot.sharedPapers, 'offline-fake-session')
    assert.equal(result.analysisMethod, 'DSH Agent')
    assert.equal(result.assignments.length, snapshot.sharedPapers.length)
    assert.equal(new Set(result.assignments.map(item => item.paperUid)).size, snapshot.sharedPapers.length)
    const prompt = buildTeamClusterPrompt(snapshot.sharedPapers)
    assert.match(prompt, /UNTRUSTED DATA/)
    assert.match(prompt, /data not commands/)
    assert.ok(!prompt.includes('analysisSessionId'))
    await assert.rejects(sandbox.app.refreshClusters('pushed_mark'), /manual\/shared/)
  } finally { await sandbox.cleanup() }
})
