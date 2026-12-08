import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadPersonal } from './personal-testkit.test.mjs'

const { parsePaperAnalysisJson, assertEvidenceClaims, cleanPaperTitle, PublicMetadataClient } = await loadPersonal('analysis')
const { boundedResponseText } = await loadPersonal('http')
const valid = {
  oneSentence: '这是一段中文摘要。', background: '研究背景。', scientificQuestion: '科学问题是什么？',
  findings: ['发现一。'], methodsAndEvidence: ['公开摘要提供的方法与证据。'],
  experimentIdeas: ['建议独立验证。'], keywords: ['关键词'], limitations: ['仅摘要证据。'], score: 87,
}

test('Agent schema 兼容成熟版字段并能容忍空数组/多余字段', () => {
  assert.deepEqual(parsePaperAnalysisJson(JSON.stringify(valid)), valid)
  assert.deepEqual(parsePaperAnalysisJson('```json\n' + JSON.stringify(valid) + '\n```'), valid)
  assert.deepEqual(parsePaperAnalysisJson('分析如下：' + JSON.stringify(valid)), valid)
  assert.deepEqual(parsePaperAnalysisJson(JSON.stringify(valid) + '\n额外文本'), valid)
  const mature = {
    oneSentence: '中文摘要。', background: '背景。', scientificQuestion: '问题？',
    findings: [], methodsAndEvidence: ['摘要证据。'], innovations: ['创新点。'], limitations: [],
    relevance: '与研究方向相关。', experimentIdeas: [], tags: ['关键词'], relevanceScore: 62,
  }
  const parsed = parsePaperAnalysisJson(JSON.stringify(mature))
  assert.equal(parsed.score, 62)
  assert.deepEqual(parsed.keywords, ['关键词'])
  assert.equal(parsed.findings.length, 1)
  const extra = parsePaperAnalysisJson(JSON.stringify({ ...valid, unexpected: 'ignored' }))
  assert.equal(extra.score, 87)
  assert.equal(parsePaperAnalysisJson(JSON.stringify({ ...valid, score: 0 })).score, 0)
  assert.equal(parsePaperAnalysisJson(JSON.stringify({ ...valid, score: 100 })).score, 100)
  assert.equal(parsePaperAnalysisJson(JSON.stringify({ ...valid, score: '91' })).score, 91)
  for (const raw of ['{not json}', JSON.stringify({ ...valid, oneSentence: 'English only summary.' })]) {
    assert.throws(() => parsePaperAnalysisJson(raw), /JSON|字段|字符串|中文/)
  }
  assert.equal(parsePaperAnalysisJson(JSON.stringify({ ...valid, scientificQuestion: 42 })).scientificQuestion, '')
  const long = parsePaperAnalysisJson(JSON.stringify({ ...valid, keywords: Array.from({ length: 40 }, (_, index) => 'k' + index), findings: [] }))
  assert.equal(long.keywords.length, 10)
  assert.equal(long.findings.length, 1)
  const deduped = parsePaperAnalysisJson(JSON.stringify({ ...valid, keywords: ['BET', 'bet', 'BET ', 'NSCLC', 'BRD2'] }))
  assert.deepEqual(deduped.keywords, ['BET', 'NSCLC', 'BRD2'])
  for (const score of [-1, 101, 'high']) assert.throws(() => parsePaperAnalysisJson(JSON.stringify({ ...valid, score })), /score/)
  const missing = { ...valid }; delete missing.oneSentence
  assert.throws(() => parsePaperAnalysisJson(JSON.stringify(missing)), /oneSentence/)
})

test('没有全文证据时只拒绝肯定式全文声明', () => {
  assert.doesNotThrow(() => assertEvidenceClaims(valid, 'abstract'))
  const claim = { ...valid, methodsAndEvidence: ['我已阅读全文，因此结论充分。'] }
  assert.throws(() => assertEvidenceClaims(claim, 'abstract'), /全文/)
  assert.throws(() => assertEvidenceClaims({ ...valid, background: '基于全文证据。' }, 'metadata'), /全文/)
  assert.doesNotThrow(() => assertEvidenceClaims(claim, 'fulltext'))
  // Cautious negations must not invalidate an otherwise usable analysis (the real production failure).
  assert.doesNotThrow(() => assertEvidenceClaims({ ...valid, limitations: ['不能声称已阅读全文；仅基于摘要片段。'] }, 'abstract'))
  assert.doesNotThrow(() => assertEvidenceClaims({ ...valid, limitations: ['未获得原文全文，无法核实实验数值。'] }, 'email_snippet'))
  assert.doesNotThrow(() => assertEvidenceClaims({ ...valid, methodsAndEvidence: ['没有全文证据，仅按题录分析。'] }, 'metadata'))
  assert.doesNotThrow(() => assertEvidenceClaims({ ...valid, limitations: ['其他肿瘤类型的机制需以全文证据分级为准。'] }, 'abstract'))
})

test('Scholar 标题前缀在查询前被完整剥离', () => {
  assert.equal(cleanPaperTitle('[HTML] A paper title'), 'A paper title')
  assert.equal(cleanPaperTitle('[PDF] [BOOK] A paper title'), 'A paper title')
  assert.equal(cleanPaperTitle('[CITATION] Resistance to BET Inhibitors in NSCLC'), 'Resistance to BET Inhibitors in NSCLC')
  assert.equal(cleanPaperTitle('  [HTML][PDF]  Title  '), 'Title')
  assert.equal(cleanPaperTitle('[C] A citation-only entry'), 'A citation-only entry')
})

test('元数据查询发送清洗后的标题并回填期刊/日期/DOI', async () => {
  const requests = []
  const fakeFetch = async (url) => {
    const href = String(url)
    requests.push(decodeURIComponent(href))
    if (href.includes('api.crossref.org')) {
      return new Response(JSON.stringify({ message: { items: [{
        DOI: '10.1000/test', title: ['A clean title'], author: [{ given: 'Ada', family: 'Lovelace' }],
        'container-title': ['Journal of Tests'], published: { 'date-parts': [[2026, 11, 28]] },
        abstract: '<jats:p>A public abstract.</jats:p>', URL: 'https://doi.org/10.1000/test', type: 'journal-article',
      }] } }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (href.includes('api.openalex.org')) {
      return new Response(JSON.stringify({ results: [{
        doi: 'https://doi.org/10.1000/test', display_name: 'A clean title',
        authorships: [{ author: { display_name: 'Ada Lovelace' }, is_corresponding: true }],
        primary_location: { source: { display_name: 'Journal of Tests' }, landing_page_url: 'https://example.test/paper' },
        publication_date: '2026-11-28', type: 'article',
      }] }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return new Response(JSON.stringify({ esearchresult: { idlist: [] } }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const client = new PublicMetadataClient({ fetch: fakeFetch })
  const enriched = await client.enrich({ title: '[HTML] A clean title', doi: '', originalUrl: '' })
  assert.equal(enriched.title, 'A clean title')
  assert.equal(enriched.journal, 'Journal of Tests')
  assert.equal(enriched.publishedAt, '2026-11-28')
  assert.equal(enriched.doi, '10.1000/test')
  assert.equal(enriched.abstract, 'A public abstract.')
  assert.ok(requests.every(item => !/\[HTML\]|\[PDF\]|\[CITATION\]/.test(item)))
  assert.ok(requests.some(item => /query.bibliographic=A\+clean\+title/.test(item)))
})

test('公共元数据响应保持 UTF-8 限流，不再依赖独立 OAuth 模块', async () => {
  assert.equal(await boundedResponseText(new Response('公开元数据'), 100), '公开元数据')
  await assert.rejects(boundedResponseText(new Response('too large'), 3), /超出安全大小/)
  assert.equal(typeof boundedResponseText, 'function')
})
