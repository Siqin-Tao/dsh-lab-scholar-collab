import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createPersonalApplication, loadPersonal, packageRoot } from './personal-testkit.test.mjs'

const validAnalysis = {
  oneSentence: '这是一段基于公开摘要的中文分析。', background: '公开摘要提供了研究背景。', scientificQuestion: '核心科学问题是什么？',
  findings: ['摘要报告了一个可核验的发现。'], methodsAndEvidence: ['仅使用公开摘要。'],
  experimentIdeas: ['建议独立复现。'], keywords: ['BET', 'NSCLC'], limitations: ['未获得原文全文，仅基于摘要。'], score: 77,
}

function fakeMetadata() {
  return {
    async enrich(paper) {
      return {
        title: paper.title, authors: ['Ada Lovelace'], correspondingAuthor: 'Ada Lovelace',
        journal: 'Journal of Tests', publishedAt: '2026-12-04', doi: '10.1000/ada',
        originalUrl: 'https://example.org/ada-paper', abstract: 'A public abstract for Ada Lovelace.',
        paperType: 'Research', evidenceScope: 'abstract', sources: [], metadataErrors: [],
      }
    },
  }
}

function noiseMailbox() {
  let contentCalls = 0
  return {
    contentCalls: () => contentCalls,
    async listAccounts() { return [{ name: 'account1', isDefault: true }] },
    async hasAccount() { return true },
    async list() {
      return [{ id: 'noise-1', internalDate: Date.parse('2026-12-04T12:00:00.000Z'), subject: 'Recommended articles for Ada Lovelace - new articles', from: 'Google Scholar <scholaralerts-noreply@google.com>', folder: 'INBOX', seen: false }]
    },
    async content() { contentCalls++; throw new Error('noise mail body must not be read') },
    async dispose() {},
  }
}

function footerOnlyMailbox() {
  const message = {
    id: 'footer-1', internalDate: Date.parse('2026-12-04T12:00:00.000Z'),
    subject: 'New articles', from: 'Google Scholar <scholaralerts-noreply@google.com>', folder: 'INBOX', seen: false,
  }
  return {
    async listAccounts() { return [{ name: 'account1', isDefault: true }] },
    async hasAccount() { return true },
    async list() { return [message] },
    async content() {
      return {
        ...message, text: '',
        html: '<h3><a href="https://example.org/grace-paper">A new paper by Grace Hopper</a></h3>' +
          '<div>Grace Hopper - Journal of Tests, 2026</div><div>公开摘要片段：仅用于页脚作者发现测试。</div>' +
          '<a href="https://example.org/stop-following">Stop following Grace Hopper</a>',
      }
    },
    async dispose() {},
  }
}

function scholarMailbox() {
  const message = {
    id: 'mail-1', internalDate: Date.parse('2026-12-04T12:00:00.000Z'),
    subject: 'Ada Lovelace - new articles', from: 'Google Scholar <scholaralerts-noreply@google.com>', folder: 'INBOX', seen: false,
  }
  return {
    listed: 0,
    async listAccounts() { return [{ name: 'account1', isDefault: true }] },
    async hasAccount() { return true },
    async list() { this.listed++; return [message] },
    async content() {
      return {
        ...message, text: '',
        html: '<h3><a href="https://example.org/ada-paper">A new paper by Ada Lovelace</a></h3>' +
          '<div>Ada Lovelace - Journal of Tests, 2026</div><div>公开摘要片段：仅用于测试结构化解析。</div>' +
          '<a href="https://example.org/stop-following">Stop following Ada Lovelace</a>',
      }
    },
    async dispose() {},
  }
}

test('sandbox fixture and cloud real library use different storage scopes', async () => {
  const sandbox = await createPersonalApplication()
  const sandboxSnapshot = await sandbox.app.snapshot('memberA')
  assert.equal(sandboxSnapshot.papers.length, 2)
  assert.ok(sandboxSnapshot.papers.every(paper => paper.analysisSessionId.startsWith('sandbox-fixture:')))

  const cloud = await createPersonalApplication({ dataRoot: sandbox.dataRoot, getMode: () => 'cloud', mailbox: scholarMailbox() })
  try {
    const cloudSnapshot = await cloud.app.snapshot('memberA')
    assert.equal(cloudSnapshot.papers.length, 0)
    assert.equal(cloudSnapshot.storageScope, 'data/personal/memberA/')
    // The sandbox fixture is untouched and remains available when switching back.
    assert.equal((await sandbox.app.snapshot('memberA')).papers.length, 2)
  } finally { await cloud.cleanup(); await sandbox.cleanup() }
})

test('legacy cloud cache is purged of sandbox papers, authors and logs', async () => {
  const env = await createPersonalApplication({ getMode: () => 'cloud', mailbox: scholarMailbox() })
  try {
    const fixture = JSON.parse(await readFile(join(packageRoot, 'samples', 'sandbox', 'personal.json'), 'utf8')).members.memberA
    const state = await env.app.storage.state('memberA')
    state.papers = fixture.papers
    state.followedAuthors = fixture.followedAuthors
    state.ignoredAuthors = fixture.ignoredAuthors
    state.filterLogs = fixture.filterLogs
    await env.app.storage.writeState('memberA', state)
    const cleaned = await env.app.snapshot('memberA')
    assert.equal(cleaned.papers.length, 0)
    assert.equal(cleaned.followedAuthors.length, 0)
    assert.equal(cleaned.ignoredAuthors.length, 0)
    assert.equal(cleaned.filterLogs.filter(log => /sandbox-fixture/i.test(log.reason)).length, 0)
  } finally { await env.cleanup() }
})

test('new author from a Scholar alert is persisted and analyzed in the same sync', async () => {
  const mailbox = scholarMailbox()
  const env = await createPersonalApplication({
    getMode: () => 'cloud', mailbox,
    analysisDependencies: {
      metadata: fakeMetadata(),
      runner: { async run() { return { sessionId: 'offline-agent-session', text: JSON.stringify(validAnalysis) } } },
    },
  })
  try {
    await env.app.start()
    await env.app.sync('memberA')
    const state = await env.app.storage.state('memberA')
    const author = state.followedAuthors.find(item => item.name === 'Ada Lovelace')
    assert.ok(author, 'new author must be written to followed_authors.json')
    assert.equal(author.source, 'auto_discovered')
    assert.ok(author.aliases.includes('A. Lovelace') || author.aliases.includes('A Lovelace'))
    assert.ok(Number.isFinite(Date.parse(author.addedAt)))
    assert.equal(state.papers.length, 1)
    assert.equal(state.papers[0].matchedAuthor, 'Ada Lovelace')
    assert.equal(state.papers[0].relation, 'authored')

    // The background queue must analyze the newly inserted paper without a manual reanalyze.
    let paper = (await env.app.snapshot('memberA')).papers[0]
    for (let attempt = 0; attempt < 40 && paper.analysisStatus !== 'done'; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 25))
      paper = (await env.app.snapshot('memberA')).papers[0]
    }
    assert.equal(paper.analysisStatus, 'done')
    assert.equal(paper.analysis.score, 77)
    assert.equal(paper.analysisSessionId, 'offline-agent-session')
    assert.equal((await env.app.snapshot('memberA')).settings.lastAutoSyncAt, null, 'manual sync must not be labelled auto')
    await env.app.stop()
  } finally { await env.cleanup() }
})

test('footer-only Stop following author is persisted and parsed in the same sync', async () => {
  const env = await createPersonalApplication({
    getMode: () => 'cloud', mailbox: footerOnlyMailbox(),
    analysisDependencies: {
      metadata: fakeMetadata(),
      runner: { async run() { return { sessionId: 'offline-footer-session', text: JSON.stringify(validAnalysis) } } },
    },
  })
  try {
    await env.app.start()
    await env.app.sync('memberA')
    const state = await env.app.storage.state('memberA')
    assert.equal(state.followedAuthors.some(author => author.name === 'Grace Hopper' && author.source === 'auto_discovered'), true)
    assert.equal(state.papers.length, 1)
    assert.equal(state.papers[0].matchedAuthor, 'Grace Hopper')
    assert.equal(state.papers[0].title, 'A new paper by Grace Hopper')
    await env.app.stop()
  } finally { await env.cleanup() }
})

test('recommended/related noise never enters the author whitelist', async () => {
  const mailbox = noiseMailbox()
  const env = await createPersonalApplication({ getMode: () => 'cloud', mailbox })
  try {
    await env.app.sync('memberA')
    const state = await env.app.storage.state('memberA')
    assert.equal(state.followedAuthors.length, 0)
    assert.equal(state.papers.length, 0)
    assert.equal(mailbox.contentCalls(), 0)
    assert.ok(state.filterLogs.some(log => /recommended-or-related/.test(log.reason)))
  } finally { await env.cleanup() }
})

test('cloud auto sync exposes schedule status and reschedules with pollMinutes', async () => {
  const env = await createPersonalApplication({ getMode: () => 'cloud', mailbox: scholarMailbox() })
  try {
    await env.app.start()
    const initial = await env.app.snapshot('memberA')
    assert.equal(initial.autoSyncEnabled, true)
    assert.ok(initial.autoSyncNextAt)
    const firstDelay = Date.parse(initial.autoSyncNextAt) - Date.now()
    assert.ok(firstDelay > 1000 && firstDelay <= 31_000)
    const updated = await env.app.setSettings('memberA', { pollMinutes: 30 })
    assert.equal(updated.settings.pollMinutes, 30)
    const rescheduledDelay = Date.parse(updated.autoSyncNextAt) - Date.now()
    assert.ok(rescheduledDelay > 29 * 60_000 && rescheduledDelay <= 30 * 60_000 + 1000)
    await env.app.stop()
  } finally { await env.cleanup() }
})
