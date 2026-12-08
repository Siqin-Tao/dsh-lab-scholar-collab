import { type ScholarMail } from './filter.js';
export declare const SCHOLAR_SENDER = "scholaralerts-noreply@google.com";
export interface AuthorizedAccount {
    name: string;
    isDefault: boolean;
}
export interface GmailMessageSummary {
    id: string;
    internalDate: number;
    subject: string;
    from: string;
    folder: string;
    seen?: boolean;
}
export interface GmailMessageContent extends ScholarMail {
    id: string;
    internalDate: number;
    subject: string;
    from: string;
}
interface ListedMail {
    uid: number | string;
    date: string;
    subject: string;
    from: Array<{
        address?: string;
    }>;
    seen?: boolean;
}
interface RichNodeLike {
    tag?: unknown;
    href?: unknown;
    children?: unknown;
}
interface ReadMail {
    uid: number | string;
    date: string;
    subject: string;
    from: Array<{
        address?: string;
    }>;
    text: string;
    rich?: {
        nodes: Array<string | RichNodeLike>;
    };
    markedRead?: boolean;
}
interface EmailServicePort {
    list(account: string | undefined, folder: string, limit: number, offset: number, unread: boolean, since?: Date, until?: Date, signal?: AbortSignal): Promise<{
        messages: ListedMail[];
    }>;
    read(account: string | undefined, uid: number | string, folder: string, signal?: AbortSignal, options?: {
        markRead?: boolean;
    }): Promise<ReadMail>;
    dispose?(): void;
}
interface ResolvedEmailSettingsLike {
    defaultAccount: string;
    accounts: Map<string, {
        inboxFolder: string;
    }>;
}
interface EmailPublicModule {
    resolveEmailSettings(value: unknown): ResolvedEmailSettingsLike;
    toEmailConfig(value: unknown, user?: unknown): Record<string, unknown>;
    EmailService: new (settings: ResolvedEmailSettingsLike) => EmailServicePort;
}
interface DshEmailClientOptions {
    moduleLoader?: () => Promise<EmailPublicModule>;
}
/** Narrow seam consumed by PersonalApplication; tests never need real account configuration. */
export interface PersonalMailbox {
    listAccounts(): Promise<AuthorizedAccount[]>;
    hasAccount(account: string): Promise<boolean>;
    list(account: string, afterSeconds: number, maximum: number, signal?: AbortSignal): Promise<GmailMessageSummary[]>;
    content(account: string, message: GmailMessageSummary, signal?: AbortSignal): Promise<GmailMessageContent>;
    dispose(): Promise<void>;
}
export declare function senderAddress(value: string): string;
export declare function isScholarSender(value: string): boolean;
/**
 * Uses the exact public settings resolver and EmailService used by the literature tracker.
 * Only this Host-side class sees account configuration; the Client receives account names only.
 */
export declare class DshEmailAccountClient implements PersonalMailbox {
    private readonly ctx;
    private readonly options;
    private modulePromise?;
    private service?;
    private serviceRevision;
    constructor(ctx: any, options?: DshEmailClientOptions);
    private module;
    private settings;
    private pool;
    listAccounts(): Promise<AuthorizedAccount[]>;
    hasAccount(account: string): Promise<boolean>;
    private resolveAccount;
    list(account: string, afterSeconds: number, maximum: number, signal?: AbortSignal): Promise<GmailMessageSummary[]>;
    /** Exactly the literature tracker's read contract: never request an \Seen mutation. */
    content(account: string, message: GmailMessageSummary, signal?: AbortSignal): Promise<GmailMessageContent>;
    dispose(): Promise<void>;
}
export {};
