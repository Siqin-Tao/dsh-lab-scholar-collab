import z from '@deepseek-ai/schemastery';
import type { RunMode } from './types.js';
export interface HostConfig {
    mode: RunMode;
    labSpaceId: string;
    memberId: string;
    supabaseUrl: string;
    supabaseAnonKey: string;
    pollSeconds: number;
    realtime: boolean;
    clusterRefreshOnShare: boolean;
}
export declare const Config: z;
export declare function readConfig(config: Record<string, unknown>): HostConfig;
