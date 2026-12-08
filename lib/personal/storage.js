import { chmod, lstat, mkdir, open, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { readJson, writeJsonAtomic } from '../atomic-json.js';
import { createHash } from 'node:crypto';
import { cleanPaperTitle, matchAuthor, normalizePaperTitle, parseAuthorBook } from './filter.js';
import { safeMemberId } from '../types.js';
export function personalClusterSignature(papers) {
    return createHash('sha256').update(papers.map(paper => `${paper.id}\0${paper.updatedAt}`).sort().join('\n')).digest('hex');
}
export function defaultSettings(memberId) {
    return {
        memberId, mailAccount: '', pollMinutes: 15,
        researchDirections: '', modelProvider: '', modelId: '',
        lastAutoSyncAt: null, lastAutoSyncError: '',
        highWaterAfter: 0, hasSynced: false, manualBackfillUsed: false, mailAccountBound: '',
        recentMessageIds: [], lastSyncAt: null,
    };
}
function record(value) {
    return value && typeof value === 'object' && !Array.isArray(value) ? value : undefined;
}
function bounded(value, max, allowEmpty = true) {
    if (typeof value !== 'string' || value.length > max || value.includes('\0') || (!allowEmpty && !value.trim()))
        throw new Error('持久化字段格式无效');
    return value.trim();
}
function boolean(value) { return value === true; }
function iso(value) {
    const text = bounded(value, 64, false);
    if (!Number.isFinite(Date.parse(text)))
        throw new Error('持久化时间格式无效');
    return text;
}
function strings(value, maxItems = 100, maxLength = 500) {
    if (!Array.isArray(value) || value.length > maxItems)
        throw new Error('持久化字符串数组格式无效');
    return value.map(item => bounded(item, maxLength, false));
}
function uniqueKeywords(values) {
    const seen = new Set(), output = [];
    for (const value of values) {
        const keyword = value.trim();
        if (!keyword)
            continue;
        const key = keyword.toLocaleLowerCase();
        if (seen.has(key))
            continue;
        seen.add(key);
        output.push(keyword);
        if (output.length >= 10)
            break;
    }
    return output.length ? output : ['文献分析'];
}
function analysis(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        throw new Error('论文分析格式无效');
    const row = value;
    if (typeof row.score !== 'number' || !Number.isFinite(row.score) || row.score < 0 || row.score > 100)
        throw new Error('论文分析分数无效');
    return {
        oneSentence: bounded(row.oneSentence, 12_000),
        background: bounded(row.background, 20_000),
        scientificQuestion: bounded(row.scientificQuestion, 12_000),
        findings: strings(row.findings, 50, 8000),
        methodsAndEvidence: strings(row.methodsAndEvidence, 50, 8000),
        experimentIdeas: strings(row.experimentIdeas, 50, 8000),
        keywords: uniqueKeywords(strings(row.keywords, 50, 300)),
        score: row.score,
        limitations: strings(row.limitations, 50, 8000),
    };
}
function sources(value) {
    if (!Array.isArray(value) || value.length > 100)
        throw new Error('论文来源格式无效');
    return value.map(item => {
        if (!item || typeof item !== 'object' || Array.isArray(item))
            throw new Error('论文来源格式无效');
        const row = item;
        return {
            provider: bounded(row.provider, 100, false), url: bounded(row.url, 4096),
            retrievedAt: iso(row.retrievedAt), fields: strings(row.fields, 50, 200),
            ...(row.note !== undefined ? { note: bounded(row.note, 2000) } : {}),
        };
    });
}
function analysisStatusOf(row) {
    if (row.analysisStatus === 'pending' || row.analysisStatus === 'running' || row.analysisStatus === 'done' || row.analysisStatus === 'failed')
        return row.analysisStatus;
    if (typeof row.analysisSessionId === 'string' && row.analysisSessionId.trim())
        return 'done';
    const limitations = record(row.analysis)?.limitations;
    const text = Array.isArray(limitations) ? limitations.filter(item => typeof item === 'string').join('\n') : '';
    return /Agent 分析未完成|Agent 分析失败/.test(text) ? 'failed' : 'pending';
}
function analysisErrorOf(row) {
    if (typeof row.analysisError === 'string' && row.analysisError.trim())
        return row.analysisError.slice(0, 4000);
    const limitations = record(row.analysis)?.limitations;
    if (!Array.isArray(limitations))
        return '';
    const found = limitations.find(item => typeof item === 'string' && /Agent 分析未完成：/.test(item));
    return typeof found === 'string' ? found.replace(/^.*?Agent 分析未完成：/, '').slice(0, 4000) : '';
}
/** Allow-list serializer: Gmail ids, raw messages, credentials and unknown keys cannot escape. */
export function sanitizePaper(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        throw new Error('论文格式无效');
    const row = value;
    if (row.paperType !== 'Research' && row.paperType !== 'Review')
        throw new Error('未知论文类型');
    if (row.evidenceScope !== 'metadata' && row.evidenceScope !== 'email_snippet' && row.evidenceScope !== 'abstract' && row.evidenceScope !== 'fulltext')
        throw new Error('未知证据范围');
    if (row.relation !== 'authored' && row.relation !== 'citing')
        throw new Error('未知论文关系');
    const rawTitle = bounded(row.title, 2000, false);
    const analysisStatus = analysisStatusOf(row), analysisError = analysisErrorOf(row);
    return {
        id: bounded(row.id, 200, false), paperUid: bounded(row.paperUid, 1000, false),
        title: cleanPaperTitle(rawTitle) || rawTitle, authors: strings(row.authors, 100, 200),
        correspondingAuthor: bounded(row.correspondingAuthor, 4000), journal: bounded(row.journal, 500),
        publishedAt: bounded(row.publishedAt, 64), paperType: row.paperType,
        originalUrl: bounded(row.originalUrl, 4096), doi: bounded(row.doi, 500),
        abstract: bounded(row.abstract, 120_000), evidenceScope: row.evidenceScope,
        matchedAuthor: bounded(row.matchedAuthor, 200), relation: row.relation,
        ...(row.citedOriginal !== undefined ? { citedOriginal: (() => {
                if (!row.citedOriginal || typeof row.citedOriginal !== 'object' || Array.isArray(row.citedOriginal))
                    throw new Error('原论文格式无效');
                const original = row.citedOriginal;
                return { title: bounded(original.title, 500, false), journal: bounded(original.journal, 500), publishedAt: bounded(original.publishedAt, 64), correspondingAuthor: bounded(original.correspondingAuthor, 4000) };
            })() } : {}),
        analysis: analysis(row.analysis), sources: sources(row.sources),
        metadataErrors: strings(row.metadataErrors ?? [], 100, 2000),
        analysisSessionId: bounded(row.analysisSessionId, 300), analysisStatus,
        ...(analysisError ? { analysisError } : {}),
        ...(row.analysisStartedAt !== undefined ? { analysisStartedAt: iso(row.analysisStartedAt) } : {}),
        ...(row.analysisFinishedAt !== undefined ? { analysisFinishedAt: iso(row.analysisFinishedAt) } : {}),
        read: boolean(row.read), favorite: boolean(row.favorite), shared: boolean(row.shared),
        createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt),
        dismissed: row.dismissed === true,
        ...(row.dismissedAt !== undefined ? { dismissedAt: iso(row.dismissedAt) } : {}),
        ...(row.note !== undefined ? { note: bounded(row.note, 10_000) } : {}),
        ...(row.noteUpdatedAt !== undefined ? { noteUpdatedAt: iso(row.noteUpdatedAt) } : {}),
    };
}
function filterLog(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        throw new Error('过滤日志格式无效');
    const row = value;
    if (row.status !== 'kept' && row.status !== 'dropped' && row.status !== 'error')
        throw new Error('过滤日志状态无效');
    if (typeof row.paperCount !== 'number' || !Number.isSafeInteger(row.paperCount) || row.paperCount < 0)
        throw new Error('过滤日志计数无效');
    return { id: bounded(row.id, 200, false), createdAt: iso(row.createdAt), status: row.status, subject: bounded(row.subject, 4096), reason: bounded(row.reason, 2000), paperCount: row.paperCount };
}
export function publicSettings(settings) {
    return {
        memberId: settings.memberId, mailAccount: settings.mailAccount,
        pollMinutes: settings.pollMinutes, researchDirections: settings.researchDirections,
        modelProvider: settings.modelProvider, modelId: settings.modelId,
        lastAutoSyncAt: settings.lastAutoSyncAt, lastAutoSyncError: settings.lastAutoSyncError,
    };
}
function parseStoredSettings(memberId, value) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        throw new Error('个人设置格式无效');
    const row = value;
    if (row.memberId !== memberId)
        throw new Error('个人设置不能跨成员读取');
    return {
        memberId,
        mailAccount: bounded(row.mailAccount ?? '', 128),
        pollMinutes: typeof row.pollMinutes === 'number' && Number.isSafeInteger(row.pollMinutes) && row.pollMinutes >= 1 && row.pollMinutes <= 1440 ? row.pollMinutes : 15,
        researchDirections: bounded(row.researchDirections ?? '', 10_000), modelProvider: bounded(row.modelProvider ?? '', 120), modelId: bounded(row.modelId ?? '', 200),
        lastAutoSyncAt: row.lastAutoSyncAt === null || row.lastAutoSyncAt === undefined ? null : iso(row.lastAutoSyncAt),
        lastAutoSyncError: bounded(row.lastAutoSyncError ?? '', 2000),
        highWaterAfter: typeof row.highWaterAfter === 'number' && Number.isSafeInteger(row.highWaterAfter) && row.highWaterAfter >= 0 ? row.highWaterAfter : 0,
        hasSynced: row.hasSynced === true, manualBackfillUsed: row.manualBackfillUsed === true,
        mailAccountBound: bounded(row.mailAccountBound ?? '', 128),
        recentMessageIds: Array.isArray(row.recentMessageIds) && row.recentMessageIds.length <= 2000 ? row.recentMessageIds.map(id => bounded(id, 128, false)) : [],
        lastSyncAt: row.lastSyncAt === null || row.lastSyncAt === undefined ? null : iso(row.lastSyncAt),
    };
}
export class PersonalStorage {
    dataRoot;
    scope;
    personalRoot;
    locks = new Map();
    constructor(dataRoot, scope = 'personal') {
        this.dataRoot = dataRoot;
        this.scope = scope;
        if (scope !== 'personal' && scope !== 'sandbox-personal')
            throw new Error('未知个人存储作用域');
        this.personalRoot = resolve(dataRoot, scope);
    }
    paths(rawMemberId) {
        const memberId = safeMemberId(rawMemberId);
        const root = resolve(this.personalRoot, memberId);
        if (dirname(root) !== this.personalRoot || root === this.personalRoot || root.split(sep).includes('..'))
            throw new Error('成员存储路径越界');
        return {
            root,
            library: resolve(root, 'library.json'), followed: resolve(root, 'followed_authors.json'),
            ignored: resolve(root, 'ignored_authors.json'), filterLog: resolve(root, 'filter-log.json'), settings: resolve(root, 'settings.json'),
            tombstones: resolve(root, 'tombstones.json'), clusters: resolve(root, 'personal-clusters.json'),
        };
    }
    async lock(rawMemberId, task) {
        const memberId = safeMemberId(rawMemberId);
        const previous = this.locks.get(memberId) ?? Promise.resolve();
        const current = previous.catch(() => { }).then(task);
        this.locks.set(memberId, current);
        try {
            return await current;
        }
        finally {
            if (this.locks.get(memberId) === current)
                this.locks.delete(memberId);
        }
    }
    async secureDirectory(path) {
        await mkdir(path, { recursive: true, mode: 0o700 });
        const stat = await lstat(path);
        if (!stat.isDirectory() || stat.isSymbolicLink())
            throw new Error('个人存储目录不是安全目录');
        await chmod(path, 0o700);
    }
    async ensureMember(rawMemberId) {
        const memberId = safeMemberId(rawMemberId);
        await this.secureDirectory(this.personalRoot);
        const paths = this.paths(memberId);
        await this.secureDirectory(paths.root);
        const real = resolve(paths.root);
        if (real !== this.paths(memberId).root)
            throw new Error('成员存储路径越界');
        const exists = async (path) => { try {
            await this.secureFile(path);
            return true;
        }
        catch (error) {
            if (error.code === 'ENOENT')
                return false;
            throw error;
        } };
        if (!await exists(paths.library))
            await this.write(paths.library, { papers: [] });
        if (!await exists(paths.followed))
            await this.write(paths.followed, { authors: [] });
        if (!await exists(paths.ignored))
            await this.write(paths.ignored, { authors: [] });
        if (!await exists(paths.filterLog))
            await this.write(paths.filterLog, { logs: [] });
        if (!await exists(paths.settings))
            await this.write(paths.settings, defaultSettings(memberId));
        return paths;
    }
    async secureFile(path) {
        const stat = await lstat(path);
        if (!stat.isFile() || stat.isSymbolicLink())
            throw new Error('个人存储目标不是普通文件');
        await chmod(path, 0o600);
    }
    async read(path, maxBytes = 10_000_000) {
        await this.secureFile(path);
        return readJson(path, undefined, maxBytes);
    }
    async write(path, value) {
        await this.secureDirectory(dirname(path));
        await writeJsonAtomic(path, value);
        await this.secureFile(path);
    }
    /** One-time, idempotent repair for rows ingested before Scholar tags and status fields existed. */
    async repairLibrary(rawMemberId) {
        const memberId = safeMemberId(rawMemberId);
        await this.lock(memberId, async () => {
            const paths = await this.ensureMember(memberId);
            const raw = await this.read(paths.library, 50_000_000);
            if (!Array.isArray(raw.papers))
                return;
            let changed = false;
            for (const item of raw.papers) {
                if (!item || typeof item !== 'object' || Array.isArray(item))
                    continue;
                const row = item;
                if (typeof row.title === 'string') {
                    const cleaned = cleanPaperTitle(row.title);
                    if (cleaned && cleaned !== row.title) {
                        row.title = cleaned;
                        changed = true;
                    }
                }
                if (row.analysisStatus !== 'pending' && row.analysisStatus !== 'running' && row.analysisStatus !== 'done' && row.analysisStatus !== 'failed') {
                    row.analysisStatus = analysisStatusOf(row);
                    changed = true;
                }
                if (typeof row.analysisError !== 'string') {
                    const error = analysisErrorOf(row);
                    if (error) {
                        row.analysisError = error;
                        changed = true;
                    }
                }
            }
            if (!changed)
                return;
            await this.writeState(memberId, await this.state(memberId));
        });
    }
    /**
     * Cloud-only migration: remove artifacts that could only have come from the sandbox fixture.
     * The cloud and sandbox now use separate storage scopes, so this is a one-time repair for
     * installations that shared data/personal before that split.
     */
    async purgeSandboxArtifacts(rawMemberId, fixture) {
        const memberId = safeMemberId(rawMemberId);
        return this.lock(memberId, async () => {
            const state = await this.state(memberId);
            const fixturePaperIds = new Set((fixture?.papers ?? []).map(paper => paper.id));
            const authorKey = (author) => normalizePaperTitle(author.name) + '\0' + author.addedAt;
            const fixtureAuthors = new Set((fixture?.followedAuthors ?? []).map(authorKey));
            const fixtureIgnored = new Set((fixture?.ignoredAuthors ?? []).map(authorKey));
            const fixtureLogs = new Set((fixture?.filterLogs ?? []).map(log => log.createdAt + '\0' + log.subject));
            const papers = state.papers.filter(paper => {
                if (paper.analysisSessionId.startsWith('sandbox-fixture:'))
                    return false;
                if (paper.id.startsWith('member-a-paper-') || paper.id.startsWith('member-b-paper-') || paper.id.startsWith('member-c-paper-'))
                    return false;
                if (paper.sources.some(source => source.provider === 'sandbox-fixture' || source.note?.includes('sandbox-fixture')))
                    return false;
                return !fixturePaperIds.has(paper.id);
            });
            const followedAuthors = state.followedAuthors.filter(author => !fixtureAuthors.has(authorKey(author)));
            const ignoredAuthors = state.ignoredAuthors.filter(author => !fixtureIgnored.has(authorKey(author)));
            const filterLogs = state.filterLogs.filter(log => !/sandbox-fixture/i.test(log.reason) && !fixtureLogs.has(log.createdAt + '\0' + log.subject));
            const removed = state.papers.length - papers.length;
            if (!removed && followedAuthors.length === state.followedAuthors.length
                && ignoredAuthors.length === state.ignoredAuthors.length
                && filterLogs.length === state.filterLogs.length)
                return 0;
            state.papers = papers;
            state.followedAuthors = followedAuthors;
            state.ignoredAuthors = ignoredAuthors;
            state.filterLogs = filterLogs;
            await this.writeState(memberId, state);
            if (removed) {
                // Projections that referenced removed fixture papers must be regenerated from the clean library.
                try {
                    await unlink(this.paths(memberId).clusters);
                }
                catch (error) {
                    if (error.code !== 'ENOENT')
                        throw error;
                }
            }
            return removed;
        });
    }
    async state(rawMemberId) {
        const memberId = safeMemberId(rawMemberId), paths = await this.ensureMember(memberId);
        const library = await this.read(paths.library, 50_000_000);
        const followed = await this.read(paths.followed), ignored = await this.read(paths.ignored);
        const logs = await this.read(paths.filterLog, 10_000_000);
        if (!Array.isArray(library.papers) || library.papers.length > 10_000 || !Array.isArray(logs.logs) || logs.logs.length > 1000)
            throw new Error('个人库或日志格式无效');
        return {
            papers: library.papers.map(sanitizePaper), followedAuthors: parseAuthorBook(followed).authors,
            ignoredAuthors: parseAuthorBook(ignored).authors, filterLogs: logs.logs.map(filterLog),
            settings: parseStoredSettings(memberId, await this.read(paths.settings, 1_000_000)),
        };
    }
    async writeState(rawMemberId, state) {
        const memberId = safeMemberId(rawMemberId), paths = await this.ensureMember(memberId);
        const followed = parseAuthorBook({ authors: state.followedAuthors }), ignored = parseAuthorBook({ authors: state.ignoredAuthors });
        // Aliases may not move an identity around blacklist priority.
        for (const author of followed.authors) {
            for (const alias of [author.name, ...author.aliases]) {
                if (matchAuthor(alias, ignored))
                    throw new Error('白名单与黑名单别名冲突：' + alias);
            }
        }
        if (state.papers.length > 10_000 || state.filterLogs.length > 1000)
            throw new Error('个人库或日志超过容量限制');
        await this.write(paths.library, { papers: state.papers.map(sanitizePaper) });
        await this.write(paths.followed, followed);
        await this.write(paths.ignored, ignored);
        await this.write(paths.filterLog, { logs: state.filterLogs.slice(0, 500).map(filterLog) });
        await this.write(paths.settings, parseStoredSettings(memberId, state.settings));
    }
    async initialize(rawMemberId, snapshot) {
        const memberId = safeMemberId(rawMemberId);
        if (snapshot.memberId !== memberId || snapshot.settings.memberId !== memberId)
            throw new Error('样例成员边界不一致');
        await this.lock(memberId, async () => {
            const paths = await this.ensureMember(memberId);
            // Fixture import is one-shot. Existing user edits always win.
            const before = await this.state(memberId);
            if (before.papers.length || before.followedAuthors.length || before.ignoredAuthors.length || before.filterLogs.length || before.settings.lastSyncAt)
                return;
            await this.writeState(memberId, {
                papers: snapshot.papers.map(sanitizePaper), followedAuthors: parseAuthorBook({ authors: snapshot.followedAuthors }).authors,
                ignoredAuthors: parseAuthorBook({ authors: snapshot.ignoredAuthors }).authors,
                filterLogs: snapshot.filterLogs.map(filterLog),
                settings: parseStoredSettings(memberId, { ...defaultSettings(memberId), ...snapshot.settings, lastSyncAt: snapshot.lastSyncAt, hasSynced: snapshot.lastSyncAt === null ? false : true }),
            });
            void paths;
        });
    }
    async snapshot(rawMemberId, syncing, gmailConnected, mailAccounts = [], mailError = '') {
        const memberId = safeMemberId(rawMemberId), state = await this.state(memberId);
        return {
            memberId, settings: publicSettings(state.settings), gmailConnected,
            mailAccounts: mailAccounts.map(account => ({ name: account.name, isDefault: account.isDefault === true })),
            ...(mailError ? { mailError } : {}),
            followedAuthors: state.followedAuthors.map(author => ({ ...author, aliases: [...author.aliases] })),
            ignoredAuthors: state.ignoredAuthors.map(author => ({ ...author, aliases: [...author.aliases] })),
            papers: state.papers.filter(paper => !paper.dismissed).map(sanitizePaper),
            trashPapers: state.papers.filter(paper => paper.dismissed).sort((left, right) => String(right.dismissedAt ?? right.updatedAt).localeCompare(String(left.dismissedAt ?? left.updatedAt))).map(sanitizePaper),
            trashCount: state.papers.filter(paper => paper.dismissed).length,
            personalClusters: await this.clusters(memberId, state.papers.filter(paper => !paper.dismissed)),
            filterLogs: state.filterLogs.map(filterLog),
            lastSyncAt: state.settings.lastSyncAt, syncing, storageScope: `data/${this.scope}/${memberId}/`,
        };
    }
    async readTombstones(rawMemberId) {
        const paths = await this.ensureMember(safeMemberId(rawMemberId));
        try {
            await this.secureFile(paths.tombstones);
        }
        catch (error) {
            if (error.code !== 'ENOENT')
                throw error;
        }
        const document = await readJson(paths.tombstones, { version: 1, items: [] }, 16_000_000);
        if (document.version !== 1 || !Array.isArray(document.items) || document.items.length > 200_000)
            throw new Error('文献墓碑文件无效或超过安全检查上限');
        return document.items.map(item => {
            const row = item;
            return { paperUid: bounded(row.paperUid, 1200, false), title: bounded(row.title, 500, false), deletedAt: iso(row.deletedAt) };
        });
    }
    /** Call inside PersonalApplication's member lock; never reset this on metadata refresh. */
    async rememberDeletions(rawMemberId, papers) {
        const memberId = safeMemberId(rawMemberId), paths = await this.ensureMember(memberId);
        const existing = await this.readTombstones(memberId);
        const now = new Date().toISOString();
        const additions = papers.flatMap(paper => [
            { paperUid: paper.paperUid, title: paper.title, deletedAt: now },
            { paperUid: 'title:' + normalizePaperTitle(paper.title), title: paper.title, deletedAt: now },
        ]);
        const byKey = new Map([...existing, ...additions].map(item => [item.paperUid, item]));
        const records = [...byKey.values()].sort((left, right) => right.deletedAt.localeCompare(left.deletedAt));
        if (records.length > 200_000)
            throw new Error('文献墓碑超过安全数量上限，未静默淘汰旧记录');
        await this.write(paths.tombstones, { version: 1, items: records });
    }
    async hasTombstone(rawMemberId, paper) {
        const keys = new Set([paper.paperUid, 'title:' + normalizePaperTitle(paper.title)]);
        return (await this.readTombstones(rawMemberId)).some(record => keys.has(record.paperUid));
    }
    /** Read and reconcile the scoped personal topic projection without sharing it to the team. */
    async clusters(rawMemberId, papers) {
        if (!papers.length)
            return [];
        const memberId = safeMemberId(rawMemberId), paths = await this.ensureMember(memberId);
        const signature = personalClusterSignature(papers);
        try {
            await this.secureFile(paths.clusters);
        }
        catch (error) {
            if (error.code !== 'ENOENT')
                throw error;
        }
        const document = await readJson(paths.clusters, null, 2_000_000);
        if (document === null)
            return [];
        if (document.version !== 1 || !Array.isArray(document.clusters) || document.clusters.length > 8)
            throw new Error('个人主题聚类文件无效');
        const method = document.analysisMethod === 'DSH Agent' ? 'DSH Agent' : 'sandbox-fixture';
        if (document.analysisMethod !== method || method !== 'sandbox-fixture' && document.analysisMethod !== 'DSH Agent')
            throw new Error('个人聚类方法无效');
        const updated = iso(document.generatedAt);
        const ids = new Set(papers.map(paper => paper.id));
        return document.clusters.map((cluster, index) => {
            if (typeof cluster.key !== 'string' || !/^[a-z0-9-]{1,64}$/.test(cluster.key) || !/^#[0-9a-f]{6}$/i.test(cluster.accentColor))
                throw new Error('个人聚类键或颜色无效');
            return {
                key: cluster.key,
                title: bounded(cluster.title, 120, false), subtitle: bounded(cluster.subtitle, 500),
                accentColor: cluster.accentColor,
                paperIds: Array.isArray(cluster.paperIds) ? cluster.paperIds.filter((id) => typeof id === 'string' && ids.has(id)) : [],
                analysisMethod: method,
                generatedAt: updated,
                stale: signature !== document.paperSignature,
            };
        }).filter((cluster) => cluster.paperIds.length > 0).sort((left, right) => left.key.localeCompare(right.key) || left.title.localeCompare(right.title));
    }
    /** Caller performs Agent/result validation and owns the member lock before invoking this method. */
    async saveClusters(rawMemberId, input, papers) {
        const memberId = safeMemberId(rawMemberId), paths = await this.ensureMember(memberId);
        const allowed = new Set(papers.filter(paper => !paper.dismissed).map(paper => paper.id));
        const signature = personalClusterSignature(papers.filter(paper => !paper.dismissed));
        const clusters = input.clusters.map(cluster => ({
            key: cluster.key,
            title: bounded(cluster.title, 120, false), subtitle: bounded(cluster.subtitle, 500), accentColor: cluster.accentColor,
            paperIds: cluster.paperIds.filter(id => allowed.has(id)),
        }));
        await this.write(paths.clusters, {
            version: 1, analysisMethod: input.analysisMethod, generatedAt: iso(input.generatedAt), paperSignature: signature, clusters,
        });
    }
    async writeMarkdown(rawMemberId, paperId, markdown) {
        const paths = await this.ensureMember(rawMemberId);
        const directory = resolve(paths.root, 'exports');
        await this.secureDirectory(directory);
        if (dirname(directory) !== paths.root)
            throw new Error('导出路径越界');
        const filename = createHash('sha256').update(paperId + '\0' + Date.now() + '\0' + Math.random()).digest('hex').slice(0, 24) + '.md';
        const path = resolve(directory, filename);
        if (dirname(path) !== directory)
            throw new Error('导出路径越界');
        await writeFile(path, markdown, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
        await this.secureFile(path);
        return { path, filename };
    }
    /** Test/integration hook that creates no additional persistent file. */
    async assertPermissions(rawMemberId) {
        const paths = await this.ensureMember(rawMemberId);
        for (const path of Object.values(paths).filter(path => path.endsWith('.json')))
            await this.secureFile(path);
        // Secure state catches symlink targets without following them.
        if ((await lstat(paths.root)).isSymbolicLink())
            throw new Error('成员目录不能是符号链接');
        const handle = await open(paths.settings, 'r');
        await handle.close();
    }
}
