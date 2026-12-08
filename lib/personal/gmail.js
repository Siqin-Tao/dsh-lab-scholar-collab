import { MAX_MAIL_BYTES } from './filter.js';
export const SCHOLAR_SENDER = 'scholaralerts-noreply@google.com';
const MAX_NODE_COUNT = 20_000;
const MAX_DEPTH = 40;
function accountName(value) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > 128 || /[\0\r\n]/.test(value))
        throw new Error('邮箱账号名格式无效');
    return value.trim();
}
function messageUid(value) {
    if ((typeof value !== 'string' && typeof value !== 'number') || !String(value) || String(value).length > 128 || /[\0\r\n]/.test(String(value)))
        throw new Error('邮箱邮件 UID 格式无效');
    return String(value);
}
function mailDate(value) {
    const parsed = typeof value === 'string' ? Date.parse(value) : NaN;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}
function fromAddress(value) {
    return String(value?.[0]?.address ?? '').trim();
}
function escapeHtml(value) {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\0/g, '').replace(/"/g, '&quot;');
}
/** Preserve the EmailService's inert rich-body links for the existing standalone Scholar parser. */
function richBodyHtml(rich) {
    if (!rich || !Array.isArray(rich.nodes) || !rich.nodes.length)
        return undefined;
    let visited = 0;
    let length = 0;
    const visit = (node, depth) => {
        if (++visited > MAX_NODE_COUNT || depth > MAX_DEPTH || length > MAX_MAIL_BYTES)
            return '';
        if (typeof node === 'string') {
            length += node.length;
            return escapeHtml(node);
        }
        if (!node || typeof node !== 'object' || Array.isArray(node))
            return '';
        const children = Array.isArray(node.children) ? node.children : [];
        const inner = children.map(child => visit(child, depth + 1)).join('');
        const tag = typeof node.tag === 'string' ? node.tag.toLowerCase() : '';
        if (tag === 'a') {
            const href = typeof node.href === 'string' && node.href.length <= 4096 ? escapeHtml(node.href) : '';
            return `<a${href ? ` href="${href}"` : ''}>${inner}</a>`;
        }
        if (tag === 'br')
            return '<br>';
        const allowed = ['h1', 'h2', 'h3', 'h4', 'p', 'div', 'span', 'ul', 'ol', 'li', 'table', 'tr', 'td', 'th', 'section', 'article', 'blockquote'];
        return `<${allowed.includes(tag) ? tag : 'div'}>${inner}</${allowed.includes(tag) ? tag : 'div'}>`;
    };
    const output = rich.nodes.map(node => visit(node, 0)).join('');
    return output || undefined;
}
export function senderAddress(value) {
    const trimmed = value.trim();
    const bracket = /<([^<>]+)>/.exec(trimmed)?.[1] ?? trimmed;
    return bracket.trim().toLowerCase();
}
export function isScholarSender(value) { return senderAddress(value) === SCHOLAR_SENDER; }
/**
 * Uses the exact public settings resolver and EmailService used by the literature tracker.
 * Only this Host-side class sees account configuration; the Client receives account names only.
 */
export class DshEmailAccountClient {
    ctx;
    options;
    modulePromise;
    service;
    serviceRevision = -1;
    constructor(ctx, options = {}) {
        this.ctx = ctx;
        this.options = options;
    }
    module() {
        this.modulePromise ??= this.options.moduleLoader?.() ?? import('dsh-email');
        return this.modulePromise;
    }
    async settings() {
        const describe = this.ctx?.settings?.describe;
        if (typeof describe !== 'function')
            throw new Error('DSH 邮箱授权服务不可用；请前往「设置 → 邮箱授权」添加 account1');
        const descriptor = describe.call(this.ctx.settings).find((row) => ['dsh-email', 'tool-email', 'include:tool-email'].includes(row?.ns));
        if (!descriptor?.value || typeof descriptor.value !== 'object')
            throw new Error('尚未配置邮箱账号；请前往「设置 → 邮箱授权」添加 account1');
        const rows = this.ctx?.configEditor?.configuration?.() ?? [];
        const record = rows.find((row) => {
            const entry = row?.entry;
            const id = entry?.options?.id ?? entry?.id ?? entry?.patchId;
            return id === 'include:tool-email' || id === 'tool-email';
        });
        const hostConfig = { ...(record?.inherited ?? {}), ...(record?.override ?? {}) };
        const { resolveEmailSettings, toEmailConfig } = await this.module();
        // Exact EmailRuntime.getEffectiveSettings order: Host config, then the user's settings projection.
        const projected = toEmailConfig(descriptor.value, descriptor.user ?? {});
        const value = resolveEmailSettings({
            ...hostConfig,
            ...projected,
            ...(typeof descriptor.value.serverPresets === 'string' ? { serverPresets: descriptor.value.serverPresets } : {}),
        });
        if (!(value.accounts instanceof Map) || !value.accounts.size)
            throw new Error('尚未配置邮箱账号；请前往「设置 → 邮箱授权」添加 account1');
        return { value, revision: typeof descriptor.revision === 'number' ? descriptor.revision : 0 };
    }
    async pool() {
        const { value: settings, revision } = await this.settings();
        if (!this.service || revision !== this.serviceRevision) {
            this.service?.dispose?.();
            const { EmailService } = await this.module();
            this.service = new EmailService(settings);
            this.serviceRevision = revision;
        }
        return { service: this.service, settings };
    }
    async listAccounts() {
        const { value } = await this.settings();
        return [...value.accounts.keys()].sort((left, right) => Number(right === value.defaultAccount) - Number(left === value.defaultAccount) || left.localeCompare(right))
            .map(name => ({ name: accountName(name), isDefault: name === value.defaultAccount }));
    }
    async hasAccount(account) {
        const { value } = await this.settings();
        const name = accountName(account);
        return value.accounts.has(name);
    }
    resolveAccount(settings, account) {
        const name = accountName(account || settings.defaultAccount);
        const config = settings.accounts.get(name);
        if (!config)
            throw new Error(`邮箱账号 ${name} 不存在；请在「设置 → 邮箱授权」选择已配置账号`);
        const folder = config.inboxFolder || 'INBOX';
        if (folder.length > 200 || /[\0\r\n]/.test(folder))
            throw new Error('邮箱收件箱名称格式无效');
        return { name, folder };
    }
    async list(account, afterSeconds, maximum, signal) {
        if (!Number.isSafeInteger(maximum) || maximum < 1 || maximum > 100)
            throw new Error('邮箱同步数量必须为 1–100');
        if (!Number.isSafeInteger(afterSeconds) || afterSeconds < 0)
            throw new Error('邮箱同步水位无效');
        const { service, settings } = await this.pool();
        const selected = this.resolveAccount(settings, account);
        const since = afterSeconds > 0 ? new Date(afterSeconds * 1000) : undefined;
        const result = await service.list(selected.name, selected.folder, maximum, 0, false, since, undefined, signal);
        if (!Array.isArray(result.messages) || result.messages.length > maximum)
            throw new Error('邮箱列表返回格式或数量无效');
        return result.messages.map(message => ({
            id: messageUid(message.uid), internalDate: mailDate(message.date), subject: String(message.subject ?? '').slice(0, 4096),
            from: fromAddress(message.from), folder: selected.folder, ...(typeof message.seen === 'boolean' ? { seen: message.seen } : {}),
        }));
    }
    /** Exactly the literature tracker's read contract: never request an \Seen mutation. */
    async content(account, message, signal) {
        const { service, settings } = await this.pool();
        const selected = this.resolveAccount(settings, account);
        const rawUid = messageUid(message.id);
        const uid = /^\d+$/.test(rawUid) ? Number(rawUid) : rawUid;
        const mail = await service.read(selected.name, uid, selected.folder, signal, { markRead: false });
        if (mail.markedRead === true)
            throw new Error('邮箱服务报告意外已读状态变更，已停止解析');
        if (messageUid(mail.uid) !== rawUid)
            throw new Error('邮箱正文 UID 与列表不一致，已停止解析');
        if (selected.folder !== message.folder)
            throw new Error('邮箱账号或文件夹已改变，请重新同步');
        const html = richBodyHtml(mail.rich);
        return {
            id: rawUid, internalDate: mailDate(mail.date), subject: String(mail.subject ?? '').slice(0, 4096), from: fromAddress(mail.from),
            text: String(mail.text ?? '').slice(0, MAX_MAIL_BYTES),
            ...(html ? { html } : {}),
        };
    }
    async dispose() {
        this.service?.dispose?.();
        this.service = undefined;
        this.serviceRevision = -1;
    }
}
