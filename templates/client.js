/* DSH dynamic Client entry. React and layout primitives are supplied by the Host. */
window.__ModuleLoader__.load({
  id: 'dsh-lab-scholar-collab',
  factory(require) {
    const React = require('react');
    return {
      inject: ['slots'],
      apply(ctx) {
        const h = React.createElement;
        const reportError = (kind, error) => {
          const message = error instanceof Error ? error.message : String(error ?? 'Unknown client error');
          const stack = error instanceof Error ? error.stack ?? '' : '';
          void fetch('api/lab-scholar-collab', {
            credentials: 'same-origin', method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-lab-scholar-collab': '1' },
            body: JSON.stringify({ action: 'reportClientError', kind, message, stack }),
          }).catch(() => {});
        };
        const showRuntimeError = error => {
          reportError('runtime', error);
          let panel = document.querySelector('[data-lab-collab-runtime-error]');
          if (!panel) {
            panel = document.createElement('aside');
            panel.setAttribute('data-lab-collab-runtime-error', '1');
            panel.setAttribute('role', 'alert');
            panel.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:99999;max-width:520px;background:#FFF1F2;color:#9F1239;border:1px solid #FECDD3;border-radius:14px;padding:16px 18px;box-shadow:0 12px 32px rgba(15,23,42,.16);font:13px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;';
            document.body.appendChild(panel);
          }
          panel.textContent = '课题组文献协作工作台运行错误：' + (error instanceof Error ? error.message : String(error ?? 'Unknown error'));
        };
        const onError = event => {
          const stack = event.error?.stack || '';
          if (String(event.filename || '').includes('dsh-lab-scholar-collab') || stack.includes('dsh-lab-scholar-collab')) showRuntimeError(event.error || event.message);
        };
        const onRejection = event => {
          const stack = event.reason?.stack || '';
          if (stack.includes('dsh-lab-scholar-collab')) showRuntimeError(event.reason);
        };
        ctx.effect(() => {
          window.addEventListener('error', onError);
          window.addEventListener('unhandledrejection', onRejection);
          return () => {
            window.removeEventListener('error', onError);
            window.removeEventListener('unhandledrejection', onRejection);
            document.querySelector('[data-lab-collab-runtime-error]')?.remove();
          };
        }, 'dsh-lab-scholar-collab: error-reporting');
        try {
          ctx.effect(() => {
            const existing = document.querySelector('style[data-plugin-css="dsh-lab-scholar-collab"]');
            if (existing) return () => {};
            const style = document.createElement('style');
            style.dataset.plugin = 'dsh-lab-scholar-collab';
            style.dataset.pluginCss = 'dsh-lab-scholar-collab/client';
            style.textContent = LAB_COLLAB_CSS;
            document.head.appendChild(style);
            return () => { style.remove(); };
          }, 'dsh-lab-scholar-collab: styles');
        }
        catch (error) { reportError('styles', error); }

        let Workbench;
        try {
          Workbench = LabScholarCollabClient.create(React);
        } catch (error) {
          reportError('create-workbench', error);
          Workbench = function LabScholarCollabStartupError() {
            return h('div', { className: 'lsc-root' }, h('div', { className: 'lsc-loading' },
              h('div', { style: { background: '#FFF1F2', border: '1px solid #FECDD3', color: '#9F1239', borderRadius: 14, padding: 20, maxWidth: 720 } },
                h('strong', null, '课题组文献协作工作台初始化失败'),
                h('p', null, error instanceof Error ? error.message : String(error)))));
          };
        }
        try {
          ctx.slots.inject('main', () => ctx.slots.register({
            name: 'main', key: 'lab-scholar-collab', inject: () => ({ workbench: true }),
          }, Workbench));
        } catch (error) { reportError('register-main', error); }
        try {
          ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
            name: 'sidebar.panellist', id: 'lab-scholar-collab', order: 52,
            label: () => '课题组文献协作',
          }, function LabScholarCollabIcon({ size = 22 }) {
            return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
              h('circle', { cx: 5, cy: 12, r: 2.1 }), h('circle', { cx: 12, cy: 5, r: 2.1 }),
              h('circle', { cx: 12, cy: 19, r: 2.1 }), h('circle', { cx: 19, cy: 12, r: 2.1 }),
              h('path', { d: 'M7 10.9 10.2 6.8M7 13.1l3.2 4.1M13.8 6.8 17 10.9M13.8 17.2l3.2-4.1' }));
          }));
        } catch (error) { reportError('register-icon', error); showRuntimeError(error); }
      },
    };
  },
});
