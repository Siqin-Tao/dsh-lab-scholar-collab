import { formatTime } from './ui.js';

export function createPersonalFeatures(React, ui) {
  const { h, Button } = ui;
  const { useEffect, useState } = React;

  function NoteEditor({ paper, act, busy, editing, onEditingChange }) {
    const [draft, setDraft] = useState(paper.note || '');
    useEffect(() => { setDraft(paper.note || ''); }, [paper.id, paper.note]);
    const save = async () => {
      if (await act('savePaperNote', { paperId: paper.id, note: draft }, { busy: 'note:' + paper.id })) onEditingChange(false);
    };
    if (!editing) return paper.note ? h('blockquote', { className: 'lsc-relation' }, h('strong', null, '备注：'), paper.note) : null;
    return h('div', { className: 'lsc-form' },
      h('textarea', { className: 'lsc-input', rows: 3, value: draft, maxLength: 10000, autoFocus: true, 'aria-label': '编辑文献备注', placeholder: '写下需要你记住的内容…', onChange: event => setDraft(event.target.value), onKeyDown: event => {
        if (event.key === 'Escape') { event.preventDefault(); setDraft(paper.note || ''); onEditingChange(false); }
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void save(); }
      } }),
      h('div', { className: 'lsc-row' },
        h(Button, { variant: 'primary', disabled: busy === 'note:' + paper.id, onClick: save }, busy === 'note:' + paper.id ? '保存中…' : '保存备注'),
        h(Button, { onClick: () => { setDraft(paper.note || ''); onEditingChange(false); } }, '取消'),
        h('small', { className: 'lsc-muted' }, '仅保存在本机 · Ctrl/Cmd + Enter 保存 · Esc 取消')));
  }

  function PersonalTabs({ view, onChange, trashCount }) {
    return h('div', { className: 'lsc-row', role: 'tablist', 'aria-label': '个人文献视图', style: { marginBottom: 12 } },
      h(Button, { role: 'tab', 'aria-selected': view === 'library', className: view === 'library' ? 'lsc-filter-active' : '', onClick: () => onChange('library') }, '文献库'),
      h(Button, { role: 'tab', 'aria-selected': view === 'clusters', className: view === 'clusters' ? 'lsc-filter-active' : '', onClick: () => onChange('clusters') }, '主题聚类'),
      h(Button, { role: 'tab', 'aria-selected': view === 'trash', className: view === 'trash' ? 'lsc-filter-active' : '', onClick: () => onChange('trash') }, '回收站' + (trashCount ? ' ' + trashCount : '')));
  }

  function ClusterView({ snapshot, act, busy, onJump }) {
    const personal = snapshot.personal;
    const papers = personal.papers || [], clusters = personal.personalClusters || [];
    const byId = new Map(papers.map(paper => [paper.id, paper]));
    const refresh = () => act('refreshPersonalClusters', {}, { busy: 'personal-clusters' });
    return h('section', { className: 'lsc-mindmap', 'aria-label': '个人主题聚类' },
      h('header', { className: 'lsc-mindmap-head' },
        h('div', null, h('h3', { style: { margin: 0 } }, '个人研究主题聚类'), h('p', { className: 'lsc-muted' }, '从当前未删除文献的分析与关键词生成 · 独立于团队星图 · 点击条目定位到文献库')),
        h(Button, { variant: 'primary', disabled: !papers.length || busy === 'personal-clusters', onClick: refresh }, busy === 'personal-clusters' ? (snapshot.mode === 'cloud' ? 'Agent 聚类中…' : '生成沙盒聚类中…') : papers.length ? '刷新主题聚类' : '暂无可聚类文献')),
      clusters.some(cluster => cluster.stale) ? h('div', { className: 'lsc-status-banner', role: 'status' }, '文献列表或删除状态已变化。当前仅展示仍存在的文献，建议刷新聚类。') : null,
      papers.length && !clusters.length ? h('div', { className: 'lsc-empty' }, '尚未生成个人主题聚类。可先逐篇“重新分析”，再点击“刷新主题聚类”从题录、摘要及研究关键词进行归类。') : null,
      h('div', { className: 'lsc-cluster-grid' }, clusters.map(cluster => h('section', { className: 'lsc-cluster', key: cluster.key, style: { borderTop: '3px solid ' + cluster.accentColor } },
        h('div', { className: 'lsc-cluster-head' },
          h('div', null, h('h3', { className: 'lsc-cluster-title' }, cluster.title), h('p', { className: 'lsc-cluster-subtitle' }, cluster.subtitle)),
          h('span', { className: 'lsc-cluster-count' }, cluster.paperIds.length + ' 篇'),
          h('small', { className: 'lsc-muted' }, cluster.analysisMethod === 'DSH Agent' ? 'DSH Agent' : '沙盒固定规则')),
        h('div', { className: 'lsc-cluster-list' }, cluster.paperIds.map(id => {
          const paper = byId.get(id);
          return paper ? h('button', { type: 'button', className: 'lsc-star-tile', key: id, onClick: () => onJump(id) },
            h('span', { className: 'lsc-star-title' }, paper.title),
            h('span', { className: 'lsc-muted' }, (paper.journal || '期刊待核对') + ' · ' + (paper.analysis?.score ?? 0) + '分')) : null;
        }))))),
      clusters.length ? h('p', { className: 'lsc-muted' }, '生成于 ' + formatTime(clusters[0].generatedAt) + ' · 聚类用于定位与回顾，不代表论文结论或独立实验验证。') : null);
  }

  function TrashView({ papers, act, notify, busy }) {
    const [query, setQuery] = useState('');
    const term = query.trim().toLocaleLowerCase();
    const filtered = papers.filter(paper => !term || [paper.title, ...(paper.authors || []), paper.journal, paper.note].filter(Boolean).join(' ').toLocaleLowerCase().includes(term));
    const restore = async paper => { if (await act('restorePaper', { paperId: paper.id }, { busy: 'restore:' + paper.id })) notify('已恢复文献到个人库'); };
    const remove = paper => {
      if (!window.confirm(`确定彻底删除《${paper.title}》吗？此操作不可恢复，后续同步不会重新拉回。`)) return;
      void act('deleteForever', { paperId: paper.id, confirmed: true }, { busy: 'delete:' + paper.id });
    };
    const clear = () => {
      if (!papers.length || !window.confirm(`确定清空回收站吗？${papers.length} 篇文献将被永久删除，后续同步不会重新拉回。`)) return;
      void act('emptyTrash', { confirmed: true }, { busy: 'empty-trash' });
    };
    return h('section', { 'aria-label': '个人文献回收站' },
      h('div', { className: 'lsc-toolbar' },
        h('div', null, h('h2', null, '回收站'), h('p', { className: 'lsc-muted' }, '不感兴趣的文档只在这里暂存，不会显示于主列表、思维导图或主题聚类。同步不会自动恢复。')),
        h(Button, { quiet: true, disabled: !papers.length || busy === 'empty-trash', onClick: clear }, busy === 'empty-trash' ? '清空中…' : '清空回收站'),
        h('input', { className: 'lsc-input lsc-search', value: query, onChange: event => setQuery(event.target.value), placeholder: '搜索标题、作者、期刊、备注', 'aria-label': '搜索回收站' })),
      !papers.length ? h('div', { className: 'lsc-empty' }, h('strong', null, '回收站为空'), h('p', null, '点击文献卡片的“不感兴趣”，文献会暂存到这里。')) :
        !filtered.length ? h('div', { className: 'lsc-empty' }, '没有符合搜索条件的回收站文献。') :
          h('div', { className: 'lsc-groups' }, filtered.map(paper => h('article', { className: 'lsc-card', key: paper.id, 'data-paper-id': paper.id },
            h('h3', null, paper.title),
            h('p', { className: 'lsc-muted' }, (paper.authors || []).join('、') || '作者待核对'),
            h('p', { className: 'lsc-muted' }, (paper.journal || '期刊待核对') + ' · 发表：' + (paper.publishedAt || '日期待核对') + ' · 移入：' + formatTime(paper.dismissedAt)),
            h('p', { className: 'lsc-summary' }, paper.analysis?.oneSentence || paper.abstract || '暂无摘要'),
            paper.note ? h('blockquote', { className: 'lsc-relation' }, h('strong', null, '备注：'), paper.note) : null,
            h('div', { className: 'lsc-actionbar' },
              h(Button, { disabled: busy === 'restore:' + paper.id, onClick: () => restore(paper) }, '恢复'),
              h(Button, { quiet: true, disabled: busy === 'delete:' + paper.id, onClick: () => remove(paper) }, '彻底删除'))))));
  }

  return { NoteEditor, PersonalTabs, ClusterView, TrashView };
}
