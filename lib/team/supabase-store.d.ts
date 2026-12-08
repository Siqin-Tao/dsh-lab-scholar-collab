import type { ClusterResult, LabMember, PaperAnnotation, SharedPaper } from '../types.js';
import { type ClaimResult, type InsertPaperResult, type SupabaseStoreOptions, type TeamData, type TeamStore } from './store.js';
export interface CloudProbeResult {
    ok: true;
    memberCount: number;
    paperCount: number;
    message: string;
}
/** Host-side native fetch client for PostgREST. No browser CORS, CDN or Supabase SDK is involved. */
export declare class SupabaseTeamStore implements TeamStore {
    private readonly options;
    readonly mode: "cloud";
    readonly labSpaceId: string;
    private readonly fetchImpl;
    constructor(options: SupabaseStoreOptions);
    private failure;
    private request;
    private listAll;
    probe(): Promise<CloudProbeResult>;
    snapshot(): Promise<TeamData>;
    upsertMember(member: LabMember): Promise<LabMember>;
    private readPaper;
    upsertPaper(paper: SharedPaper): Promise<InsertPaperResult>;
    claim(memberId: string, paperId: string, claim: boolean): Promise<ClaimResult>;
    addAnnotation(annotation: PaperAnnotation): Promise<PaperAnnotation>;
    replaceClusters(result: ClusterResult): Promise<void>;
    close(): Promise<void>;
}
