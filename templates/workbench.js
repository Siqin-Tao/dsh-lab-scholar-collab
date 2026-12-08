import { callHostApi, formatTime, makeUi } from './ui.js';
import { createPersonal } from './personal.js';
import { createTeam } from './team.js';

function memberLabel(member) {
  if (!member) return '当前成员';
  return member.id?.startsWith('member') ? member.id.replace('member', '成员') + ' (' + member.displayName + ')' : member.displayName;
}

export function create(React) {
  const ui = makeUi(React);
  const { h, Button, Avatar, Modal, Field } = ui;
  const { useCallback, useEffect, useRef, useState } = React;
  const PersonalSpace = createPersonal(React, ui);
  const TeamSpace = createTeam(React, ui);

  function AuthorRow({ author, name, ignored, onMove }) {
    return h('div', { className: 'lsc-author-row' },
      h('div', { className: 'lsc-row', style: { flexWrap: 'nowrap' } },
        h('span', { className: 'lsc-avatar', style: { width: 32, height: 32, fontSize: 12 } }, author?.name?.split(/\s+/).filter(Boolean).map((part, index, list) => index === 0 || index === list.length - 1 ? part[0] : '').join('').toUpperCase() || 'AU'),
        h('div', null, h('strong', { style: { fontSize: 13 } }, author?.name || name), h('p', { className: 'lsc-muted' }, ignored ? '已忽略，后续提醒不再自动入库' : author?.source === 'auto_discovered' ? '✨ 邮件自动发现' : '手动添加'))),
      h(Button, { style: ignored ? { color: '#2563EB' } : { color: '#BE123C', background: '#FFF1F2', borderColor: '#FECDD3' }, onClick: onMove }, ignored ? '恢复' : '移入黑名单'));
  }

  function FieldGroup({ label, hint, children }) {
    return h('div', { className: 'lsc-form' }, h('span', null, label), children, hint ? h('small', null, hint) : null);
  }

  function SettingsDialog({ snapshot, act, notify, busy, onClose, onRefresh }) {
    const [mode, setMode] = useState(snapshot.mode || 'sandbox');
    const [labSpaceId, setLabSpaceId] = useState(snapshot.config.labSpaceId || 'sandbox-lab');
    const [supabaseUrl, setSupabaseUrl] = useState(snapshot.config.supabaseUrl || '');
    const [supabaseAnonKey, setSupabaseAnonKey] = useState('');
    const [showAnonKey, setShowAnonKey] = useState(false);
    const [memberDisplayName, setMemberDisplayName] = useState(snapshot.config.memberDisplayName || snapshot.activeMemberId);
    const [memberResearchFocus, setMemberResearchFocus] = useState(snapshot.config.memberResearchFocus || '');
    const [connectionStatus, setConnectionStatus] = useState('');
    const [importOpen, setImportOpen] = useState(false);
    const [configDraft, setConfigDraft] = useState('');
    const [copiedConfig, setCopiedConfig] = useState('');
    const availableMailAccounts = snapshot.personal.mailAccounts || [];
    const defaultMailAccount = availableMailAccounts.find(account => account.isDefault)?.name || availableMailAccounts[0]?.name || '';
    const [mailAccount, setMailAccount] = useState(snapshot.personal.settings.mailAccount || defaultMailAccount);
    const [mailStatus, setMailStatus] = useState('');
    const [pollMinutes, setPollMinutes] = useState(snapshot.personal.settings.pollMinutes || 15);
    const [researchDirections, setResearchDirections] = useState(snapshot.personal.settings.researchDirections || '');
    const [modelProvider, setModelProvider] = useState(snapshot.personal.settings.modelProvider || '');
    const [modelId, setModelId] = useState(snapshot.personal.settings.modelId || '');
    const [name, setName] = useState('');
    useEffect(() => {
      setMailAccount(current => current && availableMailAccounts.some(account => account.name === current)
        ? current : snapshot.personal.settings.mailAccount || defaultMailAccount);
    }, [availableMailAccounts, defaultMailAccount, snapshot.personal.settings.mailAccount]);
    const personalPayload = () => ({ mailAccount, pollMinutes: Number(pollMinutes), researchDirections, modelProvider, modelId });
    const cloudPayload = () => ({ mode, labSpaceId, supabaseUrl, supabaseAnonKey, memberDisplayName, memberResearchFocus });
    const save = async quiet => {
      const result = await act('saveSettings', { config: cloudPayload(), personal: personalPayload() }, { busy: 'save-settings', onError: error => setConnectionStatus(error.message) });
      if (result && !quiet) notify(result.actionResult?.message || '个人与团队配置已保存；密钥不会包含在团队导出中');
      return result;
    };
    const testConnection = async () => {
      setConnectionStatus('正在测试 Supabase 连接…');
      const result = await act('testCloudConnection', { config: cloudPayload() }, { busy: 'test-cloud', onError: error => setConnectionStatus(error.message) });
      if (result) { setConnectionStatus(result.message); notify(result.message); }
    };
    const copyCloudConfig = async () => {
      const result = await act('exportCloudConfig', { config: cloudPayload() }, { busy: 'copy-cloud-config', onError: error => setConnectionStatus(error.message) });
      if (!result) return;
      const value = JSON.stringify(result, null, 2);
      try {
        if (!navigator.clipboard) throw new Error('Clipboard unavailable');
        await navigator.clipboard.writeText(value);
        setCopiedConfig('');
        notify('当前表单的课题组配置口令已复制：仅含 URL、Anon Key 与 Lab Space ID');
      } catch {
        setCopiedConfig(value);
        notify('浏览器未授予剪贴板权限，请手动复制下方配置口令');
      }
    };
    const importCloudConfig = () => {
      try {
        const value = JSON.parse(configDraft);
        if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error('配置口令必须是 JSON 对象');
        if (Object.keys(value).some(key => !['supabaseUrl', 'supabaseAnonKey', 'labSpaceId'].includes(key))) throw new Error('口令包含不允许的字段；仅接受 URL、Anon Key 与 Lab Space ID');
        for (const key of ['supabaseUrl', 'supabaseAnonKey', 'labSpaceId']) {
          if (typeof value[key] !== 'string' || !value[key].trim()) throw new Error(key + ' 不能为空');
        }
        setSupabaseUrl(value.supabaseUrl.trim()); setSupabaseAnonKey(value.supabaseAnonKey.trim()); setLabSpaceId(value.labSpaceId.trim());
        setConfigDraft(''); setImportOpen(false); setConnectionStatus('配置口令已填入；昵称与个人 Gmail 未改变，请测试连接后保存。');
      } catch (error) { setConnectionStatus('导入失败：' + error.message); }
    };
    const testMailbox = async () => {
      if (mode !== 'cloud') { setMailStatus('sandbox 不读取真实邮箱；只在云端协作模式下运行只读测试。'); return; }
      if (!mailAccount) { setMailStatus('尚未发现授权账号，请先到 DSH「设置 → 邮箱授权」添加，再刷新本面板。'); return; }
      setMailStatus('正在通过 DSH 邮箱授权读取最近 Scholar 提醒（最多 3 封）…');
      const result = await act('testMailboxConnection', { account: mailAccount, limit: 3 }, { busy: 'test-mailbox', onError: error => setMailStatus(error.message) });
      if (result) {
        const status = `只读连接成功 · ${result.account} · 候选 ${result.candidateCount} 封 · 解析 ${result.parsedPaperCount} 篇 · ${result.unreadStatePreserved ? '未读状态保持不变' : '未读状态未能确认'}`;
        setMailStatus(status); notify(status);
      }
    };
    return h(Modal, { title: '配置与作者白名单', sub: memberLabel(snapshot.team.members.find(member => member.id === snapshot.activeMemberId)) + ' · 配置与私人邮箱仅存本地', onClose,
      footer: [h(Button, { key: 'close', onClick: onClose }, '关闭'), h(Button, { key: 'save', variant: 'primary', disabled: busy === 'save-settings', onClick: () => save(false) }, busy === 'save-settings' ? '保存中…' : '保存设置')] },
      h('section', { className: 'lsc-settings-section' },
        h('h4', { className: 'lsc-settings-heading' }, h('span', null, 'Supabase 云端连接配置'), h('span', { className: 'lsc-pill ' + (mode === 'sandbox' ? '' : 'lsc-pill-theme') }, mode === 'sandbox' ? '当前选择沙盒，不连接云端' : snapshot.team.connection === 'connected' ? '云端已连接' : '选择云端协作')),
        h(Field, { label: '运行模式', hint: '未配置 Supabase 时始终保持本地沙盒；模式只有在保存成功后才会切换。' },
          h('select', { className: 'lsc-select', value: mode, onChange: event => setMode(event.target.value), 'aria-label': '运行模式' },
            h('option', { value: 'cloud' }, '云端协作模式 (Supabase)'), h('option', { value: 'sandbox' }, '本地沙盒模式 (Sandbox)'))),
        h(Field, { label: 'Supabase Project URL', hint: '仅通过本插件 Host 原生 fetch 调用 PostgREST；浏览器不直连、无 CDN 脚本。' }, h('input', { className: 'lsc-input', value: supabaseUrl, onChange: event => setSupabaseUrl(event.target.value), placeholder: 'https://your-project.supabase.co', inputMode: 'url' })),
        h(FieldGroup, { label: 'Supabase Anon Key', hint: snapshot.config.hasSupabaseAnonKey ? '密钥保存在 config/cloud_config.local.json（0600）；留空保持现有值。' : '仅使用 anon key，严禁填写 service-role key。' },
          h('div', { className: 'lsc-row', style: { flexWrap: 'nowrap' } },
            h('input', { className: 'lsc-input', value: supabaseAnonKey, onChange: event => setSupabaseAnonKey(event.target.value), type: showAnonKey ? 'text' : 'password', autoComplete: 'off', 'aria-label': 'Supabase Anon Key', placeholder: snapshot.config.hasSupabaseAnonKey ? '留空保持现有密钥' : '粘贴本课题组的 anon key' }),
            h(Button, { onClick: () => setShowAnonKey(!showAnonKey), 'aria-label': showAnonKey ? '隐藏 Anon Key' : '显示 Anon Key' }, showAnonKey ? '隐藏' : '显示'))),
        h(Field, { label: '课题组空间码 (Lab Space ID)', hint: '同组同学填写相同空间码；所有读写还会携带匹配的 x-lab-space-id 请求头。' }, h('input', { className: 'lsc-input', value: labSpaceId, onChange: event => setLabSpaceId(event.target.value), placeholder: 'rce-lab-2026', maxLength: 64 })),
        h(Field, { label: '我的成员昵称', hint: '云端保存成功时自动 upsert 到 lab_members；不包含 Gmail 地址。' }, h('input', { className: 'lsc-input', value: memberDisplayName, onChange: event => setMemberDisplayName(event.target.value), maxLength: 80, placeholder: '例如：陈明' })),
        h(Field, { label: '研究方向标签', hint: '用于团队中的成员研究标签，与个人 Agent 分析偏好分开保存。' }, h('input', { className: 'lsc-input', value: memberResearchFocus, onChange: event => setMemberResearchFocus(event.target.value), maxLength: 4000, placeholder: '例如：化学生物学 / RNA 成像' })),
        h('div', { className: 'lsc-row' },
          h(Button, { variant: 'indigo', disabled: busy === 'test-cloud', onClick: testConnection }, busy === 'test-cloud' ? '正在测试…' : '一键测试连接'),
          h(Button, { disabled: busy === 'copy-cloud-config', onClick: copyCloudConfig }, '复制课题组配置 JSON'),
          h(Button, { onClick: () => setImportOpen(!importOpen) }, importOpen ? '取消导入' : '导入配置口令')),
        connectionStatus ? h('div', { className: 'lsc-ai-block', role: 'status' }, connectionStatus) : null,
        importOpen ? h(FieldGroup, { label: '粘贴课题组配置口令', hint: '仅接受 supabaseUrl、supabaseAnonKey、labSpaceId 三个字段；不会覆盖昵称或 Gmail。' },
          h(React.Fragment, null,
            h('textarea', { className: 'lsc-input', rows: 5, maxLength: 16384, value: configDraft, onChange: event => setConfigDraft(event.target.value), 'aria-label': '粘贴课题组配置口令', placeholder: '{"supabaseUrl":"…","supabaseAnonKey":"…","labSpaceId":"…"}' }),
            h(Button, { style: { marginTop: 8 }, disabled: !configDraft.trim(), onClick: importCloudConfig }, '校验并填入配置'))) : null,
        copiedConfig ? h(Field, { label: '配置口令（含 anon key，仅发给可信组员）' }, h('textarea', { className: 'lsc-input', rows: 5, readOnly: true, value: copiedConfig, onFocus: event => event.target.select() })) : null),
      h('section', { className: 'lsc-settings-section' },
        h('h4', { className: 'lsc-settings-heading' }, h('span', null, 'DSH 邮箱授权与同步频率'), h('span', { className: 'lsc-pill' }, snapshot.personal.gmailConnected ? '账号可用' : snapshot.personal.mailError ? '授权配置待检查' : mode === 'sandbox' ? '沙盒不读取邮箱' : '待选择账号')),
        h(Field, { label: '选择已授权邮箱账号', hint: mode === 'sandbox' ? 'sandbox 仅使用脱敏样例，不读取授权列表、不访问邮箱，也不会向 Supabase 上传账号信息。' : '直接复用 DSH 已授权的账号；不需要 Google Desktop OAuth Client ID，不读取或导出密码/Token。' },
          h('select', { className: 'lsc-select', value: mailAccount, disabled: mode === 'sandbox' || !availableMailAccounts.length, onChange: event => setMailAccount(event.target.value), 'aria-label': '选择已授权邮箱账号' },
            availableMailAccounts.length ? availableMailAccounts.map(account => h('option', { key: account.name, value: account.name }, account.name + (account.isDefault ? '（默认账号）' : ''))) : h('option', { value: '' }, mode === 'sandbox' ? '沙盒不使用真实邮箱' : '未发现已授权账号'))),
        h(Field, { label: '同步频率' }, h('select', { className: 'lsc-select', value: pollMinutes, onChange: event => setPollMinutes(Number(event.target.value)) }, [10, 15, 30, 60].map(value => h('option', { key: value, value }, value === 15 ? '每 15 分钟（推荐）' : '每 ' + value + ' 分钟')))),
        h('div', { className: 'lsc-row' },
          h(Button, { variant: 'primary', disabled: mode === 'sandbox' || !mailAccount || busy === 'test-mailbox', onClick: testMailbox }, busy === 'test-mailbox' ? '正在只读验证…' : '测试 Scholar 邮箱（最多 3 封）'),
          h(Button, { onClick: async () => { await onRefresh(); setMailStatus('账号列表已刷新；如果仍为空，请打开 DSH「设置 → 邮箱授权」添加账号（例如 account1）。'); } }, '添加账号后，刷新列表')),
        snapshot.personal.mailError ? h('div', { className: 'lsc-ai-block', role: 'alert' }, snapshot.personal.mailError) : null,
        mailStatus ? h('div', { className: 'lsc-ai-block', role: 'status' }, mailStatus) : null),
      h('section', { className: 'lsc-settings-section' },
        h('h4', { className: 'lsc-settings-heading' }, '本地论文分析偏好'),
        h(Field, { label: '研究方向（供 DSH Agent 评估相关性）' }, h('textarea', { className: 'lsc-input', rows: 2, maxLength: 4000, value: researchDirections, onChange: event => setResearchDirections(event.target.value), placeholder: '例如：亚细胞 RNA 互作与临近标记' })),
        h('div', { className: 'lsc-row' },
          h(Field, { label: '模型提供方（可选）' }, h('input', { className: 'lsc-input', value: modelProvider, onChange: event => setModelProvider(event.target.value), placeholder: '默认当前 DSH 模型' })),
          h(Field, { label: '模型 ID（可选）' }, h('input', { className: 'lsc-input', value: modelId, onChange: event => setModelId(event.target.value), placeholder: '仅与提供方同时填写' }))),
        h('p', { className: 'lsc-muted' }, '每篇论文及每次团队聚类使用独立 DSH 分析会话，可能产生模型用量；沙盒不调用模型。')),
      h('section', { className: 'lsc-settings-section' },
        h('h4', { className: 'lsc-settings-heading' }, h('span', null, '关注作者白名单'), h('span', { className: 'lsc-pill lsc-pill-claimed' }, '支持邮件自动发现')),
        h('div', { className: 'lsc-row', style: { flexWrap: 'nowrap' } },
          h('input', { className: 'lsc-input', value: name, 'aria-label': '添加关注作者姓名', onChange: event => setName(event.target.value), placeholder: '例如 Jennifer A. Doudna', maxLength: 200, onKeyDown: event => {
            if (event.key === 'Enter' && !event.isComposing && !event.nativeEvent?.isComposing) {
              event.preventDefault();
              if (!name.trim()) return;
              void act('addAuthor', { name }).then(result => { if (result) setName(''); });
            }
          } }),
          h(Button, { disabled: !name.trim(), onClick: async () => { if (!name.trim()) return; if (await act('addAuthor', { name })) setName(''); } }, '添加')),
        snapshot.personal.followedAuthors.map(author => h(AuthorRow, { key: author.name, author, onMove: () => act('ignoreAuthor', { name: author.name }) })),
        !snapshot.personal.followedAuthors.length ? h('p', { className: 'lsc-muted' }, '暂无关注作者；可手动添加，或从合法 Scholar 提醒自动发现。') : null),
      h('section', { className: 'lsc-settings-section' },
        h('h4', { className: 'lsc-settings-heading' }, '忽略作者黑名单'),
        snapshot.personal.ignoredAuthors.map(author => h(AuthorRow, { key: author.name, author, ignored: true, onMove: () => act('restoreAuthor', { name: author.name }) })),
        !snapshot.personal.ignoredAuthors.length ? h('p', { className: 'lsc-muted' }, '暂无黑名单作者。') : null));
  }

  function Header({ snapshot, busy, onSwitchSpace, onSwitchMember, onMode, onSettings }) {
    const current = snapshot.team.members.find(member => member.id === snapshot.activeMemberId);
    const members = snapshot.mode === 'sandbox' ? snapshot.team.members : snapshot.team.members.filter(member => member.id === snapshot.activeMemberId);
    const isError = snapshot.team.connection === 'error' || snapshot.team.connection === 'unconfigured';
    return h('header', { className: 'lsc-header' },
      h('div', { className: 'lsc-header-inner' },
        h('div', { className: 'lsc-brand' },
          h('div', { className: 'lsc-brand-logo', 'aria-hidden': true },
            h('svg', { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8 }, h('circle', { cx: 5, cy: 12, r: 2 }), h('circle', { cx: 12, cy: 5, r: 2 }), h('circle', { cx: 12, cy: 19, r: 2 }), h('circle', { cx: 19, cy: 12, r: 2 }), h('path', { d: 'M7 11l3-4M7 13l3 4M14 7l3 4M14 17l3-4' }))),
          h('div', null, h('div', { className: 'lsc-brand-title' }, '课题组文献协作工作台', h('span', { className: 'lsc-brand-tag' }, 'DSH 插件')), h('p', { className: 'lsc-brand-sub' }, '个人 Gmail 独立追踪 · 团队研究星图 · 组会快闪认领'))),
        h('nav', { className: 'lsc-space', 'aria-label': '空间切换' },
          h('button', { type: 'button', className: snapshot.space === 'personal' ? 'lsc-personal-active' : '', 'aria-current': snapshot.space === 'personal' ? 'page' : undefined, onClick: () => onSwitchSpace('personal') }, '▤  个人空间 (我的 Gmail)'),
          h('button', { type: 'button', className: snapshot.space === 'team' ? 'lsc-team-active' : '', 'aria-current': snapshot.space === 'team' ? 'page' : undefined, onClick: () => onSwitchSpace('team') }, '✧  团队空间 (课题组共享)')),
        h('div', { className: 'lsc-controls' },
          h('span', { className: 'lsc-member-dot', style: { background: current?.avatarColor || '#2563EB' } }),
          h('select', { className: 'lsc-select lsc-member-select', value: snapshot.activeMemberId, disabled: !snapshot.canSwitchMember || busy === 'member', onChange: event => onSwitchMember(event.target.value), title: snapshot.canSwitchMember ? '切换沙盒身份，验证个人空间严格隔离' : '云端固定为本机绑定成员；仅沙盒可切换身份', 'aria-label': '当前成员身份' }, members.map(member => h('option', { key: member.id, value: member.id }, memberLabel(member)))),
          h('button', { type: 'button', title: '点击切换云端协作 / 本地脱敏沙盒', className: 'lsc-sync-pill ' + (snapshot.mode === 'sandbox' ? 'lsc-sync-sandbox' : isError ? 'lsc-sync-error' : 'lsc-sync-cloud'), onClick: onMode, disabled: busy === 'mode' },
            '● ', snapshot.mode === 'sandbox' ? '脱敏沙盒 · 可离线复测' : snapshot.team.connection === 'unconfigured' ? '云端待配置 · 点击切换' : snapshot.team.connection === 'error' ? '云端连接错误 · 可重试' : '云端已连接 · ' + snapshot.team.members.length + '人'),
          h(Button, { onClick: onSettings }, '⚙ 配置与白名单'))));
  }

  function WorkbenchSurface() {
    const [snapshot, setSnapshot] = useState(null);
    const [space, setSpace] = useState('personal');
    const [busy, setBusy] = useState('');
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [error, setError] = useState('');
    const [toasts, setToasts] = useState([]);
    const sequence = useRef(0);
    const latestRevision = useRef(0);
    const mounted = useRef(true);
    const mainRef = useRef(null);
    const busyKeys = useRef(new Set());
    const toastTimers = useRef(new Set());
    const notify = useCallback(message => {
      const id = Date.now() + Math.random();
      setToasts(previous => [...previous.slice(-3), { id, message }]);
      const timer = setTimeout(() => {
        toastTimers.current.delete(timer);
        if (mounted.current) setToasts(previous => previous.filter(item => item.id !== id));
      }, 5000);
      toastTimers.current.add(timer);
    }, []);
    const acceptSnapshot = useCallback(value => {
      const revision = Number(value?.revision);
      if (!mounted.current || !Number.isSafeInteger(revision) || revision < latestRevision.current) return false;
      latestRevision.current = revision;
      setSnapshot(value); setError('');
      return true;
    }, []);
    const refresh = useCallback(async () => {
      const current = ++sequence.current;
      try {
        const value = await callHostApi('snapshot');
        if (mounted.current) acceptSnapshot(value);
      } catch (err) { if (mounted.current && current === sequence.current) setError(err.message); }
    }, [acceptSnapshot]);
    useEffect(() => {
      mounted.current = true;
      void refresh();
      return () => {
        mounted.current = false;
        for (const id of toastTimers.current) clearTimeout(id);
        toastTimers.current.clear();
        sequence.current += 1;
      };
    }, [refresh]);
    useEffect(() => {
      if (space !== 'team' || snapshot?.mode !== 'cloud') return undefined;
      const tick = () => { if (!document.hidden) void refresh(); };
      const onVisible = () => { if (!document.hidden) tick(); };
      const timer = setInterval(tick, 30000);
      document.addEventListener('visibilitychange', onVisible);
      return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
    }, [space, snapshot?.mode, refresh]);
    useEffect(() => {
      // Follow the automatic Agent queue so 分析中 -> 已完成/分析失败 appears without a manual refresh.
      const papers = snapshot?.personal?.papers || [];
      if (snapshot?.mode !== 'cloud' || !papers.some(paper => paper.analysisStatus === 'pending' || paper.analysisStatus === 'running')) return undefined;
      const tick = () => { if (!document.hidden) void refresh(); };
      const timer = setInterval(tick, 4000);
      document.addEventListener('visibilitychange', tick);
      return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
    }, [snapshot, refresh]);
    useEffect(() => { mainRef.current?.scrollTo({ top: 0, behavior: 'instant' }); }, [space]);
    const act = useCallback(async (action, payload = {}, options = {}) => {
      ++sequence.current;
      const key = options.busy || action;
      if (!options.silent) { busyKeys.current.add(key); setBusy(key); }
      try {
        const result = await callHostApi(action, payload, options.signal);
        if (!mounted.current) return null;
        if (result?.personal && result?.team) {
          if (options.validate && !options.validate(result)) { notify('身份或运行状态已变化，已忽略过期操作结果'); return null; }
          acceptSnapshot(result);
        }
        return result;
      } catch (err) {
        if (!options.signal?.aborted) notify(err.message || '操作未完成');
        options.onError?.(err);
        return null;
      } finally {
        if (mounted.current && !options.silent) {
          busyKeys.current.delete(key);
          setBusy([...busyKeys.current].at(-1) || '');
        }
      }
    }, [notify, acceptSnapshot]);
    if (!snapshot) return h('div', { className: 'lsc-loading' }, error ? h('div', null, h('p', { role: 'alert' }, error), h(Button, { style: { marginTop: 15 }, onClick: refresh }, '重试连接')) : h('p', null, '正在加载课题组文献协作工作台…'));
    const openSettings = () => { setSettingsOpen(true); void refresh(); };
    const data = { ...snapshot, space };
    const switchSpace = next => { setSpace(next); if (next === 'team') void refresh(); };
    const switchMember = async memberId => {
      if (busy === 'member') return;
      const result = await act('switchMember', { memberId }, { busy: 'member', validate: value => value.activeMemberId === memberId });
      if (result) notify('已切换为' + memberLabel(snapshot.team.members.find(member => member.id === memberId)) + '；个人空间使用其独立本地视图');
    };
    const toggleMode = async () => {
      if (busy === 'mode') return;
      const mode = snapshot.mode === 'sandbox' ? 'cloud' : 'sandbox';
      const result = await act('setMode', { mode }, { busy: 'mode', validate: value => value.mode === mode });
      if (result) notify(mode === 'cloud' ? '已进入云端协作模式；请确认 Supabase 与 Gmail 配置' : '已切回独立脱敏沙盒，不会连接 Gmail 或 Supabase');
    };
    return h('div', { className: 'lsc-root' + (space === 'team' ? ' lsc-team-mode' : ''), 'data-space': space, 'data-mode': snapshot.mode, 'data-testid': 'lab-collab-workbench' },
      h(Header, { snapshot: data, busy, onSwitchSpace: switchSpace, onSwitchMember: switchMember, onMode: toggleMode, onSettings: openSettings }),
      h('main', { className: 'lsc-main', ref: mainRef },
        h('div', { className: 'lsc-section', style: { display: space === 'personal' ? undefined : 'none' } }, h(PersonalSpace, { snapshot: data, active: space === 'personal', act, notify, busy, onSwitchSpace: switchSpace, onOpenSettings: openSettings })),
        h('div', { className: 'lsc-section', style: { display: space === 'team' ? undefined : 'none' } }, h(TeamSpace, { snapshot: data, active: space === 'team', act, notify, busy }))),
      space === 'team' && snapshot.team.connection === 'unconfigured' ? h('div', { className: 'lsc-status-banner lsc-status-error lsc-floating-error' }, h('span', null, '云端尚未配置 Supabase。请在“配置与白名单”中填写，或切回沙盒。'), h(Button, { onClick: openSettings }, '打开配置')) : null,
      space === 'team' && snapshot.team.connection === 'error' ? h('div', { className: 'lsc-status-banner lsc-status-error lsc-floating-error', role: 'alert' }, h('span', null, snapshot.team.syncMessage || '云端同步失败，未回退到沙盒。'), h(Button, { onClick: refresh }, '重试连接'), h(Button, { onClick: openSettings }, '打开配置')) : null,
      error ? h('div', { className: 'lsc-status-banner lsc-status-error lsc-floating-error', role: 'alert' }, h('span', null, error), h(Button, { onClick: refresh }, '重新连接')) : null,
      settingsOpen ? h(SettingsDialog, { snapshot: data, act, notify, busy, onClose: () => setSettingsOpen(false), onRefresh: refresh }) : null,
      h('div', { className: 'lsc-toasts', role: 'status', 'aria-live': 'polite' }, toasts.map(toast => h('div', { className: 'lsc-toast', key: toast.id }, toast.message))));
  };

  return WorkbenchSurface;
}
