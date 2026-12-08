import type { PersonalCluster, PersonalPaper } from '../types.js';
export interface ClusterRunner {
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
export type PersonalClusterDraft = {
    analysisMethod: PersonalCluster['analysisMethod'];
    generatedAt: string;
    clusters: Array<Pick<PersonalCluster, 'key' | 'title' | 'subtitle' | 'accentColor' | 'paperIds'>>;
};
export declare function buildPersonalClusterInput(papers: PersonalPaper[]): string;
/** Complete UID validation precedes the single durable write in PersonalApplication. */
export declare function parsePersonalClusterResponse(raw: string, papers: PersonalPaper[]): PersonalClusterDraft;
export declare function fixturePersonalClusters(papers: PersonalPaper[]): PersonalClusterDraft;
export declare function createPersonalClusters(ctx: any, cwd: string, papers: PersonalPaper[], runner?: ClusterRunner): Promise<PersonalClusterDraft>;
