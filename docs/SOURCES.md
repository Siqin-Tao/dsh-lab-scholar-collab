# 只读复用与来源说明

## 输入与界面原型

- 本插件的视觉与交互基准是用户提供的 `/Users/taosiqin/Downloads/code_artifact.html`。它仅被只读查看，没有作为运行时 HTML/iframe 部署。新插件使用 DSH 的 `main` 与 `sidebar.panellist` React 插槽绘制自己的组件。
- 顶部双空间切换、左侧到右侧的三层个人导图、个人卡片原卡内联完整分析、团队主题星图、星图定位、概率较小的团队专属 AI 摘要窗口、设置与过滤日志均按该原型及用户文字中的强约束实现。
- Key 色值为用户显式规定的 `#F8FAFC / #FFFFFF / #E2E8F0 / #0F172A`、个人 `#10B981 / #334155 / #3B82F6`、团队 `#4F46E5 / #EEF2FF / #C7D2FE`。DSH 外层主题仍被继承，不修改全局宿主 CSS。

## 旧文献插件的只读参考

只读参考了工作区中的 `labradar/src/scholar/filter.ts`、`discovery.ts`、`email.ts`、`agent.ts`、`types.ts`、`metadata.ts`，以及 `labradar/templates/panels/scholar.js` 的导图和内联详情结构。独立插件重新实现并改造了：主题硬拒绝、别名匹配、关注/忽略作者、独立 DSH 分析会话、Crossref/OpenAlex 证据来源、通讯作者更新和单卡内联信息层级。未 import 或链接旧插件构建产物。

- `dsh-email` 是较早上游（MIT；`dsh-email contributors`），`labradar` 是该功能分支的独立派生（MIT；`LabRadar contributors`）。保留版权声明，见新插件自身的 [LICENSE](../LICENSE)。
- 个人邮件接入方式只读对齐 `dsh-email/src/runtime.ts`、`src/scholar/application.ts` 与 `src/mail-service.ts`：同样先合并 Host 配置与 `dsh-email` 设置页用户投影，再从 `getEffectiveSettings()` 的 `accounts/defaultAccount` 获取账号，并使用 `EmailService.read(..., { markRead: false })`。新插件通过公开 `toEmailConfig()`、`resolveEmailSettings()` 和 `EmailService` 实现，不使用独立 Desktop OAuth 流程。
- 不修改 `dsh-email/` 或 `labradar/` 的任何源文件、设置、SQLite、过滤日志、CSV、报告或测试输出；新插件安装不要求卸载它们。对 `dsh-email` 的运行时引用是其公开 API 复用，不是编辑、快照复制或覆盖旧插件。
- Gmail 自动轮询中提到的“推荐/相关研究”硬过滤和 DSH Agent Prompt 不是照搬可信指令：邮件/论文中的内容始终作为不可信资料处理，不能授权工具调用。

## 排除范围

本目录不实现原 LabRadar 的跨课题推荐、快闪卡共创、Diff 编辑器、共享文件/Syncthing、私有 SQLite 导入或旧配置文件迁移。研究团队云后端只使用独立命名的 Supabase 四表，不读取其他插件的数据表。
