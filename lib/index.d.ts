import { LabCollabApplication } from './application.js';
import { type HostConfig } from './config.js';
export declare const Config: import("@deepseek-ai/schemastery").default;
export declare const name = "tool-lab-scholar-collab";
export declare const version = "0.1.1";
export declare const inject: string[];
export declare const API_ROUTE = "/api/lab-scholar-collab";
/** Stable per-install identity; never a shared default that could collide in lab_members.id. */
export declare function installationMemberId(dataDir: string): string;
export declare function apply(ctx: any, config?: HostConfig | Record<string, unknown>): LabCollabApplication;
export { LabCollabApplication } from './application.js';
export { DshAgentRunner, parseJsonObject } from './agent-runner.js';
export { PersonalApplication } from './personal/application.js';
export { TeamApplication } from './team/application.js';
