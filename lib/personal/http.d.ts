/** Bounded UTF-8 response reading shared by public metadata clients. */
export declare function boundedResponseText(response: Response, maxBytes: number): Promise<string>;
