import { copyFile, mkdir } from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { readJson, writeJsonAtomic } from '../atomic-json.js';
import { TEAM_SCHEMA_VERSION, annotationForSpace, attachAnnotations, fromSnakePaper, memberForSpace, normalizeClusterKey, requireColor, requireEntityId, requireLabSpaceId, requireSameSpace, requireText, requireTimestamp, toSnakePaper, withPathLock, } from './store.js';
function clusterForSpace(cluster, labSpaceId) {
    return {
        id: requireEntityId(cluster.id, 'clusterId'),
        labSpaceId: requireSameSpace(cluster.labSpaceId, labSpaceId),
        clusterKey: normalizeClusterKey(cluster.clusterKey),
        title: requireText(cluster.title, '主题名', 120),
        subtitle: requireText(cluster.subtitle, '主题简介', 300),
        accentColor: requireColor(cluster.accentColor),
        sortOrder: Number.isInteger(cluster.sortOrder) && (cluster.sortOrder ?? -1) >= 0 ? cluster.sortOrder : 0,
        paperCount: Number.isInteger(cluster.paperCount) && cluster.paperCount >= 0 ? cluster.paperCount : 0,
        updatedAt: requireTimestamp(cluster.updatedAt),
    };
}
function paperForSpace(paper, labSpaceId) {
    const normalized = fromSnakePaper(toSnakePaper(paper));
    requireSameSpace(normalized.labSpaceId, labSpaceId);
    return normalized;
}
export class SandboxTeamStore {
    mode = 'sandbox';
    labSpaceId;
    statePath;
    samplePath;
    lastSyncAt = null;
    constructor(dataRoot, samplesDir, labSpaceId) {
        this.labSpaceId = requireLabSpaceId(labSpaceId);
        this.statePath = resolve(dataRoot, 'sandbox', 'team-state.json');
        this.samplePath = resolve(samplesDir, 'sandbox', 'team.json');
    }
    async ensureState() {
        await mkdir(dirname(this.statePath), { recursive: true, mode: 0o700 });
        try {
            // COPYFILE_EXCL makes first-use initialization race-safe and never re-reads the sample later.
            await copyFile(this.samplePath, this.statePath, fsConstants.COPYFILE_EXCL);
        }
        catch (error) {
            if (error.code !== 'EEXIST')
                throw error;
        }
    }
    async readState() {
        await this.ensureState();
        const source = await readJson(this.statePath);
        if (source.schema !== TEAM_SCHEMA_VERSION)
            throw new Error('沙盒团队数据 schema 不兼容');
        requireSameSpace(source.labSpaceId, this.labSpaceId);
        if (!Array.isArray(source.members) || !Array.isArray(source.clusters) || !Array.isArray(source.sharedPapers) || !Array.isArray(source.annotations)) {
            throw new Error('沙盒团队数据结构无效');
        }
        if (source.members.length > 200 || source.clusters.length > 100 || source.sharedPapers.length > 10000 || source.annotations.length > 100000) {
            throw new Error('沙盒团队数据超出安全数量限制');
        }
        const members = source.members.map(member => memberForSpace(member, this.labSpaceId));
        const memberIds = new Set(members.map(member => member.id));
        if (memberIds.size !== members.length)
            throw new Error('沙盒成员 ID 重复');
        const sharedPapers = source.sharedPapers.map(paper => paperForSpace(paper, this.labSpaceId));
        const paperIds = new Set(sharedPapers.map(paper => paper.id));
        const paperUids = new Set(sharedPapers.map(paper => paper.paperUid));
        if (paperIds.size !== sharedPapers.length || paperUids.size !== sharedPapers.length)
            throw new Error('沙盒共享论文 ID/UID 重复');
        const annotations = source.annotations.map(annotation => annotationForSpace(annotation, this.labSpaceId));
        if (new Set(annotations.map(annotation => annotation.id)).size !== annotations.length)
            throw new Error('沙盒批注 ID 重复');
        if ([...sharedPapers, ...annotations].some(item => !memberIds.has('sharedByMemberId' in item ? item.sharedByMemberId : item.memberId))) {
            throw new Error('沙盒数据引用了不存在的成员');
        }
        if (annotations.some(annotation => !paperIds.has(annotation.paperId)))
            throw new Error('沙盒批注引用了不存在的论文');
        const clusters = source.clusters.map(cluster => clusterForSpace(cluster, this.labSpaceId));
        if (new Set(clusters.map(cluster => cluster.clusterKey)).size !== clusters.length)
            throw new Error('沙盒主题 key 重复');
        this.lastSyncAt = source.lastSyncAt ?? null;
        return {
            schema: TEAM_SCHEMA_VERSION,
            fixtureNotice: requireText(source.fixtureNotice, '沙盒说明', 500),
            labSpaceId: this.labSpaceId,
            members,
            clusters,
            sharedPapers,
            annotations,
            lastSyncAt: this.lastSyncAt,
        };
    }
    async mutate(operation) {
        return withPathLock(this.statePath, async () => {
            const state = await this.readState();
            const result = await operation(state);
            if (result.state) {
                result.state.lastSyncAt = new Date().toISOString();
                this.lastSyncAt = result.state.lastSyncAt;
                await writeJsonAtomic(this.statePath, result.state);
            }
            return result.value;
        });
    }
    async snapshot() {
        const state = await this.readState();
        this.lastSyncAt = new Date().toISOString();
        // Synchronization metadata is deliberately in-memory; reads never rewrite user data.
        void this.lastSyncAt;
        return attachAnnotations(state);
    }
    async upsertMember(member) {
        const normalized = memberForSpace(member, this.labSpaceId);
        return this.mutate(state => {
            const index = state.members.findIndex(item => item.id === normalized.id);
            if (index < 0)
                state.members.push(normalized);
            else
                state.members[index] = { ...normalized, createdAt: state.members[index].createdAt };
            return { value: normalized, state };
        });
    }
    async upsertPaper(paper) {
        const normalized = paperForSpace(paper, this.labSpaceId);
        return this.mutate(state => {
            const duplicate = state.sharedPapers.find(item => item.paperUid === normalized.paperUid);
            if (duplicate)
                return { value: { paper: duplicate, inserted: false } };
            if (state.sharedPapers.some(item => item.id === normalized.id))
                throw new Error('共享论文 ID 冲突');
            state.sharedPapers.unshift(normalized);
            const cluster = state.clusters.find(item => item.clusterKey === normalized.clusterKey);
            if (cluster) {
                cluster.paperCount = state.sharedPapers.filter(item => item.clusterKey === cluster.clusterKey).length;
                cluster.updatedAt = new Date().toISOString();
            }
            return { value: { paper: normalized, inserted: true }, state };
        });
    }
    async claim(memberId, paperId, claim) {
        return this.mutate(state => {
            const paper = state.sharedPapers.find(item => item.id === paperId);
            if (!paper)
                return { value: { ok: false, claimedByMemberId: null, message: '论文不存在或不属于当前 lab space' } };
            if (claim) {
                if (paper.claimedByMemberId && paper.claimedByMemberId !== memberId) {
                    return { value: { ok: false, claimedByMemberId: paper.claimedByMemberId, message: `busy：该论文已由 ${paper.claimedByName ?? paper.claimedByMemberId} 认领` } };
                }
                if (!paper.claimedByMemberId) {
                    const member = state.members.find(item => item.id === memberId);
                    if (!member)
                        throw new Error('认领成员不存在于当前 lab space');
                    paper.claimedByMemberId = member.id;
                    paper.claimedByName = member.displayName;
                    paper.claimedAt = new Date().toISOString();
                }
                return { value: { ok: true, claimedByMemberId: memberId, message: '已由你认领' }, state };
            }
            if (paper.claimedByMemberId && paper.claimedByMemberId !== memberId) {
                return { value: { ok: false, claimedByMemberId: paper.claimedByMemberId, message: 'busy：只能由当前认领人取消' } };
            }
            if (paper.claimedByMemberId) {
                paper.claimedByMemberId = null;
                paper.claimedByName = null;
                paper.claimedAt = null;
            }
            return { value: { ok: true, claimedByMemberId: null, message: '已取消认领' }, state };
        });
    }
    async addAnnotation(annotation) {
        const normalized = annotationForSpace(annotation, this.labSpaceId);
        return this.mutate(state => {
            if (!state.members.some(member => member.id === normalized.memberId))
                throw new Error('批注成员不存在于当前 lab space');
            if (!state.sharedPapers.some(paper => paper.id === normalized.paperId))
                throw new Error('批注论文不存在于当前 lab space');
            if (state.annotations.some(item => item.id === normalized.id))
                throw new Error('批注 ID 冲突');
            state.annotations.push(normalized);
            return { value: normalized, state };
        });
    }
    async replaceClusters(result) {
        await this.mutate(state => {
            const assignments = new Map(result.assignments.map(item => [item.paperUid, item.clusterKey]));
            for (const paper of state.sharedPapers) {
                const clusterKey = assignments.get(paper.paperUid);
                if (!clusterKey)
                    throw new Error('聚类结果缺少共享论文 assignment');
                paper.clusterKey = clusterKey;
            }
            state.clusters = result.clusters.map((cluster, sortOrder) => ({
                id: `cluster-${cluster.clusterKey}-${randomUUID().slice(0, 8)}`,
                labSpaceId: this.labSpaceId,
                ...cluster,
                sortOrder,
                paperCount: state.sharedPapers.filter(paper => paper.clusterKey === cluster.clusterKey).length,
                updatedAt: result.generatedAt,
            }));
            return { value: undefined, state };
        });
    }
    async close() { }
}
