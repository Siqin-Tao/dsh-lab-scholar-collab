import { safePaperUrl, formatTime, downloadText, memberOf } from './ui.js';

export function createTeam(React, ui) {
  const { h, Button, Avatar, TypePill, PaperTitle, Modal } = ui;
  const { useEffect, useMemo, useRef, useState } = React;

  function displayMember(member) {
    return member?.id?.startsWith('member') ? member.id.replace('member', '成员') + ' (' + member.displayName + ')' : (member?.displayName || '未知成员');
  }

  function AiSummaryDialog({ paper, snapshot, onClose, notify }) {
    const url = safePaperUrl(paper.originalUrl);
    const [copyFailed, setCopyFailed] = useState(false);
    const copy = async () => {
      try {
        if (!url || !navigator.clipboard) throw new Error('Clipboard is unavailable');
        await navigator.clipboard.writeText(url);
        setCopyFailed(false);
        notify('原文链接已复制到剪贴板');
      } catch { setCopyFailed(true); }
    };
    const blocks = [['研究背景', paper.coreBackground], ['关键方法', paper.coreMethod], ['主要发现', paper.coreFindings]];
    return h(Modal, { title: paper.title, titleId: 'lsc-team-ai-title',
      sub: (paper.authors || '作者未核对') + ' · ' + (paper.journal || '期刊未核对') + ' · ' + (paper.publishedAt || '日期待核对'), onClose,
      footer: h(React.Fragment, null,
        h('span', { className: 'lsc-muted', style: { marginRight: 'auto', fontFamily: 'ui-monospace,monospace' } }, paper.doi ? 'DOI: ' + paper.doi : ''),
        h(Button, { disabled: !url, onClick: copy }, '复制原文链接'),
        url ? h('a', { className: 'lsc-button lsc-button-indigo', href: url, target: '_blank', rel: 'noopener noreferrer', 'data-testid': 'team-ai-original-link' }, '打开原文链接 ↗') : null,
        h(Button, { onClick: onClose }, '关闭')) },
      h('div', { className: 'lsc-tags' },
        h(TypePill, { type: paper.paperType }), h('span', { className: 'lsc-pill lsc-pill-theme' }, snapshot.team.clusters.find(cluster => cluster.clusterKey === paper.clusterKey)?.title || '待聚类'),
        h('span', { className: 'lsc-pill' }, '来源：' + displayMember(memberOf(snapshot, paper.sharedByMemberId))), h('span', { className: 'lsc-pill', style: { background: '#0F172A', color: '#FFF' } }, paper.score + ' / 100')),
      h('section', null, h('h4', { className: 'lsc-modal-section-title' }, 'AI 摘要总结'), h('div', { className: 'lsc-ai-summary' }, paper.aiSummary || '当前共享记录没有 AI 摘要。')),
      h('section', null, h('h4', { className: 'lsc-modal-section-title' }, '核心研究内容'), blocks.map(([key, value]) => h('div', { className: 'lsc-ai-block', key }, h('strong', null, key + '：'), value || '当前证据范围内未提供。'))),
      h('section', null, h('h4', { className: 'lsc-modal-section-title' }, '关键词'), (paper.keywords || []).length ? h('div', { className: 'lsc-tags' }, paper.keywords.map((keyword, index) => h('span', { key: index, className: 'lsc-pill' }, keyword))) : h('p', { className: 'lsc-muted' }, '暂无关键词')),
      copyFailed ? h('label', { className: 'lsc-form' }, h('span', null, '浏览器未授予剪贴板权限，请选中此链接手动复制'), h('input', { className: 'lsc-input', readOnly: true, value: url, onFocus: event => event.target.select() })) : null);
  }

  function Annotation({ annotation, snapshot }) {
    const member = memberOf(snapshot, annotation.memberId);
    return h('div', { className: 'lsc-comment' },
      h(Avatar, { member, small: true }),
      h('div', { style: { flex: 1, minWidth: 0 } },
        h('div', { className: 'lsc-comment-head' }, h('strong', null, displayMember(member)), h('time', { className: 'lsc-comment-meta', dateTime: annotation.createdAt }, formatTime(annotation.createdAt))),
        h('p', { className: 'lsc-comment-body' }, annotation.content)));
  }

  function TeamPaperCard({ paper, snapshot, act, notify, jump, cardRef, onOpenAi, busy }) {
    const source = memberOf(snapshot, paper.sharedByMemberId);
    const claimed = paper.claimedByMemberId ? memberOf(snapshot, paper.claimedByMemberId) : null;
    const mine = paper.claimedByMemberId === snapshot.activeMemberId;
    const cluster = snapshot.team.clusters.find(item => item.clusterKey === paper.clusterKey);
    const annotations = paper.annotations || snapshot.team.annotations.filter(item => item.paperId === paper.id);
    const [content, setContent] = useState('');
    const showClaimResult = async () => {
      const result = await act('claimFlash', { paperId: paper.id, claim: !mine }, { busy: 'claim:' + paper.id });
      const actual = result?.actionResult;
      if (actual?.message) notify(actual.message);
      else if (result) notify(mine ? '已取消该篇文献的快闪认领' : '已认领本周文献快闪');
    };
    const annotate = async () => {
      const value = content.trim();
      if (!value) { notify('请先输入批注内容'); return; }
      const result = await act('addAnnotation', { paperId: paper.id, content: value }, { busy: 'annotation:' + paper.id });
      if (result) { setContent(''); notify('批注已保存到团队协作时间线'); }
    };
    return h('article', { className: 'lsc-card' + (jump ? ' lsc-jump-team' : ''), ref: cardRef, id: 'tcard-' + paper.id, 'data-testid': 'team-paper-card', 'data-paper-id': paper.id },
      h('div', { className: 'lsc-card-head' },
        h('div', { className: 'lsc-tags' },
          h('span', { className: 'lsc-pill' }, '来源：' + displayMember(source)),
          h('span', { className: 'lsc-pill lsc-pill-theme' }, cluster?.title || '待聚类'),
          h(TypePill, { type: paper.paperType }),
          claimed ? h('span', { className: 'lsc-pill lsc-pill-claimed' }, '✓ ' + claimed.displayName + ' 已认领') : null),
        h('div', { className: 'lsc-score' }, paper.score + ' / 100')),
      h('div', null,
        h(PaperTitle, { team: true, onClick: () => onOpenAi(paper.id) }, paper.title),
        h('button', { className: 'lsc-ai-hint', type: 'button', onClick: () => onOpenAi(paper.id) }, '查看 AI 摘要 ↗'),
        h('div', { className: 'lsc-muted', style: { marginTop: 5 } }, (paper.authors || '作者未核对') + ' · ' + (paper.journal || '期刊未核对') + ' · ' + (paper.publishedAt || '日期待核对'))),
      h('p', { className: 'lsc-share-note' }, h('strong', null, source.displayName + ' 的分享说明：'), paper.shareNote || '共享给课题组共同参考。'),
      h('p', { className: 'lsc-summary' }, paper.aiSummary || '暂无 AI 摘要。'),
      h('div', { className: 'lsc-tags' }, (paper.keywords || []).map((keyword, index) => h('span', { key: index }, '#' + keyword))),
      h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
        annotations.length ? annotations.map(annotation => h(Annotation, { key: annotation.id, annotation, snapshot })) : h('p', { className: 'lsc-muted' }, '尚无核对批注；请以具体论文证据或实验视角开始协作。')),
      h('div', { className: 'lsc-actionbar' },
        h('div', { className: 'lsc-comment-form' },
          h('input', { className: 'lsc-comment-input', value: content, maxLength: 2000, placeholder: '以 ' + displayMember(memberOf(snapshot, snapshot.activeMemberId)) + ' 身份添加核对批注…', 'aria-label': '给《' + paper.title + '》添加核对批注', onChange: event => setContent(event.target.value), onKeyDown: event => { if (event.key === 'Enter' && !event.isComposing && !event.nativeEvent?.isComposing) { event.preventDefault(); void annotate(); } } }),
          h(Button, { disabled: busy === 'annotation:' + paper.id, onClick: annotate }, busy === 'annotation:' + paper.id ? '保存中…' : '添加批注')),
        claimed && !mine ? h('span', { className: 'lsc-pill lsc-pill-claimed', style: { padding: '7px 12px' } }, '✓ ' + displayMember(claimed) + ' 已认领') :
          h(Button, { variant: claimed ? '' : 'indigo', style: claimed ? { background: '#ECFDF5', color: '#059669', borderColor: '#86EFAC' } : undefined, disabled: busy === 'claim:' + paper.id, title: mine ? '点击取消认领' : '', onClick: showClaimResult, 'data-testid': 'team-claim-button' }, mine ? '✓ 我已认领（点击取消）' : '认领快闪')));
  }

  function StarTile({ paper, snapshot, onJump }) {
    const source = memberOf(snapshot, paper.sharedByMemberId);
    return h('button', { type: 'button', className: 'lsc-star-tile', onClick: () => onJump(paper.id), title: '平滑定位到下方共享文献卡片', 'data-testid': 'team-star-tile', 'data-paper-target': paper.id },
      h(Avatar, { member: source, small: true }),
      h('span', { style: { flex: 1, minWidth: 0 } },
        h('span', { className: 'lsc-star-title' }, paper.title),
        h('span', { className: 'lsc-tags', style: { marginTop: 6, gap: 7 } },
          h(TypePill, { type: paper.paperType }),
          h('span', null, paper.journal + ' · ' + paper.score + '分'),
          paper.claimedByMemberId ? h('span', { className: 'lsc-pill lsc-pill-claimed' }, '✓ 已认领') : null)));
  }

  function ClusterZone({ cluster, clusters, papers, snapshot, onJump }) {
    const own = papers.filter(paper => paper.clusterKey === cluster.clusterKey || (cluster.clusterKey === 'unassigned' && !clusters.some(other => other.clusterKey === paper.clusterKey)));
    const accentIndex = { '#818CF8': 0, '#5EEAD4': 1, '#C4B5FD': 2, '#7DD3FC': 3 }[cluster.accentColor];
    let hash = 0;
    for (const letter of cluster.clusterKey) hash = (hash * 31 + letter.charCodeAt(0)) >>> 0;
    const tone = accentIndex ?? hash % 4;
    return h('section', { className: 'lsc-cluster lsc-cluster-' + tone, 'data-cluster-key': cluster.clusterKey },
      h('div', { className: 'lsc-cluster-head' },
        h('div', null, h('h3', { className: 'lsc-cluster-title' }, cluster.title), h('p', { className: 'lsc-cluster-subtitle' }, cluster.subtitle)),
        h('span', { className: 'lsc-cluster-count' }, own.length + ' 篇')),
      h('div', { className: 'lsc-cluster-list' }, own.length ? own.map(paper => h(StarTile, { key: paper.id, paper, snapshot, onJump })) : h('p', { className: 'lsc-muted' }, '该主题暂无共享文献')));
  }

  return function TeamSpace({ snapshot, active, act, notify, busy }) {
    const team = snapshot.team;
    const members = team.members || [];
    const papers = team.sharedPapers || [];
    const clusters = team.clusters || [];
    const [claimFilter, setClaimFilter] = useState('all');
    const [memberFilter, setMemberFilter] = useState('all');
    const [themeFilter, setThemeFilter] = useState('all');
    const [query, setQuery] = useState('');
    const [jump, setJump] = useState(null);
    const [aiPaperId, setAiPaperId] = useState(null);
    const jumpTimer = useRef(null);
    const jumpFrame = useRef(null);
    const cards = useRef(new Map());
    useEffect(() => {
      setAiPaperId(null); setJump(null);
      if (jumpFrame.current !== null) cancelAnimationFrame(jumpFrame.current);
      jumpFrame.current = null;
    }, [active, snapshot.activeMemberId, snapshot.mode, snapshot.team.labSpaceId]);
    useEffect(() => () => {
      clearTimeout(jumpTimer.current);
      if (jumpFrame.current !== null) cancelAnimationFrame(jumpFrame.current);
    }, []);
    const clusterSignature = clusters.map(cluster => cluster.clusterKey).join('|');
    useEffect(() => {
      setThemeFilter(current => current === 'all' || clusters.some(cluster => cluster.clusterKey === current) ? current : 'all');
    }, [clusterSignature]);
    const visible = useMemo(() => {
      const search = query.trim().toLowerCase();
      return papers.filter(paper => {
        if (claimFilter === 'claimed' && !paper.claimedByMemberId) return false;
        if (claimFilter === 'unclaimed' && paper.claimedByMemberId) return false;
        if (memberFilter !== 'all' && paper.sharedByMemberId !== memberFilter) return false;
        if (themeFilter !== 'all' && paper.clusterKey !== themeFilter) return false;
        if (search && ![paper.title, paper.authors, paper.journal, paper.aiSummary, ...(paper.keywords || [])].join(' ').toLowerCase().includes(search)) return false;
        return true;
      });
    }, [papers, claimFilter, memberFilter, themeFilter, query]);
    const jumpToCard = id => {
      setClaimFilter('all'); setMemberFilter('all'); setThemeFilter('all'); setQuery('');
      setJump(null);
      jumpFrame.current = requestAnimationFrame(() => {
        jumpFrame.current = requestAnimationFrame(() => {
          cards.current.get(id)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          setJump(id); jumpFrame.current = null;
        });
      });
      clearTimeout(jumpTimer.current);
      jumpTimer.current = setTimeout(() => setJump(null), 1550);
    };
    const unclustered = papers.some(paper => !clusters.some(cluster => cluster.clusterKey === paper.clusterKey));
    const displayClusters = unclustered ? [...clusters, { clusterKey: 'unassigned', title: '待 Agent 聚类', subtitle: '新推送或暂未归属的内容；刷新团队聚类后动态归入主题簇。', accentColor: '#64748B' }] : clusters;
    const aiPaper = papers.find(paper => paper.id === aiPaperId);
    const claimedCount = papers.filter(paper => paper.claimedByMemberId).length;
    const exportArtifact = async () => {
      const artifact = await act('exportTeamArtifact');
      if (artifact) { downloadText(JSON.stringify(artifact, null, 2) + '\n', 'lab_literature_collaboration_artifact.json', 'application/json;charset=utf-8'); notify('已导出脱敏协作包 (.json)'); }
    };
    const refreshClusters = async () => {
      const result = await act('refreshTeamClusters', {}, { busy: 'team-clusters' });
      if (result) notify(result.actionResult?.message || '团队主题聚类已更新并写回共享存储');
    };
    const refreshData = async () => {
      const result = await act('refreshTeamData', {}, { busy: 'team-refresh' });
      if (!result) return;
      if (result.team.connection === 'error' || result.team.connection === 'unconfigured') notify(result.team.syncMessage || '云端刷新失败，已保留最近一次成功视图');
      else notify(snapshot.mode === 'cloud' ? '已从 Supabase 刷新团队空间最新状态' : '沙盒数据已刷新，未发起云端请求');
    };
    return h(React.Fragment, null,
      h('section', { className: 'lsc-team-banner' },
        h('div', null,
          h('span', { className: 'lsc-pill lsc-pill-theme' }, '团队共享空间'),
          h('h2', null, '课题组文献共享汇总与快闪认领池'),
          h('p', null, '按研究主题星图快速定位；在下方共享列表点击文献标题查看 AI 摘要，并认领本周组会快闪。')),
        h('div', { className: 'lsc-metrics' },
          h('div', { className: 'lsc-metric' }, h('strong', null, papers.length), h('span', null, '共享文献总数')),
          h('div', { className: 'lsc-metric' }, h('strong', null, members.length + ' 人'), h('span', null, '活跃课题成员')),
          h('div', { className: 'lsc-metric' }, h('strong', null, claimedCount + ' / ' + papers.length), h('span', null, '已认领快闪')))),
      h('section', { className: 'lsc-starmap', 'aria-label': '团队研究主题聚类星图' },
        h('header', { className: 'lsc-starmap-head' },
          h('div', null, h('div', { className: 'lsc-starmap-title' }, '研究主题聚类星图'), h('div', { className: 'lsc-muted' }, 'Agent 按团队共享元数据动态聚类 · 点击条目只定位到下方卡片')),
          h('div', { className: 'lsc-row' },
            h('span', { className: 'lsc-pill lsc-pill-theme' }, clusters.length + ' 个研究主题'),
            h(Button, { disabled: busy === 'team-refresh', onClick: refreshData }, busy === 'team-refresh' ? '刷新中…' : snapshot.mode === 'cloud' ? '刷新云端数据' : '刷新沙盒数据'),
            h(Button, { variant: 'indigo', disabled: busy === 'team-clusters', onClick: refreshClusters }, busy === 'team-clusters' ? 'Agent 聚类中…' : snapshot.mode === 'cloud' ? 'Agent 重新聚类星图' : '刷新团队聚类（沙盒）'))),
        h('div', { className: 'lsc-cluster-grid', 'data-testid': 'team-starmap' }, displayClusters.map((cluster, index) => h(ClusterZone, { key: cluster.id || cluster.clusterKey, cluster, clusters, papers, snapshot, onJump: jumpToCard })))),
      h('div', { className: 'lsc-divider' }, h('span', null, '团队共享文献与协作池（点击文献标题打开 AI 摘要）')),
      h('div', { className: 'lsc-toolbar' }, 
        h('div', { className: 'lsc-row' },
          h('button', { type: 'button', className: 'lsc-filter-pill' + (claimFilter === 'all' ? ' lsc-filter-active' : ''), 'aria-pressed': claimFilter === 'all', onClick: () => setClaimFilter('all') }, '全部 (' + papers.length + ')'),
          h('button', { type: 'button', className: 'lsc-filter-pill' + (claimFilter === 'claimed' ? ' lsc-filter-active' : ''), 'aria-pressed': claimFilter === 'claimed', onClick: () => setClaimFilter('claimed') }, '仅已认领快闪 (' + claimedCount + ')'),
          h('button', { type: 'button', className: 'lsc-filter-pill' + (claimFilter === 'unclaimed' ? ' lsc-filter-active' : ''), 'aria-pressed': claimFilter === 'unclaimed', onClick: () => setClaimFilter('unclaimed') }, '仅未认领 (' + (papers.length - claimedCount) + ')')),
        h('div', { className: 'lsc-row' },
          h('select', { className: 'lsc-select', value: memberFilter, onChange: event => setMemberFilter(event.target.value), 'aria-label': '按成员筛选' }, h('option', { value: 'all' }, '全部成员'), members.map(member => h('option', { key: member.id, value: member.id }, displayMember(member)))),
          h('select', { className: 'lsc-select', value: themeFilter, onChange: event => setThemeFilter(event.target.value), 'aria-label': '按研究主题筛选' }, h('option', { value: 'all' }, '全部研究主题'), displayClusters.map(cluster => h('option', { key: cluster.id || cluster.clusterKey, value: cluster.clusterKey }, cluster.title))),
          h('input', { className: 'lsc-input lsc-search', value: query, onChange: event => setQuery(event.target.value), 'aria-label': '搜索团队文献', placeholder: '搜索标题、作者或关键词…' }),
          h(Button, { variant: 'indigo', onClick: exportArtifact }, '导出脱敏协作包 (.json)'))),
      h('div', { style: { display: 'flex', flexDirection: 'column', gap: 16 } }, visible.length ? visible.map(paper => h(TeamPaperCard, { key: snapshot.mode + ':' + team.labSpaceId + ':' + snapshot.activeMemberId + ':' + paper.id, paper, snapshot, act, notify, busy, jump: jump === paper.id, cardRef: element => { if (element) cards.current.set(paper.id, element); else cards.current.delete(paper.id); }, onOpenAi: setAiPaperId })) : h('div', { className: 'lsc-empty' }, !papers.length && snapshot.mode === 'cloud' ? '当前云端空间暂无共享文献，可在个人空间推送第一篇文献' : papers.length ? '当前筛选条件下暂无共享文献' : '沙盒空间暂无共享文献；可在个人空间推送脱敏样例')),
      aiPaper ? h(AiSummaryDialog, { paper: aiPaper, snapshot, notify, onClose: () => setAiPaperId(null) }) : null);
  };
}
