import type { ClusterResult, LabMember, PaperAnnotation, SharedPaper } from '../types.js';
import { type ClaimResult, type InsertPaperResult, type TeamData, type TeamStore } from './store.js';
export declare class SandboxTeamStore implements TeamStore {
    readonly mode: "sandbox";
    readonly labSpaceId: string;
    readonly statePath: string;
    readonly samplePath: string;
    private lastSyncAt;
    constructor(dataRoot: string, samplesDir: string, labSpaceId: string);
    private ensureState;
    private readState;
    private mutate;
    snapshot(): Promise<TeamData>;
    upsertMember(member: LabMember): Promise<LabMember>;
    upsertPaper(paper: SharedPaper): Promise<InsertPaperResult>;
    claim(memberId: string, paperId: string, claim: boolean): Promise<ClaimResult>;
    addAnnotation(annotation: PaperAnnotation): Promise<PaperAnnotation>;
    replaceClusters(result: ClusterResult): Promise<void>;
    close(): Promise<void>;
}
