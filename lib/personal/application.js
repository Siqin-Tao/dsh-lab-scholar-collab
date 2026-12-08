import { randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { installAnalysisToolIsolation } from '../agent-runner.js';
import { paperDedupeUid, safeMemberId } from '../types.js';
import { authorName, generateAuthorAliases, matchAuthor, normalizePaperTitle, parseAuthorBook, parseScholarMessage, discoverScholarAuthor, classifyScholarSubject } from './filter.js';
import { DshEmailAccountClient, isScholarSender } from './gmail.js';
import { PersonalPaperAnalyzer, cleanPaperTitle, sanitizePublicEvidence, unanalysed } from './analysis.js';
import { createPersonalClusters, fixturePersonalClusters } from './clusters.js';
import { PersonalStorage, personalClusterSignature, publicSettings } from './storage.js';
const SANDBOX_MEMBERS = new Set(['memberA', 'memberB', 'memberC']);
const MAX_LOGS = 500;
function plainObject(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        throw new Error('action body 必须是对象');
    return value;
}
function strictBoolean(value, field) {
    if (typeof value !== 'boolean')
        throw new Error(field + ' 必须是 boolean');
    return value;
}
function boundedSetting(value, field, maximum) {
    if (typeof value !== 'string' || value.length > maximum || value.includes('\0') || /[\r\n]/.test(value) && field !== 'researchDirections')
        throw new Error(field + ' 格式无效');
    return value.trim();
}
function markdownText(value) {
    return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '').replace(/\0/g, '').trim();
}
function markdownUrl(value) {
    try {
        const url = new URL(value);
        return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : undefined;
    }
    catch {
        return undefined;
    }
}
function actionKeys(body, allowed) {
    if (Object.keys(body).length > allowed.length || Object.keys(body).some(key => !allowed.includes(key)))
        throw new Error(`${String(body.action)} 含未知字段`);
}
function patchKeys(patch, allowed) {
    if (!Object.keys(patch).length || Object.keys(patch).some(key => !allowed.has(key)))
        throw new Error('patch 含未知字段或为空');
}
function errorText(error) {
    const text = error instanceof Error ? error.message : String(error);
    return text.replace(/[\r\n\0]/g, ' ').replace(/(?:password|access[_-]?token|refresh[_-]?token)(\s*[:=]\s*)\S+/gi, '$1[redacted]').slice(0, 1000);
}
export class PersonalApplication {
    options;
    storages = new Map();
    mailbox;
    analyzer;
    syncJobs = new Map();
    analysisChains = new Map();
    metadataBackfillStarted = false;
    nextAutoSyncAt = null;
    syncingMembers = new Set();
    fixtureDocument;
    fixedCloudMemberId;
    pollTimer;
    started = false;
    stopped = false;
    abort = new AbortController();
    constructor(options) {
        this.options = options;
        if (!options || typeof options.getMode !== 'function' || typeof options.getActiveMemberId !== 'function')
            throw new Error('PersonalApplication 缺少模式/成员回调');
        this.mailbox = options.mailbox ?? new DshEmailAccountClient(options.ctx);
        this.analyzer = new PersonalPaperAnalyzer(options.ctx, options.analysisDependencies);
        if (this.mode() === 'cloud')
            this.fixedCloudMemberId = safeMemberId(options.getActiveMemberId());
        if (typeof options.ctx?.effect === 'function')
            installAnalysisToolIsolation(options.ctx);
    }
    mode() { return this.options.getMode() === 'cloud' ? 'cloud' : 'sandbox'; }
    /** Mode-scoped storage: cloud never reads sandbox fixtures, sandbox never writes the cloud library. */
    get storage() {
        const mode = this.mode();
        let storage = this.storages.get(mode);
        if (!storage) {
            storage = new PersonalStorage(resolve(this.options.dataRoot), mode === 'cloud' ? 'personal' : 'sandbox-personal');
            this.storages.set(mode, storage);
        }
        return storage;
    }
    member(rawMemberId) {
        const mode = this.mode();
        if (mode === 'cloud') {
            const active = safeMemberId(this.options.getActiveMemberId());
            this.fixedCloudMemberId ??= active;
            const requested = rawMemberId === undefined || rawMemberId === null ? active : safeMemberId(rawMemberId);
            if (active !== this.fixedCloudMemberId || requested !== this.fixedCloudMemberId)
                throw new Error('云端个人库绑定固定 memberId，禁止切换成员');
            return requested;
        }
        const requested = rawMemberId === undefined || rawMemberId === null ? safeMemberId(this.options.getActiveMemberId()) : safeMemberId(rawMemberId);
        if (!SANDBOX_MEMBERS.has(requested))
            throw new Error('sandbox 仅允许 memberA/memberB/memberC');
        return requested;
    }
    assertRunningAllowed() { if (this.stopped)
        throw new Error('个人管线已经停止'); }
    async prepare(memberId) {
        if (this.mode() === 'sandbox') {
            const fixtures = await this.fixtures();
            const fixture = fixtures[memberId];
            if (!fixture)
                throw new Error('sandbox 找不到该成员的独立脱敏样例');
            await this.storage.initialize(memberId, fixture);
        }
        else {
            await this.storage.ensureMember(memberId);
            // Cloud storage must never inherit sandbox fixture papers/authors/logs from legacy installs.
            let fixture;
            try {
                fixture = (await this.fixtures())[memberId];
            }
            catch {
                fixture = undefined;
            }
            await this.storage.purgeSandboxArtifacts(memberId, fixture);
        }
        // Repair legacy rows once: strip [HTML]/[PDF]/[BOOK]/[CITATION] and infer persisted status.
        await this.storage.repairLibrary(memberId);
    }
    fixtures() {
        this.fixtureDocument ??= (async () => {
            const path = resolve(this.options.samplesDir, 'sandbox', 'personal.json');
            const raw = await readFile(path, 'utf8');
            if (Buffer.byteLength(raw, 'utf8') > 20_000_000)
                throw new Error('personal.json 超过安全大小');
            const document = plainObject(JSON.parse(raw));
            if (document.version !== 1 || document.fixture !== true)
                throw new Error('personal.json 必须显式标记 fixture');
            const members = plainObject(document.members), output = {};
            for (const memberId of ['memberA', 'memberB', 'memberC']) {
                const value = plainObject(members[memberId]);
                if (value.memberId !== memberId || plainObject(value.settings).memberId !== memberId || value.gmailConnected !== false || value.syncing !== false)
                    throw new Error('sandbox 成员数据结构或边界无效');
                if (!Array.isArray(value.papers) || value.papers.length < 2 || !Array.isArray(value.followedAuthors) || !Array.isArray(value.ignoredAuthors) || !Array.isArray(value.filterLogs))
                    throw new Error('sandbox 每位成员至少需要两篇独立样例和日志');
                if (!value.filterLogs.some(log => plainObject(log).status === 'dropped' && /recommended|related|推荐|相关研究/i.test(String(plainObject(log).subject))))
                    throw new Error('sandbox 每位成员均需推荐噪音拦截日志');
                output[memberId] = value;
            }
            return output;
        })();
        return this.fixtureDocument;
    }
    async accountDirectory(memberId) {
        if (this.mode() === 'sandbox')
            return { connected: false, accounts: [], error: '' };
        try {
            const accounts = await this.mailbox.listAccounts();
            const selected = (await this.storage.state(memberId)).settings.mailAccount;
            const connected = selected ? accounts.some(account => account.name === selected) : accounts.length > 0;
            return { connected, accounts, error: '' };
        }
        catch {
            return { connected: false, accounts: [], error: '邮箱授权配置读取失败或服务暂不可用，请在「设置 → 邮箱授权」检查；可通过只读诊断查看详细原因。' };
        }
    }
    async listAccounts() {
        if (this.mode() === 'sandbox')
            return [];
        return this.mailbox.listAccounts();
    }
    async snapshot(rawMemberId) {
        const memberId = this.member(rawMemberId);
        await this.prepare(memberId);
        const directory = await this.accountDirectory(memberId);
        const snapshot = await this.storage.snapshot(memberId, this.syncingMembers.has(memberId), directory.connected, directory.accounts, directory.error);
        return {
            ...snapshot,
            autoSyncEnabled: this.mode() === 'cloud' && this.started && !this.stopped,
            autoSyncNextAt: this.nextAutoSyncAt,
        };
    }
    async start() {
        if (this.started || this.stopped)
            return;
        this.started = true;
        this.abort = new AbortController();
        this.nextAutoSyncAt = null;
        void this.resumePendingAnalyses();
        void this.backfillLegacyMetadata();
        this.scheduleBackgroundPoll();
    }
    /** One best-effort metadata pass for legacy rows whose [HTML]/[PDF] title previously blocked lookup. */
    async backfillLegacyMetadata() {
        if (this.mode() !== 'cloud' || this.stopped || this.metadataBackfillStarted)
            return;
        this.metadataBackfillStarted = true;
        try {
            const memberId = this.member();
            const state = await this.storage.state(memberId);
            const targets = state.papers.filter(paper => !paper.dismissed
                && paper.analysisStatus !== 'running' && paper.analysisStatus !== 'pending'
                && !paper.journal && !paper.publishedAt && !paper.doi).slice(0, 20);
            let updated = 0;
            for (const target of targets) {
                if (this.stopped)
                    return;
                try {
                    const enriched = await this.analyzer.enrich(target);
                    if (!enriched.sources.length && !enriched.journal && !enriched.publishedAt && !enriched.doi)
                        continue;
                    await this.storage.lock(memberId, async () => {
                        const current = await this.storage.state(memberId);
                        const paper = current.papers.find(item => item.id === target.id);
                        if (!paper)
                            return;
                        Object.assign(paper, this.mergeMetadata(paper, enriched, { preserve: true }));
                        paper.updatedAt = new Date().toISOString();
                        await this.storage.writeState(memberId, current);
                        updated++;
                    });
                }
                catch (error) {
                    this.options.ctx?.logger?.warn?.('lab-collab metadata backfill failed for %s: %s', target.id, errorText(error));
                }
            }
            if (updated)
                this.options.ctx?.logger?.info?.('lab-collab backfilled public metadata for %d legacy paper(s)', updated);
        }
        catch (error) {
            this.options.ctx?.logger?.warn?.('lab-collab metadata backfill could not start: %s', errorText(error));
        }
    }
    /** Resume queue entries persisted before a host restart; failed rows stay failed until the user retries. */
    async resumePendingAnalyses() {
        if (this.mode() !== 'cloud' || this.stopped)
            return;
        try {
            const memberId = this.member();
            const state = await this.storage.state(memberId);
            const ids = state.papers.filter(paper => paper.analysisStatus === 'pending').map(paper => paper.id);
            if (ids.length) {
                this.options.ctx?.logger?.info?.('lab-collab resuming %d pending analysis job(s)', ids.length);
                this.enqueueAnalyses(memberId, ids);
            }
        }
        catch (error) {
            this.options.ctx?.logger?.warn?.('lab-collab could not resume pending analyses: %s', errorText(error));
        }
    }
    scheduleBackgroundPoll(delayMs = 30_000) {
        if (!this.started || this.stopped || this.mode() !== 'cloud') {
            this.nextAutoSyncAt = null;
            return;
        }
        if (this.pollTimer)
            clearTimeout(this.pollTimer);
        const delay = Math.max(1000, delayMs);
        this.nextAutoSyncAt = new Date(Date.now() + delay).toISOString();
        this.pollTimer = setTimeout(() => {
            this.nextAutoSyncAt = null;
            void (async () => {
                let minutes = 15;
                try {
                    const memberId = this.member();
                    const state = await this.storage.state(memberId);
                    minutes = state.settings.pollMinutes;
                    this.enqueueAnalyses(memberId, await this.beginSync(memberId, false));
                }
                catch (error) {
                    if (!this.stopped && !this.abort.signal.aborted)
                        this.options.ctx?.logger?.warn?.('personal Gmail background sync: %s', errorText(error));
                }
                finally {
                    if (!this.stopped)
                        this.scheduleBackgroundPoll(Math.max(1, minutes) * 60_000);
                }
            })();
        }, delay);
        this.pollTimer.unref?.();
    }
    async stop() {
        if (this.stopped)
            return;
        this.stopped = true;
        if (this.pollTimer)
            clearTimeout(this.pollTimer);
        this.pollTimer = undefined;
        this.nextAutoSyncAt = null;
        this.abort.abort();
        await this.mailbox.dispose();
        await Promise.all([...this.syncJobs.values()].map(task => task.catch(() => { })));
        await Promise.all([...this.analysisChains.values()].map(task => task.catch(() => { })));
        this.syncJobs.clear();
        this.analysisChains.clear();
        this.syncingMembers.clear();
    }
    async sync(rawMemberId) {
        this.assertRunningAllowed();
        const memberId = this.member(rawMemberId);
        await this.prepare(memberId);
        if (this.mode() === 'sandbox')
            return this.snapshot(memberId); // no network and no Agent
        this.enqueueAnalyses(memberId, await this.beginSync(memberId, true));
        return this.snapshot(memberId);
    }
    async beginSync(memberId, manual) {
        this.member(memberId);
        const running = this.syncJobs.get(memberId);
        if (running)
            return running;
        const task = (async () => {
            this.syncingMembers.add(memberId);
            try {
                return await this.storage.lock(memberId, () => this.performSync(memberId, manual));
            }
            finally {
                this.syncingMembers.delete(memberId);
            }
        })();
        this.syncJobs.set(memberId, task);
        try {
            return await task;
        }
        finally {
            if (this.syncJobs.get(memberId) === task)
                this.syncJobs.delete(memberId);
        }
    }
    async selectedAccount(memberId) {
        const accounts = await this.mailbox.listAccounts();
        if (!accounts.length)
            throw new Error('尚未配置邮箱账号；请前往「设置 → 邮箱授权」添加 account1');
        const configured = (await this.storage.state(memberId)).settings.mailAccount;
        const selected = configured || accounts.find(account => account.isDefault)?.name || accounts[0].name;
        if (!accounts.some(account => account.name === selected))
            throw new Error(`所选邮箱账号 ${selected} 已不存在；请在「设置 → 邮箱授权」后重新选择`);
        return selected;
    }
    async performSync(memberId, manual) {
        const queued = [];
        try {
            const account = await this.selectedAccount(memberId);
            let state = await this.storage.state(memberId);
            state.settings.mailAccount = account;
            if (state.settings.mailAccountBound !== account) {
                // Each account owns an independent watermark and recent-ID set.
                state.settings.mailAccountBound = account;
                state.settings.highWaterAfter = Math.max(1, Math.floor(Date.now() / 1000) - 1);
                state.settings.hasSynced = false;
                state.settings.manualBackfillUsed = false;
                state.settings.recentMessageIds = [];
                await this.storage.writeState(memberId, state);
            }
            const initialBackfill = manual && !state.settings.hasSynced && !state.settings.manualBackfillUsed;
            const afterSeconds = initialBackfill ? Math.max(1, Math.floor((Date.now() - 30 * 24 * 60 * 60 * 1000) / 1000)) : state.settings.highWaterAfter;
            const messages = await this.mailbox.list(account, afterSeconds, 50, this.abort.signal);
            messages.sort((a, b) => a.internalDate - b.internalDate);
            for (const summary of messages) {
                if (this.stopped || this.abort.signal.aborted)
                    throw new Error('个人同步已停止');
                if (state.settings.recentMessageIds.includes(summary.id))
                    continue;
                if (!isScholarSender(summary.from)) {
                    this.log(state, 'dropped', summary.subject, 'sender-not-scholar', 0);
                    this.markMessage(state, summary);
                    await this.storage.writeState(memberId, state);
                    continue;
                }
                const followedBook = { authors: state.followedAuthors }, ignoredBook = { authors: state.ignoredAuthors };
                const decision = classifyScholarSubject(summary.subject, followedBook, ignoredBook);
                if (!decision.accepted && ['recommended-or-related', 'unsupported-subject', 'empty-subject', 'ignored-author'].includes(decision.reason)) {
                    this.log(state, 'dropped', summary.subject, decision.reason, 0);
                    this.markMessage(state, summary);
                    await this.storage.writeState(memberId, state);
                    continue;
                }
                // Unfollowed/missing strong subjects may be discoverable; only they justify body fetching.
                const content = await this.mailbox.content(account, summary, this.abort.signal);
                if (!isScholarSender(content.from) || content.subject !== summary.subject)
                    throw new Error('完整邮件与主题元数据不匹配，已停止本次同步');
                const discovery = discoverScholarAuthor(content, followedBook, ignoredBook);
                if (discovery) {
                    state.followedAuthors.push(this.newAuthor(discovery.name, 'auto_discovered', state));
                    this.log(state, 'kept', summary.subject, 'auto-discovered-author: ' + discovery.name, 0);
                    await this.storage.writeState(memberId, state);
                }
                // A generic "New articles" subject can still name the author only in the footer.
                // Once the footer author is persisted, give the parser the equivalent strong subject.
                const discoveredFromFooter = discovery?.evidence.startsWith('footer:') === true;
                const subjectAccepted = classifyScholarSubject(content.subject, { authors: state.followedAuthors }, ignoredBook).accepted;
                const parseContent = discoveredFromFooter && !subjectAccepted
                    ? { ...content, subject: `${discovery.name} - ${discovery.kind === 'new-citations' ? 'new citations' : 'new articles'}` }
                    : content;
                const parsed = parseScholarMessage(parseContent, { authors: state.followedAuthors }, ignoredBook);
                if (!parsed.subject.accepted) {
                    this.log(state, 'dropped', summary.subject, parsed.subject.reason, 0);
                    this.markMessage(state, summary);
                    await this.storage.writeState(memberId, state);
                    continue;
                }
                let inserted = 0, duplicates = 0;
                for (const candidate of parsed.papers) {
                    if (this.stopped || this.abort.signal.aborted)
                        throw new Error('个人同步已停止');
                    const transient = this.candidatePaper(memberId, candidate, state.settings);
                    // Metadata enrichment precedes DOI-aware dedupe; title fallback catches offline runs.
                    const enriched = await this.analyzer.enrich(transient);
                    const paper = this.mergeMetadata(transient, enriched);
                    if (await this.storage.hasTombstone(memberId, paper)) {
                        this.log(state, 'dropped', summary.subject, 'permanently-deleted-tombstone; not resurrecting user deletion', 0);
                        continue;
                    }
                    const duplicate = state.papers.some(item => item.paperUid === paper.paperUid || item.paperUid === transient.paperUid
                        || normalizePaperTitle(cleanPaperTitle(item.title)) === normalizePaperTitle(cleanPaperTitle(paper.title)));
                    if (duplicate) {
                        duplicates++;
                        continue;
                    }
                    // Persist the enriched paper first, then run the Agent through the background queue.
                    paper.analysisStatus = 'pending';
                    paper.analysisError = undefined;
                    paper.analysisSessionId = '';
                    paper.analysis = unanalysed('已进入 DSH Agent 分析队列');
                    state.papers.unshift(paper);
                    queued.push(paper.id);
                    inserted++;
                    // Commit each fully sanitized paper; no raw mail is buffered for a later write.
                    await this.storage.writeState(memberId, state);
                }
                const reasons = [...new Set(parsed.discarded.map(row => row.reason))].join(', ');
                this.log(state, inserted || duplicates ? 'kept' : 'dropped', summary.subject, [`accepted=${parsed.papers.length}`, `inserted=${inserted}`, `duplicates=${duplicates}`, reasons ? 'filtered=' + reasons : '', parsed.truncated ? 'body-truncated' : ''].filter(Boolean).join('; '), inserted);
                this.markMessage(state, summary);
                state.settings.highWaterAfter = Math.max(state.settings.highWaterAfter, Math.floor(summary.internalDate / 1000));
                await this.storage.writeState(memberId, state);
            }
            state.settings.hasSynced = true;
            if (initialBackfill)
                state.settings.manualBackfillUsed = true;
            state.settings.highWaterAfter = Math.max(state.settings.highWaterAfter, Math.floor(Date.now() / 1000) - 1);
            const finishedAt = new Date().toISOString();
            state.settings.lastSyncAt = finishedAt;
            state.settings.lastAutoSyncError = '';
            if (!manual)
                state.settings.lastAutoSyncAt = finishedAt;
            await this.storage.writeState(memberId, state);
            return queued;
        }
        catch (error) {
            const state = await this.storage.state(memberId);
            if (!manual && !this.stopped && !this.abort.signal.aborted)
                state.settings.lastAutoSyncError = errorText(error);
            this.log(state, 'error', '', 'sync-error: ' + errorText(error), 0);
            await this.storage.writeState(memberId, state);
            throw error;
        }
    }
    markMessage(state, message) {
        state.settings.recentMessageIds = [message.id, ...state.settings.recentMessageIds.filter(id => id !== message.id)].slice(0, 2000);
    }
    log(state, status, subject, reason, paperCount) {
        state.filterLogs.unshift({ id: 'filter:' + randomUUID(), createdAt: new Date().toISOString(), status, subject: String(subject).slice(0, 4096), reason: String(reason).slice(0, 2000), paperCount });
        state.filterLogs = state.filterLogs.slice(0, MAX_LOGS);
    }
    newAuthor(rawName, source, state) {
        const name = authorName(rawName), ignored = { authors: state.ignoredAuthors }, followed = { authors: state.followedAuthors };
        if (matchAuthor(name, ignored))
            throw new Error('黑名单优先，不能关注：' + name);
        if (matchAuthor(name, followed))
            throw new Error('作者已存在：' + name);
        const entry = { name, aliases: generateAuthorAliases(name), addedAt: new Date().toISOString(), source };
        for (const alias of [entry.name, ...entry.aliases])
            if (matchAuthor(alias, ignored))
                throw new Error('作者别名与黑名单冲突');
        // Re-validating catches collisions between two different canonical names.
        parseAuthorBook({ authors: [...state.followedAuthors, entry] });
        return entry;
    }
    candidatePaper(memberId, candidate, settings) {
        const now = new Date().toISOString(), paperUid = paperDedupeUid('', candidate.title);
        return {
            id: `personal:${memberId}:${randomUUID()}`, paperUid, title: cleanPaperTitle(candidate.title), authors: candidate.authors,
            correspondingAuthor: '', journal: '', publishedAt: '', paperType: 'Research', originalUrl: candidate.url, doi: '',
            abstract: sanitizePublicEvidence(candidate.abstract), evidenceScope: candidate.abstract ? 'email_snippet' : 'metadata', matchedAuthor: candidate.matchedAuthor,
            relation: candidate.relation,
            ...(candidate.citedOriginalTitle ? { citedOriginal: { title: candidate.citedOriginalTitle, journal: '', publishedAt: '', correspondingAuthor: candidate.matchedAuthor } } : {}),
            analysis: unanalysed('等待 DSH Agent 分析'), sources: [{ provider: 'google-scholar-email', url: candidate.url, retrievedAt: now, fields: ['title', 'authors', 'abstract'], note: '仅保留结构化公开文献字段，不保留 Gmail uid/messageId 或原始邮件。' }],
            metadataErrors: [], analysisSessionId: '', analysisStatus: 'pending', read: false, favorite: false, shared: false, createdAt: now, updatedAt: now,
        };
    }
    mergeMetadata(paper, metadata, options = {}) {
        const now = new Date().toISOString(), doi = metadata.doi || paper.doi;
        const abstract = metadata.abstract || paper.abstract;
        const evidenceScope = metadata.abstract ? 'abstract'
            : paper.abstract ? (paper.evidenceScope === 'metadata' ? 'email_snippet' : paper.evidenceScope) : 'metadata';
        const title = cleanPaperTitle(metadata.title || paper.title);
        return {
            ...paper, title, authors: metadata.authors.length ? metadata.authors : paper.authors,
            correspondingAuthor: metadata.correspondingAuthor || paper.correspondingAuthor, journal: metadata.journal || paper.journal,
            publishedAt: metadata.publishedAt || paper.publishedAt, paperType: metadata.paperType ?? paper.paperType,
            originalUrl: metadata.originalUrl || paper.originalUrl, doi, abstract, evidenceScope,
            paperUid: options.preserve ? paper.paperUid : paperDedupeUid(doi, title),
            sources: (() => {
                const byProvider = new Map();
                for (const source of [...paper.sources, ...metadata.sources])
                    byProvider.set(source.provider, source);
                return [...byProvider.values()];
            })(), metadataErrors: metadata.metadataErrors,
            ...(options.preserve ? {} : { analysisSessionId: '', analysisStatus: 'pending', updatedAt: now }),
        };
    }
    /** Bounded read-only connectivity/parser verification; no library writes and no Agent calls. */
    async probeMailbox(rawMemberId, rawAccount, maximum = 3) {
        this.assertRunningAllowed();
        const memberId = this.member(rawMemberId);
        if (this.mode() !== 'cloud')
            throw new Error('sandbox 不读取真实邮箱；诊断探针仅用于云端账号');
        await this.prepare(memberId);
        if (!Number.isSafeInteger(maximum) || maximum < 1 || maximum > 3)
            throw new Error('只读邮箱验证每次只允许 1–3 封候选邮件');
        const account = rawAccount === undefined || rawAccount === null || rawAccount === ''
            ? await this.selectedAccount(memberId)
            : boundedSetting(rawAccount, 'mailAccount', 128);
        const state = await this.storage.state(memberId);
        const followed = { authors: state.followedAuthors }, ignored = { authors: state.ignoredAuthors };
        const candidates = (await this.mailbox.list(account, 0, 12, this.abort.signal)).filter(message => isScholarSender(message.from)).slice(0, maximum);
        const messages = [];
        for (const summary of candidates) {
            const decision = classifyScholarSubject(summary.subject, followed, ignored);
            if (!decision.accepted && ['recommended-or-related', 'unsupported-subject', 'empty-subject', 'ignored-author'].includes(decision.reason)) {
                messages.push({ subject: summary.subject, reason: decision.reason, bodyRead: false, paperCount: 0 });
                continue;
            }
            const content = await this.mailbox.content(account, summary, this.abort.signal);
            if (!isScholarSender(content.from) || content.subject !== summary.subject)
                throw new Error('完整邮件与主题元数据不匹配，已停止只读验证');
            const discovery = discoverScholarAuthor(content, followed, ignored);
            const parsed = parseScholarMessage(content, followed, ignored);
            messages.push({
                subject: summary.subject,
                reason: parsed.subject.accepted ? 'accepted' : parsed.subject.reason,
                bodyRead: true,
                paperCount: parsed.papers.length,
                discardedCount: parsed.discarded.length,
                ...(discovery ? { discoveredAuthor: discovery.name } : {}),
            });
        }
        const after = await this.mailbox.list(account, 0, 100, this.abort.signal);
        const unreadStatePreserved = candidates.every(before => after.find(message => message.id === before.id)?.seen === before.seen);
        return {
            account,
            transport: 'dsh-email EmailRuntime/EmailService settings + read(markRead:false)',
            checkedAt: new Date().toISOString(),
            candidateCount: candidates.length,
            bodyReadCount: messages.filter(message => message.bodyRead === true).length,
            parsedPaperCount: messages.reduce((sum, message) => sum + Number(message.paperCount ?? 0), 0),
            unreadStatePreserved,
            noAgentInvoked: true,
            noLibraryWrites: true,
            messages,
        };
    }
    async refreshClusters(rawMemberId) {
        this.assertRunningAllowed();
        const memberId = this.member(rawMemberId);
        await this.prepare(memberId);
        const visible = (await this.storage.state(memberId)).papers.filter(paper => !paper.dismissed);
        if (!visible.length)
            return this.snapshot(memberId);
        let result;
        if (this.mode() === 'sandbox') {
            result = fixturePersonalClusters(visible);
        }
        else {
            const cwd = resolve(this.options.dataRoot, 'personal-agent-workspace');
            await mkdir(cwd, { recursive: true, mode: 0o700 });
            result = await createPersonalClusters(this.options.ctx, cwd, visible, this.options.clusterRunner);
        }
        await this.storage.lock(memberId, async () => {
            const current = (await this.storage.state(memberId)).papers.filter(paper => !paper.dismissed);
            if (personalClusterSignature(visible) !== personalClusterSignature(current)) {
                throw new Error('聚类期间个人文献列表已改变；未用旧分组覆盖新库，请重新刷新');
            }
            await this.storage.saveClusters(memberId, result, current);
        });
        return this.snapshot(memberId);
    }
    async setSettings(rawMemberId, rawPatch) {
        const memberId = this.member(rawMemberId), patch = plainObject(rawPatch);
        patchKeys(patch, new Set(['memberId', 'mailAccount', 'pollMinutes', 'researchDirections', 'modelProvider', 'modelId']));
        if (patch.memberId !== undefined && safeMemberId(patch.memberId) !== memberId)
            throw new Error('不能通过 setSettings 切换成员');
        await this.storage.lock(memberId, async () => {
            const state = await this.storage.state(memberId), settings = state.settings;
            if (patch.mailAccount !== undefined) {
                const next = boundedSetting(patch.mailAccount, 'mailAccount', 128);
                if (this.mode() === 'cloud' && next && !await this.mailbox.hasAccount(next))
                    throw new Error(`邮箱账号 ${next} 不存在；请先前往「设置 → 邮箱授权」配置`);
                if (settings.mailAccount !== next)
                    settings.mailAccountBound = '';
                settings.mailAccount = next;
            }
            if (patch.pollMinutes !== undefined) {
                if (typeof patch.pollMinutes !== 'number' || !Number.isSafeInteger(patch.pollMinutes) || patch.pollMinutes < 1 || patch.pollMinutes > 1440)
                    throw new Error('pollMinutes 必须为 1–1440 的整数');
                settings.pollMinutes = patch.pollMinutes;
            }
            if (patch.researchDirections !== undefined)
                settings.researchDirections = boundedSetting(patch.researchDirections, 'researchDirections', 10_000);
            if (patch.modelProvider !== undefined)
                settings.modelProvider = boundedSetting(patch.modelProvider, 'modelProvider', 120);
            if (patch.modelId !== undefined)
                settings.modelId = boundedSetting(patch.modelId, 'modelId', 200);
            if (Boolean(settings.modelProvider) !== Boolean(settings.modelId))
                throw new Error('modelProvider 与 modelId 必须同时设置或同时留空');
            await this.storage.writeState(memberId, state);
            if (this.started && this.mode() === 'cloud')
                this.scheduleBackgroundPoll(settings.pollMinutes * 60_000);
        });
        return this.snapshot(memberId);
    }
    async addAuthor(rawMemberId, name) {
        const memberId = this.member(rawMemberId);
        await this.prepare(memberId);
        await this.storage.lock(memberId, async () => {
            const state = await this.storage.state(memberId);
            state.followedAuthors.push(this.newAuthor(name, 'manual', state));
            await this.storage.writeState(memberId, state);
        });
        return this.snapshot(memberId);
    }
    async ignoreAuthor(rawMemberId, name) {
        const memberId = this.member(rawMemberId);
        await this.prepare(memberId);
        const canonical = authorName(name);
        await this.storage.lock(memberId, async () => {
            const state = await this.storage.state(memberId), ignoredBook = { authors: state.ignoredAuthors };
            if (!matchAuthor(canonical, ignoredBook))
                state.ignoredAuthors.push({ name: canonical, aliases: generateAuthorAliases(canonical), addedAt: new Date().toISOString(), source: 'manual' });
            const nextIgnored = { authors: state.ignoredAuthors };
            state.followedAuthors = state.followedAuthors.filter(author => ![author.name, ...author.aliases].some(alias => matchAuthor(alias, nextIgnored)));
            parseAuthorBook({ authors: state.ignoredAuthors });
            await this.storage.writeState(memberId, state);
        });
        return this.snapshot(memberId);
    }
    async restoreAuthor(rawMemberId, name) {
        const memberId = this.member(rawMemberId);
        await this.prepare(memberId);
        const canonical = authorName(name);
        await this.storage.lock(memberId, async () => {
            const state = await this.storage.state(memberId), ignored = { authors: state.ignoredAuthors };
            const target = matchAuthor(canonical, ignored);
            if (target)
                state.ignoredAuthors = state.ignoredAuthors.filter(author => author.name !== target.name);
            if (!matchAuthor(canonical, { authors: state.followedAuthors }))
                state.followedAuthors.push(this.newAuthor(target?.name ?? canonical, 'manual', state));
            await this.storage.writeState(memberId, state);
        });
        return this.snapshot(memberId);
    }
    async savePaperNote(rawMemberId, paperId, value) {
        if (typeof value !== 'string' || value.length > 10_000)
            throw new Error('备注最多 10000 字符');
        return this.updateOne(rawMemberId, paperId, paper => {
            const note = value.trim(), updatedAt = new Date().toISOString();
            paper.note = note || undefined;
            paper.noteUpdatedAt = note ? updatedAt : undefined;
        });
    }
    async dismissPaper(rawMemberId, paperId) {
        return this.updateOne(rawMemberId, paperId, paper => {
            paper.dismissed = true;
            paper.dismissedAt = new Date().toISOString();
        });
    }
    async restorePaper(rawMemberId, paperId) {
        return this.updateOne(rawMemberId, paperId, paper => {
            paper.dismissed = false;
            paper.dismissedAt = undefined;
        });
    }
    async deletePaperPermanently(rawMemberId, paperId) {
        const memberId = this.member(rawMemberId);
        await this.storage.lock(memberId, async () => {
            const state = await this.storage.state(memberId), paper = state.papers.find(item => item.id === paperId);
            if (!paper)
                throw new Error('论文不存在于该成员的个人库');
            if (!paper.dismissed)
                throw new Error('必须先移入回收站才能彻底删除');
            await this.storage.rememberDeletions(memberId, [paper]);
            state.papers = state.papers.filter(item => item.id !== paperId);
            await this.storage.writeState(memberId, state);
        });
        return this.snapshot(memberId);
    }
    async emptyTrash(rawMemberId) {
        const memberId = this.member(rawMemberId);
        await this.storage.lock(memberId, async () => {
            const state = await this.storage.state(memberId);
            await this.storage.rememberDeletions(memberId, state.papers.filter(paper => paper.dismissed));
            state.papers = state.papers.filter(paper => !paper.dismissed);
            await this.storage.writeState(memberId, state);
        });
        return this.snapshot(memberId);
    }
    async updateOne(rawMemberId, paperId, update) {
        const memberId = this.member(rawMemberId);
        if (typeof paperId !== 'string' || !paperId || paperId.length > 200 || /[\0\r\n]/.test(paperId))
            throw new Error('paperId 格式无效');
        await this.prepare(memberId);
        await this.storage.lock(memberId, async () => {
            const state = await this.storage.state(memberId), paper = state.papers.find(item => item.id === paperId);
            if (!paper)
                throw new Error('论文不存在于该成员的个人库');
            await update(paper, state);
            paper.updatedAt = new Date().toISOString();
            await this.storage.writeState(memberId, state);
        });
        return this.snapshot(memberId);
    }
    async updatePaper(rawMemberId, paperId, rawPatch) {
        const raw = plainObject(rawPatch);
        patchKeys(raw, new Set(['favorite', 'read']));
        const patch = {};
        if (raw.favorite !== undefined)
            patch.favorite = strictBoolean(raw.favorite, 'favorite');
        if (raw.read !== undefined)
            patch.read = strictBoolean(raw.read, 'read');
        return this.updateOne(rawMemberId, paperId, paper => {
            if (patch.favorite !== undefined)
                paper.favorite = patch.favorite;
            if (patch.read !== undefined)
                paper.read = patch.read;
        });
    }
    async saveCorresponding(rawMemberId, paperId, value) {
        if (typeof value !== 'string' || !value.trim() || value.length > 4000 || /[\0\r\n]/.test(value))
            throw new Error('通讯作者必须是 1–4000 字符单行文本');
        // updateOne re-reads and atomically persists library before returning the UI snapshot.
        return this.updateOne(rawMemberId, paperId, paper => { paper.correspondingAuthor = value.trim(); });
    }
    /** Reliable single-paper rerun: metadata is persisted even when the Agent stage fails. */
    async reanalyze(rawMemberId, paperId) {
        const memberId = this.member(rawMemberId);
        if (this.mode() === 'sandbox') {
            await this.updateOne(memberId, paperId, paper => {
                paper.analysisSessionId = `sandbox-fixture:${memberId}:${paper.id}`;
                paper.analysisStatus = 'done';
                paper.analysisError = undefined;
                paper.analysisFinishedAt = new Date().toISOString();
            });
            return { ok: true, paperId, message: '沙盒已校验分析占位；未调用模型' };
        }
        this.assertRunningAllowed();
        await this.prepare(memberId);
        const startedAt = new Date().toISOString();
        const initial = await this.storage.state(memberId);
        const target = initial.papers.find(item => item.id === paperId);
        if (!target)
            throw new Error('论文不存在于该成员的个人库');
        if (target.analysisStatus === 'running')
            throw new Error('该文献正在由 DSH Agent 分析，请稍候再试');
        await this.storage.lock(memberId, async () => {
            const state = await this.storage.state(memberId);
            const paper = state.papers.find(item => item.id === paperId);
            if (!paper)
                throw new Error('论文不存在于该成员的个人库');
            paper.analysisStatus = 'running';
            paper.analysisError = undefined;
            paper.analysisStartedAt = startedAt;
            paper.analysisFinishedAt = undefined;
            paper.updatedAt = startedAt;
            await this.storage.writeState(memberId, state);
        });
        // Metadata completion is independent of the Agent call; a network failure must not block analysis.
        try {
            const enriched = await this.analyzer.enrich(target);
            await this.storage.lock(memberId, async () => {
                const state = await this.storage.state(memberId);
                const paper = state.papers.find(item => item.id === paperId);
                if (!paper)
                    return;
                Object.assign(paper, this.mergeMetadata(paper, enriched, { preserve: true }));
                paper.analysisStatus = 'running';
                paper.analysisError = undefined;
                paper.analysisStartedAt = startedAt;
                paper.updatedAt = new Date().toISOString();
                await this.storage.writeState(memberId, state);
            });
        }
        catch (error) {
            if (this.stopped || this.abort.signal.aborted)
                throw error;
            this.options.ctx?.logger?.warn?.('lab-collab metadata enrich failed before analysis: %s', errorText(error));
            await this.storage.lock(memberId, async () => {
                const state = await this.storage.state(memberId);
                const paper = state.papers.find(item => item.id === paperId);
                if (!paper)
                    return;
                paper.metadataErrors = [...paper.metadataErrors, '元数据补全失败：' + errorText(error)].slice(0, 100);
                await this.storage.writeState(memberId, state);
            });
        }
        const result = await this.analyzeOne(memberId, paperId, { throwOnError: false });
        return {
            ok: result.ok,
            paperId,
            message: result.ok ? 'DSH Agent 分析已完成并保存' : 'DSH Agent 分析失败，具体原因已记录在卡片详情',
            ...(result.error ? { error: result.error } : {}),
        };
    }
    /** Serial per-member Agent queue; every insert is persisted before the model call starts. */
    enqueueAnalyses(memberId, paperIds) {
        if (this.mode() !== 'cloud' || this.stopped || !paperIds.length)
            return;
        const ids = [...new Set(paperIds)];
        const previous = this.analysisChains.get(memberId) ?? Promise.resolve();
        const task = previous.catch(() => { }).then(async () => {
            for (const id of ids) {
                if (this.stopped || this.abort.signal.aborted)
                    return;
                await this.analyzeOne(memberId, id).catch(error => {
                    this.options.ctx?.logger?.warn?.('lab-collab analysis queue: %s', errorText(error));
                });
            }
        });
        this.analysisChains.set(memberId, task);
        void task.finally(() => { if (this.analysisChains.get(memberId) === task)
            this.analysisChains.delete(memberId); });
    }
    async analyzeOne(memberId, paperId, options = {}) {
        const startedAt = new Date().toISOString();
        let paper, settings;
        try {
            const loaded = await this.storage.lock(memberId, async () => {
                const state = await this.storage.state(memberId);
                const found = state.papers.find(item => item.id === paperId);
                if (!found)
                    throw new Error('论文不存在于该成员的个人库');
                found.analysisStatus = 'running';
                found.analysisError = undefined;
                found.analysisStartedAt = startedAt;
                found.analysisFinishedAt = undefined;
                found.updatedAt = startedAt;
                await this.storage.writeState(memberId, state);
                return { paper: found, settings: publicSettings(state.settings) };
            });
            paper = loaded.paper;
            settings = loaded.settings;
        }
        catch (error) {
            const reason = errorText(error);
            if (options.throwOnError)
                throw error;
            return { ok: false, error: reason };
        }
        try {
            const analyzed = await this.analyzer.analyze(paper, settings, this.storage.personalRoot, this.abort.signal);
            await this.storage.lock(memberId, async () => {
                const state = await this.storage.state(memberId);
                const current = state.papers.find(item => item.id === paperId);
                if (!current)
                    return;
                current.analysis = analyzed.analysis;
                current.analysisSessionId = analyzed.analysisSessionId;
                current.analysisStatus = 'done';
                current.analysisError = undefined;
                current.analysisFinishedAt = new Date().toISOString();
                current.updatedAt = current.analysisFinishedAt;
                await this.storage.writeState(memberId, state);
            });
            return { ok: true };
        }
        catch (error) {
            if (this.stopped || this.abort.signal.aborted) {
                if (options.throwOnError)
                    throw error;
            }
            const reason = errorText(error);
            try {
                await this.storage.lock(memberId, async () => {
                    const state = await this.storage.state(memberId);
                    const current = state.papers.find(item => item.id === paperId);
                    if (!current)
                        return;
                    current.analysisStatus = 'failed';
                    current.analysisError = reason;
                    current.analysisSessionId = '';
                    current.analysisFinishedAt = new Date().toISOString();
                    current.updatedAt = current.analysisFinishedAt;
                    await this.storage.writeState(memberId, state);
                });
            }
            catch (writeError) {
                this.options.ctx?.logger?.error?.('lab-collab could not persist analysis failure (%s): %s', paperId, errorText(writeError));
            }
            this.options.ctx?.logger?.error?.('lab-collab personal Agent analysis failed (%s): %s', paperId, reason);
            if (options.throwOnError)
                throw error;
            return { ok: false, error: reason };
        }
    }
    async exportMarkdown(rawMemberId, paperId) {
        const memberId = this.member(rawMemberId), snapshot = await this.snapshot(memberId);
        if (typeof paperId !== 'string' || !paperId || paperId.length > 200)
            throw new Error('paperId 格式无效');
        const paper = snapshot.papers.find(item => item.id === paperId);
        if (!paper)
            throw new Error('论文不存在于该成员的个人库');
        const analysis = paper.analysis, lines = [
            `# ${markdownText(paper.title)}`, '',
            `- Authors: ${markdownText(paper.authors.join(', ') || '未知')}`,
            `- Corresponding author: ${markdownText(paper.correspondingAuthor || '未人工确认')}`,
            `- Journal: ${markdownText(paper.journal || '未知')}`,
            `- Published: ${markdownText(paper.publishedAt || '未知')}`,
            `- DOI: ${markdownText(paper.doi || '未知')}`,
            `- Evidence scope: ${paper.evidenceScope}`,
            `- Relevance score (not an experimental result): ${analysis.score}`,
            `- Keywords: ${markdownText(analysis.keywords.join(', '))}`, '',
            `## 中文摘要\n\n${markdownText(analysis.oneSentence)}`,
            `## 研究背景\n\n${markdownText(analysis.background || '未提供')}`,
            `## 科学问题\n\n${markdownText(analysis.scientificQuestion || '未提供')}`,
            `## Findings\n\n${analysis.findings.map(item => '- ' + markdownText(item)).join('\n')}`,
            `## Methods and evidence\n\n${analysis.methodsAndEvidence.map(item => '- ' + markdownText(item)).join('\n')}`,
            `## Experiment ideas\n\n${analysis.experimentIdeas.map(item => '- ' + markdownText(item)).join('\n')}`,
            `## Limitations\n\n${analysis.limitations.map(item => '- ' + markdownText(item)).join('\n')}`,
            '## Public references', '',
        ];
        if (paper.note)
            lines.push(`## 个人备注\n\n${markdownText(paper.note)}`);
        const original = markdownUrl(paper.originalUrl);
        if (original)
            lines.push(`- [Original paper](${original})`);
        for (const source of paper.sources) {
            const url = markdownUrl(source.url);
            if (url)
                lines.push(`- [${markdownText(source.provider)}](${url}) — ${markdownText(source.fields.join(', '))}`);
        }
        if (paper.metadataErrors.length)
            lines.push('## Metadata warnings', '', ...paper.metadataErrors.map(error => '- ' + markdownText(error)));
        // No settings, credential key, token, Gmail uid/messageId, raw body/MIME or filter-log data.
        return this.storage.writeMarkdown(memberId, paper.id, lines.join('\n\n') + '\n');
    }
    async markShared(rawMemberId, paperUid, value = true) {
        const memberId = this.member(rawMemberId);
        strictBoolean(value, 'value');
        if (typeof paperUid !== 'string' || !paperUid || paperUid.length > 1000 || /[\0\r\n]/.test(paperUid))
            throw new Error('paperUid 格式无效');
        await this.prepare(memberId);
        await this.storage.lock(memberId, async () => {
            const state = await this.storage.state(memberId), paper = state.papers.find(item => item.paperUid === paperUid);
            if (!paper)
                throw new Error('paperUid 不存在于该成员的个人库');
            paper.shared = value;
            paper.updatedAt = new Date().toISOString();
            await this.storage.writeState(memberId, state);
        });
        return this.snapshot(memberId);
    }
    /** Narrow UI/action facade with exact action names and nested patch validation. */
    async action(rawMemberId, rawBody) {
        const body = plainObject(rawBody), memberId = this.member(rawMemberId);
        if (typeof body.action !== 'string')
            throw new Error('action 必须是字符串');
        switch (body.action) {
            case 'snapshot':
                actionKeys(body, ['action']);
                return this.snapshot(memberId);
            case 'sync':
                actionKeys(body, ['action']);
                return this.sync(memberId);
            case 'probeMailbox':
                actionKeys(body, ['action', 'account', 'limit']);
                return this.probeMailbox(memberId, body.account, body.limit === undefined ? 3 : Number(body.limit));
            case 'setSettings':
                actionKeys(body, ['action', 'patch']);
                return this.setSettings(memberId, body.patch);
            case 'refreshClusters':
                actionKeys(body, ['action']);
                return this.refreshClusters(memberId);
            case 'addAuthor':
                actionKeys(body, ['action', 'name']);
                return this.addAuthor(memberId, body.name);
            case 'ignoreAuthor':
                actionKeys(body, ['action', 'name']);
                return this.ignoreAuthor(memberId, body.name);
            case 'restoreAuthor':
                actionKeys(body, ['action', 'name']);
                return this.restoreAuthor(memberId, body.name);
            case 'updatePaper':
                actionKeys(body, ['action', 'paperId', 'patch']);
                return this.updatePaper(memberId, body.paperId, body.patch);
            case 'savePaperNote':
                actionKeys(body, ['action', 'paperId', 'note']);
                return this.savePaperNote(memberId, body.paperId, body.note);
            case 'dismissPaper':
                actionKeys(body, ['action', 'paperId']);
                return this.dismissPaper(memberId, body.paperId);
            case 'restorePaper':
                actionKeys(body, ['action', 'paperId']);
                return this.restorePaper(memberId, body.paperId);
            case 'deletePaperPermanently':
                actionKeys(body, ['action', 'paperId']);
                return this.deletePaperPermanently(memberId, body.paperId);
            case 'emptyTrash':
                actionKeys(body, ['action']);
                return this.emptyTrash(memberId);
            case 'saveCorresponding':
                actionKeys(body, ['action', 'paperId', 'value']);
                return this.saveCorresponding(memberId, body.paperId, body.value);
            case 'reanalyze':
                actionKeys(body, ['action', 'paperId']);
                return this.reanalyze(memberId, body.paperId);
            case 'exportMarkdown':
                actionKeys(body, ['action', 'paperId']);
                return this.exportMarkdown(memberId, body.paperId);
            case 'markShared':
                actionKeys(body, ['action', 'paperUid', 'value']);
                return this.markShared(memberId, body.paperUid, body.value === undefined ? true : strictBoolean(body.value, 'value'));
            default: throw new Error('未知 personal action');
        }
    }
}
