# 实测材料（参赛作品配套）

作品名称：**课题组文献协作工作台 · dsh-lab-scholar-collab**
Attempt ID：**141899**

本目录是参评版本的实测材料。全部为离线可复跑的真实执行记录，不含真实邮箱、真实账号、令牌或真实课题组数据。

| 路径 | 内容 |
| --- | --- |
| [`test-results/test-run-2026-12-09.txt`](test-results/test-run-2026-12-09.txt) | 本机实跑的全量测试日志：**79 个用例全部通过、0 失败** |
| [`test-results/summary.md`](test-results/summary.md) | 测试结论摘要与复跑命令 |
| [`evidence/sandbox-personal.example.json`](evidence/sandbox-personal.example.json) | 沙盒个人库样例（脱敏） |
| [`evidence/sandbox-team-state.example.json`](evidence/sandbox-team-state.example.json) | 沙盒团队状态样例（脱敏，含共享文献、主题聚类、认领与批注） |
| [`evidence/team-export.example.json`](evidence/team-export.example.json) | 团队可见页导出的脱敏协作包样例 |
| [`evidence/preservation-baseline-v2.json`](evidence/preservation-baseline-v2.json) | 基线保全快照（证明新插件不改写旧插件数据） |
| [`collaboration/`](collaboration/) | 真实协作环节材料：交接清单、交接配置样例、沙盒协作演示 | 

## 复跑方式

需要 Node.js 18+，无需联网、无需邮箱授权：

```bash
pnpm install          # 或 npm install
pnpm test             # 79 个用例
pnpm test:sandbox     # 用例 + 沙盒冒烟
```

沙盒模式在插件页面点「脱敏沙盒」即可进入，成员为 `memberA/memberB/memberC`，数据来自 `samples/sandbox/`。

> 约定：真实用户数据不入库。插件运行数据（`data/`）已在 `.gitignore` 中排除。
