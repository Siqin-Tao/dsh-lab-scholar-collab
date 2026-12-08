const knownProtocols = new Set(['http:', 'https:']);

export function safePaperUrl(value) {
  try { const url = new URL(String(value || '')); return knownProtocols.has(url.protocol) && !url.username && !url.password ? url.href : ''; }
  catch { return ''; }
}

export function personalMarkdownFilename(paper) {
  return (String(paper?.title || 'paper').replace(/[^A-Za-z0-9\p{L}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || paper?.id || 'paper') + '.md';
}

export async function callHostApi(action, payload = {}, signal) {
  const response = await fetch('api/lab-scholar-collab', {
    credentials: 'same-origin', method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', 'x-lab-scholar-collab': '1' },
    body: JSON.stringify({ action, ...payload }),
  });
  let body;
  try { body = await response.json(); }
  catch { throw new Error('工作台服务返回了不可识别的响应 (' + response.status + ')'); }
  if (!response.ok || !body.ok) {
    const error = new Error(body?.error?.message || ('操作失败 (' + response.status + ')'));
    error.status = response.status;
    throw error;
  }
  return body.value;
}

export function downloadText(content, filename, mimeType = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function formatTime(value) {
  const time = Date.parse(String(value || ''));
  if (!Number.isFinite(time)) return '尚未同步';
  return new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(time));
}

export function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  return parts.length ? (parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : parts[0].slice(0, 2)).toUpperCase() : 'AU';
}

export function memberOf(snapshot, id) {
  return snapshot?.team?.members?.find(member => member.id === id) || { id, displayName: id, avatarChar: '?', avatarColor: '#64748B', researchFocus: '' };
}

export function makeUi(React) {
  const h = React.createElement;
  const { useEffect, useRef } = React;

  function Button({ children, variant = '', quiet = false, className = '', ...props }) {
    return h('button', { type: 'button', ...props, className: ['lsc-button', variant && 'lsc-button-' + variant, quiet && 'lsc-button-quiet', className].filter(Boolean).join(' ') }, children);
  }

  function Avatar({ member, small = false }) {
    return h('span', { className: 'lsc-avatar' + (small ? ' lsc-avatar-small' : ''), style: small ? { background: member.avatarColor || '#64748B', color: '#FFF' } : undefined, title: member.displayName, 'aria-hidden': true }, member.avatarChar || initials(member.displayName));
  }

  function TypePill({ type }) {
    return h('span', { className: 'lsc-pill ' + (type === 'Review' ? 'lsc-pill-review' : 'lsc-pill-research') }, type === 'Review' ? 'Review' : 'Research');
  }

  function PaperTitle({ id, children, team = false, onClick }) {
    return h('button', { id, type: 'button', className: 'lsc-paper-title' + (team ? ' lsc-team-paper-title' : ''), onClick, onKeyDown: event => { if (event.key === ' ') { event.preventDefault(); onClick(); } }, style: { border: 0, background: 'transparent', padding: 0, textAlign: 'left', fontFamily: 'inherit', flex: 1 } }, children);
  }

  function Modal({ title, sub = '', children, footer, onClose, titleId = 'lsc-modal-title', wide = false }) {
    const panelRef = useRef(null);
    const closeRef = useRef(null);
    const onCloseRef = useRef(onClose);
    useEffect(() => { onCloseRef.current = onClose; }, [onClose]);
    useEffect(() => {
      const previous = document.activeElement;
      const backdrop = panelRef.current?.closest('.lsc-modal-backdrop');
      const root = panelRef.current?.closest('.lsc-root');
      const main = root?.querySelector('.lsc-main');
      const header = root?.querySelector('.lsc-header');
      const inertBefore = [header, ...Array.from(backdrop?.parentElement?.children || [])].filter(element => element && element !== backdrop).map(element => [element, element.inert]);
      for (const [element] of inertBefore) element.inert = true;
      const overflowBefore = main?.style.overflow;
      if (main) main.style.overflow = 'hidden';
      closeRef.current?.focus();
      const onKey = event => {
        if (event.key === 'Escape') { event.preventDefault(); onCloseRef.current(); return; }
        if (event.key !== 'Tab' || !panelRef.current) return;
        const focusable = [...panelRef.current.querySelectorAll('a[href],button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"]')].filter(item => !item.hidden);
        if (!focusable.length) return;
        const first = focusable[0], last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      };
      document.addEventListener('keydown', onKey);
      return () => {
        document.removeEventListener('keydown', onKey);
        for (const [element, inert] of inertBefore) element.inert = inert;
        if (main) main.style.overflow = overflowBefore ?? '';
        if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
        else if (root instanceof HTMLElement) root.querySelector('.lsc-space button')?.focus();
      };
    }, []);
    return h('div', { className: 'lsc-modal-backdrop', onMouseDown: event => { if (event.target === event.currentTarget) onClose(); } },
      h('section', { className: 'lsc-modal', style: wide ? { maxWidth: 760 } : undefined, role: 'dialog', 'aria-modal': true, 'aria-labelledby': titleId, ref: panelRef },
        h('header', { className: 'lsc-modal-head' },
          h('div', { style: { minWidth: 0 } }, h('h3', { className: 'lsc-modal-title', id: titleId }, title), sub ? h('p', { className: 'lsc-modal-sub' }, sub) : null),
          h('button', { type: 'button', className: 'lsc-modal-close', onClick: onClose, 'aria-label': '关闭小窗', ref: closeRef }, '×')),
        h('div', { className: 'lsc-modal-body' }, children),
        footer ? h('footer', { className: 'lsc-modal-foot' }, footer) : null));
  }

  function Field({ label, hint, children }) {
    return h('label', { className: 'lsc-form' }, h('span', null, label), children, hint ? h('small', null, hint) : null);
  }

  return { h, Button, Avatar, TypePill, PaperTitle, Modal, Field };
}
