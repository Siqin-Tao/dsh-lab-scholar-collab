import { type FilterLog, type FollowedAuthor, type PersonalCluster, type PersonalPaper, type PersonalSettings, type PersonalSnapshot } from '../types.js';
export interface StoredPersonalSettings extends PersonalSettings {
    /** Numeric Gmail internalDate high-water (seconds); never a raw mail field. */
    highWaterAfter: number;
    hasSynced: boolean;
    manualBackfillUsed: boolean;
    /** Account name whose high-water/recent-ID set was actually synchronized. */
    mailAccountBound: string;
    /** Bounded duplicate suppression only; this private field is never in snapshots. */
    recentMessageIds: string[];
    lastSyncAt: string | null;
}
export interface MemberPaths {
    root: string;
    library: string;
    followed: string;
    ignored: string;
    filterLog: string;
    settings: string;
    tombstones: string;
    clusters: string;
}
export interface PersonalTombstone {
    paperUid: string;
    title: string;
    deletedAt: string;
}
export interface PersonalMemberState {
    papers: PersonalPaper[];
    followedAuthors: FollowedAuthor[];
    ignoredAuthors: FollowedAuthor[];
    filterLogs: FilterLog[];
    settings: StoredPersonalSettings;
}
export declare function personalClusterSignature(papers: PersonalPaper[]): string;
export declare function defaultSettings(memberId: string): StoredPersonalSettings;
/** Allow-list serializer: Gmail ids, raw messages, credentials and unknown keys cannot escape. */
export declare function sanitizePaper(value: unknown): PersonalPaper;
export declare function publicSettings(settings: StoredPersonalSettings): PersonalSettings;
export declare class PersonalStorage {
    readonly dataRoot: string;
    readonly scope: 'personal' | 'sandbox-personal';
    readonly personalRoot: string;
    private readonly locks;
    constructor(dataRoot: string, scope?: 'personal' | 'sandbox-personal');
    paths(rawMemberId: unknown): MemberPaths;
    lock<T>(rawMemberId: unknown, task: () => Promise<T>): Promise<T>;
    private secureDirectory;
    ensureMember(rawMemberId: unknown): Promise<MemberPaths>;
    private secureFile;
    private read;
    private write;
    /** One-time, idempotent repair for rows ingested before Scholar tags and status fields existed. */
    repairLibrary(rawMemberId: unknown): Promise<void>;
    /**
     * Cloud-only migration: remove artifacts that could only have come from the sandbox fixture.
     * The cloud and sandbox now use separate storage scopes, so this is a one-time repair for
     * installations that shared data/personal before that split.
     */
    purgeSandboxArtifacts(rawMemberId: unknown, fixture?: Pick<PersonalSnapshot, 'papers' | 'followedAuthors' | 'ignoredAuthors' | 'filterLogs'>): Promise<number>;
    state(rawMemberId: unknown): Promise<PersonalMemberState>;
    writeState(rawMemberId: unknown, state: PersonalMemberState): Promise<void>;
    initialize(rawMemberId: unknown, snapshot: PersonalSnapshot): Promise<void>;
    snapshot(rawMemberId: unknown, syncing: boolean, gmailConnected: boolean, mailAccounts?: NonNullable<PersonalSnapshot['mailAccounts']>, mailError?: string): Promise<PersonalSnapshot>;
    private readTombstones;
    /** Call inside PersonalApplication's member lock; never reset this on metadata refresh. */
    rememberDeletions(rawMemberId: unknown, papers: Array<Pick<PersonalPaper, 'paperUid' | 'title'>>): Promise<void>;
    hasTombstone(rawMemberId: unknown, paper: Pick<PersonalPaper, 'paperUid' | 'title'>): Promise<boolean>;
    /** Read and reconcile the scoped personal topic projection without sharing it to the team. */
    private clusters;
    /** Caller performs Agent/result validation and owns the member lock before invoking this method. */
    saveClusters(rawMemberId: unknown, input: {
        analysisMethod: 'DSH Agent' | 'sandbox-fixture';
        generatedAt: string;
        clusters: Array<Pick<PersonalCluster, 'key' | 'title' | 'subtitle' | 'accentColor' | 'paperIds'>>;
    }, papers: PersonalPaper[]): Promise<void>;
    writeMarkdown(rawMemberId: unknown, paperId: string, markdown: string): Promise<{
        path: string;
        filename: string;
    }>;
    /** Test/integration hook that creates no additional persistent file. */
    assertPermissions(rawMemberId: unknown): Promise<void>;
}
