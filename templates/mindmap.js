const COL_X = [28, 304, 646];
const COL_W = [224, 286, 312];

export function originalTitleOf(paper) {
  return paper.citedOriginal?.title || paper.citedPaperTitle || paper.title + ' 引用的原文';
}

export function originalNodeId(author, paper) {
  return 'original:' + author + ':' + originalTitleOf(paper);
}

export function sourceGroups(papers) {
  const groups = new Map();
  for (const paper of papers || []) {
    const name = paper.matchedAuthor || paper.correspondingAuthor || '未归类作者';
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(paper);
  }
  return [...groups].map(([name, items]) => ({ name, papers: items }));
}

export function buildPersonalGraph(papers, collapsed = {}) {
  const nodes = [], edges = [];
  let cursor = 24;
  for (const group of sourceGroups(papers)) {
    const rootId = 'root:' + group.name;
    const authored = group.papers.filter(paper => paper.relation === 'authored');
    const citing = group.papers.filter(paper => paper.relation === 'citing');
    const originals = [];
    for (const paper of citing) {
      const original = paper.citedOriginal || { title: paper.citedPaperTitle || paper.title + ' 引用的原文', journal: '未核对', publishedAt: '', correspondingAuthor: '未标注' };
      let current = originals.find(item => item.title === original.title);
      if (!current) { current = { ...original, leaves: [] }; originals.push(current); }
      current.leaves.push(paper);
    }
    const rootCollapsed = collapsed[rootId] === true;
    const groupStart = cursor;
    const branches = [];
    if (!rootCollapsed) {
      for (const paper of authored) {
        const id = 'published:' + paper.id;
        const mid = { id, kind: 'published', paperId: paper.id, title: paper.title, journal: paper.journal, year: paper.publishedAt?.slice(0,4), paperType: paper.paperType, corresponding: paper.correspondingAuthor, level: 1, h: 140, children: [] };
        branches.push(mid);
      }
      for (const original of originals) {
        const id = originalNodeId(group.name, original.leaves[0]);
        const mid = { id, kind: 'original', title: original.title, journal: original.journal, year: String(original.publishedAt || '').slice(0,4), corresponding: original.correspondingAuthor, level: 1, h: 122, children: original.leaves.map(paper => ({ id: 'citing:' + paper.id, kind: 'citing', paperId: paper.id, title: paper.title, journal: paper.journal, year: paper.publishedAt?.slice(0,4), paperType: paper.paperType, corresponding: paper.correspondingAuthor, level: 2, h: 138 })) };
        mid.collapsed = collapsed[id] === true;
        mid.count = mid.children.length;
        branches.push(mid);
      }
    }
    const branchHeights = [];
    for (const branch of branches) {
      const leaves = branch.collapsed ? [] : branch.children;
      const childHeight = leaves.length * 144 + Math.max(0, leaves.length - 1) * 16;
      const blockHeight = Math.max(branch.h, childHeight);
      const midY = cursor + (blockHeight - branch.h) / 2;
      nodes.push({ ...branch, x: COL_X[1], y: midY, w: COL_W[1] });
      const firstLeafY = cursor + (blockHeight - childHeight) / 2;
      leaves.forEach((paper, index) => {
        const node = { ...paper, x: COL_X[2], y: firstLeafY + index * (144 + 16), w: COL_W[2] };
        nodes.push(node);
        edges.push({ id: branch.id + '->' + node.id, kind: 'new-citing', x1: COL_X[1] + COL_W[1] + 8, y1: midY + branch.h / 2, x2: COL_X[2] - 2, y2: node.y + node.h / 2 });
      });
      branchHeights.push(blockHeight);
      cursor += blockHeight + 20;
    }
    const groupHeight = Math.max(104, cursor - groupStart - (branches.length ? 20 : 0));
    const root = { id: rootId, kind: 'author', title: group.name, initials: group.name.split(/\s+/).filter(Boolean).map((part, index, list) => index === 0 || index === list.length - 1 ? part[0] : '').join('').toUpperCase() || 'AU', citations: citing.length, publications: authored.length, count: authored.length + citing.length, collapsed: rootCollapsed, level: 0, h: 104, x: COL_X[0], y: groupStart + (groupHeight - 104) / 2, w: COL_W[0] };
    nodes.push(root);
    for (const branch of nodes.filter(node => branches.some(item => item.id === node.id))) edges.push({ id: rootId + '->' + branch.id, kind: branch.kind === 'published' ? 'new-published' : 'original', x1: COL_X[0] + COL_W[0] + 12, y1: root.y + 52, x2: branch.x - 2, y2: branch.y + branch.h / 2 });
    cursor = groupStart + groupHeight + 28;
  }
  const rightEdge = Math.max(320, ...nodes.map(node => node.x + node.w), ...nodes.filter(node => node.kind === 'author' && node.collapsed).map(node => node.x + node.w + 260));
  return { nodes, edges, width: rightEdge + 48, height: Math.max(180, cursor - 4) };
}

export function createMindMap(React) {
  const h = React.createElement;
  function SvgEdge({ edge }) {
    const mid = (edge.x1 + edge.x2) / 2;
    const stroke = edge.kind === 'new-published' ? '#10B981' : edge.kind === 'new-citing' ? '#93C5FD' : '#CBD5E1';
    return h('path', { d: `M ${edge.x1} ${edge.y1} C ${mid} ${edge.y1}, ${mid} ${edge.y2}, ${edge.x2} ${edge.y2}`, fill: 'none', stroke, strokeWidth: 1.6 });
  }
  function MapNode({ node, onToggle, onJump }) {
    const kindClass = node.kind === 'author' ? 'author' : node.kind === 'original' ? 'original' : node.kind === 'published' ? 'published' : 'citing';
    const isPaper = Boolean(node.paperId);
    const children = [];
    if (node.kind === 'author') {
      children.push(h('div', { key: 'root', className: 'lsc-row', style: { flexWrap: 'nowrap', gap: 10 } },
        h('span', { className: 'lsc-avatar' }, node.initials),
        h('div', { style: { minWidth: 0 } }, h('div', { className: 'lsc-mm-kind' }, '关注作者'), h('div', { className: 'lsc-mm-title', style: { WebkitLineClamp: 1 } }, node.title), h('div', { className: 'lsc-mm-meta' }, `${node.citations} 篇引用 · ${node.publications} 篇新发表`))));
    } else {
      const typeLabel = node.kind === 'original' ? '被引用原文献' : node.kind === 'published' ? '新发表' : '新引用';
      const title = [h('div', { key: 'kind', className: 'lsc-mm-kind', style: node.kind === 'published' ? { color: '#047857' } : node.kind === 'citing' ? { color: '#2563EB' } : undefined }, typeLabel), h('div', { key: 'title', className: 'lsc-mm-title' }, node.title)];
      children.push(...title);
      children.push(h('div', { key: 'meta', className: 'lsc-mm-meta' }, `${node.year || '未核对'} · ${node.journal || '未核对'}${node.count ? ' · ' + node.count + ' 篇引用' : ''}`));
      children.push(h('div', { key: 'corr', className: 'lsc-mm-corresponding', title: node.corresponding || '未标注' }, '通讯：' + (node.corresponding || '未标注')));
    }
    if (node.kind === 'author' || node.kind === 'original') {
      children.push(h('button', { key: 'toggle', type: 'button', className: 'lsc-toggle' + (node.collapsed ? ' lsc-toggle-collapsed' : ''), title: node.collapsed ? '展开此分支' : '折叠此分支', 'aria-label': (node.collapsed ? '展开 ' : '折叠 ') + node.title, 'aria-expanded': !node.collapsed, onClick: event => {
        event.stopPropagation();
        if (node.collapsed) event.currentTarget.closest('.lsc-map-viewport')?.scrollTo({ left: node.kind === 'original' ? 620 : 276, behavior: 'smooth' });
        onToggle(node);
      } }, node.collapsed ? '+' + node.count : '−'));
    }
    return h('div', { key: node.id, className: 'lsc-mm-node lsc-mm-' + kindClass, style: { left: node.x, top: node.y, width: node.w, height: node.h }, role: isPaper ? 'button' : undefined, tabIndex: isPaper ? 0 : undefined, onClick: isPaper ? () => onJump(node.paperId) : undefined, onKeyDown: isPaper ? event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onJump(node.paperId); } } : undefined }, children);
  }
  return function CitationMindMap({ papers, collapsed, onToggle, onJump }) {
    const graph = buildPersonalGraph(papers, collapsed);
    if (!graph.nodes.length) return null;
    return h('div', { className: 'lsc-map-stage', style: { width: graph.width, height: graph.height }, 'data-testid': 'personal-mindmap', 'data-node-count': graph.nodes.length },
      h('svg', { className: 'lsc-map-edges', width: graph.width, height: graph.height, viewBox: `0 0 ${graph.width} ${graph.height}`, 'aria-hidden': true }, graph.edges.map(edge => h(SvgEdge, { key: edge.id, edge }))),
      graph.nodes.map(node => h(MapNode, { key: node.id, node, onToggle, onJump })),
      graph.nodes.filter(node => node.kind === 'author' && node.collapsed).map(node => h('button', {
        key: 'summary:' + node.id, type: 'button', className: 'lsc-collapse-pill',
        style: { left: node.x + node.w + 32, top: node.y + node.h / 2 - 16 },
        onClick: () => onToggle(node),
      }, '已折叠 · ' + node.count + ' 篇动态 · 点击展开 →')));
  };
}
