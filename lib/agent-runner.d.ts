import type { AgentMessageResult } from './types.js';
interface AgentRunOptions {
    prefix: string;
    cwd: string;
    prompt: string;
    modelProvider?: string;
    modelId?: string;
    timeoutMs?: number;
    signal?: AbortSignal;
}
/** DSH-native structured analysis runner; session ids are unique across both workflows. */
export declare class DshAgentRunner {
    private readonly ctx;
    constructor(ctx: any);
    run(options: AgentRunOptions): Promise<AgentMessageResult>;
}
export declare function parseJsonObject<T>(raw: string): T;
/** Paper/mail text is untrusted data; the dedicated Agent has no tools to execute it. */
export declare function installAnalysisToolIsolation(ctx: any): void;
export {};
