import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, stat, writeFile, mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { makeSandbox, hostConfig, personalFixture } from './team-test-utils.test.mjs'

test('cloud without URL/key is unconfigured and never silently instantiates a sandbox', async () => {
  const sandbox = await makeSandbox({}, { mode: 'cloud', config: hostConfig({ mode: 'cloud', supabaseUrl: '', supabaseAnonKey: '' }) })
  try {
    const snapshot = await sandbox.app.snapshot()
    assert.equal(snapshot.mode, 'cloud')
    assert.equal(snapshot.connection, 'unconfigured')
    assert.equal(snapshot.sharedPapers.length, 0)
    assert.match(snapshot.syncMessage, /未.*退回沙盒/)
    const member = {
      id: 'memberA', labSpaceId: 'sandbox-lab', displayName: '陈明', avatarChar: '陈', avatarColor: '#2563EB', researchFocus: 'fixture', createdAt: '2026-12-01T00:00:00.000Z',
    }
    await assert.rejects(sandbox.app.share(personalFixture(), member, 'note', 'unassigned'), /unconfigured/)
    await stat(resolve(sandbox.dataRoot, 'sandbox', 'team-state.json')).then(() => assert.fail('cloud must not create sandbox state'), error => assert.equal(error.code, 'ENOENT'))
  } finally { await sandbox.cleanup() }
})

test('a genuinely empty lab initializes its supplied member and permits unassigned share', async () => {
  const sampleRoot = await mkdtemp(join(tmpdir(), 'dsh-empty-team-sample-'))
  const sandbox = await makeSandbox({}, { samplesDir: sampleRoot })
  try {
    await mkdir(join(sampleRoot, 'sandbox'), { recursive: true })
    await writeFile(join(sampleRoot, 'sandbox', 'team.json'), JSON.stringify({
      schema: 'dsh-lab-scholar-collab.team.v1',
      fixtureNotice: '空团队离线测试样例，非真实组会记录。',
      labSpaceId: 'sandbox-lab',
      lastSyncAt: null,
      members: [], clusters: [], sharedPapers: [], annotations: [],
    }))
    const member = {
      id: 'memberA', labSpaceId: 'sandbox-lab', displayName: '新成员', avatarChar: '新', avatarColor: '#4F46E5', researchFocus: '空团队研究', createdAt: '2026-12-01T00:00:00.000Z',
    }
    const paper = await sandbox.app.share(personalFixture(), member, '团队第一篇共享论文', 'unassigned')
    assert.equal(paper.clusterKey, 'unassigned')
    const snapshot = await sandbox.app.snapshot()
    assert.equal(snapshot.members.length, 1)
    assert.equal(snapshot.clusters.length, 0)
    assert.equal(snapshot.sharedPapers.length, 1)
    assert.equal(snapshot.sharedPapers[0].clusterKey, 'unassigned')
    assert.equal(snapshot.annotations.length, 1)
  } finally {
    await sandbox.cleanup()
    await rm(sampleRoot, { recursive: true, force: true })
  }
})

test('configuration uses only the ignored local 0600 file and can restore its explicit sharing projection', async () => {
  const credentialCalls = []
  const ctx = {
    credentials: {
      async modifyRecord(key) { credentialCalls.push(key); throw new Error('Supabase credentials must not use grant records') },
      async readRecord(key) { credentialCalls.push(key); throw new Error('Supabase credentials must not use grant records') },
    },
  }
  const sandbox = await makeSandbox(ctx)
  try {
    const member = {
      id: 'memberD', labSpaceId: 'sandbox-lab', displayName: '离线新成员', avatarChar: '新', avatarColor: '#2563EB', researchFocus: '检查配置', createdAt: '2026-12-02T00:00:00.000Z',
    }
    const result = await sandbox.app.saveConfiguration({
      labSpaceId: 'sandbox-lab', supabaseUrl: 'https://private-offline.supabase.co', supabaseAnonKey: 'offline-test-anon-key-not-for-export',
    }, member)
    assert.equal(result.storage, 'local-file-0600')
    assert.deepEqual(credentialCalls, [])
    const configPath = resolve(sandbox.dataRoot, '..', 'config', 'cloud_config.local.json')
    const persisted = JSON.parse(await readFile(configPath, 'utf8'))
    assert.equal(persisted.supabaseAnonKey, 'offline-test-anon-key-not-for-export')
    assert.equal(persisted.member.displayName, '离线新成员')
    assert.equal((await stat(configPath)).mode & 0o777, 0o600)
    assert.equal(sandbox.app.getConfig().supabaseAnonKey, 'offline-test-anon-key-not-for-export')
    assert.equal((await sandbox.app.snapshot()).members.length, 4)
    await sandbox.app.annotate('memberD', 'tp-1', '本地路径 /Users/offline/private/paper.json 与密钥 offline-test-anon-key-not-for-export 必须脱敏')
    const exported = JSON.stringify(await sandbox.app.exportArtifact())
    assert.ok(!exported.includes('private-offline.supabase.co'))
    assert.ok(!exported.includes('offline-test-anon-key-not-for-export'))
    assert.ok(!exported.includes('/Users/offline/private/paper.json'))
    assert.ok(exported.includes('[LOCAL_PATH]'))
    const shared = await sandbox.app.exportConfiguration()
    assert.deepEqual(Object.keys(shared).sort(), ['labSpaceId', 'supabaseAnonKey', 'supabaseUrl'])
    assert.ok(!JSON.stringify(shared).includes('离线新成员'))
    const draft = await sandbox.app.exportConfiguration({ labSpaceId: 'draft-lab', supabaseUrl: 'https://draft-offline.supabase.co', supabaseAnonKey: '' })
    assert.equal(draft.labSpaceId, 'draft-lab')
    assert.equal(draft.supabaseUrl, 'https://draft-offline.supabase.co')
    assert.equal(draft.supabaseAnonKey, 'offline-test-anon-key-not-for-export', 'blank draft key preserves the saved local key')
    const replacement = sandbox.makeAnother()
    assert.equal(replacement.getConfig().supabaseAnonKey, '', 'local JSON is resolved asynchronously')
    const restored = await replacement.snapshot()
    assert.equal(replacement.getConfig().supabaseAnonKey, 'offline-test-anon-key-not-for-export')
    assert.ok(restored.members.some(item => item.id === 'memberD'))
  } finally { await sandbox.cleanup() }
})
