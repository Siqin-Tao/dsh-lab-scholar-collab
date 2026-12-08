import { attachAnnotations, cloudMemberRowId, fromSnakeAnnotation, fromSnakeCluster, fromSnakeMember, fromSnakePaper, requireLabSpaceId, requireSameSpace, toSnakeAnnotation, toSnakeMember, toSnakePaper, } from './store.js';
function contentRangeCount(value) {
    const match = value?.match(/\/(\d+)$/);
    return match ? Number(match[1]) : null;
}
/** Host-side native fetch client for PostgREST. No browser CORS, CDN or Supabase SDK is involved. */
export class SupabaseTeamStore {
    options;
    mode = 'cloud';
    labSpaceId;
    fetchImpl;
    constructor(options) {
        this.options = options;
        this.labSpaceId = requireLabSpaceId(options.labSpaceId);
        if (!options.url || !options.anonKey)
            throw new Error('Supabase 云端配置不完整');
        const parsed = new URL(options.url);
        if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname))) {
            throw new Error('Supabase Project URL 必须使用 HTTPS（本地开发可用 HTTP）');
        }
        this.fetchImpl = options.fetch ?? globalThis.fetch;
        if (typeof this.fetchImpl !== 'function')
            throw new Error('当前 Host 不支持原生 fetch');
    }
    failure(action, status, payload, raw) {
        const code = typeof payload?.code === 'string' ? payload.code : '';
        const detail = String(payload?.message || payload?.details || payload?.hint || raw || `HTTP ${status}`)
            .split(this.options.anonKey).join('[REDACTED]').slice(0, 600);
        let reason = detail;
        if (status === 401 || /invalid api key|jwt/i.test(detail)) {
            reason = `密钥无效或已过期，请重新核对 Supabase Anon Key（${detail}）`;
        }
        else if (code === 'PGRST205' || code === '42P01') {
            reason = `数据表未创建，请先在 SQL Editor 执行插件 supabase/schema.sql（${detail}）`;
        }
        else if (status === 403 || code === '42501') {
            reason = `RLS 权限拒绝（403）：请执行最新 schema.sql，并确认请求使用匹配时空格码（${detail}）`;
        }
        else if (status === 404) {
            reason = `REST 地址不存在：请检查 Project URL 是否只填项目根地址，以及四张表是否已创建（${detail}）`;
        }
        const error = new Error(`Supabase ${action}失败：${reason}`);
        error.code = code;
        error.status = status;
        return error;
    }
    async request(table, options) {
        const url = new URL(`${this.options.url.replace(/\/$/, '')}/rest/v1/${table}`);
        for (const [key, value] of Object.entries(options.query ?? {}))
            url.searchParams.set(key, value);
        const method = options.method ?? 'GET';
        const headers = {
            apikey: this.options.anonKey,
            Authorization: `Bearer ${this.options.anonKey}`,
            Accept: 'application/json',
            'x-lab-space-id': this.labSpaceId,
        };
        if (options.body !== undefined)
            headers['Content-Type'] = 'application/json';
        if (options.prefer)
            headers.Prefer = options.prefer;
        let response;
        try {
            response = await this.fetchImpl(url, {
                method,
                headers,
                body: options.body === undefined ? undefined : JSON.stringify(options.body),
                cache: 'no-store',
                signal: AbortSignal.timeout(20_000),
            });
        }
        catch (cause) {
            const detail = cause instanceof Error ? cause.message : String(cause);
            throw new Error(`Supabase ${options.action}失败：URL/网络连接错误，请检查 Project URL、HTTPS 与网络（${detail.slice(0, 300)}）`);
        }
        const raw = await response.text();
        if (raw.length > 15_000_000)
            throw new Error(`Supabase ${options.action}失败：返回数据超过 15 MB 安全限制`);
        let payload = null;
        if (raw) {
            try {
                payload = JSON.parse(raw);
            }
            catch {
                payload = raw;
            }
        }
        if (!response.ok)
            throw this.failure(options.action, response.status, payload, raw);
        return { data: payload, count: contentRangeCount(response.headers.get('content-range')) };
    }
    async listAll(table, query, action, maxRows) {
        const pageSize = 1000;
        const rows = [];
        let offset = 0;
        while (true) {
            const result = await this.request(table, {
                query: { ...query, limit: String(pageSize), offset: String(offset) },
                prefer: 'count=exact',
                action,
            });
            if (!Array.isArray(result.data))
                throw new Error(`Supabase ${action}失败：返回行不是数组`);
            if (result.count !== null && result.count > maxRows)
                throw new Error(`Supabase ${action}失败：共 ${result.count} 行，超过 ${maxRows} 行安全上限；为避免不完整聚类/导出已停止`);
            rows.push(...result.data);
            if (result.count !== null && rows.length > result.count)
                throw new Error(`Supabase ${action}失败：分页累计行数大于声明总数`);
            if (result.count !== null && rows.length >= result.count)
                break;
            if (result.data.length === 0) {
                if (result.count !== null && rows.length < result.count)
                    throw new Error(`Supabase ${action}失败：服务器仅返回 ${rows.length}/${result.count} 行，拒绝使用截断数据`);
                break;
            }
            if (result.count === null && result.data.length < pageSize)
                break;
            if (result.count === null && rows.length >= maxRows)
                throw new Error(`Supabase ${action}失败：已达到 ${maxRows} 行且无法证明分页完整性`);
            offset += result.data.length;
        }
        return rows;
    }
    async probe() {
        const query = { select: 'id', limit: '1' };
        const prefer = 'count=exact';
        const [members, papers] = await Promise.all([
            this.request('lab_members', { query: { ...query, lab_space_id: `eq.${this.labSpaceId}` }, prefer, action: '测试成员表连接' }),
            this.request('shared_papers', { query: { ...query, lab_space_id: `eq.${this.labSpaceId}` }, prefer, action: '测试共享文献表连接' }),
        ]);
        const memberCount = members.count ?? members.data?.length ?? 0;
        const paperCount = papers.count ?? papers.data?.length ?? 0;
        return { ok: true, memberCount, paperCount, message: `连接成功 · 当前空间已有 ${memberCount} 位成员、${paperCount} 篇共享文献` };
    }
    async snapshot() {
        const scoped = { lab_space_id: `eq.${this.labSpaceId}`, select: '*' };
        const [memberRows, clusterRows, paperRows, annotationRows] = await Promise.all([
            this.listAll('lab_members', { ...scoped, order: 'updated_at.asc,id.asc' }, '读取成员', 1000),
            this.listAll('team_topic_clusters', { ...scoped, order: 'sort_order.asc,updated_at.desc,id.asc' }, '读取主题', 1000),
            this.listAll('shared_papers', { ...scoped, order: 'created_at.desc,id.desc' }, '读取共享论文', 10000),
            this.listAll('paper_annotations', { ...scoped, order: 'created_at.asc,id.asc' }, '读取批注', 100000),
        ]);
        const members = memberRows.map(fromSnakeMember);
        const sharedPapers = paperRows.map(fromSnakePaper);
        const clusters = clusterRows.map(row => fromSnakeCluster(row, sharedPapers.filter(paper => paper.clusterKey === row.cluster_key).length));
        const annotations = annotationRows.map(fromSnakeAnnotation);
        const paperIds = new Set(sharedPapers.map(paper => paper.id));
        if (annotations.some(annotation => !paperIds.has(annotation.paperId)))
            throw new Error('云端批注视图包含不属于当前空间的论文引用，请核对复合外键与分页完整性');
        for (const row of [...members, ...clusters, ...sharedPapers, ...annotations])
            requireSameSpace(row.labSpaceId, this.labSpaceId);
        return attachAnnotations({ members, clusters, sharedPapers, annotations });
    }
    async upsertMember(member) {
        requireSameSpace(member.labSpaceId, this.labSpaceId);
        const result = await this.request('lab_members', {
            method: 'POST',
            query: { on_conflict: 'id' },
            body: toSnakeMember(member),
            prefer: 'resolution=merge-duplicates,return=representation',
            action: 'upsert 成员',
        });
        if (!Array.isArray(result.data) || result.data.length !== 1)
            throw new Error('Supabase upsert 成员失败：未返回唯一成员行，请检查 RLS 与空间码');
        return fromSnakeMember(result.data[0]);
    }
    async readPaper(paperId) {
        const result = await this.request('shared_papers', {
            query: { select: '*', lab_space_id: `eq.${this.labSpaceId}`, id: `eq.${paperId}`, limit: '1' },
            action: '读取共享论文最新状态',
        });
        const row = result.data?.[0];
        return row ? fromSnakePaper(row) : null;
    }
    async upsertPaper(paper) {
        requireSameSpace(paper.labSpaceId, this.labSpaceId);
        const row = toSnakePaper(paper);
        // UUID/created_at/claim fields are server-owned or preserved on duplicate shares.
        delete row.id;
        delete row.created_at;
        delete row.claimed_by_member_id;
        delete row.claimed_by_name;
        delete row.claimed_at;
        const result = await this.request('shared_papers', {
            method: 'POST',
            query: {
                on_conflict: 'lab_space_id,paper_uid',
                lab_space_id: `eq.${this.labSpaceId}`,
            },
            body: row,
            prefer: 'resolution=ignore-duplicates,return=representation',
            action: 'upsert 分享论文',
        });
        if (result.data?.length === 1)
            return { paper: fromSnakePaper(result.data[0]), inserted: true };
        if (result.data && result.data.length > 1)
            throw new Error('Supabase upsert 分享论文失败：意外返回多篇论文');
        const existing = await this.request('shared_papers', {
            query: {
                select: '*', lab_space_id: `eq.${this.labSpaceId}`, paper_uid: `eq.${paper.paperUid}`, limit: '1',
            },
            action: '读取已去重共享论文',
        });
        if (!existing.data?.[0])
            throw new Error('Supabase upsert 分享论文失败：未写入且未找到同 UID 论文，请检查 RLS 策略');
        return { paper: fromSnakePaper(existing.data[0]), inserted: false };
    }
    async claim(memberId, paperId, claim) {
        if (claim) {
            const memberResult = await this.request('lab_members', {
                query: { select: '*', lab_space_id: `eq.${this.labSpaceId}`, id: `eq.${cloudMemberRowId(memberId, this.labSpaceId)}`, limit: '1' },
                action: '读取认领成员',
            });
            if (!memberResult.data?.[0])
                throw new Error('认领成员不存在于当前 lab space');
            const member = fromSnakeMember(memberResult.data[0]);
            const result = await this.request('shared_papers', {
                method: 'PATCH',
                query: {
                    id: `eq.${paperId}`,
                    claimed_by_member_id: 'is.null',
                    lab_space_id: `eq.${this.labSpaceId}`,
                },
                body: {
                    claimed_by_member_id: memberId,
                    claimed_by_name: member.displayName,
                    claimed_at: new Date().toISOString(),
                },
                prefer: 'return=representation',
                action: '条件认领共享论文',
            });
            const rows = result.data ?? [];
            if (rows.length === 1)
                return { ok: true, claimedByMemberId: memberId, message: '认领成功' };
            if (rows.length > 1)
                throw new Error('条件认领异常地更新了多篇论文');
            const current = await this.readPaper(paperId);
            if (!current)
                return { ok: false, claimedByMemberId: null, message: '论文不存在或不属于当前 lab space' };
            if (current.claimedByMemberId === memberId)
                return { ok: true, claimedByMemberId: memberId, message: '已由你认领' };
            return {
                ok: false,
                claimedByMemberId: current.claimedByMemberId,
                message: `busy：该论文已由 ${current.claimedByName ?? current.claimedByMemberId ?? '其他成员'} 抢先认领，已拉取最新状态`,
            };
        }
        const result = await this.request('shared_papers', {
            method: 'PATCH',
            query: {
                id: `eq.${paperId}`,
                claimed_by_member_id: `eq.${memberId}`,
                lab_space_id: `eq.${this.labSpaceId}`,
            },
            body: { claimed_by_member_id: null, claimed_by_name: null, claimed_at: null },
            prefer: 'return=representation',
            action: '条件取消认领',
        });
        const rows = result.data ?? [];
        if (rows.length === 1)
            return { ok: true, claimedByMemberId: null, message: '已取消认领' };
        if (rows.length > 1)
            throw new Error('条件取消异常地更新了多篇论文');
        const current = await this.readPaper(paperId);
        if (!current)
            return { ok: false, claimedByMemberId: null, message: '论文不存在或不属于当前 lab space' };
        if (!current.claimedByMemberId)
            return { ok: true, claimedByMemberId: null, message: '该论文尚未认领' };
        return { ok: false, claimedByMemberId: current.claimedByMemberId, message: 'busy：只能由当前认领人取消，已拉取最新状态' };
    }
    async addAnnotation(annotation) {
        requireSameSpace(annotation.labSpaceId, this.labSpaceId);
        const result = await this.request('paper_annotations', {
            method: 'POST',
            query: { lab_space_id: `eq.${this.labSpaceId}` },
            body: toSnakeAnnotation(annotation),
            prefer: 'return=representation',
            action: 'INSERT 核对批注',
        });
        if (!Array.isArray(result.data) || result.data.length !== 1)
            throw new Error('Supabase INSERT 核对批注失败：未返回唯一批注行');
        return fromSnakeAnnotation(result.data[0]);
    }
    async replaceClusters(result) {
        const current = await this.snapshot();
        const byUid = new Map(current.sharedPapers.map(paper => [paper.paperUid, paper]));
        if (result.assignments.length !== byUid.size)
            throw new Error('聚类 assignment 数量与云端论文不一致');
        if (new Set(result.assignments.map(item => item.paperUid)).size !== result.assignments.length)
            throw new Error('Agent 返回了重复 paperUid');
        const clusterRows = result.clusters.map((cluster, index) => ({
            lab_space_id: this.labSpaceId,
            cluster_key: cluster.clusterKey,
            title: cluster.title,
            subtitle: cluster.subtitle,
            accent_color: cluster.accentColor,
            sort_order: index,
            updated_at: result.generatedAt,
        }));
        const upsert = await this.request('team_topic_clusters', {
            method: 'POST',
            query: { on_conflict: 'lab_space_id,cluster_key', lab_space_id: `eq.${this.labSpaceId}` },
            body: clusterRows,
            prefer: 'resolution=merge-duplicates,return=representation',
            action: '批量 upsert 主题聚类',
        });
        if (!Array.isArray(upsert.data) || upsert.data.length !== clusterRows.length)
            throw new Error('主题聚类写回行数不完整；已有论文 assignment 未修改');
        // Each update is scoped to both lab and UID. Multiple REST calls are not a SQL transaction.
        for (const assignment of result.assignments) {
            if (!byUid.has(assignment.paperUid))
                throw new Error('Agent 返回了未知 paperUid');
            const updated = await this.request('shared_papers', {
                method: 'PATCH',
                query: {
                    lab_space_id: `eq.${this.labSpaceId}`,
                    paper_uid: `eq.${assignment.paperUid}`,
                },
                body: { cluster_key: assignment.clusterKey },
                prefer: 'return=representation',
                action: '写回论文 cluster_key',
            });
            if (updated.data?.length !== 1)
                throw new Error('聚类 assignment 未精确匹配当前空间的一篇论文');
        }
        const keys = new Set(result.clusters.map(cluster => cluster.clusterKey));
        for (const old of current.clusters.filter(cluster => !keys.has(cluster.clusterKey))) {
            await this.request('team_topic_clusters', {
                method: 'DELETE',
                query: { lab_space_id: `eq.${this.labSpaceId}`, cluster_key: `eq.${old.clusterKey}` },
                prefer: 'return=representation',
                action: '删除已替换主题',
            });
        }
    }
    async close() { }
}
