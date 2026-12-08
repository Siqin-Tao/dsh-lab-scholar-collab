import type { ClusterResult, LabMember, PaperAnnotation, RunMode, SharedPaper, TeamSnapshot, TopicCluster } from '../types.js';
export declare const TEAM_SCHEMA_VERSION = "dsh-lab-scholar-collab.team.v1";
export declare const MAX_ANNOTATION_LENGTH = 4000;
export declare const MAX_SHARE_NOTE_LENGTH = 2000;
export interface TeamData {
    members: LabMember[];
    clusters: TopicCluster[];
    sharedPapers: SharedPaper[];
    annotations: PaperAnnotation[];
}
export interface InsertPaperResult {
    paper: SharedPaper;
    inserted: boolean;
}
export interface ClaimResult {
    ok: boolean;
    claimedByMemberId: string | null;
    message: string;
}
/** All implementations scope every operation to one configured lab space. */
export interface TeamStore {
    readonly mode: RunMode;
    readonly labSpaceId: string;
    snapshot(): Promise<TeamData>;
    upsertMember(member: LabMember): Promise<LabMember>;
    upsertPaper(paper: SharedPaper): Promise<InsertPaperResult>;
    claim(memberId: string, paperId: string, claim: boolean): Promise<ClaimResult>;
    addAnnotation(annotation: PaperAnnotation): Promise<PaperAnnotation>;
    replaceClusters(result: ClusterResult): Promise<void>;
    close?(): Promise<void>;
}
export interface SupabaseStoreOptions {
    url: string;
    anonKey: string;
    labSpaceId: string;
    /** Test seam only; production uses the Host/Node native fetch implementation. */
    fetch?: typeof globalThis.fetch;
}
export declare function withPathLock<T>(path: string, operation: () => Promise<T>): Promise<T>;
export declare function requireLabSpaceId(value: unknown): string;
export declare function requireEntityId(value: unknown, field: string): string;
export declare function requireText(value: unknown, field: string, max: number, allowEmpty?: boolean): string;
export declare function requireTimestamp(value: unknown, field?: string): string;
export declare function memberForSpace(member: LabMember, labSpaceId: string): LabMember;
export declare function annotationForSpace(annotation: PaperAnnotation, labSpaceId: string): PaperAnnotation;
export declare function normalizeClusterKey(value: unknown): string;
export declare function requireColor(value: unknown): string;
export declare function requirePublicHttpUrl(value: unknown, label?: string): string;
export declare function requireSameSpace(actual: unknown, expected: string): string;
export declare function attachAnnotations(data: TeamData): TeamData;
export declare function snapshotView(mode: RunMode, labSpaceId: string, data: TeamData, lastSyncAt: string | null, connection: TeamSnapshot['connection'], syncMessage: string): TeamSnapshot;
/** The required text PK is space-qualified, while UI/logical member IDs stay local to the lab. */
export declare function cloudMemberRowId(memberId: string, labSpaceId: string): string;
export declare function toSnakeMember(member: LabMember): Record<string, unknown>;
export declare function toSnakePaper(paper: SharedPaper): Record<string, unknown>;
export declare function toSnakeAnnotation(annotation: PaperAnnotation): Record<string, unknown>;
export declare function fromSnakeMember(row: any): LabMember;
export declare function fromSnakeCluster(row: any, paperCount?: number): TopicCluster;
export declare function fromSnakePaper(row: any): SharedPaper;
export declare function fromSnakeAnnotation(row: any): PaperAnnotation;
