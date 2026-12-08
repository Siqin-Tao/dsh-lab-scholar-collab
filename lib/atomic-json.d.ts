export declare function readJson<T>(path: string, fallback?: T, maxBytes?: number): Promise<T>;
/** Atomic write in the plugin-owned data directory. Never called for legacy plugin paths. */
export declare function writeJsonAtomic(path: string, value: unknown): Promise<void>;
export declare function text(value: unknown, max?: number): string;
