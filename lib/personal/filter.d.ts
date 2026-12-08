/** Standalone Scholar alert filtering and inert text extraction. No legacy plugin imports. */
import type { AlertKind, FollowedAuthor, PaperRelation } from '../types.js';
export declare const MAX_MAIL_BYTES: number;
export declare const MAX_HTML_NODES = 20000;
export declare const MAX_TEXT_LENGTH = 250000;
export interface AuthorBook {
    authors: FollowedAuthor[];
}
export interface ScholarMail {
    subject?: string;
    text: string;
    html?: string;
}
export interface ScholarCandidate {
    title: string;
    url: string;
    authors: string[];
    byline: string;
    abstract: string;
    matchedAuthor: string;
    relation: PaperRelation;
    citedOriginalTitle?: string;
}
export type SubjectDecision = {
    accepted: true;
    kind: AlertKind;
    targetAuthor: string;
    subjectTarget: string;
} | {
    accepted: false;
    reason: 'empty-subject' | 'recommended-or-related' | 'unsupported-subject' | 'missing-target-author' | 'keyword-or-unfollowed-target' | 'ignored-author';
    kind?: AlertKind;
    subjectTarget?: string;
};
export interface AuthorDiscovery {
    name: string;
    kind: AlertKind;
    evidence: string;
}
export interface ParsedScholarMail {
    subject: SubjectDecision;
    papers: ScholarCandidate[];
    discarded: Array<{
        title: string;
        reason: string;
    }>;
    truncated: boolean;
}
export declare function normalizeAuthorName(value: string): string;
export declare function authorNameSignatures(value: string): string[];
export declare function authorName(value: unknown): string;
/** Eager validation also prevents one alias from silently belonging to two people. */
export declare function parseAuthorBook(value: unknown, allowEmpty?: boolean): AuthorBook;
export declare function matchAuthor(value: string, book: AuthorBook): FollowedAuthor | undefined;
export declare function generateAuthorAliases(name: string): string[];
export declare function isPlausiblePersonName(value: string): boolean;
/** Deny recommendations before considering whitelist/discovery, and before reading bodies. */
export declare function classifyScholarSubject(rawSubject: unknown, followed: AuthorBook, ignored?: AuthorBook): SubjectDecision;
/** Only strong author-specific alert subjects or unfollow links can opt into discovery. */
export declare function discoverScholarAuthor(mail: ScholarMail, followed: AuthorBook, ignored?: AuthorBook): AuthorDiscovery | undefined;
export declare function cleanInlineText(value: string): string;
/**
 * Tokenizes HTML as untrusted bytes, never builds/executes a DOM. Scripts,
 * styles, SVG, comments and event attributes are discarded. Output is bounded.
 */
export declare function inertMailText(html: string, plainFallback?: string): {
    text: string;
    truncated: boolean;
    nodes: number;
};
export declare function safeHttpUrl(value: string, allowScholarRedirect?: boolean): string | undefined;
/**
 * Strip Scholar result decorations before any title is stored or sent to a metadata API.
 * Repeated prefixes are removed because Scholar can emit `[HTML][PDF] Title`.
 */
export declare function cleanPaperTitle(value: string): string;
export declare function normalizePaperTitle(value: string): string;
export declare function scholarAuthorsFromByline(byline: string): string[];
export declare function parseScholarMessage(mail: ScholarMail, followed: AuthorBook, ignored?: AuthorBook, limit?: number): ParsedScholarMail;
