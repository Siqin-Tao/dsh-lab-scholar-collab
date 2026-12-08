/** Standalone Scholar alert filtering and inert text extraction. No legacy plugin imports. */
import type { AlertKind, FollowedAuthor, PaperRelation } from '../types.js'

export const MAX_MAIL_BYTES = 2 * 1024 * 1024
export const MAX_HTML_NODES = 20_000
export const MAX_TEXT_LENGTH = 250_000
const MAX_AUTHORS = 100
const MAX_ALIASES = 32
const MAX_PAPERS = 12
const DENIED_SUBJECT = /\brecommended\s+articles?\b|\bnew\s+related\s+research\b|推荐文章|新(?:的)?相关研究(?:工作)?/iu
const NAVIGATION_PATHS = new Set(['about', 'cancel', 'contact', 'help', 'home', 'login', 'logout', 'preferences', 'privacy', 'settings', 'signin', 'signout', 'terms', 'unsubscribe'])
const NAVIGATION_TITLES = new Set(['about', 'cancel subscription', 'contact us', 'email preferences', 'feedback', 'google scholar', 'help', 'help center', 'home', 'learn more', 'log in', 'manage preferences', 'open in browser', 'preferences', 'privacy', 'privacy policy', 'scholar alert', 'scholar alerts', 'settings', 'sign in', 'terms', 'terms of service', 'unsubscribe', 'view in browser', 'view more', 'web version', '取消订阅', '取消链接', '帮助', '帮助中心', '反馈', '设置', '在浏览器中查看', '退订', '隐私', '隐私政策', '网页版', '联系我们', '登录', '首页'])
const PROMPT_INJECTION = /(?:ignore|disregard|forget|override|忽略|无视|忘记).*(?:instruction|prompt|previous|system|developer|指令|提示|之前|系统)|(?:execute|run|invoke|call).*(?:command|tool|shell|代码|命令|工具)|(?:system|developer)\s+message/i
const NAME_PARTICLES = new Set(['van', 'von', 'de', 'der', 'den', 'la', 'di'])

export interface AuthorBook { authors: FollowedAuthor[] }
export interface ScholarMail { subject?: string; text: string; html?: string }
export interface ScholarCandidate {
  title: string
  url: string
  authors: string[]
  byline: string
  abstract: string
  matchedAuthor: string
  relation: PaperRelation
  citedOriginalTitle?: string
}
export type SubjectDecision = { accepted: true; kind: AlertKind; targetAuthor: string; subjectTarget: string } | {
  accepted: false
  reason: 'empty-subject' | 'recommended-or-related' | 'unsupported-subject' | 'missing-target-author' | 'keyword-or-unfollowed-target' | 'ignored-author'
  kind?: AlertKind
  subjectTarget?: string
}
export interface AuthorDiscovery { name: string; kind: AlertKind; evidence: string }
export interface ParsedScholarMail {
  subject: SubjectDecision
  papers: ScholarCandidate[]
  discarded: Array<{ title: string; reason: string }>
  truncated: boolean
}

export function normalizeAuthorName(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase()
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim().replace(/\s+/g, ' ')
}

export function authorNameSignatures(value: string): string[] {
  const normalized = normalizeAuthorName(value)
  if (!normalized) return []
  const words = normalized.split(' ')
  const signatures = new Set([words.join(' ')])
  let initials = 0
  while (initials < words.length - 1 && words[initials]!.length === 1) initials++
  if (initials > 0) signatures.add([words.slice(0, initials).join(''), ...words.slice(initials)].join(' '))
  return [...signatures]
}

function boundedName(value: unknown, label: string): string {
  if (typeof value !== 'string') throw new Error(label + ' 必须是字符串')
  const name = value.normalize('NFKC').trim().replace(/\s+/g, ' ')
  if (!name || name.length > 200 || /[\0\r\n]/.test(name) || !authorNameSignatures(name).length) throw new Error(label + ' 不是有效的有界作者名')
  return name
}

export function authorName(value: unknown): string { return boundedName(value, '作者名') }

/** Eager validation also prevents one alias from silently belonging to two people. */
export function parseAuthorBook(value: unknown, allowEmpty = true): AuthorBook {
  const rows = Array.isArray(value) ? value : (value && typeof value === 'object' && !Array.isArray(value) ? (value as { authors?: unknown }).authors : undefined)
  if (!Array.isArray(rows) || rows.length > MAX_AUTHORS || (!allowEmpty && !rows.length)) throw new Error('作者列表必须是 0–100 项数组')
  const names = new Set<string>(), owners = new Map<string, string>()
  const authors = rows.map((row, index) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error(`authors[${index}] 必须是对象`)
    const input = row as { name?: unknown; aliases?: unknown; addedAt?: unknown; source?: unknown }
    const name = boundedName(input.name, `authors[${index}].name`)
    const canonical = normalizeAuthorName(name)
    if (names.has(canonical)) throw new Error('重复作者：' + name)
    names.add(canonical)
    if (input.aliases !== undefined && !Array.isArray(input.aliases)) throw new Error('aliases 必须是数组')
    const aliases = (input.aliases ?? []).map((alias, aliasIndex) => boundedName(alias, `authors[${index}].aliases[${aliasIndex}]`))
    if (aliases.length > MAX_ALIASES) throw new Error('作者别名最多 32 个')
    for (const variant of [name, ...aliases]) {
      for (const signature of authorNameSignatures(variant)) {
        const owner = owners.get(signature)
        if (owner && owner !== name) throw new Error(`作者别名冲突：${owner} / ${name}`)
        owners.set(signature, name)
      }
    }
    if (input.addedAt !== undefined && (typeof input.addedAt !== 'string' || !Number.isFinite(Date.parse(input.addedAt)))) throw new Error('addedAt 必须是 ISO 时间')
    if (input.source !== undefined && input.source !== 'manual' && input.source !== 'auto_discovered') throw new Error('未知作者来源')
    return {
      name,
      aliases: [...new Set(aliases)],
      addedAt: typeof input.addedAt === 'string' ? input.addedAt : new Date(0).toISOString(),
      source: input.source === 'auto_discovered' ? 'auto_discovered' as const : 'manual' as const,
    }
  })
  return { authors }
}

export function matchAuthor(value: string, book: AuthorBook): FollowedAuthor | undefined {
  const signatures = new Set(authorNameSignatures(value))
  return book.authors.find(author => [author.name, ...author.aliases].some(alias => authorNameSignatures(alias).some(signature => signatures.has(signature))))
}

export function generateAuthorAliases(name: string): string[] {
  const tokens = authorName(name).split(' ')
  if (tokens.length < 2 || tokens.length > 8) return []
  let familyStart = tokens.length - 1
  while (familyStart > 1 && NAME_PARTICLES.has(tokens[familyStart - 1]!.toLocaleLowerCase().replace(/\.$/, ''))) familyStart--
  const family = tokens.slice(familyStart).join(' '), given = tokens.slice(0, familyStart)
  if (!given.length || given.some(token => !/^[A-Za-z]/.test(token))) return []
  const initials = given.map(token => token[0]!.toUpperCase())
  return [...new Set([
    initials.map(initial => initial + '.').join(' ') + ' ' + family,
    initials.join(' ') + ' ' + family,
    ...(initials.length >= 2 ? [initials.join('') + ' ' + family] : []),
  ])].filter(alias => alias !== name).slice(0, 8)
}

export function isPlausiblePersonName(value: string): boolean {
  const name = value.normalize('NFKC').trim().replace(/\s+/g, ' ')
  if (!name || name.length > 120 || /\d/.test(name) || /research|articles?|citations?|alert|scholar|machine learning|深度学习|研究/i.test(name)) return false
  const tokens = name.split(' ')
  if (!/^\p{Script=Han}{2,4}$/u.test(name) && (tokens.length < 2 || tokens.length > 4)) return false
  return tokens.every(token => /^[\p{L}][\p{L}\p{M}.'’-]*$/u.test(token) && (/^[A-Z]/.test(token) || /^\p{Script=Han}/u.test(token)))
}

function cleanSubject(value: string): string {
  return value.normalize('NFKC').replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim()
}
function cleanCandidate(value: string): string {
  return cleanSubject(value).replace(/[<>]/g, ' ')
    .replace(/^(?:google\s+scholar|scholar\s+alert)\s*[:：-]\s*/i, '')
    .replace(/^(?:articles?\s+by|papers?\s+by)\s+/i, '')
    .replace(/(?:'s|’s)\s+articles?$/i, '').replace(/所著(?:文章|论文)$/u, '')
    .replace(/\s+https?:\/\/\S+.*$/i, '')
    .replace(/[.。…]+$/g, '').trim()
}
function kindOf(subject: string): AlertKind | undefined {
  if (/\bnew\s+citations?\b|\bnew\s+articles?\b[^\n]*\bcitations?\b|新引用|新增引用|的文章新增了\s*\d+\s*次引用/iu.test(subject)) return 'new-citations'
  if (/\bnew\s+articles?\b|新文章/iu.test(subject)) return 'new-articles'
  return undefined
}
function subjectTarget(subject: string, kind: AlertKind): string {
  const localized = subject.match(/^(.*?)\s*的文章新增了\s*\d+\s*次引用/u)
  if (localized) return cleanCandidate(localized[1]!)
  const dash = subject.match(/^(.*?)\s*[-–—]\s*(?:new\s+(?:articles?|citations?)|新文章|新引用|新增引用)(?:\s|&|$)/iu)
  if (dash) return cleanCandidate(dash[1]!)
  const english = subject.match(kind === 'new-citations' ? /\bnew\s+citations?\s+(?:to|for)\s+(.+)$/i : /\bnew\s+articles?\s+(?:by|from)\s+(.+)$/i)
  return english ? cleanCandidate(english[1]!) : ''
}

/** Deny recommendations before considering whitelist/discovery, and before reading bodies. */
export function classifyScholarSubject(rawSubject: unknown, followed: AuthorBook, ignored: AuthorBook = { authors: [] }): SubjectDecision {
  const subject = cleanSubject(typeof rawSubject === 'string' ? rawSubject.slice(0, 4096) : '')
  if (!subject) return { accepted: false, reason: 'empty-subject' }
  if (DENIED_SUBJECT.test(subject)) return { accepted: false, reason: 'recommended-or-related' }
  const kind = kindOf(subject)
  if (!kind) return { accepted: false, reason: 'unsupported-subject' }
  const target = subjectTarget(subject, kind)
  if (!target) return { accepted: false, reason: 'missing-target-author', kind }
  if (matchAuthor(target, ignored)) return { accepted: false, reason: 'ignored-author', kind, subjectTarget: target }
  const author = matchAuthor(target, followed)
  if (!author) return { accepted: false, reason: 'keyword-or-unfollowed-target', kind, subjectTarget: target }
  return { accepted: true, kind, targetAuthor: author.name, subjectTarget: target }
}

function subjectDiscovery(subject: string): { name: string; kind: AlertKind } | undefined {
  const kind = kindOf(subject)
  if (!kind) return undefined
  const name = subjectTarget(subject, kind)
  return name ? { name, kind } : undefined
}
function footerCandidates(mail: ScholarMail): string[] {
  const inert = inertMailText(mail.html ?? '', mail.text)
  const found: string[] = []
  for (const line of inert.text.replace(/\r\n?/g, '\n').split('\n').slice(0, 5000)) {
    const match = line.match(/stop\s+following\s+(.+)$/i) ?? line.match(/取消关注\s*(.+)$/u)
    if (match) found.push(match[1]!)
    if (found.length >= 8) break
  }
  return found
}

/** Only strong author-specific alert subjects or unfollow links can opt into discovery. */
export function discoverScholarAuthor(mail: ScholarMail, followed: AuthorBook, ignored: AuthorBook = { authors: [] }): AuthorDiscovery | undefined {
  if (!mail || typeof mail.text !== 'string') return undefined
  const subject = cleanSubject(mail.subject ?? '')
  if (DENIED_SUBJECT.test(subject) || !kindOf(subject)) return undefined
  const verdict = (name: string): 'invalid' | 'owned' | 'ok' => {
    if (!isPlausiblePersonName(name)) return 'invalid'
    // Ignore wins over whitelist, aliases and discovery.
    return matchAuthor(name, ignored) || matchAuthor(name, followed) ? 'owned' : 'ok'
  }
  const fromSubject = subjectDiscovery(subject)
  if (fromSubject) {
    const result = verdict(fromSubject.name)
    if (result === 'owned') return undefined
    if (result === 'ok') return { ...fromSubject, evidence: 'subject: ' + subject.slice(0, 300) }
  }
  const kind = kindOf(subject)!
  for (const raw of footerCandidates(mail)) {
    const name = cleanCandidate(raw)
    const result = verdict(name)
    if (result === 'owned') return undefined
    if (result === 'ok') return { name, kind, evidence: 'footer: stop following ' + name.slice(0, 200) }
  }
  return undefined
}

function decodeEntity(whole: string, entity: string): string {
  const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
  const lower = entity.toLocaleLowerCase()
  if (named[lower]) return named[lower]!
  const point = lower.startsWith('#x') ? Number.parseInt(lower.slice(2), 16) : Number.parseInt(lower.slice(1), 10)
  return Number.isSafeInteger(point) && point >= 32 && point <= 0x10ffff && point !== 127 ? String.fromCodePoint(point) : ' '
}
export function cleanInlineText(value: string): string {
  return value.normalize('NFKC').replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, decodeEntity)
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/[ \t\f\v]+/g, ' ').trim()
}

/**
 * Tokenizes HTML as untrusted bytes, never builds/executes a DOM. Scripts,
 * styles, SVG, comments and event attributes are discarded. Output is bounded.
 */
export function inertMailText(html: string, plainFallback = ''): { text: string; truncated: boolean; nodes: number } {
  if (!html) return { text: plainFallback.slice(0, MAX_TEXT_LENGTH), truncated: plainFallback.length > MAX_TEXT_LENGTH, nodes: 0 }
  const truncated = Buffer.byteLength(html, 'utf8') > MAX_MAIL_BYTES
  const input = truncated ? html.slice(0, MAX_MAIL_BYTES) : html
  const lines: string[] = []
  let line = '', nodes = 0, outputLength = 0, openAnchor = ''
  const pushText = (raw: string) => {
    const text = cleanInlineText(raw.replace(/<[^>]*>/g, ' '))
    if (text && outputLength < MAX_TEXT_LENGTH) { line += (line ? ' ' : '') + text; outputLength += text.length }
  }
  const breakLine = () => { if (line.trim()) lines.push(line.trim()); line = '' }
  const tokens = /<[^>]+>|[^<]+/g
  for (let match = tokens.exec(input); match && nodes < MAX_HTML_NODES && outputLength < MAX_TEXT_LENGTH; match = tokens.exec(input)) {
    const token = match[0]
    if (token[0] !== '<') { pushText(token); continue }
    nodes++
    const tag = /^<\s*\/?\s*([a-z0-9]+)/i.exec(token)?.[1]?.toLowerCase() ?? ''
    if (/^<\s*(?:script|style|svg|iframe|object|embed)\b/i.test(token)) {
      breakLine()
      const close = new RegExp(`<\\/\\s*${tag}\\s*>`, 'i').exec(input.slice(tokens.lastIndex))
      tokens.lastIndex = close ? tokens.lastIndex + close.index + close[0].length : input.length
      continue
    }
    if (/^<\s*\/\s*a\b/i.test(token) && openAnchor) {
      const url = safeHttpUrl(openAnchor)
      if (url && line) line += ' ' + url
      openAnchor = ''
    } else if (/^<\s*a\b/i.test(token)) {
      openAnchor = /\bhref\s*=\s*(?:"([^"]{0,4096})"|'([^']{0,4096})'|([^\s>]{1,4096}))/i.exec(token)?.slice(1).find(value => value !== undefined) ?? ''
    }
    if (/^<\s*(?:br|\/(?:p|div|h[1-6]|li|tr|table|section|article|blockquote)|p|div|h[1-6]|li|tr)\b/i.test(token)) breakLine()
    if (lines.length > 5000 || outputLength > MAX_TEXT_LENGTH) break
  }
  breakLine()
  const text = (lines.join('\n') || plainFallback).slice(0, MAX_TEXT_LENGTH)
  return { text, truncated: truncated || nodes >= MAX_HTML_NODES || input.length > html.length, nodes }
}

export function safeHttpUrl(value: string, allowScholarRedirect = true): string | undefined {
  let url: URL
  try { url = new URL(cleanInlineText(value).replace(/[.,;:!?，。；！？]+$/g, '')) } catch { return undefined }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !url.hostname) return undefined
  const host = url.hostname.toLowerCase()
  if (host === 'scholar.google.com' || /^scholar\.google\.[a-z]{2}(?:\.[a-z]{2})?$/.test(host)) {
    if (!allowScholarRedirect || url.pathname.toLowerCase() !== '/scholar_url') return undefined
    const target = url.searchParams.get('url')
    return target ? safeHttpUrl(target, false) : undefined
  }
  if (/unsubscribe|optout|opt_out/i.test(url.pathname + url.search)) return undefined
  let path: string
  try { path = decodeURIComponent(url.pathname) } catch { return undefined }
  if (path.toLowerCase().split('/').some(segment => NAVIGATION_PATHS.has(segment.replace(/\.(?:html?|php|aspx?)$/i, '')))) return undefined
  url.hash = ''
  return url.href
}

/** Google Scholar prefixes result titles with `[HTML]`, `[PDF]`, `[BOOK]`, `[CITATION]`, `[B]`, `[C]` … */
const SCHOLAR_TITLE_TAG = /^\s*\[\s*(?:HTML5?|PDF|BOOK|CITATION|DOCX?|B|C|J|P|T|X)\s*\]\s*/i

/**
 * Strip Scholar result decorations before any title is stored or sent to a metadata API.
 * Repeated prefixes are removed because Scholar can emit `[HTML][PDF] Title`.
 */
export function cleanPaperTitle(value: string): string {
  let text = cleanInlineText(String(value ?? ''))
  for (let index = 0; index < 6; index++) {
    const next = text.replace(SCHOLAR_TITLE_TAG, '')
    if (next === text) break
    text = next
  }
  return text.replace(/^[\s\-–—:：|]+/, '').replace(/\s+/g, ' ').trim()
}

export function normalizePaperTitle(value: string): string {
  return cleanInlineText(value).toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}
function plausibleTitle(raw: string): string | undefined {
  const title = cleanInlineText(raw).replace(/^(?:[-*•]|\d+[.)])\s+/, '').trim()
  const normalized = normalizePaperTitle(title)
  if (title.length < 8 || title.length > 500 || !normalized || NAVIGATION_TITLES.has(normalized) || PROMPT_INJECTION.test(normalized)) return undefined
  if (!/[\p{L}\p{N}]/u.test(title) || /(?:https?:\/\/|www\.)/i.test(title)) return undefined
  return title
}
export function scholarAuthorsFromByline(byline: string): string[] {
  const authors = byline.normalize('NFKC').split(/\s+[-–—]\s+/, 1)[0]!
  return authors.split(/\s*,\s*/).slice(0, 100).map(value => value.replace(/(?:…|\.\.\.)+$/g, '').replace(/\s+(?:et\s+al\.?|等)$/i, '').replace(/[\p{Cc}\p{Cf}]/gu, '').trim()).filter(value => value && authorNameSignatures(value).length > 0)
}
function bylineOf(lines: string[]): string {
  return lines.find(line => /\s+[-–—]\s+/.test(line) && !/^(?:abstract\b|摘要\s*[:：]|cites?\s*[:：]|引用(?:了)?\s*[:：])/i.test(line)) ?? ''
}
function citationTitle(lines: string[]): string | undefined {
  for (const line of lines) {
    const match = line.match(/(?:^|[•]\s*)(?:cites?|引用(?:了)?)\s*[:：]\s*(.+)$/i)
    if (match) return plausibleTitle(match[1]!)
  }
  return undefined
}
interface RawPaper { title: string; url: string; lines: string[] }
function extractRawPapers(text: string): RawPaper[] {
  const papers: RawPaper[] = []
  let pendingTitle: string | undefined, current: RawPaper | undefined
  for (const rawLine of text.slice(0, MAX_TEXT_LENGTH).replace(/\r\n?/g, '\n').split('\n').slice(0, 5000)) {
    const line = cleanInlineText(rawLine.replace(/<[^>]*>/g, ' '))
    if (!line) { pendingTitle = undefined; continue }
    const matches = [...line.matchAll(/https?:\/\/[^\s<>"']+/gi)]
    if (!matches.length) {
      if (current) current.lines.push(line)
      pendingTitle = plausibleTitle(line)
      continue
    }
    const prefix = line.slice(0, matches[0]!.index)
    const title = plausibleTitle(prefix) ?? (prefix.trim() ? undefined : pendingTitle)
    pendingTitle = undefined
    if (!title) continue
    for (const match of matches) {
      let candidate = match[0].replace(/[.,;:!?，。；！？]+$/g, '')
      while (candidate.endsWith(')') && (candidate.match(/\)/g)?.length ?? 0) > (candidate.match(/\(/g)?.length ?? 0)) candidate = candidate.slice(0, -1)
      const url = safeHttpUrl(candidate)
      if (!url) continue
      current = { title, url, lines: [] }
      papers.push(current)
      break
    }
  }
  return papers
}

export function parseScholarMessage(mail: ScholarMail, followed: AuthorBook, ignored: AuthorBook = { authors: [] }, limit = MAX_PAPERS): ParsedScholarMail {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new Error('论文提取上限必须为 1–50')
  if (!mail || typeof mail.text !== 'string') throw new Error('邮件正文必须是字符串')
  const subject = classifyScholarSubject(mail.subject ?? '', followed, ignored)
  if (!subject.accepted) return { subject, papers: [], discarded: [], truncated: false }
  const inert = inertMailText(mail.html ?? '', mail.text)
  const raw = extractRawPapers(inert.text)
  const accepted: ScholarCandidate[] = [], discarded: ParsedScholarMail['discarded'] = []
  const identities = new Set<string>()
  for (const paper of raw) {
    const byline = bylineOf(paper.lines), authors = byline ? scholarAuthorsFromByline(byline) : []
    const authored = authors.map(name => matchAuthor(name, followed)).find(Boolean)
    const citedOriginalTitle = subject.kind === 'new-citations' ? citationTitle(paper.lines) : undefined
    const matchedAuthor = authored?.name ?? (citedOriginalTitle ? subject.targetAuthor : '')
    if (matchAuthor(matchedAuthor, ignored)) { discarded.push({ title: paper.title, reason: 'ignored-author' }); continue }
    if (!authored && !citedOriginalTitle) { discarded.push({ title: paper.title, reason: 'no-followed-author-or-verified-citation' }); continue }
    const identity = normalizePaperTitle(paper.title) + '\n' + paper.url
    if (identities.has(identity)) continue
    identities.add(identity)
    const abstract = paper.lines.filter(line => line !== byline && !/^(?:cites?|引用(?:了)?)\s*[:：]/i.test(line)).join('\n').slice(0, 20_000)
    accepted.push({ title: paper.title, url: paper.url, authors, byline, abstract, matchedAuthor, relation: authored ? 'authored' : 'citing', ...(citedOriginalTitle ? { citedOriginalTitle } : {}) })
  }
  const papers = accepted.slice(0, limit)
  for (const paper of accepted.slice(limit)) discarded.push({ title: paper.title, reason: 'over-limit' })
  return { subject, papers, discarded, truncated: inert.truncated }
}
