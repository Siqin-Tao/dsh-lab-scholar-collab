import type {
  ClusterResult,
  LabMember,
  PaperAnnotation,
  RunMode,
  SharedPaper,
  TeamSnapshot,
  TopicCluster,
} from '../types.js'
import { safeMemberId } from '../types.js'
import { text } from '../atomic-json.js'

export const TEAM_SCHEMA_VERSION = 'dsh-lab-scholar-collab.team.v1'
export const MAX_ANNOTATION_LENGTH = 4000
export const MAX_SHARE_NOTE_LENGTH = 2000

export interface TeamData {
  members: LabMember[]
  clusters: TopicCluster[]
  sharedPapers: SharedPaper[]
  annotations: PaperAnnotation[]
}

export interface InsertPaperResult {
  paper: SharedPaper
  inserted: boolean
}

export interface ClaimResult {
  ok: boolean
  claimedByMemberId: string | null
  message: string
}

/** All implementations scope every operation to one configured lab space. */
export interface TeamStore {
  readonly mode: RunMode
  readonly labSpaceId: string
  snapshot(): Promise<TeamData>
  upsertMember(member: LabMember): Promise<LabMember>
  upsertPaper(paper: SharedPaper): Promise<InsertPaperResult>
  claim(memberId: string, paperId: string, claim: boolean): Promise<ClaimResult>
  addAnnotation(annotation: PaperAnnotation): Promise<PaperAnnotation>
  replaceClusters(result: ClusterResult): Promise<void>
  close?(): Promise<void>
}

export interface SupabaseStoreOptions {
  url: string
  anonKey: string
  labSpaceId: string
  /** Test seam only; production uses the Host/Node native fetch implementation. */
  fetch?: typeof globalThis.fetch
}

/** A same-path queue also serializes independent application instances in this process. */
const pathQueues = new Map<string, Promise<unknown>>()

export async function withPathLock<T>(path: string, operation: () => Promise<T>): Promise<T> {
  const previous = pathQueues.get(path) ?? Promise.resolve()
  const current = previous.then(operation, operation)
  pathQueues.set(path, current)
  try {
    return await current
  } finally {
    if (pathQueues.get(path) === current) pathQueues.delete(path)
  }
}

export function requireLabSpaceId(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(value)) {
    throw new Error('labSpaceId 只允许 1–64 位字母、数字、下划线或连字符')
  }
  return value
}

export function requireEntityId(value: unknown, field: string): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(value)) {
    throw new Error(`${field} 不是安全 ID`)
  }
  return value
}

export function requireText(value: unknown, field: string, max: number, allowEmpty = false): string {
  const result = text(value, max)
  if (!allowEmpty && !result) throw new Error(`${field} 不能为空`)
  return result
}

export function requireTimestamp(value: unknown, field = '时间'): string {
  const result = requireText(value, field, 40)
  if (!Number.isFinite(Date.parse(result))) throw new Error(`${field} 不是有效时间`)
  return new Date(result).toISOString()
}

export function memberForSpace(member: LabMember, labSpaceId: string): LabMember {
  const id = safeMemberId(member?.id)
  if (member.labSpaceId !== requireLabSpaceId(labSpaceId)) throw new Error('成员不属于当前 lab space')
  return {
    id,
    labSpaceId,
    displayName: requireText(member.displayName, '成员显示名', 80),
    avatarChar: requireText(member.avatarChar, '成员头像字符', 8),
    avatarColor: requireColor(member.avatarColor),
    researchFocus: requireText(member.researchFocus, '研究方向', 4000, true),
    createdAt: requireTimestamp(member.updatedAt ?? member.createdAt),
    updatedAt: requireTimestamp(member.updatedAt ?? member.createdAt),
  }
}

export function annotationForSpace(annotation: PaperAnnotation, labSpaceId: string): PaperAnnotation {
  return {
    id: requireEntityId(annotation?.id, 'annotationId'),
    labSpaceId: requireSameSpace(annotation.labSpaceId, labSpaceId),
    paperId: requireEntityId(annotation.paperId, 'paperId'),
    memberId: safeMemberId(annotation.memberId),
    memberName: requireText(annotation.memberName, '批注成员名', 80),
    content: requireText(annotation.content, '批注内容', MAX_ANNOTATION_LENGTH),
    createdAt: requireTimestamp(annotation.createdAt),
  }
}

export function normalizeClusterKey(value: unknown): string {
  const key = requireText(value, 'clusterKey', 64)
  if (!/^[A-Za-z0-9_-]+$/.test(key)) throw new Error('clusterKey 只允许字母、数字、下划线或连字符')
  return key
}

export function requireColor(value: unknown): string {
  const color = requireText(value, '颜色', 7)
  if (!/^#[0-9A-Fa-f]{6}$/.test(color)) throw new Error('颜色必须是 #RRGGBB')
  return color.toUpperCase()
}

export function requirePublicHttpUrl(value: unknown, label = 'originalUrl'): string {
  const raw = requireText(value, label, 2000, true)
  if (!raw) return ''
  let url: URL
  try { url = new URL(raw) } catch { throw new Error(`${label} 必须是公开 HTTP(S) URL`) }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error(`${label} 不能包含凭据或非 HTTP(S) 协议`)
  }
  const hostname = url.hostname.toLowerCase()
  if (/(^|\.)(gmail\.com|mail\.google\.com|accounts\.google\.com|supabase\.co|supabase\.in)$/.test(hostname)) {
    throw new Error(`${label} 不能指向个人邮箱或 Supabase 管理域`)
  }
  // Query strings and fragments often carry download tokens; DOI paths do not need them.
  url.search = ''
  url.hash = ''
  return url.toString()
}

export function requireSameSpace(actual: unknown, expected: string): string {
  if (actual !== expected) throw new Error('数据不属于当前 lab space')
  return expected
}

export function attachAnnotations(data: TeamData): TeamData {
  const members = new Map(data.members.map(member => [member.id, member.displayName]))
  const annotations = data.annotations
    .map(annotation => ({
      ...annotation,
      memberName: members.get(annotation.memberId) ?? annotation.memberName,
    }))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  const byPaper = new Map<string, PaperAnnotation[]>()
  for (const annotation of annotations) {
    const list = byPaper.get(annotation.paperId) ?? []
    list.push(annotation)
    byPaper.set(annotation.paperId, list)
  }
  const sharedPapers = data.sharedPapers.map(paper => ({
    ...paper,
    sharedByName: members.get(paper.sharedByMemberId) ?? paper.sharedByName,
    claimedByName: paper.claimedByMemberId ? members.get(paper.claimedByMemberId) ?? paper.claimedByName : null,
    annotations: byPaper.get(paper.id) ?? [],
  }))
  return { members: data.members, clusters: data.clusters, sharedPapers, annotations }
}

export function snapshotView(mode: RunMode, labSpaceId: string, data: TeamData, lastSyncAt: string | null, connection: TeamSnapshot['connection'], syncMessage: string): TeamSnapshot {
  const attached = attachAnnotations(data)
  return { mode, labSpaceId, ...attached, lastSyncAt, connection, syncMessage }
}

/** The required text PK is space-qualified, while UI/logical member IDs stay local to the lab. */
export function cloudMemberRowId(memberId: string, labSpaceId: string): string {
  return `${requireLabSpaceId(labSpaceId)}:${safeMemberId(memberId)}`
}

function logicalMemberId(rowId: unknown, labSpaceId: string): string {
  if (typeof rowId !== 'string') throw new Error('云端成员 ID 无效')
  const prefix = `${requireLabSpaceId(labSpaceId)}:`
  return safeMemberId(rowId.startsWith(prefix) ? rowId.slice(prefix.length) : rowId)
}

export function toSnakeMember(member: LabMember): Record<string, unknown> {
  return {
    id: cloudMemberRowId(member.id, member.labSpaceId),
    lab_space_id: member.labSpaceId,
    display_name: member.displayName,
    avatar_char: member.avatarChar,
    avatar_color: member.avatarColor,
    research_focus: member.researchFocus,
    updated_at: member.updatedAt ?? member.createdAt,
  }
}

export function toSnakePaper(paper: SharedPaper): Record<string, unknown> {
  return {
    id: paper.id,
    lab_space_id: paper.labSpaceId,
    paper_uid: paper.paperUid,
    title: paper.title,
    authors: paper.authors,
    corresponding_author: paper.correspondingAuthor,
    journal: paper.journal,
    published_at: paper.publishedAt,
    paper_type: paper.paperType,
    score: paper.score,
    original_url: paper.originalUrl,
    doi: paper.doi,
    ai_summary: paper.aiSummary,
    core_background: paper.coreBackground,
    core_method: paper.coreMethod,
    core_findings: paper.coreFindings,
    keywords: paper.keywords,
    shared_by_member_id: paper.sharedByMemberId,
    shared_by_name: paper.sharedByName,
    share_note: paper.shareNote,
    cluster_key: paper.clusterKey,
    claimed_by_member_id: paper.claimedByMemberId,
    claimed_by_name: paper.claimedByName,
    claimed_at: paper.claimedAt,
    created_at: paper.createdAt,
  }
}

export function toSnakeAnnotation(annotation: PaperAnnotation): Record<string, unknown> {
  return {
    id: annotation.id,
    lab_space_id: annotation.labSpaceId,
    paper_id: annotation.paperId,
    member_id: annotation.memberId,
    member_name: annotation.memberName,
    content: annotation.content,
    created_at: annotation.createdAt,
  }
}

export function fromSnakeMember(row: any): LabMember {
  return memberForSpace({
    id: logicalMemberId(row.id, row.lab_space_id),
    labSpaceId: row.lab_space_id,
    displayName: row.display_name,
    avatarChar: row.avatar_char,
    avatarColor: row.avatar_color,
    researchFocus: row.research_focus,
    createdAt: row.updated_at,
    updatedAt: row.updated_at,
  }, row.lab_space_id)
}

export function fromSnakeCluster(row: any, paperCount = 0): TopicCluster {
  return {
    id: requireEntityId(row.id, 'clusterId'),
    labSpaceId: requireLabSpaceId(row.lab_space_id),
    clusterKey: normalizeClusterKey(row.cluster_key),
    title: requireText(row.title, '主题名', 120),
    subtitle: requireText(row.subtitle, '主题简介', 300, true),
    accentColor: requireColor(row.accent_color),
    sortOrder: Number.isInteger(row.sort_order) && row.sort_order >= 0 ? row.sort_order : 0,
    paperCount: Number.isInteger(paperCount) && paperCount >= 0 ? paperCount : 0,
    updatedAt: requireTimestamp(row.updated_at),
  }
}

export function fromSnakePaper(row: any): SharedPaper {
  if (!Number.isInteger(row.score) || row.score < 0 || row.score > 100) throw new Error('云端论文评分必须是 0–100 的整数')
  if (!Array.isArray(row.keywords) || row.keywords.some((keyword: unknown) => typeof keyword !== 'string')) throw new Error('云端关键词无效')
  return {
    id: requireEntityId(row.id, 'paperId'),
    labSpaceId: requireLabSpaceId(row.lab_space_id),
    paperUid: requireText(row.paper_uid, 'paperUid', 1200),
    title: requireText(row.title, '论文标题', 800),
    authors: requireText(row.authors, '论文作者', 3000),
    correspondingAuthor: requireText(row.corresponding_author, '通讯作者', 300, true),
    journal: requireText(row.journal, '期刊', 300, true),
    publishedAt: requireText(row.published_at, '发表时间', 40),
    paperType: row.paper_type === 'Review' ? 'Review' : 'Research',
    score: row.score,
    originalUrl: requirePublicHttpUrl(row.original_url),
    doi: requireText(row.doi, 'DOI', 300, true),
    aiSummary: requireText(row.ai_summary, 'AI 摘要', 6000, true),
    coreBackground: requireText(row.core_background, '研究背景', 10000, true),
    coreMethod: requireText(row.core_method, '核心方法', 10000, true),
    coreFindings: requireText(row.core_findings, '核心发现', 10000, true),
    keywords: row.keywords.map((keyword: string) => requireText(keyword, '关键词', 100)).slice(0, 30),
    sharedByMemberId: safeMemberId(row.shared_by_member_id),
    sharedByName: requireText(row.shared_by_name, '分享者', 80),
    shareNote: requireText(row.share_note, '分享备注', MAX_SHARE_NOTE_LENGTH, true),
    clusterKey: normalizeClusterKey(row.cluster_key),
    claimedByMemberId: row.claimed_by_member_id == null ? null : safeMemberId(row.claimed_by_member_id),
    claimedByName: row.claimed_by_name == null ? null : requireText(row.claimed_by_name, '认领者', 80),
    claimedAt: row.claimed_at == null ? null : requireTimestamp(row.claimed_at),
    createdAt: requireTimestamp(row.created_at),
  }
}

export function fromSnakeAnnotation(row: any): PaperAnnotation {
  return annotationForSpace({
    id: row.id,
    labSpaceId: row.lab_space_id,
    paperId: row.paper_id,
    memberId: row.member_id,
    memberName: row.member_name,
    content: row.content,
    createdAt: row.created_at,
  }, row.lab_space_id)
}
