import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadPersonal } from './personal-testkit.test.mjs'

const filter = await loadPersonal('filter')
const followed = filter.parseAuthorBook({ authors: [{ name: 'Alice Y. Ting', aliases: ['A. Y. Ting', 'A Y Ting', 'AY Ting'], addedAt: '2026-01-01T00:00:00.000Z', source: 'manual' }] })
const empty = { authors: [] }

test('中英主题先拦截推荐噪声，再接受白名单新文章/新引用', () => {
  for (const subject of [
    'Recommended articles for Alice Y. Ting - new articles',
    'New related research: Alice Y. Ting',
    '推荐文章：Alice Y. Ting',
    'Alice Y. Ting - 新相关研究',
  ]) assert.equal(filter.classifyScholarSubject(subject, followed).reason, 'recommended-or-related', subject)
  for (const subject of [
    'Alice Y. Ting - new articles',
    'A Y Ting - new citations',
    'AY Ting - 新文章',
    'Alice Y. Ting - 新引用',
    'Alice Y. Ting 的文章新增了 3 次引用',
  ]) assert.equal(filter.classifyScholarSubject(subject, followed).accepted, true, subject)
  assert.equal(filter.classifyScholarSubject('A Y Ting - new articles & citations', followed).kind, 'new-citations')
  assert.equal(filter.classifyScholarSubject('machine learning - new articles', followed).reason, 'keyword-or-unfollowed-target')
  assert.equal(filter.classifyScholarSubject('ordinary weekly digest', followed).reason, 'unsupported-subject')
})

test('主题与页脚自动发现使用作者别名规范化，关键词不能变作者', () => {
  const subject = filter.discoverScholarAuthor({ subject: 'Ada Lovelace - new articles', text: '' }, followed)
  assert.equal(subject?.name, 'Ada Lovelace')
  assert.equal(subject?.kind, 'new-articles')
  const footer = filter.discoverScholarAuthor({
    subject: 'New articles', text: '',
    html: '<p>Scholar alert</p><a href="https://example.org/stop-following">Stop following Ada Lovelace</a>',
  }, followed)
  assert.equal(footer?.name, 'Ada Lovelace')
  assert.equal(footer?.evidence.startsWith('footer:'), true)
  assert.equal(filter.discoverScholarAuthor({ subject: 'machine learning - new articles', text: '' }, followed), undefined)
  const aliases = filter.generateAuthorAliases('Alice Y. Ting')
  assert.ok(aliases.includes('A. Y. Ting'))
  assert.ok(aliases.includes('AY Ting'))
  assert.deepEqual(filter.matchAuthor('a.y. ting', followed)?.name, 'Alice Y. Ting')
})

test('黑名单覆盖白名单与自动发现，被Hard-filter邮件不进入正文解析', () => {
  const ignored = filter.parseAuthorBook({ authors: [{ name: 'A. Y. Ting', aliases: ['Alice Y. Ting'], addedAt: '2026-01-01T00:00:00.000Z', source: 'manual' }] })
  assert.equal(filter.classifyScholarSubject('Alice Y. Ting - new articles', followed, ignored).reason, 'ignored-author')
  assert.equal(filter.discoverScholarAuthor({ subject: 'AY Ting - new articles', text: '' }, followed, ignored), undefined)
  const parsed = filter.parseScholarMessage({ subject: '推荐文章：Alice Y. Ting', text: 'https://example.org/should-not-be-read', html: '<script>globalThis.pwned = true</script>' }, followed, ignored)
  assert.equal(parsed.papers.length, 0)
  assert.equal(parsed.subject.reason, 'recommended-or-related')
  assert.equal(globalThis.pwned, undefined)
})

test('HTML 仅作为不可信文本解析，Scholar 重定向与 byline 能提取公开论文', () => {
  const html = `
    <script>globalThis.pwned = true</script><style>.bad{display:none}</style>
    <h3><a href="https://scholar.google.com/scholar_url?url=https%3A%2F%2Fexample.org%2Fpaper-1">Novel proximity mapping reveals subcellular RNA organization</a></h3>
    <div>A Y Ting, J. Doe - Methods Journal, 2026</div>
    <div>公开摘要片段：仅用于测试结构化解析。</div>
    <a href="https://example.org/unsubscribe">Unsubscribe</a>`
  const parsed = filter.parseScholarMessage({ subject: 'Alice Y. Ting - new articles', text: '', html }, followed, empty)
  assert.equal(parsed.subject.accepted, true)
  assert.equal(parsed.papers.length, 1, JSON.stringify(parsed))
  assert.equal(parsed.papers[0].title, 'Novel proximity mapping reveals subcellular RNA organization')
  assert.equal(parsed.papers[0].originalUrl, undefined) // PersonalPaper fields are created by the application, never by raw mail.
  assert.equal(parsed.papers[0].url, 'https://example.org/paper-1')
  assert.equal(parsed.papers[0].matchedAuthor, 'Alice Y. Ting')
  assert.equal(parsed.papers[0].relation, 'authored')
  assert.match(parsed.papers[0].abstract, /公开摘要片段/)
  assert.equal(parsed.papers[0].abstract.includes('<script>'), false)
  assert.equal(globalThis.pwned, undefined)
})

test('新引用必须有 Cites 证据，截断与 HTML 节点都有界', () => {
  const html = '<h3><a href="https://example.org/citing-paper">A citing paper with a verified original title</a></h3><div>J. Doe - Journal, 2026</div><div>Cites: Efficient proximity labeling in living cells and organisms with TurboID</div>'
  const parsed = filter.parseScholarMessage({ subject: 'Alice Y. Ting - new citations', text: '', html }, followed)
  assert.equal(parsed.papers[0]?.relation, 'citing')
  assert.equal(parsed.papers[0]?.matchedAuthor, 'Alice Y. Ting')
  assert.match(parsed.papers[0]?.citedOriginalTitle ?? '', /TurboID/)
  const inert = filter.inertMailText('<p>' + 'x'.repeat(2 * 1024 * 1024 + 10) + '</p>')
  assert.equal(inert.truncated, true)
  assert.ok(inert.nodes <= filter.MAX_HTML_NODES)
  assert.ok(Buffer.byteLength(inert.text, 'utf8') <= 250_000)
})
