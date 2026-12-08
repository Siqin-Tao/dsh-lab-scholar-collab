import type { ClusterResult, SharedPaper } from '../types.js';
export declare const CLUSTER_ACCENTS: Readonly<{
    indigo: "#818CF8";
    teal: "#5EEAD4";
    violet: "#C4B5FD";
    sky: "#7DD3FC";
}>;
export interface ClusterAgentRunner {
    run(options: {
        prefix: string;
        cwd: string;
        prompt: string;
        timeoutMs?: number;
    }): Promise<{
        sessionId: string;
        text: string;
    }>;
}
/** The prompt contains team projection fields only; personal papers/mail/settings never enter it. */
export declare function buildTeamClusterPrompt(papers: SharedPaper[]): string;
/** Validate the complete result before the caller performs a single database write. */
export declare function parseAgentClusterResult(raw: string, papers: SharedPaper[], sessionId: string): ClusterResult;
export declare function runTeamClusterAgent(runner: ClusterAgentRunner, cwd: string, papers: SharedPaper[]): Promise<ClusterResult>;
export declare function refreshCloudClusters(ctx: any, cwd: string, papers: SharedPaper[]): Promise<ClusterResult>;
export declare function fixtureClusterResult(data: {
    clusters: Array<{
        clusterKey: string;
        title: string;
        subtitle: string;
        accentColor: string;
    }>;
    sharedPapers: SharedPaper[];
}): ClusterResult;
