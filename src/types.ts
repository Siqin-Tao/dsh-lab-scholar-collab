export type RunMode = 'sandbox' | 'cloud'
export type MemberId = string
export type AlertKind = 'new-articles' | 'new-citations'
export type PaperRelation = 'authored' | 'citing'
export type PaperKind = 'Research' | 'Review'
/** `email_snippet` means the Scholar alert only gave a truncated excerpt, not a database abstract. */
export type EvidenceScope = 'metadata' | 'email_snippet' | 'abstract' | 'fulltext'
export type AnalysisStatus = 'pending' | 'running' | 'done' | 'failed'

export interface LabMember {
  id: MemberId
  labSpaceId: string
  displayName: string
  avatarChar: string
  avatarColor: string
  researchFocus: string
  /** Kept for sandbox/backward-compatible local projections; Supabase stores updated_at. */
  createdAt: string
  updatedAt?: string
}

export interface FollowedAuthor {
  name: string
  aliases: string[]
  addedAt: string
  source: 'manual' | 'auto_discovered'
}

export interface PaperSource {
  provider: 'google-scholar-email' | 'crossref' | 'openalex' | 'manual-import' | 'sandbox-fixture' | string
  url: string
  retrievedAt: string
  fields: string[]
  note?: string
}

export interface PaperAnalysis {
  oneSentence: string
  background: string
  scientificQuestion: string
  findings: string[]
  methodsAndEvidence: string[]
  experimentIdeas: string[]
  keywords: string[]
  score: number
  limitations: string[]
}

export interface CitedOriginal {
  title: string
  journal: string
  publishedAt: string
  correspondingAuthor: string
}

export interface PersonalCluster {
  key: string
  title: string
  subtitle: string
  accentColor: string
  paperIds: string[]
  analysisMethod: 'DSH Agent' | 'sandbox-fixture'
  generatedAt: string
  stale: boolean
}

export interface PersonalPaper {
  id: string
  paperUid: string
  title: string
  authors: string[]
  correspondingAuthor: string
  journal: string
  publishedAt: string
  paperType: PaperKind
  originalUrl: string
  doi: string
  abstract: string
  evidenceScope: EvidenceScope
  matchedAuthor: string
  relation: PaperRelation
  citedOriginal?: CitedOriginal
  analysis: PaperAnalysis
  sources: PaperSource[]
  metadataErrors: string[]
  analysisSessionId: string
  /** Persisted pipeline state so the card can show 分析中 / 分析失败 instead of silently staying 待分析. */
  analysisStatus?: AnalysisStatus
  analysisError?: string
  analysisStartedAt?: string
  analysisFinishedAt?: string
  read: boolean
  favorite: boolean
  shared: boolean
  createdAt: string
  updatedAt: string
  dismissed?: boolean
  dismissedAt?: string
  note?: string
  noteUpdatedAt?: string
}

export interface FilterLog {
  id: string
  createdAt: string
  status: 'kept' | 'dropped' | 'error'
  subject: string
  reason: string
  paperCount: number
}

export interface PersonalSettings {
  memberId: MemberId
  /** DSH「邮箱授权」中的账号名 only；空值仍表示沿用默认账号。 */
  mailAccount: string
  pollMinutes: number
  researchDirections: string
  modelProvider: string
  modelId: string
  /** Last successful background (scheduled) sync; null until the first auto run. */
  lastAutoSyncAt: string | null
  /** Last background sync error, redacted and bounded; cleared on success. */
  lastAutoSyncError: string
}

export interface PersonalSnapshot {
  memberId: MemberId
  settings: PersonalSettings
  /** Legacy JSON field retained for fixture compatibility; means a configured DSH mail account exists. */
  gmailConnected: boolean
  /** Account names only, never addresses, passwords, access tokens, or accountsYaml. */
  mailAccounts?: Array<{ name: string; isDefault: boolean }>
  /** Safe configuration/service status; empty for sandbox or a healthy account directory. */
  mailError?: string
  followedAuthors: FollowedAuthor[]
  ignoredAuthors: FollowedAuthor[]
  papers: PersonalPaper[]
  filterLogs: FilterLog[]
  lastSyncAt: string | null
  syncing: boolean
  storageScope: string
  /** Scheduler state for the personal UI; cloud only. */
  autoSyncEnabled?: boolean
  autoSyncNextAt?: string | null
  trashPapers?: PersonalPaper[]
  trashCount?: number
  personalClusters?: PersonalCluster[]
}

export interface TopicCluster {
  id: string
  labSpaceId: string
  clusterKey: string
  title: string
  subtitle: string
  accentColor: string
  /** Cloud ordering comes from team_topic_clusters.sort_order. */
  sortOrder?: number
  /** Derived from the current shared paper list; not duplicated in cloud storage. */
  paperCount: number
  updatedAt: string
}

export interface SharedPaper {
  id: string
  labSpaceId: string
  paperUid: string
  title: string
  authors: string
  correspondingAuthor: string
  journal: string
  publishedAt: string
  paperType: PaperKind
  score: number
  originalUrl: string
  doi: string
  aiSummary: string
  coreBackground: string
  coreMethod: string
  coreFindings: string
  keywords: string[]
  sharedByMemberId: MemberId
  sharedByName: string
  shareNote: string
  clusterKey: string
  claimedByMemberId: MemberId | null
  claimedByName: string | null
  claimedAt: string | null
  createdAt: string
  annotations?: PaperAnnotation[]
}

export interface PaperAnnotation {
  id: string
  labSpaceId: string
  paperId: string
  memberId: MemberId
  memberName: string
  content: string
  createdAt: string
}

export interface TeamSnapshot {
  mode: RunMode
  labSpaceId: string
  members: LabMember[]
  clusters: TopicCluster[]
  sharedPapers: SharedPaper[]
  annotations: PaperAnnotation[]
  lastSyncAt: string | null
  connection: 'sandbox' | 'connected' | 'unconfigured' | 'error'
  syncMessage: string
}

export interface WorkbenchSnapshot {
  revision: number
  mode: RunMode
  activeMemberId: MemberId
  canSwitchMember: boolean
  personal: PersonalSnapshot
  team: TeamSnapshot
  config: {
    labSpaceId: string
    supabaseUrl: string
    supabaseConfigured: boolean
    hasSupabaseAnonKey: boolean
    memberDisplayName: string
    memberResearchFocus: string
    localConfigFile: string
  }
}

export interface AgentMessageResult {
  sessionId: string
  text: string
}

export interface ClusterAssignment {
  paperUid: string
  clusterKey: string
  rationale?: string
}

export interface ClusterResult {
  clusters: Array<Pick<TopicCluster, 'clusterKey' | 'title' | 'subtitle' | 'accentColor'>>
  assignments: ClusterAssignment[]
  sessionId: string
  generatedAt: string
  analysisMethod: 'DSH Agent' | 'sandbox-fixture'
}

export function safeMemberId(value: unknown): MemberId {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(value)) throw new Error('成员 ID 只允许 1–64 位字母、数字、下划线或连字符')
  return value
}

export function paperDedupeUid(doi: string, title: string): string {
  const normalizedDoi = String(doi || '').trim().toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//, '').replace(/^doi:\s*/, '').replace(/[.\s]+$/, '')
  if (normalizedDoi) return 'doi:' + normalizedDoi
  const normalized = String(title || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  if (normalized.length < 8) throw new Error('论文标题太短，无法可靠去重')
  return 'title:' + normalized
}

export function publishedYear(paper: Pick<PersonalPaper, 'publishedAt'> | Pick<SharedPaper, 'publishedAt'>): string {
  return paper.publishedAt.match(/^\d{4}/)?.[0] ?? '年份待核对'
}
