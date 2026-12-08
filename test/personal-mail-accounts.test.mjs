import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPersonalApplication, loadPersonal } from './personal-testkit.test.mjs'

async function accountAdapter() {
  const { DshEmailAccountClient } = await loadPersonal()
  const descriptor = { ns: 'tool-email', revision: 7, value: { accountsYaml: 'PRIVATE_SETTINGS_MUST_NOT_ESCAPE' } }
  const calls = { list: [], read: [], resolve: [], dispose: 0 }
  const settings = {
    defaultAccount: 'account1',
    accounts: new Map([
      ['account1', { inboxFolder: 'INBOX' }],
      ['account2', { inboxFolder: 'Research' }],
    ]),
  }
  class EmailService {
    constructor(value) { assert.equal(value, settings) }
    async list(account, folder, limit, offset, unread, since, until, signal) {
      calls.list.push({ account, folder, limit, offset, unread, since, until, signal })
      return { messages: [{
        uid: 42, date: '2026-12-03T08:00:00.000Z', subject: 'Alice Y. Ting - new articles', seen: false,
        from: [{ address: 'scholaralerts-noreply@google.com' }],
      }] }
    }
    async read(account, uid, folder, signal, options) {
      calls.read.push({ account, uid, folder, signal, options })
      return {
        uid, date: '2026-12-03T08:00:00.000Z', subject: 'Alice Y. Ting - new articles',
        from: [{ address: 'scholaralerts-noreply@google.com' }], text: '', markedRead: false,
        rich: { nodes: [
          { tag: 'h3', children: [{ tag: 'a', href: 'https://example.org/paper-1', children: ['Novel proximity mapping reveals subcellular RNA organization'] }] },
          { tag: 'div', children: ['A Y Ting, J. Doe - Methods Journal, 2026'] },
          { tag: 'div', children: ['公开摘要片段：仅用于测试结构化解析。'] },
        ] },
      }
    }
    dispose() { calls.dispose++ }
  }
  const ctx = {
    settings: { describe: () => [descriptor] },
    configEditor: { configuration: () => [{ entry: { options: { id: 'include:tool-email' } }, inherited: { hostConfigMarker: 'aligned' }, override: {} }] },
  }
  const client = new DshEmailAccountClient(ctx, { moduleLoader: async () => ({
    toEmailConfig(value) { return { projected: value.accountsYaml } },
    resolveEmailSettings(value) {
      calls.resolve.push(value)
      assert.equal(value.hostConfigMarker, 'aligned')
      assert.equal(value.projected, descriptor.value.accountsYaml)
      return settings
    },
    EmailService,
  }) })
  return { client, calls, descriptor }
}

test('DSH 适配层复用默认账号并强制 markRead:false，保留 Scholar 链接', async () => {
  const { client, calls, descriptor } = await accountAdapter()
  const accounts = await client.listAccounts()
  assert.deepEqual(accounts.map(account => account.name), ['account1', 'account2'])
  assert.equal(accounts[0].isDefault, true)
  assert.equal(JSON.stringify(accounts).includes('PRIVATE_SETTINGS'), false)
  assert.equal(calls.resolve.length, 1, 'account metadata resolution does not instantiate a network pool')

  const summaries = await client.list('account1', 0, 3)
  assert.equal(summaries[0].id, '42')
  assert.equal(summaries[0].folder, 'INBOX')
  assert.equal(calls.list[0].limit, 3)
  assert.equal(calls.list[0].unread, false)
  const content = await client.content('account1', summaries[0])
  assert.deepEqual(calls.read[0].options, { markRead: false })
  assert.equal(calls.read[0].uid, 42)
  assert.equal(calls.read[0].folder, 'INBOX')
  assert.match(content.html, /https:\/\/example\.org\/paper-1/)
  assert.equal(content.id, '42')

  descriptor.revision = 8
  await client.list('account2', 0, 1)
  assert.equal(calls.dispose, 1, 'a changed settings revision disposes the old pool first')
  await client.dispose()
  assert.equal(calls.dispose, 2)
})

test('account1 只读探针完成过滤解析且不写个人库或调用 Agent', async () => {
  const { client, calls } = await accountAdapter()
  const env = await createPersonalApplication({ getMode: () => 'cloud', mailbox: client })
  try {
    const { parseAuthorBook } = await loadPersonal('filter')
    const state = await env.app.storage.state('memberA')
    state.followedAuthors = parseAuthorBook({ authors: [{ name: 'Alice Y. Ting', aliases: ['A Y Ting'], addedAt: '2026-01-01T00:00:00.000Z', source: 'manual' }] }).authors
    await env.app.storage.writeState('memberA', state)
    const before = await env.app.snapshot('memberA')
    const result = await env.app.probeMailbox('memberA', 'account1', 1)
    assert.equal(result.account, 'account1')
    assert.equal(result.candidateCount, 1)
    assert.equal(result.bodyReadCount, 1)
    assert.equal(result.parsedPaperCount, 1)
    assert.equal(result.unreadStatePreserved, true)
    assert.equal(result.noAgentInvoked, true)
    assert.equal(result.noLibraryWrites, true)
    assert.equal(env.calls.credentials, 0)
    assert.equal(env.calls.sessionController, 0)
    const after = await env.app.snapshot('memberA')
    assert.equal(after.papers.length, before.papers.length)
    assert.equal(after.lastSyncAt, before.lastSyncAt)
    assert.equal(calls.read.every(call => call.options.markRead === false), true)
  } finally { await env.cleanup() }
})

test('sandbox 不调用任何账号读取方法或真实邮件探针', async () => {
  let accountCalls = 0
  const mailbox = {
    async listAccounts() { accountCalls++; throw new Error('sandbox must not enumerate accounts') },
    async hasAccount() { accountCalls++; throw new Error('sandbox must not check accounts') },
    async list() { accountCalls++; throw new Error('sandbox must not list mail') },
    async content() { accountCalls++; throw new Error('sandbox must not read mail') },
    async dispose() {},
  }
  const env = await createPersonalApplication({ mailbox })
  try {
    const snapshot = await env.app.snapshot('memberA')
    assert.equal(snapshot.gmailConnected, false)
    assert.deepEqual(snapshot.mailAccounts, [])
    await env.app.sync('memberA')
    await assert.rejects(env.app.probeMailbox('memberA'), /sandbox/)
    assert.equal(accountCalls, 0)
  } finally { await env.cleanup() }
})
