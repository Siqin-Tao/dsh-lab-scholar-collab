import { DshAgentRunner } from '../agent-runner.js';
import { cleanPaperTitle } from './filter.js';
import type { EvidenceScope, PaperAnalysis, PaperKind, PaperSource, PersonalPaper, PersonalSettings } from '../types.js';
export { cleanPaperTitle };
/** Public snippets are evidence, never email controls, disclosure footers, or implied full text. */
export declare function sanitizePublicEvidence(value: string): string;
/**
 * Tolerant structured parser. It accepts the mature tracker's schema
 * (`relevanceScore`/`tags`/`innovations`/`relevance`), fenced or prose-wrapped
 * JSON, and empty optional arrays. Missing optional narrative fields are filled
 * with evidence-limited defaults instead of discarding a usable analysis.
 */
export declare function parsePaperAnalysisJson(raw: string): PaperAnalysis;
/** Refuse only affirmative full-text claims; a negation such as “不能声称已阅读全文” is evidence discipline, not a violation. */
export declare function assertEvidenceClaims(analysisValue: PaperAnalysis, scope: EvidenceScope): void;
export interface EnrichedMetadata {
    title?: string;
    authors: string[];
    correspondingAuthor: string;
    journal: string;
    publishedAt: string;
    doi: string;
    originalUrl: string;
    abstract: string;
    paperType?: PaperKind;
    evidenceScope: Exclude<EvidenceScope, 'fulltext'>;
    sources: PaperSource[];
    metadataErrors: string[];
}
export interface MetadataProvider {
    enrich(paper: Pick<PersonalPaper, 'title' | 'doi' | 'originalUrl'>): Promise<EnrichedMetadata>;
}
interface JsonClientOptions {
    fetch?: typeof fetch;
    now?: () => Date;
}
/** Public Crossref/OpenAlex/PubMed only. No authenticated Scholar crawl or paywall bypass. */
export declare class PublicMetadataClient implements MetadataProvider {
    private readonly fetcher;
    private readonly now;
    constructor(options?: JsonClientOptions);
    private get;
    private getJson;
    private crossref;
    private openalex;
    private pubmed;
    enrich(paper: Pick<PersonalPaper, 'title' | 'doi' | 'originalUrl'>): Promise<EnrichedMetadata>;
}
export interface AnalysisDependencies {
    metadata?: MetadataProvider;
    runner?: Pick<DshAgentRunner, 'run'>;
    fetch?: typeof fetch;
}
export declare class PersonalPaperAnalyzer {
    private readonly metadata;
    private readonly runner;
    constructor(ctx: any, dependencies?: AnalysisDependencies);
    enrich(paper: PersonalPaper): Promise<EnrichedMetadata>;
    analyze(personalPaper: PersonalPaper, settings: PersonalSettings, cwd: string, signal?: AbortSignal): Promise<{
        analysis: PaperAnalysis;
        analysisSessionId: string;
    }>;
}
export declare function unanalysed(reason: string): PaperAnalysis;
