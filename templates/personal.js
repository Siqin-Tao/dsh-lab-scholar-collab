import { safePaperUrl, formatTime, downloadText, personalMarkdownFilename } from './ui.js';
import { sourceGroups, createMindMap, originalNodeId } from './mindmap.js';
import { createPersonalFeatures } from './personal-features.js';

const ANALYSIS_LABEL = { pending: '待分析', running: '分析中...', done: '已完成', failed: '分析失败' };
const EVIDENCE_LABEL = { metadata: '仅元数据', email_snippet: 'Scholar 邮件摘要片段', abstract: '摘要分析', fulltext: '开放全文片段' };

function analysisState(paper, busy) {
  if (busy === 'reanalyze:' + paper.id) return 'running';
  if (paper.analysisStatus === 'pending' || paper.analysisStatus === 'running' || paper.analysisStatus === 'done' || paper.analysisStatus === 'failed') return paper.analysisStatus;
  return paper.analysisSessionId ? 'done' : 'pending';
}

function collectCollapse(papers, value) {
  const collapsed = {};
  for (const paper of papers) {
    const name = paper.matchedAuthor || paper.correspondingAuthor || '未归类作者';
    collapsed['root:' + name] = value;
    if (paper.relation === 'citing') collapsed[originalNodeId(name, paper)] = value;
  }
  return collapsed;
}

export function createPersonal(React, ui) {
  const { h, Button, TypePill, PaperTitle, Modal, Field } = ui;
  const { useCallback, useEffect, useRef, useState } = React;
  const ACTION_ICONS = {
    star: 'M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01z',
    check: 'M20 6L9 17l-5-5',
    note: 'M12 20h9M16.5 3.5a2.12 2.12 0 013 3L7 19l-4 1 1-4z',
    refresh: 'M23 4v6h-6M1 20v-6h6M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15',
    download: 'M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3',
    chevron: 'M6 9l6 6 6-6',
    eyeoff: 'M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19M1 1l22 22M9.9 9.9a3 3 0 104.2 4.2',
    arrow: 'M7 17L17 7M7 7h10v10',
  };
  const ActionIcon = ({ name }) => h('svg', { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true', focusable: 'false' }, h('path', { d: ACTION_ICONS[name] || ACTION_ICONS.note }));
  const MindMap = createMindMap(React);
  const { NoteEditor, PersonalTabs, ClusterView, TrashView } = createPersonalFeatures(React, ui);

  function InlineDetail({ paper, act, notify, busy }) {
    const [corresponding, setCorresponding] = useState(paper.correspondingAuthor || '');
    useEffect(() => { setCorresponding(paper.correspondingAuthor || ''); }, [paper.id, paper.correspondingAuthor]);
    const analysis = paper.analysis || {};
    const status = analysisState(paper, busy);
    const list = (items, title) => h('section', null, h('h5', null, title), Array.isArray(items) && items.length ? h('ul', null, items.map((item, index) => h('li', { key: index }, item))) : h('p', { className: 'lsc-muted' }, '当前证据范围内没有可确认的内容。'));
    return h('div', { className: 'lsc-detail', 'data-testid': 'personal-inline-detail' },
      status === 'failed' ? h('section', { role: 'alert', className: 'lsc-ai-block', style: { borderColor: '#FECACA', background: '#FEF2F2' } },
        h('h5', { style: { color: '#B91C1C' } }, '分析失败'),
        h('p', null, paper.analysisError || 'DSH Agent 未返回可解析的分析结果。'),
        h('p', { className: 'lsc-muted' }, '可点击“重新分析”重试；若反复失败，请检查 DSH 模型配置或网络。')) : null,
      status === 'running' || status === 'pending' ? h('section', { role: 'status', className: 'lsc-ai-block' },
        h('p', null, status === 'running' ? 'DSH Agent 正在分析本文…' : '本文已进入 DSH Agent 分析队列，等待执行。')) : null,
      h('section', null, h('h5', null, '文献基本信息'),
        h('div', { className: 'lsc-detail-row' }, h('span', { className: 'lsc-detail-label' }, '发表时间：'), h('span', null, paper.publishedAt || '未获取')),
        h('div', { className: 'lsc-detail-row' }, h('span', { className: 'lsc-detail-label' }, '全部作者：'), h('span', null, (paper.authors || []).join(', ') || '未获取')),
        h('div', { className: 'lsc-detail-row' }, h('span', { className: 'lsc-detail-label' }, '通讯作者：'),
          h('input', { value: corresponding, onChange: event => setCorresponding(event.target.value), maxLength: 500, 'aria-label': '通讯作者', 'data-testid': 'corresponding-input' }),
          h(Button, { disabled: busy || !corresponding.trim(), onClick: async () => { if (await act('saveCorrespondingAuthor', { paperId: paper.id, value: corresponding }, { busy: 'corresponding:' + paper.id })) notify('通讯作者已保存，并同步更新上方思维导图'); } }, '保存通讯作者'))),
      h('section', null, h('h5', null, '研究背景'), h('p', null, analysis.background || '暂无可用证据。')),
      h('section', null, h('h5', null, '科学问题'), h('p', null, analysis.scientificQuestion || '暂无可用证据。')),
      list(analysis.findings, '主要发现'),
      list(analysis.methodsAndEvidence, '关键实验方法和证据'),
      list(analysis.experimentIdeas, '可以借鉴的实验设计'),
      h('section', null, h('h5', null, '原文与证据来源'),
        safePaperUrl(paper.originalUrl) ? h('a', { className: 'lsc-source', href: safePaperUrl(paper.originalUrl), target: '_blank', rel: 'noopener noreferrer' }, paper.doi ? '原始论文 / DOI：' + paper.doi : '原始论文链接 ↗') : h('span', null, '原始链接未获取'),
        (paper.sources || []).length ? h('ul', null, paper.sources.map((source, index) => {
          const url = safePaperUrl(source.url);
          return h('li', { key: index }, url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, source.provider) : source.provider, ' · ' + (source.fields || []).join(', '), source.note ? ' · ' + source.note : null);
        })) : h('p', { className: 'lsc-muted' }, '暂无额外公开元数据来源。'),
        paper.analysisSessionId ? h('p', { className: 'lsc-session' }, 'DSH 分析会话：' + paper.analysisSessionId) : null),
      h('section', null, h('h5', null, '元数据与证据范围说明'),
        h('ul', null,
          h('li', null, '分析状态：' + (ANALYSIS_LABEL[status] || status) + (status === 'done' ? '（DSH Agent 独立会话，经证据校验）' : '')),
          h('li', null, '证据范围：' + (EVIDENCE_LABEL[paper.evidenceScope] || paper.evidenceScope)),
          paper.analysisError ? h('li', { style: { color: '#B91C1C' } }, '失败原因：' + paper.analysisError) : null,
          h('li', null, '本文的分析不是全文复现或独立科学验证；请以原始论文与实测证据为准。'),
          (paper.metadataErrors || []).map((error, index) => h('li', { key: 'err-' + index }, error)))));
  }

  function PersonalPaperCard({ paper, expanded, onExpand, jump, cardRef, act, notify, onPush, onOpenTeam, onDismiss, busy }) {
    const analysis = paper.analysis || {};
    const [noteEditing, setNoteEditing] = useState(false);
    useEffect(() => { setNoteEditing(false); }, [paper.id]);
    const isAuthored = paper.relation === 'authored';
    const relation = isAuthored ? '关注作者 ' + paper.matchedAuthor + ' 最新发表论文' : '引用 ' + paper.matchedAuthor + ' 的论文：' + (paper.citedOriginal?.title || paper.citedPaperTitle || '被引用原文献');
    const status = analysisState(paper, busy);
    const statusLabel = ANALYSIS_LABEL[status] || '待分析';
    const statusStyle = status === 'failed' ? { color: '#B91C1C', background: '#FEF2F2', borderColor: '#FECACA' }
      : status === 'running' ? { color: '#1D4ED8', background: '#EFF6FF', borderColor: '#BFDBFE' }
        : status === 'done' ? { color: '#047857', background: '#ECFDF5', borderColor: '#A7F3D0' } : undefined;
    const scoreLabel = status === 'done' ? (analysis.score ?? 0) : '—';
    const keywordList = [], keywordSeen = new Set();
    for (const raw of (analysis.keywords || [])) {
      const keyword = String(raw || '').trim(), key = keyword.toLocaleLowerCase();
      if (!keyword || keywordSeen.has(key)) continue;
      keywordSeen.add(key); keywordList.push(keyword);
      if (keywordList.length === 10) break;
    }
    const actionButton = (key, icon, label, props = {}) => h(Button, { key, quiet: true, className: 'lsc-action-icon', ...props }, h(ActionIcon, { name: icon }), h('span', null, label));
    return h('article', { className: 'lsc-card' + (jump ? ' lsc-jump-personal' : ''), ref: cardRef, id: 'pcard-' + paper.id, 'data-testid': 'personal-paper-card', 'data-paper-id': paper.id },
      h('div', { className: 'lsc-card-head' }, h(PaperTitle, { onClick: onExpand }, paper.title), h('div', { className: 'lsc-score' }, scoreLabel + ' / 100')),
      h('div', { className: 'lsc-muted' }, (paper.authors?.[0] || '未获取作者') + ' · ' + (paper.journal || '期刊未核对') + ' · ' + (paper.publishedAt || '日期待核对') + ' · ' + (EVIDENCE_LABEL[paper.evidenceScope] || 'AI 分析')),
      h('p', { className: 'lsc-summary' }, analysis.oneSentence || '尚未完成摘要分析；可点击“重新分析”重试。'),
      status === 'failed' ? h('p', { className: 'lsc-muted', role: 'alert', style: { color: '#B91C1C' } }, '分析失败：' + String(paper.analysisError || '模型调用或 JSON 解析异常').slice(0, 300) + '。可点击“重新分析”重试。') : null,
      h('div', { className: 'lsc-relation' }, relation),
      h('div', { className: 'lsc-status-row', style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginBottom: 8 } },
        h(TypePill, { type: paper.paperType }), h('span', { style: { color: isAuthored ? '#047857' : '#334155', fontWeight: 650 } }, isAuthored ? '关注作者新发表' : '引用关注作者'),
        h('span', { style: Object.assign({ padding: '1px 7px', borderRadius: 999, border: '1px solid #E2E8F0', fontSize: 11, fontWeight: 650 }, statusStyle) }, statusLabel),
        h('button', { type: 'button', className: 'lsc-read-button' + (paper.read ? '' : ' lsc-read-unread'), onClick: () => act('updatePaper', { paperId: paper.id, patch: { read: !paper.read } }) }, paper.read ? '● 已读' : '● 未读')),
      h('div', { 'data-testid': 'personal-keyword-tray', style: { background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 10, padding: '8px 10px', display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' } },
        keywordList.length ? keywordList.map((keyword, index) => h('span', { key: index, style: { background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 6, padding: '3px 8px', fontSize: 12, color: '#334155' } }, keyword)) : h('span', { className: 'lsc-muted' }, '暂无关键词')),
      (paper.note || noteEditing) ? h(NoteEditor, { key: noteEditing ? 'note-editing' : 'note-read', paper, act, busy, editing: noteEditing, onEditingChange: setNoteEditing }) : null,
      h('div', { className: 'lsc-actionbar' },
        h('div', { className: 'lsc-row', style: { gap: 6 } },
          actionButton('favorite', 'star', paper.favorite ? '已收藏' : '收藏', { onClick: () => act('updatePaper', { paperId: paper.id, patch: { favorite: !paper.favorite } }) }),
          actionButton('read', 'check', paper.read ? '标为未读' : '标为已读', { onClick: () => act('updatePaper', { paperId: paper.id, patch: { read: !paper.read } }) }),
          actionButton('note', 'note', noteEditing ? '收起备注' : (paper.note ? '编辑备注' : '备注'), { onClick: () => setNoteEditing(value => !value), 'aria-label': paper.note ? '编辑备注' : '添加备注' }),
          actionButton('reanalyze', 'refresh', busy === 'reanalyze:' + paper.id ? '正在由 Agent 分析…' : '重新分析', { disabled: busy === 'reanalyze:' + paper.id || status === 'running', onClick: async () => {
            const result = await act('reanalyze', { paperId: paper.id }, { busy: 'reanalyze:' + paper.id });
            if (result?.actionResult?.ok === false) notify('分析失败：' + (result.actionResult.error || '未知原因'));
            else if (result) notify('DSH Agent 分析已完成');
          } }),
          actionButton('export', 'download', '导出 Markdown', { onClick: async () => { const result = await act('exportMarkdown', { paperId: paper.id }); if (!result) return; downloadText(result.content || '', result.filename || personalMarkdownFilename(paper), 'text/markdown;charset=utf-8'); notify('已导出 Markdown 文献报告'); } }),
          actionButton('expand', 'chevron', expanded ? '收起' : '展开详情', { onClick: onExpand, 'aria-expanded': expanded }),
          actionButton('dismiss', 'eyeoff', '不感兴趣', { title: '不感兴趣（移入回收站，可撤销）', 'aria-label': '不感兴趣', onClick: () => onDismiss(paper) })),
        paper.shared ? h(Button, { className: 'lsc-action-icon lsc-action-icon-primary', onClick: onOpenTeam }, h(ActionIcon, { name: 'check' }), h('span', null, '已同步至团队')) : h(Button, { className: 'lsc-action-icon lsc-action-icon-primary', onClick: onPush }, h(ActionIcon, { name: 'arrow' }), h('span', null, '推送到团队空间'))),
      expanded ? h(InlineDetail, { paper, act, notify, busy: busy === 'corresponding:' + paper.id }) : null);
  }

  function FilterLogsDialog({ logs, owner, onClose }) {
    const entries = logs.map(log => h('div', { className: 'lsc-filter-log' + (log.status === 'kept' ? ' lsc-filter-kept' : ''), key: log.id },
      h('div', { className: 'lsc-comment-head' },
        h('strong', { style: { color: log.status === 'kept' ? '#047857' : '#64748B', fontSize: 12 } }, log.status === 'kept' ? '✓ 已保留入库' : log.status === 'error' ? '! 同步错误' : '✕ 已过滤丢弃'),
        h('span', { className: 'lsc-comment-meta' }, formatTime(log.createdAt))),
      h('div', { style: { fontWeight: 650, fontSize: 13 } }, log.subject),
      h('p', { className: 'lsc-muted' }, log.reason)));
    return h(Modal, { title: 'Gmail 抓取与噪音过滤日志', sub: owner + ' · 仅保留在此成员的本地数据中', onClose, footer: h(Button, { onClick: onClose }, '关闭') },
      entries.length ? entries : h('div', { className: 'lsc-empty' }, '暂无同步过滤记录。'));
  }

  function PushDialog({ paper, clusters, act, onClose, notify }) {
    const [clusterKey, setClusterKey] = useState(clusters[0]?.clusterKey || 'unassigned');
    const [note, setNote] = useState('');
    const [saving, setSaving] = useState(false);
    const confirm = async () => {
      setSaving(true);
      const result = await act('sharePaper', { paperId: paper.id, note, clusterKey });
      setSaving(false);
      if (result) { notify('已推送到团队协作空间'); onClose(); }
    };
    return h(Modal, {
      title: '推送到团队空间',
      sub: '只共享结构化文献元数据与 AI 摘要；Gmail、原始邮件、令牌和会话 ID 不会上传。', onClose,
      footer: [
        h(Button, { key: 'cancel', onClick: onClose }, '取消'),
        h(Button, { key: 'confirm', variant: 'indigo', disabled: saving, onClick: confirm }, saving ? '正在推送…' : '确认推送至团队空间'),
      ],
    },
      h('div', { className: 'lsc-ai-block' }, h('strong', null, paper.title), h('p', { className: 'lsc-muted', style: { marginTop: 4 } }, paper.matchedAuthor + ' · ' + paper.journal + ' · ' + paper.publishedAt)),
      h(Field, { label: '选择研究主题聚类', hint: clusters.length ? '之后可由 DSH Agent 重新聚类；当前选择保留在共享记录中。' : '当前还没有聚类，先放入待聚类区，再点击“刷新团队聚类”。' },
        h('select', { className: 'lsc-select', value: clusterKey, onChange: event => setClusterKey(event.target.value) },
          clusters.length ? clusters.map(cluster => h('option', { key: cluster.id || cluster.clusterKey, value: cluster.clusterKey }, cluster.title)) : h('option', { value: 'unassigned' }, '待 Agent 聚类'))),
      h(Field, { label: '一句话推荐备注（选填）' },
        h('textarea', { className: 'lsc-input', rows: 3, maxLength: 600, value: note, onChange: event => setNote(event.target.value), placeholder: '例如：建议组会重点核对 Fig. 3 的对照设计。' })));
  }

  return function PersonalSpace({ snapshot, active, act, notify, busy, onSwitchSpace, onOpenSettings }) {
    const personal = snapshot.personal;
    const papers = personal.papers || [];
    const current = (snapshot.team.members || []).find(member => member.id === snapshot.activeMemberId);
    const [expanded, setExpanded] = useState(() => new Set());
    const [collapsed, setCollapsed] = useState({});
    const [jump, setJump] = useState(null);
    const [pushPaperId, setPushPaperId] = useState(null);
    const [showLogs, setShowLogs] = useState(false);
    const [banner, setBanner] = useState('');
    const [view, setView] = useState('library');
    const [toast, setToast] = useState(null);
    const cards = useRef(new Map());
    const jumpTimer = useRef(null);
    const jumpFrame = useRef(null);
    useEffect(() => { setExpanded(new Set()); setCollapsed({}); setPushPaperId(null); setJump(null); setBanner(''); setView('library'); setToast(null); }, [snapshot.activeMemberId]);
    useEffect(() => {
      if (!toast) return undefined;
      const timer = setTimeout(() => setToast(null), 4000);
      return () => clearTimeout(timer);
    }, [toast]);
    useEffect(() => {
      if (!active) {
        setPushPaperId(null); setShowLogs(false); setJump(null);
        if (jumpFrame.current !== null) cancelAnimationFrame(jumpFrame.current);
        jumpFrame.current = null;
      }
    }, [active]);
    useEffect(() => () => {
      clearTimeout(jumpTimer.current);
      if (jumpFrame.current !== null) cancelAnimationFrame(jumpFrame.current);
    }, []);
    const onExpand = useCallback(id => setExpanded(previous => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    }), []);
    const onToggle = useCallback(node => setCollapsed(previous => ({ ...previous, [node.id]: !previous[node.id] })), []);
    const onJump = useCallback(id => {
      const element = cards.current.get(id);
      if (!element) return;
      element.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setJump(null);
      jumpFrame.current = requestAnimationFrame(() => { setJump(id); jumpFrame.current = null; });
      clearTimeout(jumpTimer.current);
      jumpTimer.current = setTimeout(() => setJump(null), 1550);
    }, []);
    const pushPaper = papers.find(paper => paper.id === pushPaperId);
    const dismiss = async paper => {
      const result = await act('dismissPaper', { paperId: paper.id }, { busy: 'dismiss:' + paper.id });
      if (result) setToast({ message: '已移入回收站', undoId: paper.id });
    };
    const undoDismiss = async id => {
      const result = await act('restorePaper', { paperId: id }, { busy: 'restore:' + id });
      if (result) setToast({ message: '已恢复文献', undoId: null });
      else setToast(null);
    };
    const sync = async () => {
      const result = await act('syncPersonal', {}, { busy: 'personal-sync' });
      if (result) setBanner(result.actionResult?.message || result.message || ('同步完成：当前成员 ' + (current?.displayName || snapshot.activeMemberId) + '，过滤日志已保留。'));
    };
    const pollMinutes = Number(personal.settings?.pollMinutes || 15);
    const lastAutoSync = personal.settings?.lastAutoSyncAt || null;
    const autoSyncError = personal.settings?.lastAutoSyncError || '';
    const autoSyncState = snapshot.mode !== 'cloud'
      ? { label: '沙盒模式：不启用自动 Gmail 同步', tone: 'sandbox' }
      : !personal.autoSyncEnabled
        ? { label: '自动同步未启动：请重新打开工作台或检查云端配置', tone: 'warn' }
        : personal.syncing
          ? { label: '自动同步中…', tone: 'running' }
          : autoSyncError
            ? { label: '自动同步失败：' + String(autoSyncError).slice(0, 300), tone: 'error' }
            : lastAutoSync
              ? { label: '自动同步正常 · 上次自动同步：' + formatTime(lastAutoSync), tone: 'ok' }
              : { label: '自动同步已启用 · 等待首次自动同步', tone: 'pending' };
    const autoSyncColor = { ok: '#047857', error: '#B91C1C', warn: '#B45309', running: '#1D4ED8', pending: '#475569', sandbox: '#64748B' }[autoSyncState.tone];
    return h(React.Fragment, null,
      banner ? h('div', { className: 'lsc-status-banner', role: 'status' }, h('span', null, '✓ ' + banner), h(Button, { quiet: true, onClick: () => setBanner('') }, '×')) : null,
      h('div', { className: 'lsc-auto-sync', role: 'status', 'data-testid': 'personal-auto-sync', style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', padding: '8px 12px', marginBottom: 10, border: '1px solid #E2E8F0', borderRadius: 10, background: '#F8FAFC' } },
        h('span', { style: { color: autoSyncColor, fontWeight: 650, fontSize: 12 } }, '● ' + autoSyncState.label),
        snapshot.mode === 'cloud' ? h('span', { className: 'lsc-muted' }, '每 ' + pollMinutes + ' 分钟' + (personal.autoSyncNextAt ? ' · 下次：' + formatTime(personal.autoSyncNextAt) : '')) : null,
        lastAutoSync ? h('span', { className: 'lsc-muted' }, '上次自动同步：' + formatTime(lastAutoSync)) : null),
      h('div', { className: 'lsc-toolbar' },
        h('div', { className: 'lsc-row' },
          h('span', { className: 'lsc-mail-badge' }, '✉ ' + (personal.settings?.mailAccount || personal.mailAccounts?.find(account => account.isDefault)?.name || personal.mailAccounts?.[0]?.name || (snapshot.mode === 'cloud' ? '选择 DSH 已授权邮箱账号' : (current?.displayName || snapshot.activeMemberId) + ' · 沙盒身份'))),
          h('span', { className: 'lsc-muted' }, (current?.displayName || snapshot.activeMemberId) + ' · 上次同步：' + formatTime(personal.lastSyncAt))),
        h('div', { className: 'lsc-row' },
          h(Button, { variant: 'primary', disabled: busy === 'personal-sync' || (snapshot.mode === 'cloud' && !personal.gmailConnected), title: snapshot.mode === 'cloud' && !personal.gmailConnected ? '请先在配置与白名单中选择已授权邮箱账号' : '', onClick: sync }, busy === 'personal-sync' ? '同步中…' : snapshot.mode === 'cloud' ? '立即同步 Scholar 邮件' : '运行沙盒增量同步'),
          snapshot.mode === 'cloud' && !personal.gmailConnected ? h(Button, { variant: 'primary', onClick: onOpenSettings }, '选择邮箱账号') : null,
          h(Button, { onClick: () => setShowLogs(true) }, '过滤日志'),
          h(Button, { onClick: () => setCollapsed(collectCollapse(papers, false)) }, '全部展开'),
          h(Button, { onClick: () => setCollapsed(collectCollapse(papers, true)) }, '全部折叠'))),
      h(PersonalTabs, { view, onChange: setView, trashCount: personal.trashCount || 0 }),
      h('div', { style: { display: view === 'library' ? undefined : 'none' } },
        h('section', { className: 'lsc-mindmap', 'aria-label': '个人引用思维导图' },
          h('header', { className: 'lsc-mindmap-head' },
            h('div', { className: 'lsc-legend' },
              h('span', null, h('i', { className: 'lsc-swatch', style: { borderColor: '#10B981', background: '#F0FDF4' } }), '新发表'),
              h('span', null, h('i', { className: 'lsc-swatch', style: { borderColor: '#334155', background: '#FAFAFA' } }), '被引用原文献'),
              h('span', null, h('i', { className: 'lsc-swatch', style: { borderColor: '#3B82F6' } }), '新引用')),
            h('span', null, '点击文献节点定位 · 左右滑动查看三层导图')),
          h('div', { className: 'lsc-map-viewport' }, papers.length ? h(MindMap, { papers, collapsed, onToggle, onJump }) : h('div', { className: 'lsc-empty', style: { margin: 20 } }, snapshot.mode === 'cloud' ? '暂无同步文献，请点击立即同步' : '暂无个人文献。可切换沙盒成员查看脱敏样例。'))),
        h('div', { className: 'lsc-divider' }, h('span', null, '详细文献汇总（点击文献标题或「展开详情」在卡片内直接展开）')),
        !papers.length ? h('div', { className: 'lsc-empty', style: { margin: 20 } }, snapshot.mode === 'cloud' ? '暂无同步文献，请点击立即同步' : '暂无个人文献。') : null,
        h('div', { className: 'lsc-groups' }, sourceGroups(papers).map(group => h('section', { className: 'lsc-group', key: group.name },
          h('h3', { className: 'lsc-group-title' }, group.name + '（' + group.papers.length + ' 篇）'),
          group.papers.map(paper => h(PersonalPaperCard, {
            key: paper.id, paper, expanded: expanded.has(paper.id), onExpand: () => onExpand(paper.id), jump: jump === paper.id,
            cardRef: element => { if (element) cards.current.set(paper.id, element); else cards.current.delete(paper.id); },
            act, notify, busy, onDismiss: dismiss, onPush: () => setPushPaperId(paper.id), onOpenTeam: () => onSwitchSpace('team'),
          })))))),
      view === 'clusters' ? h(ClusterView, { snapshot, act, busy, onJump: id => { setView('library'); requestAnimationFrame(() => onJump(id)); } }) : null,
      view === 'trash' ? h(TrashView, { papers: personal.trashPapers || [], act, notify, busy }) : null,
      toast ? h('div', { className: 'lsc-status-banner', role: 'status' }, h('span', null, toast.message), toast.undoId ? h(Button, { quiet: true, onClick: () => undoDismiss(toast.undoId) }, '撤销') : null, h(Button, { quiet: true, onClick: () => setToast(null), 'aria-label': '关闭提示' }, '×')) : null,
      pushPaper ? h(PushDialog, { paper: pushPaper, clusters: snapshot.team.clusters || [], act, notify, onClose: () => setPushPaperId(null) }) : null,
      showLogs ? h(FilterLogsDialog, { logs: personal.filterLogs || [], owner: current?.displayName || snapshot.activeMemberId, onClose: () => setShowLogs(false) }) : null);
  };
}
