import z from '@deepseek-ai/schemastery';
export const Config = z.object({
    mode: z.union(['sandbox', 'cloud']).default('sandbox'),
    labSpaceId: z.string().default('sandbox-lab'),
    memberId: z.string().default(''),
    supabaseUrl: z.string().default(''),
    supabaseAnonKey: z.string().role('secret').default(''),
    pollSeconds: z.number().min(30).max(3600).default(30),
    realtime: z.boolean().default(false),
    clusterRefreshOnShare: z.boolean().default(false),
}).default({
    mode: 'sandbox', labSpaceId: 'sandbox-lab', memberId: '', supabaseUrl: '', supabaseAnonKey: '',
    pollSeconds: 30, realtime: false, clusterRefreshOnShare: false,
});
export function readConfig(config) {
    const value = (key, fallback) => {
        const raw = config[key];
        return raw && typeof raw === 'object' && typeof raw.get === 'function' ? raw.get() ?? fallback : raw ?? fallback;
    };
    return {
        mode: value('mode', 'sandbox') === 'cloud' ? 'cloud' : 'sandbox',
        labSpaceId: value('labSpaceId', 'sandbox-lab'),
        memberId: value('memberId', ''),
        supabaseUrl: value('supabaseUrl', ''),
        supabaseAnonKey: value('supabaseAnonKey', ''),
        pollSeconds: value('pollSeconds', 30),
        realtime: value('realtime', false),
        clusterRefreshOnShare: value('clusterRefreshOnShare', true),
    };
}
