import type { HostConfig } from '../config.js';
import type { ClusterResult, LabMember, PaperAnnotation, PersonalPaper, RunMode, SharedPaper, TeamSnapshot } from '../types.js';
import { attachAnnotations, type ClaimResult } from './store.js';
export declare const CLOUD_CONFIG_RELATIVE_PATH = "config/cloud_config.local.json";
export interface TeamApplicationOptions {
    ctx: any;
    dataRoot: string;
    samplesDir: string;
    getMode: () => RunMode;
    getConfig: () => HostConfig;
    getActiveMemberId: () => string;
    onChanged?: (snapshot?: TeamSnapshot) => void | Promise<void>;
}
export interface SaveTeamConfigurationInput {
    labSpaceId: string;
    supabaseUrl: string;
    supabaseAnonKey: string;
}
export interface SaveTeamConfigurationResult {
    storage: 'local-file-0600';
    configFile: typeof CLOUD_CONFIG_RELATIVE_PATH;
    message: string;
}
export interface TeamRuntimeSettings {
    pollMinutes?: number;
    pollSeconds?: number;
    realtime?: boolean;
}
interface SavedCloudConfiguration {
    labSpaceId: string;
    supabaseUrl: string;
    supabaseAnonKey: string;
    member?: {
        id: string;
        displayName: string;
        avatarChar: string;
        avatarColor: string;
        researchFocus: string;
        updatedAt: string;
    };
}
export interface CloudConnectionTestResult {
    ok: true;
    memberCount: number;
    paperCount: number;
    message: string;
}
export declare class TeamApplication {
    private readonly options;
    private savedConfiguration;
    private configurationLoaded;
    private configurationRevision;
    private settings;
    private activeStore;
    private activeStoreKey;
    private operationTail;
    private started;
    private polling;
    private lastSyncAt;
    private lastSyncMessage;
    /** Last successful in-memory view per mode+lab; failures never blank a previously valid team page. */
    private lastGoodDataByScope;
    constructor(options: TeamApplicationOptions);
    get cloudConfigPath(): string;
    /** Synchronous view after effectiveConfig() has loaded the ignored 0600 local file. */
    getConfig(): HostConfig;
    memberProfile(memberId?: string): LabMember;
    private effectiveConfig;
    hasCloudConfiguration(): Promise<boolean>;
    testCloudConnection(input: SaveTeamConfigurationInput): Promise<CloudConnectionTestResult>;
    exportConfiguration(input?: Partial<SaveTeamConfigurationInput>): Promise<Pick<SavedCloudConfiguration, 'labSpaceId' | 'supabaseUrl' | 'supabaseAnonKey'>>;
    private storeFor;
    private store;
    private emptyData;
    snapshot(memberId?: string): Promise<TeamSnapshot>;
    private transaction;
    private static requiredMember;
    private changed;
    share(personal: PersonalPaper, member: LabMember, note: string, clusterKey: string): Promise<SharedPaper>;
    claim(memberId: string, paperId: string, claim: boolean): Promise<ClaimResult>;
    annotate(memberId: string, paperId: string, content: string): Promise<PaperAnnotation>;
    private refreshClustersInTransaction;
    refreshClusters(trigger: 'manual' | 'shared'): Promise<ClusterResult>;
    exportArtifact(): Promise<Record<string, unknown>>;
    saveConfiguration(input: SaveTeamConfigurationInput, member?: LabMember, syncCloudMember?: boolean): Promise<SaveTeamConfigurationResult>;
    private pollOnce;
    private configureBackground;
    start(): Promise<void>;
    stop(): Promise<void>;
    setSettings(settings: TeamRuntimeSettings): Promise<HostConfig>;
}
export { attachAnnotations };
