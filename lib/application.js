import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { readJson, writeJsonAtomic } from './atomic-json.js';
import { safeMemberId } from './types.js';
import { PersonalApplication } from './personal/application.js';
import { TeamApplication } from './team/application.js';
function entity(value, label) {
    if (typeof value !== 'string' || !/^[A-Za-z0-9:_-]{1,200}$/.test(value))
        throw new Error(label + ' 格式无效');
    return value;
}
function record(value, label) {
    if (!value || typeof value !== 'object' || Array.isArray(value))
        throw new Error(label + ' 必须是对象');
    return value;
}
function stringValue(value, label, max, allowEmpty = true) {
    if (typeof value !== 'string' || value.length > max || value.includes('\0') || (!allowEmpty && !value.trim()))
        throw new Error(label + ' 格式无效');
    return value.trim();
}
/** Owns the two member-scoped applications; neither knows or reads a legacy plugin. */
export class LabCollabApplication {
    ctx;
    dataRoot;
    samplesDir;
    personal;
    team;
    config;
    state;
    initialized = null;
    revision = 0;
    started = false;
    constructor(ctx, config, dataRoot, samplesDir) {
        this.ctx = ctx;
        this.dataRoot = dataRoot;
        this.samplesDir = samplesDir;
        this.config = config;
        this.state = { mode: config.mode, activeMemberId: safeMemberId(config.memberId) };
        this.personal = new PersonalApplication({
            ctx, dataRoot, samplesDir, getMode: () => this.state.mode, getActiveMemberId: () => this.state.activeMemberId,
        });
        this.team = new TeamApplication({
            ctx, dataRoot, samplesDir, getMode: () => this.state.mode, getConfig: () => this.config,
            getActiveMemberId: () => this.state.activeMemberId, onChanged: () => { this.revision++; },
        });
    }
    async initialize() {
        if (!this.initialized) {
            this.initialized = (async () => {
                const saved = await readJson(resolve(this.dataRoot, 'workbench.json'), null);
                if (saved) {
                    this.state = { mode: saved.mode === 'cloud' ? 'cloud' : 'sandbox', activeMemberId: saved.activeMemberId ? safeMemberId(saved.activeMemberId) : this.state.activeMemberId };
                    if (this.state.mode === 'cloud')
                        this.state.activeMemberId = safeMemberId(this.config.memberId);
                }
            })().catch(error => { this.initialized = null; throw error; });
        }
        return this.initialized;
    }
    async persistState() {
        await writeJsonAtomic(resolve(this.dataRoot, 'workbench.json'), this.state);
    }
    fallbackMember() {
        return this.team.memberProfile(this.state.activeMemberId);
    }
    async snapshot() {
        await this.initialize();
        const [team, personal] = await Promise.all([
            this.team.snapshot(this.state.activeMemberId).catch(error => {
                if (this.state.mode === 'sandbox')
                    throw error;
                return this.team.snapshot();
            }),
            this.personal.snapshot(this.state.activeMemberId),
        ]);
        // Cloud team space never invents a sandbox member; the local config editor remains available separately.
        const members = team.members.length ? team.members : this.state.mode === 'sandbox' ? [this.fallbackMember()] : [];
        const configuration = this.team.getConfig();
        const localProfile = this.team.memberProfile(this.state.activeMemberId);
        return {
            revision: ++this.revision,
            mode: this.state.mode,
            activeMemberId: this.state.activeMemberId,
            canSwitchMember: this.state.mode === 'sandbox',
            personal,
            team: { ...team, members },
            config: {
                labSpaceId: configuration.labSpaceId,
                supabaseUrl: configuration.supabaseUrl,
                supabaseConfigured: Boolean(configuration.supabaseUrl && configuration.supabaseAnonKey),
                hasSupabaseAnonKey: Boolean(configuration.supabaseAnonKey),
                memberDisplayName: localProfile.displayName,
                memberResearchFocus: localProfile.researchFocus,
                localConfigFile: 'config/cloud_config.local.json',
            },
        };
    }
    async withActionResult(result) {
        return { ...await this.snapshot(), actionResult: result };
    }
    async paper(id) {
        const personal = await this.personal.snapshot(this.state.activeMemberId);
        const paper = personal.papers.find(item => item.id === id);
        if (!paper)
            throw new Error('当前成员的个人空间中不存在该论文');
        return { personal, paper };
    }
    /** Browser actions and the Agent tool both enter this exact method. */
    async action(body) {
        await this.initialize();
        if (!body || typeof body.action !== 'string')
            throw new Error('action 必填');
        switch (body.action) {
            case 'snapshot': return this.snapshot();
            case 'reportClientError': {
                const kind = stringValue(body.kind, 'kind', 80, false);
                const message = stringValue(body.message, 'message', 4000, false);
                const stack = stringValue(body.stack, 'stack', 12000);
                const path = resolve(this.dataRoot, 'client-errors.json');
                const existing = await readJson(path, []);
                await writeJsonAtomic(path, [{
                        id: randomUUID(), kind, message, stack, occurredAt: new Date().toISOString(),
                    }, ...existing].slice(0, 20));
                return { recorded: true };
            }
            case 'diagnostics': {
                const modules = this.ctx?.get?.('clientModules');
                const graph = modules?.graph ? modules.graph() : null;
                let scholarReadonlyProbe = { skipped: 'sandbox；未读取真实邮箱' };
                if (this.state.mode === 'cloud') {
                    try {
                        scholarReadonlyProbe = await this.personal.probeMailbox(this.state.activeMemberId);
                    }
                    catch (error) {
                        scholarReadonlyProbe = { ok: false, error: (error instanceof Error ? error.message : String(error)).slice(0, 1000) };
                    }
                }
                return {
                    scholarReadonlyProbe,
                    release: graph?.release ?? null,
                    entry: graph?.entries?.find((row) => row.id === 'dsh-lab-scholar-collab') ?? null,
                    batches: graph?.batches?.filter((batch) => batch.entries?.includes('dsh-lab-scholar-collab')) ?? [],
                    artifact: modules?.artifactBaseline ? modules.artifactBaseline('dsh-lab-scholar-collab') : null,
                    rebuilt: modules?.rebuilt ? modules.rebuilt('dsh-lab-scholar-collab') : null,
                    clientErrors: await readJson(resolve(this.dataRoot, 'client-errors.json'), []),
                };
            }
            case 'setMode': {
                const mode = body.mode;
                if (mode !== 'cloud' && mode !== 'sandbox')
                    throw new Error('mode 只允许 cloud 或 sandbox');
                if (mode === 'cloud') {
                    if (!await this.team.hasCloudConfiguration())
                        throw new Error('尚未配置 Supabase，未切换云端模式；请先在设置中填写并测试云端配置');
                    const cloud = this.team.getConfig();
                    await this.team.saveConfiguration({
                        labSpaceId: cloud.labSpaceId,
                        supabaseUrl: cloud.supabaseUrl,
                        supabaseAnonKey: cloud.supabaseAnonKey,
                    }, this.team.memberProfile(safeMemberId(this.config.memberId)), true);
                }
                this.state = { mode, activeMemberId: mode === 'cloud' ? safeMemberId(this.config.memberId) : this.state.activeMemberId };
                await this.persistState();
                if (this.started)
                    await this.restartBackground();
                return this.snapshot();
            }
            case 'switchMember': {
                const memberId = safeMemberId(body.memberId);
                if (this.state.mode !== 'sandbox')
                    throw new Error('云端固定为本机绑定成员；只有沙盒支持演示身份切换');
                const team = await this.team.snapshot();
                if (!team.members.some(member => member.id === memberId))
                    throw new Error('该沙盒成员不存在');
                this.state.activeMemberId = memberId;
                await this.persistState();
                return this.snapshot();
            }
            case 'syncPersonal': {
                await this.personal.sync(this.state.activeMemberId);
                return this.withActionResult({ message: this.state.mode === 'sandbox' ? '脱敏沙盒增量视图已校验；未连接 Gmail，也未调用模型。' : 'Gmail 增量同步完成；新文献已进入 DSH Agent 分析队列，过滤日志已保存在当前成员的本地数据中。' });
            }
            case 'saveSettings': {
                const personal = record(body.personal ?? {}, 'personal');
                const config = record(body.config ?? {}, 'config');
                const pollMinutes = personal.pollMinutes;
                if (pollMinutes !== undefined && (!Number.isSafeInteger(pollMinutes) || pollMinutes < 1 || pollMinutes > 1440))
                    throw new Error('pollMinutes 必须在 1–1440 分钟之间');
                const previous = this.team.getConfig();
                const mode = config.mode === undefined ? this.state.mode : config.mode;
                if (mode !== 'cloud' && mode !== 'sandbox')
                    throw new Error('mode 只允许 cloud 或 sandbox');
                const teamSettings = {
                    labSpaceId: stringValue(config.labSpaceId, 'labSpaceId', 64, false),
                    supabaseUrl: stringValue(config.supabaseUrl, 'supabaseUrl', 2000),
                    supabaseAnonKey: stringValue(config.supabaseAnonKey, 'supabaseAnonKey', 4096) || previous.supabaseAnonKey,
                };
                const cloudMemberId = safeMemberId(this.config.memberId);
                const displayName = stringValue(config.memberDisplayName ?? this.team.memberProfile(cloudMemberId).displayName, '我的成员昵称', 80, false);
                const researchFocus = stringValue(config.memberResearchFocus ?? this.team.memberProfile(cloudMemberId).researchFocus, '研究方向标签', 4000);
                if (mode === 'cloud' && (!teamSettings.supabaseUrl || !teamSettings.supabaseAnonKey)) {
                    throw new Error('云端协作需要完整的 Project URL 与 Anon Key；已保持沙盒，未保存个人设置或发起网络请求');
                }
                const now = new Date().toISOString();
                const cloudMember = this.team.memberProfile(cloudMemberId);
                const member = {
                    ...cloudMember,
                    labSpaceId: teamSettings.labSpaceId,
                    displayName,
                    avatarChar: displayName.slice(0, 1).toUpperCase(),
                    researchFocus,
                    createdAt: now,
                    updatedAt: now,
                };
                const result = await this.team.saveConfiguration(teamSettings, member, mode === 'cloud');
                // Bind mode/member before personal writes: a sandbox B must never receive cloud A's settings.
                this.config = { ...this.config, ...teamSettings, mode };
                this.state = { mode, activeMemberId: mode === 'cloud' ? cloudMemberId : this.state.activeMemberId };
                await this.personal.setSettings(this.state.activeMemberId, {
                    mailAccount: stringValue(personal.mailAccount, 'mailAccount', 128),
                    pollMinutes: Number(pollMinutes),
                    researchDirections: stringValue(personal.researchDirections, 'researchDirections', 4000),
                    modelProvider: stringValue(personal.modelProvider, 'modelProvider', 128),
                    modelId: stringValue(personal.modelId, 'modelId', 256),
                });
                await this.persistState();
                await this.team.setSettings({ pollSeconds: 30 });
                if (this.started)
                    await this.restartBackground();
                return this.withActionResult({
                    ...result,
                    message: mode === 'cloud' ? `${result.message} 当前成员已 upsert 到 lab_members。` : `${result.message} 当前保持离线沙盒，未连接 Supabase。`,
                });
            }
            case 'testCloudConnection': {
                const config = record(body.config ?? {}, 'config');
                const previous = this.team.getConfig();
                return this.team.testCloudConnection({
                    labSpaceId: stringValue(config.labSpaceId, 'labSpaceId', 64, false),
                    supabaseUrl: stringValue(config.supabaseUrl, 'supabaseUrl', 2000),
                    supabaseAnonKey: stringValue(config.supabaseAnonKey, 'supabaseAnonKey', 4096) || previous.supabaseAnonKey,
                });
            }
            case 'exportCloudConfig': {
                const config = record(body.config ?? {}, 'config');
                return this.team.exportConfiguration({
                    labSpaceId: config.labSpaceId === undefined ? undefined : stringValue(config.labSpaceId, 'labSpaceId', 64, false),
                    supabaseUrl: config.supabaseUrl === undefined ? undefined : stringValue(config.supabaseUrl, 'supabaseUrl', 2000),
                    supabaseAnonKey: config.supabaseAnonKey === undefined ? undefined : stringValue(config.supabaseAnonKey, 'supabaseAnonKey', 4096),
                });
            }
            case 'refreshTeamData': return this.snapshot();
            case 'testMailboxConnection': {
                if (this.state.mode !== 'cloud')
                    throw new Error('sandbox 不读取真实邮箱；仅云端可运行只读邮件验证');
                return this.personal.probeMailbox(this.state.activeMemberId, body.account, body.limit === undefined ? 3 : Number(body.limit));
            }
            case 'updatePaper': {
                const patch = record(body.patch, 'patch');
                const allowed = Object.fromEntries(Object.entries(patch).filter(([key]) => key === 'read' || key === 'favorite'));
                if (!Object.keys(allowed).length || Object.values(allowed).some(value => typeof value !== 'boolean'))
                    throw new Error('只允许修改 read / favorite 布尔状态');
                await this.personal.updatePaper(this.state.activeMemberId, entity(body.paperId, 'paperId'), allowed);
                return this.snapshot();
            }
            case 'savePaperNote': {
                const result = await this.personal.savePaperNote(this.state.activeMemberId, entity(body.paperId, 'paperId'), body.note);
                return this.withActionResult({ paperId: body.paperId, message: result.papers.find(paper => paper.id === body.paperId)?.note ? '备注已保存' : '备注已清空' });
            }
            case 'dismissPaper': {
                await this.personal.dismissPaper(this.state.activeMemberId, entity(body.paperId, 'paperId'));
                return this.withActionResult({ undoId: body.paperId, message: '已移入回收站，4 秒内可撤销' });
            }
            case 'restorePaper': {
                await this.personal.restorePaper(this.state.activeMemberId, entity(body.paperId, 'paperId'));
                return this.withActionResult({ paperId: body.paperId, message: '已恢复文献' });
            }
            case 'deleteForever': {
                if (body.confirmed !== true)
                    throw new Error('彻底删除必须由你在回收站明确确认');
                await this.personal.deletePaperPermanently(this.state.activeMemberId, entity(body.paperId, 'paperId'));
                return this.withActionResult({ message: '已彻底删除，后续同步不会重新拉回' });
            }
            case 'emptyTrash': {
                if (body.confirmed !== true)
                    throw new Error('清空回收站必须由你明确确认');
                await this.personal.emptyTrash(this.state.activeMemberId);
                return this.withActionResult({ message: '已清空回收站，后续同步不会重新拉回' });
            }
            case 'saveCorrespondingAuthor': {
                await this.personal.saveCorresponding(this.state.activeMemberId, entity(body.paperId, 'paperId'), stringValue(body.value, '通讯作者', 4000, false));
                return this.withActionResult({ correspondingAuthor: body.value, paperId: body.paperId });
            }
            case 'reanalyze': {
                const result = await this.personal.reanalyze(this.state.activeMemberId, entity(body.paperId, 'paperId'));
                return this.withActionResult(result);
            }
            case 'exportMarkdown': {
                const result = await this.personal.exportMarkdown(this.state.activeMemberId, entity(body.paperId, 'paperId'));
                return { ...result, content: await readFile(result.path, 'utf8') };
            }
            case 'addAuthor': {
                await this.personal.addAuthor(this.state.activeMemberId, stringValue(body.name, '作者姓名', 200, false));
                return this.snapshot();
            }
            case 'ignoreAuthor': {
                await this.personal.ignoreAuthor(this.state.activeMemberId, stringValue(body.name, '作者姓名', 200, false));
                return this.snapshot();
            }
            case 'restoreAuthor': {
                await this.personal.restoreAuthor(this.state.activeMemberId, stringValue(body.name, '作者姓名', 200, false));
                return this.snapshot();
            }
            case 'sharePaper': {
                const { personal, paper } = await this.paper(entity(body.paperId, 'paperId'));
                const team = await this.team.snapshot(this.state.activeMemberId);
                const member = team.members.find(item => item.id === this.state.activeMemberId);
                if (!member)
                    throw new Error('当前成员尚未加入此 lab space；请先保存团队配置');
                const requested = stringValue(body.clusterKey, 'clusterKey', 64, false);
                const clusterKey = team.clusters.some(cluster => cluster.clusterKey === requested) ? requested : 'unassigned';
                const shared = await this.team.share(paper, member, stringValue(body.note, '分享备注', 2000), clusterKey);
                await this.personal.markShared(this.state.activeMemberId, paper.paperUid, true);
                void personal;
                return this.withActionResult({ paperId: shared.id, inserted: !team.sharedPapers.some(item => item.paperUid === shared.paperUid), message: '结构化文献已推送，原始个人邮件和凭据未导出。' });
            }
            case 'claimFlash': {
                if (typeof body.claim !== 'boolean')
                    throw new Error('claim 必须是 boolean');
                const result = await this.team.claim(this.state.activeMemberId, entity(body.paperId, 'paperId'), body.claim);
                return this.withActionResult(result);
            }
            case 'addAnnotation': {
                const result = await this.team.annotate(this.state.activeMemberId, entity(body.paperId, 'paperId'), stringValue(body.content, '批注', 4000, false));
                return this.withActionResult({ annotationId: result.id, message: '批注已持久化。' });
            }
            case 'refreshPersonalClusters': {
                const result = await this.personal.refreshClusters(this.state.activeMemberId);
                return this.withActionResult({ clusters: result.personalClusters ?? [], message: result.personalClusters?.some(cluster => cluster.analysisMethod === 'DSH Agent') ? '个人主题聚类已由本地 Agent 校验并保存；未修改团队数据。' : '沙盒个人主题已更新；未调用模型。' });
            }
            case 'refreshTeamClusters': {
                if (body.clusterKey === 'personal') {
                    const result = await this.personal.refreshClusters(this.state.activeMemberId);
                    return this.withActionResult({ clusters: result.personalClusters ?? [], scope: 'personal', message: '个人主题聚类已校验并保存；未执行团队聚类或 Supabase 写入。' });
                }
                const result = await this.team.refreshClusters('manual');
                return this.withActionResult({ ...result, message: result.analysisMethod === 'sandbox-fixture' ? '沙盒固定聚类已校验；未调用模型。' : 'Agent 聚类已校验并写回 Supabase。' });
            }
            case 'exportTeamArtifact': {
                const artifact = await this.team.exportArtifact();
                await writeJsonAtomic(resolve(this.dataRoot, 'exports', 'lab-collab-' + Date.now() + '-' + randomUUID().slice(0, 8) + '.json'), artifact);
                return artifact;
            }
            default: throw new Error('不支持的工作台 action：' + body.action.slice(0, 80));
        }
    }
    async restartBackground() {
        await Promise.allSettled([this.personal.stop(), this.team.stop()]);
        this.personal = new PersonalApplication({
            ctx: this.ctx, dataRoot: this.dataRoot, samplesDir: this.samplesDir,
            getMode: () => this.state.mode, getActiveMemberId: () => this.state.activeMemberId,
        });
        this.started = false;
        await this.start();
    }
    async start() {
        if (this.started)
            return;
        await this.initialize();
        await Promise.all([this.personal.start(), this.team.start()]);
        this.started = true;
    }
    async stop() {
        this.started = false;
        await Promise.allSettled([this.personal.stop(), this.team.stop()]);
    }
}
