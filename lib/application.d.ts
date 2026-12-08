import type { HostConfig } from './config.js';
import type { WorkbenchSnapshot } from './types.js';
import { PersonalApplication } from './personal/application.js';
import { TeamApplication } from './team/application.js';
interface Body {
    action: string;
    [key: string]: unknown;
}
/** Owns the two member-scoped applications; neither knows or reads a legacy plugin. */
export declare class LabCollabApplication {
    private readonly ctx;
    readonly dataRoot: string;
    readonly samplesDir: string;
    personal: PersonalApplication;
    readonly team: TeamApplication;
    private config;
    private state;
    private initialized;
    private revision;
    private started;
    constructor(ctx: any, config: HostConfig, dataRoot: string, samplesDir: string);
    private initialize;
    private persistState;
    private fallbackMember;
    snapshot(): Promise<WorkbenchSnapshot>;
    private withActionResult;
    private paper;
    /** Browser actions and the Agent tool both enter this exact method. */
    action(body: Body): Promise<unknown>;
    private restartBackground;
    start(): Promise<void>;
    stop(): Promise<void>;
}
export {};
