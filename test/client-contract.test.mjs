import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildPersonalGraph } from '../templates/mindmap.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = name => readFile(resolve(root, name), 'utf8')

test('个人导图使用真实三类型样例，折叠会产生更矮布局且保留正确颜色关系', async () => {
  const fixture = JSON.parse(await read('samples/sandbox/personal.json'))
  const papers = fixture.members.memberA.papers
  assert.deepEqual(papers.map(paper => paper.relation).sort(), ['authored', 'citing'])
  const expanded = buildPersonalGraph(papers, {})
  assert.equal(expanded.nodes.filter(node => node.kind === 'author').length, 1)
  assert.equal(expanded.nodes.filter(node => node.kind === 'published').length, 1)
  assert.equal(expanded.nodes.filter(node => node.kind === 'original').length, 1)
  assert.equal(expanded.nodes.filter(node => node.kind === 'citing').length, 1)
  assert.ok(expanded.edges.some(edge => edge.kind === 'new-citing'))
  assert.ok(expanded.height > 0 && expanded.width >= 1000)
  const rootId = 'root:' + papers[0].matchedAuthor
  const collapsedRoot = buildPersonalGraph(papers, { [rootId]: true })
  assert.ok(collapsedRoot.height < expanded.height)
  assert.ok(collapsedRoot.width < expanded.width)
  const original = expanded.nodes.find(node => node.kind === 'original')
  assert.equal(original.corresponding, papers[1].citedOriginal.correspondingAuthor)
  const collapsedOriginal = buildPersonalGraph(papers, { [original.id]: true })
  assert.ok(collapsedOriginal.height < expanded.height)
})

test('浏览器行为边界保持原型要求：个人详情永远内联，AI 摘要窗口只属于团队', async () => {
  const personal = await read('templates/personal.js')
  const team = await read('templates/team.js')
  const workbench = await read('templates/workbench.js')
  assert.match(personal, /研究背景/)
  assert.match(personal, /可以借鉴的实验设计/)
  assert.match(personal, /原文与证据来源/)
  assert.match(personal, /保存通讯作者/)
  assert.match(personal, /lsc-detail/)
  assert.match(personal, /personal-auto-sync/)
  assert.match(personal, /上次自动同步/)
  assert.match(personal, /暂无同步文献，请点击立即同步/)
  assert.doesNotMatch(personal, /AI 摘要总结|openTeamAiModal|AiSummaryDialog/)
  assert.match(team, /查看 AI 摘要 ↗/)
  assert.match(team, /AiSummaryDialog/)
  assert.match(team, /打开原文链接 ↗|复制原文链接/)
  assert.match(team, /scrollIntoView\(\{ behavior: 'smooth'/)
  assert.match(team, /data-paper-target/)
  assert.match(team, /仅已认领快闪|仅未认领/)
  assert.match(team, /当前云端空间暂无共享文献，可在个人空间推送第一篇文献/)
  assert.match(workbench, /个人空间 \(我的 Gmail\)|团队空间 \(课题组共享\)/)
  assert.doesNotMatch(workbench + personal + team, /<iframe|document\.body\.appendChild|@deepseek-ai\/dsh-client-ui/)
})

test('被用户明确禁止的模块不会出现在 Client 源码', async () => {
  const bundle = (await read('templates/personal.js')) + '\n' + (await read('templates/team.js')) + '\n' + (await read('templates/workbench.js'))
  for (const forbidden of ['全部动态', '仅新发表', '仅新引用', '仅 NEW', '跨课题推荐', 'Diff 编辑器', '快闪卡共创']) {
    assert.equal(bundle.includes(forbidden), false, forbidden)
  }
  const scripts = await read('templates/client.js')
  assert.match(scripts, /sidebar\.panellist/)
  assert.match(scripts, /ctx\.slots\.inject\('main'/)
  assert.equal(scripts.includes("window.__ModuleLoader__.load({\n  id: 'dsh-lab-scholar-collab'"), true)
})

test('原型色值与 1.5 秒锚点高亮保持在样式中', async () => {
  const css = await read('templates/workbench.css')
  for (const color of ['#F8FAFC', '#FFFFFF', '#E2E8F0', '#0F172A', '#475569', '#64748B', '#2563EB', '#4F46E5', '#10B981', '#334155', '#3B82F6', '#F59E0B', '#059669', '#ECFDF5', '#C7D2FE', '#EEF2FF']) {
    assert.ok(css.includes(color), color)
  }
  assert.match(css, /lsc-jump-personal \{ animation: lsc-highlight-personal 1\.5s ease-out; \}/)
  assert.match(css, /lsc-jump-team \{ animation: lsc-highlight-team 1\.5s ease-out; \}/)
  assert.match(css, /grid-template-columns: repeat\(2,minmax\(0,1fr\)\)/)
})

test('只有 citedPaperTitle 的真实邮件字段与全部折叠使用相同原文 ID', () => {
  const papers = [{ id: 'citation-1', title: '新的引用论文 cited by another work', matchedAuthor: 'Follow Author', relation: 'citing', citedPaperTitle: '被引用的真实原始题名' }]
  const graph = buildPersonalGraph(papers, {})
  const original = graph.nodes.find(node => node.kind === 'original')
  assert.equal(original.id, 'original:Follow Author:被引用的真实原始题名')
  const collapsed = buildPersonalGraph(papers, { [original.id]: true })
  assert.ok(collapsed.height < graph.height)
  assert.ok(collapsed.nodes.some(node => node.id === original.id && node.collapsed))
})

test('竞态、模态与草稿隔离修复保留在 UI 中', async () => {
  const main = await read('templates/workbench.js')
  const modal = await read('templates/ui.js')
  const team = await read('templates/team.js')
  const css = await read('templates/workbench.css')
  assert.match(main, /revision < latestRevision\.current/)
  assert.match(main, /acceptSnapshot\(result\)/)
  assert.match(main, /busyKeys\.current/)
  assert.match(main, /options\.silent/)
  assert.match(main, /isComposing/)
  assert.match(modal, /onCloseRef\.current = onClose/)
  assert.match(modal, /inertBefore/)
  assert.match(team, /snapshot\.mode \+ ':' \+ team\.labSpaceId \+ ':' \+ snapshot\.activeMemberId/)
  assert.match(team, /busy: 'claim:' \+ paper\.id/)
  assert.match(team, /accentIndex/)
  assert.match(css, /dsw-alias-bg-base/)
  assert.match(css, /lsc-mm-published:hover, \.lsc-mm-published:focus-visible/)
  assert.match(css, /lsc-toggle::before/)
})

test('Supabase 设置口令、模式保护、团队主动刷新和 30 秒可见页轮询均保留', async () => {
  const workbench = await read('templates/workbench.js')
  const team = await read('templates/team.js')
  for (const text of ['Supabase 云端连接配置', '云端协作模式 (Supabase)', '本地沙盒模式 (Sandbox)', 'Supabase Project URL', '我的成员昵称', '研究方向标签', '一键测试连接', '复制课题组配置 JSON', '导入配置口令']) {
    assert.ok(workbench.includes(text), text)
  }
  assert.match(workbench, /showAnonKey \? 'text' : 'password'/)
  assert.match(workbench, /testCloudConnection/)
  assert.match(workbench, /exportCloudConfig/)
  assert.match(workbench, /setInterval\(tick, 30000\)/)
  assert.match(workbench, /visibilitychange/)
  assert.doesNotMatch(workbench, /setInterval\(.*12000/)
  assert.match(team, /刷新云端数据/)
  assert.match(team, /Agent 重新聚类星图/)
  assert.match(team, /refreshTeamData/)
  assert.match(team, /clusterSignature/)
  assert.match(team, /保留最近一次成功视图/)
})

test('邮箱设置复用 DSH 授权账号且彻底移除独立 OAuth 界面与 action', async () => {
  const workbench = await read('templates/workbench.js')
  const personal = await read('templates/personal.js')
  const host = await read('src/application.ts')
  const mailbox = await read('src/personal/gmail.ts')
  for (const forbidden of ['gmailAddress', 'gmailClientId', 'startGoogleOAuth', 'pollGoogleOAuth', 'oauthUrl']) {
    assert.ok(!workbench.includes(forbidden), forbidden)
    assert.ok(!host.includes(forbidden), forbidden)
  }
  assert.match(workbench, /选择已授权邮箱账号/)
  assert.match(workbench, /DSH 邮箱授权与同步频率/)
  assert.match(workbench, /测试 Scholar 邮箱（最多 3 封）/)
  assert.match(personal, /立即同步 Scholar 邮件/)
  assert.match(mailbox, /import\('dsh-email'\)/)
  assert.match(mailbox, /\{ markRead: false \}/)
  assert.match(mailbox, /'dsh-email', 'tool-email', 'include:tool-email'/)
  const bindIndex = host.indexOf('this.state = { mode, activeMemberId: mode ===')
  const settingsIndex = host.indexOf('await this.personal.setSettings(this.state.activeMemberId')
  assert.ok(bindIndex >= 0 && settingsIndex > bindIndex, 'cloud target member is bound before persisting personal settings')
  assert.match(workbench, /onRefresh: refresh|onRefresh\(\)/)
  assert.doesNotMatch(workbench + personal, /unpkg\.com|cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com/)
})

test('个人聚类、备注、软删除与回收站沿用追踪交互且不破坏内联展开', async () => {
  const personal = await read('templates/personal.js')
  const features = await read('templates/personal-features.js')
  const host = await read('src/application.ts')
  const storage = await read('src/personal/storage.ts')
  assert.match(personal, /personal-inline-detail|onExpand\(paper.id\)/)
  assert.match(personal, /PersonalTabs/)
  assert.match(personal, /dismissPaper/)
  assert.match(features, /刷新主题聚类|恢复|彻底删除|清空回收站|搜索回收站/)
  assert.match(features, /savePaperNote|编辑文献备注/)
  assert.match(host, /case 'refreshPersonalClusters'|case 'dismissPaper'|case 'restorePaper'|case 'deleteForever'|case 'emptyTrash'/)
  assert.match(host, /body.confirmed !== true/)
  assert.match(storage, /rememberDeletions|hasTombstone|personal-clusters/)
  assert.doesNotMatch(personal + features, /unpkg\.com|cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com/)
})

test('URL 白名单与 Agent 工具边界避免脚本链接、OAuth 授权和凭据操作', async () => {
  const { safePaperUrl } = await import('../templates/ui.js')
  assert.equal(safePaperUrl('javascript:alert(1)'), '')
  assert.equal(safePaperUrl('https://doi.org/10.1000/example'), 'https://doi.org/10.1000/example')
  const tools = await read('src/tools.ts')
  assert.doesNotMatch(tools, /startGoogleOAuth|supabaseAnonKey|readRecord|memberId.*必填/)
  assert.match(tools, /本机绑定成员/)
})
