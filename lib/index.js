import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LabCollabApplication } from './application.js';
import { Config as ConfigSchema, readConfig } from './config.js';
import { installAnalysisToolIsolation } from './agent-runner.js';
import { buildLabCollabWorkspaceTool } from './tools.js';
export const Config = ConfigSchema;
export const name = 'tool-lab-scholar-collab';
export const version = '0.1.1';
export const inject = ['connection', 'tools', 'sessionController', 'credentials', 'settings', 'configEditor'];
export const API_ROUTE = '/api/lab-scholar-collab';
/** Stable per-install identity; never a shared default that could collide in lab_members.id. */
export function installationMemberId(dataDir) {
    const path = join(dataDir, 'identity.json');
    try {
        const saved = JSON.parse(readFileSync(path, 'utf8'));
        if (typeof saved.memberId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(saved.memberId))
            return saved.memberId;
    }
    catch { /* first launch or corrupt file: generate below */ }
    const memberId = 'member-' + randomBytes(6).toString('hex');
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    writeFileSync(path, JSON.stringify({ version: 1, memberId, createdAt: new Date().toISOString() }, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    try {
        chmodSync(path, 0o600);
    }
    catch { /* Windows may not honor POSIX modes */ }
    return memberId;
}
function response(status, body) {
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json;charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
}
function allowedOrigin(request) {
    const origin = request.headers.get('origin');
    if (!origin)
        return true;
    if (origin === new URL(request.url).origin || origin === 'dsh-app://app')
        return true;
    try {
        const url = new URL(origin);
        return ['http:', 'https:'].includes(url.protocol) && ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
    }
    catch {
        return false;
    }
}
function installApi(ctx, app) {
    ctx.inject?.(['connection'], (host) => {
        const route = host.connection?.fetch?.register?.({
            path: API_ROUTE, methods: ['POST'], requestBody: 'buffered',
            async fetch(request) {
                if (request.headers.get('x-lab-scholar-collab') !== '1' || request.headers.get('sec-fetch-site') === 'cross-site' || !allowedOrigin(request))
                    return response(403, { ok: false, error: { message: '工作台请求来源不受信任' } });
                if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? ''))
                    return response(415, { ok: false, error: { message: '需要 JSON 请求' } });
                if (Number(request.headers.get('content-length')) > 256 * 1024)
                    return response(413, { ok: false, error: { message: '工作台请求过大' } });
                try {
                    const raw = await request.text();
                    if (raw.length > 256 * 1024)
                        return response(413, { ok: false, error: { message: '工作台请求过大' } });
                    const body = JSON.parse(raw);
                    if (!body || typeof body !== 'object' || Array.isArray(body))
                        return response(400, { ok: false, error: { message: '需要工作台 action 对象' } });
                    return response(200, { ok: true, value: await app.action(body) });
                }
                catch (error) {
                    return response(400, { ok: false, error: { message: (error instanceof Error ? error.message : String(error)).slice(0, 1000) } });
                }
            },
        });
        if (typeof route?.then === 'function') {
            let dispose;
            void route.then((handler) => { dispose = handler; });
            ctx.effect(() => () => { dispose?.(); });
        }
    });
}
export function apply(ctx, config = {}) {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
    const dataRoot = resolve(root, 'data');
    const parsed = readConfig(config);
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(parsed.memberId))
        parsed.memberId = installationMemberId(dataRoot);
    const app = new LabCollabApplication(ctx, parsed, dataRoot, resolve(root, 'samples'));
    installAnalysisToolIsolation(ctx);
    ctx.tools.register(buildLabCollabWorkspaceTool(() => app));
    installApi(ctx, app);
    let stopped = false;
    const stop = async () => { if (!stopped) {
        stopped = true;
        await app.stop();
    } };
    ctx.effect(() => stop);
    ctx.on?.('dispose', () => { void stop(); });
    void app.start().catch(error => console.error('[dsh-lab-scholar-collab] background start failed:', error instanceof Error ? error.message : String(error)));
    return app;
}
export { LabCollabApplication } from './application.js';
export { DshAgentRunner, parseJsonObject } from './agent-runner.js';
export { PersonalApplication } from './personal/application.js';
export { TeamApplication } from './team/application.js';
