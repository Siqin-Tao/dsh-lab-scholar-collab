import { type PersonalSettings, type PersonalSnapshot, type RunMode } from '../types.js';
import { type AuthorizedAccount, type PersonalMailbox } from './gmail.js';
import { type AnalysisDependencies } from './analysis.js';
import { type ClusterRunner } from './clusters.js';
import { PersonalStorage } from './storage.js';
export interface PersonalApplicationOptions {
    ctx: any;
    dataRoot: string;
    samplesDir: string;
    getMode: () => RunMode;
    getActiveMemberId: () => string;
    /** Optional test/User supplied adapter backed by DSH's already authorized email settings. */
    mailbox?: PersonalMailbox;
    clusterRunner?: ClusterRunner;
    /** Test seam: inject an offline metadata client and/or analysis runner. */
    analysisDependencies?: AnalysisDependencies;
}
type PaperPatch = {
    favorite?: boolean;
    read?: boolean;
};
type SyncResult = PersonalSnapshot;
export declare class PersonalApplication {
    private readonly options;
    private readonly storages;
    private readonly mailbox;
    private readonly analyzer;
    private readonly syncJobs;
    private readonly analysisChains;
    private metadataBackfillStarted;
    private nextAutoSyncAt;
    private readonly syncingMembers;
    private fixtureDocument?;
    private fixedCloudMemberId?;
    private pollTimer?;
    private started;
    private stopped;
    private abort;
    constructor(options: PersonalApplicationOptions);
    private mode;
    /** Mode-scoped storage: cloud never reads sandbox fixtures, sandbox never writes the cloud library. */
    get storage(): PersonalStorage;
    private member;
    private assertRunningAllowed;
    private prepare;
    private fixtures;
    private accountDirectory;
    listAccounts(): Promise<AuthorizedAccount[]>;
    snapshot(rawMemberId?: string): Promise<PersonalSnapshot>;
    start(): Promise<void>;
    /** One best-effort metadata pass for legacy rows whose [HTML]/[PDF] title previously blocked lookup. */
    private backfillLegacyMetadata;
    /** Resume queue entries persisted before a host restart; failed rows stay failed until the user retries. */
    private resumePendingAnalyses;
    private scheduleBackgroundPoll;
    stop(): Promise<void>;
    sync(rawMemberId?: string): Promise<SyncResult>;
    private beginSync;
    private selectedAccount;
    private performSync;
    private markMessage;
    private log;
    private newAuthor;
    private candidatePaper;
    private mergeMetadata;
    /** Bounded read-only connectivity/parser verification; no library writes and no Agent calls. */
    probeMailbox(rawMemberId: string, rawAccount?: unknown, maximum?: number): Promise<Record<string, unknown>>;
    refreshClusters(rawMemberId?: unknown): Promise<PersonalSnapshot>;
    setSettings(rawMemberId: string, rawPatch: Partial<PersonalSettings>): Promise<PersonalSnapshot>;
    addAuthor(rawMemberId: string, name: string): Promise<PersonalSnapshot>;
    ignoreAuthor(rawMemberId: string, name: string): Promise<PersonalSnapshot>;
    restoreAuthor(rawMemberId: string, name: string): Promise<PersonalSnapshot>;
    savePaperNote(rawMemberId: unknown, paperId: string, value: unknown): Promise<PersonalSnapshot>;
    dismissPaper(rawMemberId: unknown, paperId: string): Promise<PersonalSnapshot>;
    restorePaper(rawMemberId: unknown, paperId: string): Promise<PersonalSnapshot>;
    deletePaperPermanently(rawMemberId: unknown, paperId: string): Promise<PersonalSnapshot>;
    emptyTrash(rawMemberId: unknown): Promise<PersonalSnapshot>;
    private updateOne;
    updatePaper(rawMemberId: string, paperId: string, rawPatch: PaperPatch): Promise<PersonalSnapshot>;
    saveCorresponding(rawMemberId: string, paperId: string, value: string): Promise<PersonalSnapshot>;
    /** Reliable single-paper rerun: metadata is persisted even when the Agent stage fails. */
    reanalyze(rawMemberId: string, paperId: string): Promise<{
        ok: boolean;
        paperId: string;
        message: string;
        error?: string;
    }>;
    /** Serial per-member Agent queue; every insert is persisted before the model call starts. */
    private enqueueAnalyses;
    private analyzeOne;
    exportMarkdown(rawMemberId: string, paperId: string): Promise<{
        path: string;
        filename: string;
    }>;
    markShared(rawMemberId: string, paperUid: string, value?: boolean): Promise<PersonalSnapshot>;
    /** Narrow UI/action facade with exact action names and nested patch validation. */
    action(rawMemberId: unknown, rawBody: unknown): Promise<unknown>;
}
export {};
