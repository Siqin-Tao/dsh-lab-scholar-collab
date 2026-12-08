import { createHash, randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { paperDedupeUid, safeMemberId } from '../types.js';
import { readJson, writeJsonAtomic } from '../atomic-json.js';
import { MAX_ANNOTATION_LENGTH, MAX_SHARE_NOTE_LENGTH, annotationForSpace, attachAnnotations, memberForSpace, normalizeClusterKey, requireEntityId, requireLabSpaceId, requirePublicHttpUrl, requireText, snapshotView, } from './store.js';
import { SandboxTeamStore } from './sandbox-store.js';
import { SupabaseTeamStore } from './supabase-store.js';
import { fixtureClusterResult, refreshCloudClusters } from './clusters.js';
export const CLOUD_CONFIG_RELATIVE_PATH = 'config/cloud_config.local.json';
function validateSupabaseUrl(value) {
    const raw = requireText(value, 'supabaseUrl', 2000, true);
    if (!raw)
        return '';
    let url;
    try {
        url = new URL(raw);
    }
    catch {
        throw new Error('supabaseUrl 必须是有效 URL');
    }
    const local = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))
        throw new Error('supabaseUrl 必须使用 HTTPS（本地开发可用 HTTP）');
    if (url.username || url.password || url.search || url.hash)
        throw new Error('supabaseUrl 不能包含凭据、查询字符串或片段');
    return url.toString().replace(/\/$/, '');
}
function teamPaperUid(doi, title) {
    const base = paperDedupeUid(doi, title);
    if (base.startsWith('doi:'))
        return base;
    const normalizedTitle = base.slice('title:'.length);
    return `title:sha256:${createHash('sha256').update(normalizedTitle, 'utf8').digest('hex')}`;
}
function paperAsShared(personal, member, note, clusterKey, createdAt) {
    if (!personal || typeof personal !== 'object')
        throw new Error('personal paper 无效');
    const title = requireText(personal.title, '论文标题', 800);
    const doi = requireText(personal.doi, 'DOI', 300, true);
    const paperUid = teamPaperUid(doi, title);
    const doiFallbackUrl = paperUid.startsWith('doi:') ? requirePublicHttpUrl(`https://doi.org/${encodeURI(paperUid.slice(4))}`) : '';
    const originalUrl = requirePublicHttpUrl(personal.originalUrl) || doiFallbackUrl;
    if (!Array.isArray(personal.authors) || personal.authors.length < 1 || personal.authors.length > 100)
        throw new Error('论文作者数组无效');
    if (!personal.analysis || typeof personal.analysis !== 'object')
        throw new Error('论文缺少可用于团队展示的 analysis');
    if (!['Research', 'Review'].includes(personal.paperType))
        throw new Error('论文类型无效');
    if (!Number.isFinite(personal.analysis.score) || personal.analysis.score < 0 || personal.analysis.score > 100)
        throw new Error('论文评分必须为 0–100');
    if (!Array.isArray(personal.analysis.keywords) || personal.analysis.keywords.length > 30)
        throw new Error('关键词数量无效');
    const findings = Array.isArray(personal.analysis.findings) ? personal.analysis.findings : [];
    const methods = Array.isArray(personal.analysis.methodsAndEvidence) ? personal.analysis.methodsAndEvidence : [];
    const authorList = personal.authors.map(author => requireText(author, '论文作者', 300)).join(', ');
    if (authorList.length > 3000)
        throw new Error('论文作者总长度不能超过 3000 字符，已拒绝写入不可读论文');
    const authors = requireText(authorList, '论文作者总长度', 3000);
    // Deliberately do not spread PersonalPaper. Raw mail, sources, settings and analysisSessionId are not team fields.
    return {
        id: randomUUID(),
        labSpaceId: member.labSpaceId,
        paperUid,
        title,
        authors,
        correspondingAuthor: requireText(personal.correspondingAuthor, '通讯作者', 300, true),
        journal: requireText(personal.journal, '期刊', 300, true),
        publishedAt: requireText(personal.publishedAt, '发表时间', 40),
        paperType: personal.paperType,
        score: Math.round(personal.analysis.score),
        originalUrl,
        doi,
        aiSummary: requireText(personal.analysis.oneSentence, 'AI 摘要', 6000, true),
        coreBackground: requireText(personal.analysis.background, '研究背景', 10000, true),
        coreMethod: methods.map(method => requireText(method, '核心方法', 10000)).join('\n').slice(0, 10000),
        coreFindings: findings.map(finding => requireText(finding, '核心发现', 10000)).join('\n').slice(0, 10000),
        keywords: personal.analysis.keywords.map(keyword => requireText(keyword, '关键词', 100)),
        sharedByMemberId: member.id,
        sharedByName: member.displayName,
        shareNote: note,
        clusterKey,
        claimedByMemberId: null,
        claimedByName: null,
        claimedAt: null,
        createdAt,
        annotations: [],
    };
}
function displayAnnotation(annotation) {
    return {
        id: annotation.id,
        labSpaceId: annotation.labSpaceId,
        paperId: annotation.paperId,
        memberId: annotation.memberId,
        memberName: annotation.memberName,
        content: annotation.content,
        createdAt: annotation.createdAt,
    };
}
function displayPaper(paper) {
    return {
        id: paper.id,
        labSpaceId: paper.labSpaceId,
        paperUid: paper.paperUid,
        title: paper.title,
        authors: paper.authors,
        correspondingAuthor: paper.correspondingAuthor,
        journal: paper.journal,
        publishedAt: paper.publishedAt,
        paperType: paper.paperType,
        score: paper.score,
        originalUrl: paper.originalUrl,
        doi: paper.doi,
        aiSummary: paper.aiSummary,
        coreBackground: paper.coreBackground,
        coreMethod: paper.coreMethod,
        coreFindings: paper.coreFindings,
        keywords: [...paper.keywords],
        sharedByMemberId: paper.sharedByMemberId,
        sharedByName: paper.sharedByName,
        shareNote: paper.shareNote,
        clusterKey: paper.clusterKey,
        claimedByMemberId: paper.claimedByMemberId,
        claimedByName: paper.claimedByName,
        claimedAt: paper.claimedAt,
        createdAt: paper.createdAt,
        annotations: (paper.annotations ?? []).map(displayAnnotation),
    };
}
function redactExportText(value, secrets) {
    let result = value;
    for (const secret of secrets.filter(item => item.length >= 8).sort((a, b) => b.length - a.length)) {
        result = result.split(secret).join('[REDACTED_SECRET]');
    }
    return result
        .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_JWT]')
        .replace(/\bsb_(?:publishable|secret)_[A-Za-z0-9_-]+\b/g, '[REDACTED_SUPABASE_KEY]')
        .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
        .replace(/file:\/\/[^\s"'<>]+/gi, '[LOCAL_PATH]')
        .replace(/(?:\/(?:Users|home|root|private|tmp|var|Applications)|[A-Za-z]:[\\/](?:Users|Documents and Settings))(?:[\\/][^\s"'<>]*)?/gi, '[LOCAL_PATH]')
        .replace(/\b((?:anon|api|access|refresh|service)[_-]?key\s*[:=]\s*)[^\s,;]+/gi, '$1[REDACTED]');
}
function redactExportValue(value, secrets) {
    if (typeof value === 'string')
        return redactExportText(value, secrets);
    if (Array.isArray(value))
        return value.map(item => redactExportValue(item, secrets));
    if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, redactExportValue(child, secrets)]));
    }
    return value;
}
export class TeamApplication {
    options;
    savedConfiguration = null;
    configurationLoaded = null;
    configurationRevision = 0;
    settings = {};
    activeStore = null;
    activeStoreKey = '';
    operationTail = Promise.resolve();
    started = false;
    polling = false;
    lastSyncAt = null;
    lastSyncMessage = '';
    /** Last successful in-memory view per mode+lab; failures never blank a previously valid team page. */
    lastGoodDataByScope = new Map();
    constructor(options) {
        this.options = options;
        if (!options || typeof options.getMode !== 'function' || typeof options.getConfig !== 'function' || typeof options.getActiveMemberId !== 'function') {
            throw new Error('TeamApplication 构造函数缺少必需回调');
        }
    }
    get cloudConfigPath() {
        return resolve(this.options.dataRoot, '..', CLOUD_CONFIG_RELATIVE_PATH);
    }
    /** Synchronous view after effectiveConfig() has loaded the ignored 0600 local file. */
    getConfig() {
        const host = this.options.getConfig();
        const saved = this.savedConfiguration;
        return {
            ...host,
            mode: this.options.getMode() === 'cloud' ? 'cloud' : 'sandbox',
            labSpaceId: saved?.labSpaceId ?? host.labSpaceId,
            supabaseUrl: saved?.supabaseUrl ?? host.supabaseUrl,
            supabaseAnonKey: saved?.supabaseAnonKey ?? host.supabaseAnonKey,
            pollSeconds: this.settings.pollSeconds ?? host.pollSeconds,
            realtime: false,
        };
    }
    memberProfile(memberId = this.options.getActiveMemberId()) {
        const id = safeMemberId(memberId);
        const config = this.getConfig();
        const saved = this.savedConfiguration?.member;
        const source = saved?.id === id ? saved : null;
        const now = new Date().toISOString();
        return memberForSpace({
            id,
            labSpaceId: config.labSpaceId,
            displayName: source?.displayName || id,
            avatarChar: source?.avatarChar || (source?.displayName || id).trim().slice(0, 1).toUpperCase() || 'M',
            avatarColor: source?.avatarColor || '#2563EB',
            researchFocus: source?.researchFocus || '',
            createdAt: source?.updatedAt || now,
            updatedAt: source?.updatedAt || now,
        }, config.labSpaceId);
    }
    async effectiveConfig() {
        if (!this.configurationLoaded) {
            this.configurationLoaded = (async () => {
                try {
                    const saved = await readJson(this.cloudConfigPath, null, 64 * 1024);
                    if (saved) {
                        const labSpaceId = requireLabSpaceId(saved.labSpaceId);
                        const normalized = {
                            labSpaceId,
                            supabaseUrl: validateSupabaseUrl(saved.supabaseUrl),
                            supabaseAnonKey: requireText(saved.supabaseAnonKey, 'supabaseAnonKey', 4096, true),
                        };
                        if (saved.member) {
                            const member = memberForSpace({
                                ...saved.member,
                                labSpaceId,
                                createdAt: saved.member.updatedAt,
                            }, labSpaceId);
                            normalized.member = {
                                id: member.id,
                                displayName: member.displayName,
                                avatarChar: member.avatarChar,
                                avatarColor: member.avatarColor,
                                researchFocus: member.researchFocus,
                                updatedAt: member.updatedAt ?? member.createdAt,
                            };
                        }
                        this.savedConfiguration = normalized;
                    }
                }
                catch (error) {
                    this.savedConfiguration = null;
                    this.lastSyncMessage = `本地 Supabase 配置无效，未连接网络也未回退沙盒：${error.message}`;
                }
                this.configurationRevision++;
            })();
        }
        await this.configurationLoaded;
        return this.getConfig();
    }
    async hasCloudConfiguration() {
        const config = await this.effectiveConfig();
        return Boolean(config.supabaseUrl && config.supabaseAnonKey);
    }
    async testCloudConnection(input) {
        const url = validateSupabaseUrl(input.supabaseUrl);
        const anonKey = requireText(input.supabaseAnonKey, 'supabaseAnonKey', 4096);
        if (!url || !anonKey)
            throw new Error('请先完整填写 Supabase Project URL 与 Anon Key');
        const store = new SupabaseTeamStore({ url, anonKey, labSpaceId: requireLabSpaceId(input.labSpaceId) });
        return store.probe();
    }
    async exportConfiguration(input = {}) {
        const saved = await this.effectiveConfig();
        const labSpaceId = input.labSpaceId === undefined ? requireLabSpaceId(saved.labSpaceId) : requireLabSpaceId(input.labSpaceId);
        const supabaseUrl = input.supabaseUrl === undefined ? saved.supabaseUrl : validateSupabaseUrl(input.supabaseUrl);
        const supabaseAnonKey = input.supabaseAnonKey === undefined
            ? saved.supabaseAnonKey
            : requireText(input.supabaseAnonKey, 'supabaseAnonKey', 4096, true) || saved.supabaseAnonKey;
        if (!supabaseUrl || !supabaseAnonKey)
            throw new Error('当前表单缺少完整的 Supabase URL/Anon Key，无法生成组员配置口令');
        return { labSpaceId, supabaseUrl, supabaseAnonKey };
    }
    async storeFor(config) {
        if (config.mode === 'cloud' && (!config.supabaseUrl || !config.supabaseAnonKey)) {
            throw new Error('unconfigured：云端模式需要 supabaseUrl 和 supabaseAnonKey；不会静默退回沙盒');
        }
        const key = `${config.mode}|${config.labSpaceId}|${config.supabaseUrl}|${this.configurationRevision}`;
        if (this.activeStore && this.activeStoreKey === key)
            return this.activeStore;
        await this.activeStore?.close?.();
        const labSpaceId = config.mode === 'sandbox' ? 'sandbox-lab' : requireLabSpaceId(config.labSpaceId);
        this.activeStore = config.mode === 'sandbox'
            ? new SandboxTeamStore(this.options.dataRoot, this.options.samplesDir, labSpaceId)
            : new SupabaseTeamStore({ url: validateSupabaseUrl(config.supabaseUrl), anonKey: config.supabaseAnonKey, labSpaceId });
        this.activeStoreKey = key;
        return this.activeStore;
    }
    async store() {
        return this.storeFor(await this.effectiveConfig());
    }
    emptyData(labSpaceId) {
        void labSpaceId;
        return { members: [], clusters: [], sharedPapers: [], annotations: [] };
    }
    async snapshot(memberId) {
        const config = await this.effectiveConfig();
        const labSpaceId = config.mode === 'sandbox' ? 'sandbox-lab' : requireLabSpaceId(config.labSpaceId);
        if (memberId != null)
            safeMemberId(memberId);
        this.lastSyncAt = new Date().toISOString();
        const scope = `${config.mode}:${labSpaceId}`;
        if (config.mode === 'cloud' && (!config.supabaseUrl || !config.supabaseAnonKey)) {
            return snapshotView('cloud', labSpaceId, this.emptyData(labSpaceId), this.lastSyncAt, 'unconfigured', 'unconfigured：云端缺少 Supabase URL/anon key；未连接网络，也未退回沙盒。');
        }
        try {
            const store = await this.storeFor(config);
            const data = await store.snapshot();
            if (memberId != null && !data.members.some(member => member.id === memberId))
                throw new Error('成员不存在于当前 lab space');
            this.lastGoodDataByScope.set(scope, data);
            if (this.lastGoodDataByScope.size > 8)
                this.lastGoodDataByScope.delete(this.lastGoodDataByScope.keys().next().value);
            return snapshotView(config.mode, labSpaceId, data, this.lastSyncAt, config.mode === 'sandbox' ? 'sandbox' : 'connected', this.lastSyncMessage || (config.mode === 'sandbox' ? '脱敏沙盒样例，非真实组会记录。' : '团队云端同步完成'));
        }
        catch (error) {
            if (config.mode === 'sandbox')
                throw error;
            const cached = this.lastGoodDataByScope.get(scope) ?? this.emptyData(labSpaceId);
            return snapshotView('cloud', labSpaceId, cached, this.lastSyncAt, 'error', `云端同步失败（保留最近一次成功视图）：${error.message}`);
        }
    }
    async transaction(operation) {
        const run = this.operationTail.then(operation, operation);
        this.operationTail = run.catch(() => undefined);
        return run;
    }
    static requiredMember(data, memberId) {
        const member = data.members.find(item => item.id === safeMemberId(memberId));
        if (!member)
            throw new Error('成员不存在于当前 lab space');
        return member;
    }
    async changed() {
        if (!this.options.onChanged)
            return;
        try {
            await this.options.onChanged(await this.snapshot());
        }
        catch { /* A view callback cannot turn an already committed mutation into a false failure. */ }
    }
    async share(personal, member, note, clusterKey) {
        return this.transaction(async () => {
            const store = await this.store();
            const before = await store.snapshot();
            let canonicalMember;
            if (before.members.length === 0) {
                // A brand-new lab has no membership row yet; the explicitly supplied current member initializes it.
                canonicalMember = memberForSpace(member, store.labSpaceId);
                canonicalMember = await store.upsertMember(canonicalMember);
                before.members.push(canonicalMember);
            }
            else {
                canonicalMember = TeamApplication.requiredMember(before, member?.id);
            }
            if (canonicalMember.labSpaceId !== member.labSpaceId)
                throw new Error('分享成员与当前 lab space 不一致');
            const normalizedClusterKey = normalizeClusterKey(clusterKey);
            const knownCluster = before.clusters.some(cluster => cluster.clusterKey === normalizedClusterKey);
            if (!knownCluster && normalizedClusterKey !== 'unassigned')
                throw new Error('分享目标主题不存在；新团队请使用 unassigned 待聚类区');
            const shareNote = requireText(note, '分享备注', MAX_SHARE_NOTE_LENGTH, true) || '同步自个人文献库，分享给课题组共同参考。';
            const paper = paperAsShared(personal, canonicalMember, shareNote, normalizedClusterKey, new Date().toISOString());
            const inserted = await store.upsertPaper(paper);
            const duplicate = before.sharedPapers.find(item => item.paperUid === paper.paperUid);
            const repairedShareAnnotation = !inserted.inserted && duplicate?.sharedByMemberId === canonicalMember.id
                && !(duplicate.annotations ?? []).some(item => item.content === duplicate.shareNote);
            let annotation;
            if (inserted.inserted || repairedShareAnnotation) {
                annotation = annotationForSpace({
                    id: randomUUID(),
                    labSpaceId: canonicalMember.labSpaceId,
                    paperId: inserted.paper.id,
                    memberId: canonicalMember.id,
                    memberName: canonicalMember.displayName,
                    content: inserted.paper.shareNote || shareNote,
                    createdAt: new Date().toISOString(),
                }, canonicalMember.labSpaceId);
                await store.addAnnotation(annotation);
            }
            const config = await this.effectiveConfig();
            if (inserted.inserted && config.clusterRefreshOnShare) {
                try {
                    await this.refreshClustersInTransaction('shared');
                }
                catch (error) {
                    this.lastSyncMessage = `文献已分享；自动聚类写回失败，可能已有部分主题更新，请刷新后重试：${error.message}`;
                }
            }
            else {
                this.lastSyncMessage = repairedShareAnnotation
                    ? '已检测到首次分享批注缺失并补写；未重复分享论文。'
                    : inserted.inserted ? '已分享；主题聚类 queued manual（等待手动刷新）。' : '相同 paperUid 已存在；未覆盖团队论文或重复创建分享批注。';
            }
            await this.changed();
            return { ...inserted.paper, annotations: annotation ? [annotation] : inserted.paper.annotations ?? [] };
        });
    }
    async claim(memberId, paperId, claim) {
        return this.transaction(async () => {
            const store = await this.store();
            const current = await store.snapshot();
            const member = TeamApplication.requiredMember(current, memberId);
            requireEntityId(paperId, 'paperId');
            if (typeof claim !== 'boolean')
                throw new Error('claim 必须是 boolean');
            const result = await store.claim(member.id, paperId, claim);
            this.lastSyncMessage = result.message;
            await this.changed();
            return result;
        });
    }
    async annotate(memberId, paperId, content) {
        return this.transaction(async () => {
            const store = await this.store();
            const current = await store.snapshot();
            const member = TeamApplication.requiredMember(current, memberId);
            const normalizedPaperId = requireEntityId(paperId, 'paperId');
            if (!current.sharedPapers.some(paper => paper.id === normalizedPaperId))
                throw new Error('批注论文不存在于当前 lab space，已拒绝跨空间引用');
            const annotation = annotationForSpace({
                id: randomUUID(),
                labSpaceId: member.labSpaceId,
                paperId: normalizedPaperId,
                memberId: member.id,
                memberName: member.displayName,
                content: requireText(content, '批注内容', MAX_ANNOTATION_LENGTH),
                createdAt: new Date().toISOString(),
            }, member.labSpaceId);
            const saved = await store.addAnnotation(annotation);
            this.lastSyncMessage = '批注已持久化，包含操作人和时间戳。';
            await this.changed();
            return saved;
        });
    }
    async refreshClustersInTransaction(trigger) {
        const store = await this.store();
        const current = await store.snapshot();
        let result;
        if (store.mode === 'sandbox') {
            result = fixtureClusterResult(current);
        }
        else {
            const cwd = resolve(this.options.dataRoot, 'agent-workspace');
            await mkdir(cwd, { recursive: true, mode: 0o700 });
            // refreshCloudClusters validates every field and every UID before any store mutation.
            result = await refreshCloudClusters(this.options.ctx, cwd, current.sharedPapers);
            await store.replaceClusters(result);
        }
        this.lastSyncMessage = trigger === 'shared' ? '分享后自动聚类完成。' : '手动团队聚类完成。';
        return result;
    }
    async refreshClusters(trigger) {
        if (trigger !== 'manual' && trigger !== 'shared')
            throw new Error('聚类 trigger 只允许 manual/shared；不接受 UI pushed_mark 输入');
        return this.transaction(async () => {
            try {
                const result = await this.refreshClustersInTransaction(trigger);
                await this.changed();
                return result;
            }
            catch (error) {
                this.lastSyncMessage = `聚类失败；Agent JSON 未通过校验时尚未写入，REST 写回中途失败则可能已有部分主题更新，请刷新后重试：${error.message}`;
                await this.changed();
                throw error;
            }
        });
    }
    async exportArtifact() {
        const config = await this.effectiveConfig();
        const snapshot = await this.snapshot();
        if (snapshot.mode === 'cloud' && snapshot.connection !== 'connected') {
            throw new Error(`云端导出已取消：未能从当前空间取得最新数据，未生成空包或过期的成功记录。${snapshot.syncMessage}`);
        }
        // Rebuild every exported object from display allowlists. Never dump config, PersonalPaper or PersonalSnapshot.
        const artifact = {
            schema: 'dsh-lab-scholar-collab.team-artifact.v1',
            fixtureNotice: snapshot.mode === 'sandbox' ? '全部为脱敏沙盒样例，非真实组会记录；DOI/URL 为原型对应 fixture。' : undefined,
            exportedAt: new Date().toISOString(),
            mode: snapshot.mode,
            connection: snapshot.connection,
            labSpaceId: snapshot.labSpaceId,
            lastSyncAt: snapshot.lastSyncAt,
            members: snapshot.members.map(member => ({
                id: member.id,
                labSpaceId: member.labSpaceId,
                displayName: member.displayName,
                avatarChar: member.avatarChar,
                avatarColor: member.avatarColor,
                researchFocus: member.researchFocus,
                updatedAt: member.updatedAt ?? member.createdAt,
            })),
            clusters: snapshot.clusters.map(cluster => ({
                id: cluster.id,
                labSpaceId: cluster.labSpaceId,
                clusterKey: cluster.clusterKey,
                title: cluster.title,
                subtitle: cluster.subtitle,
                accentColor: cluster.accentColor,
                sortOrder: cluster.sortOrder ?? 0,
                paperCount: cluster.paperCount,
                updatedAt: cluster.updatedAt,
            })),
            papers: snapshot.sharedPapers.map(displayPaper),
            annotations: snapshot.annotations.map(displayAnnotation),
        };
        return redactExportValue(artifact, [config.supabaseUrl, config.supabaseAnonKey]);
    }
    async saveConfiguration(input, member, syncCloudMember = false) {
        return this.transaction(async () => {
            await this.effectiveConfig();
            const labSpaceId = requireLabSpaceId(input.labSpaceId);
            const normalized = {
                labSpaceId,
                supabaseUrl: validateSupabaseUrl(input.supabaseUrl),
                supabaseAnonKey: requireText(input.supabaseAnonKey, 'supabaseAnonKey', 4096, true),
            };
            let cloudMember;
            if (member) {
                cloudMember = memberForSpace({ ...member, labSpaceId }, labSpaceId);
                normalized.member = {
                    id: cloudMember.id,
                    displayName: cloudMember.displayName,
                    avatarChar: cloudMember.avatarChar,
                    avatarColor: cloudMember.avatarColor,
                    researchFocus: cloudMember.researchFocus,
                    updatedAt: cloudMember.updatedAt ?? cloudMember.createdAt,
                };
            }
            if (syncCloudMember && (!normalized.supabaseUrl || !normalized.supabaseAnonKey)) {
                throw new Error('云端协作需要完整的 Project URL、Anon Key 与 Lab Space ID；已保持沙盒，未发起网络请求');
            }
            if (syncCloudMember && !cloudMember)
                throw new Error('云端保存缺少本机成员资料，未切换配置');
            // Complete the remote membership write before activating a new cloud configuration.
            // A failed upsert therefore leaves both the previous local file and previous lab selection intact.
            if (syncCloudMember && cloudMember) {
                const config = { ...this.getConfig(), ...normalized, mode: 'cloud' };
                const store = new SupabaseTeamStore({ url: config.supabaseUrl, anonKey: config.supabaseAnonKey, labSpaceId });
                await store.upsertMember(cloudMember);
            }
            // Write only the explicitly ignored local 0600 file; the key is never hard-coded or put in a grant elsewhere.
            await writeJsonAtomic(this.cloudConfigPath, normalized);
            this.savedConfiguration = normalized;
            this.configurationRevision++;
            const message = `Supabase 配置已保存到 ${CLOUD_CONFIG_RELATIVE_PATH}（0600，已忽略提交）。`;
            if (!syncCloudMember && cloudMember) {
                const store = await this.storeFor({ ...this.getConfig(), ...normalized, mode: 'sandbox' });
                await store.upsertMember(memberForSpace({ ...cloudMember, labSpaceId: store.labSpaceId }, store.labSpaceId));
            }
            this.lastSyncMessage = message;
            await this.changed();
            return { storage: 'local-file-0600', configFile: CLOUD_CONFIG_RELATIVE_PATH, message };
        });
    }
    async pollOnce() {
        if (this.polling || !this.started)
            return;
        this.polling = true;
        try {
            const snapshot = await this.snapshot();
            await this.options.onChanged?.(snapshot);
        }
        catch { /* snapshot has explicit error state; polling never falls back to sandbox */ }
        finally {
            this.polling = false;
        }
    }
    async configureBackground() {
        // Cloud polling belongs to the visible team tab in the Client (30 s + tab activation).
        // The Host does not keep a hidden network timer or Realtime SDK socket alive.
        await this.effectiveConfig();
    }
    async start() {
        if (this.started)
            return;
        this.started = true;
        await this.configureBackground();
        await this.pollOnce();
    }
    async stop() {
        this.started = false;
        await this.activeStore?.close?.();
    }
    async setSettings(settings) {
        const next = { ...this.settings };
        if (settings.pollMinutes != null) {
            if (!Number.isFinite(settings.pollMinutes) || settings.pollMinutes <= 0)
                throw new Error('pollMinutes 必须是正数');
            next.pollSeconds = Math.round(settings.pollMinutes * 60);
        }
        if (settings.pollSeconds != null)
            next.pollSeconds = settings.pollSeconds;
        if (next.pollSeconds != null && (!Number.isFinite(next.pollSeconds) || next.pollSeconds < 30 || next.pollSeconds > 3600)) {
            throw new Error('pollSeconds 必须为 30–3600');
        }
        if (settings.realtime != null) {
            if (typeof settings.realtime !== 'boolean')
                throw new Error('realtime 必须是 boolean');
            next.realtime = settings.realtime;
        }
        this.settings = next;
        if (this.started)
            await this.configureBackground();
        return this.getConfig();
    }
}
export { attachAnnotations };
