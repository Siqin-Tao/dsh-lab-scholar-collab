import { createHash } from 'node:crypto'
import { readdir, readFile, lstat, mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const names = ['dsh-email', 'labradar']
const outputDir = resolve(root, 'dsh-lab-scholar-collab/docs/validation')
const baselinePath = resolve(root, 'dsh-lab-scholar-collab/.test-output/preservation-baseline-v2.json')
const historical = {
  'dsh-email': { capturedAt: '2026-12-03T18:29:18+08:00', hash: '9709cee5d771a9c5a01f7df74e1831d321926c489eb7136491021895e0273c3c' },
  labradar: { capturedAt: '2026-12-03T18:29:18+08:00', hash: 'd372700cb6dbb593b50d865ff04589043253ecd75760033ab191f2709c71c5fd' },
}

async function filesAt(base) {
  const files = {}
  try {
    const info = await lstat(base)
    if (!info.isDirectory() || info.isSymbolicLink()) return { present: false, files }
  } catch (error) {
    if (error.code === 'ENOENT') return { present: false, files }
    throw error
  }
  async function visit(path) {
    const info = await lstat(path)
    if (info.isSymbolicLink() || (!info.isDirectory() && !info.isFile())) return
    if (info.isFile()) {
      files[relative(base, path)] = createHash('sha256').update(await readFile(path)).digest('hex')
      return
    }
    for (const item of await readdir(path)) {
      if (['.git', 'node_modules', '.test-output'].includes(item)) continue
      await visit(resolve(path, item))
    }
  }
  await visit(base)
  return { present: true, files }
}
function manifestOf(files) {
  const ordered = Object.fromEntries(Object.entries(files).sort(([left], [right]) => left.localeCompare(right)))
  return createHash('sha256').update(JSON.stringify(ordered)).digest('hex')
}
async function capture(name) {
  const path = resolve(root, name)
  const { present, files } = await filesAt(path)
  const git = spawnSync('git', ['-C', path, 'status', '--short'], { encoding: 'utf8' })
  return {
    present,
    manifestSha256: manifestOf(files),
    fileCount: Object.keys(files).length,
    gitExitCode: git.status,
    gitStatus: (git.stdout || git.stderr.trim()).slice(0, 16_000),
  }
}

await mkdir(dirname(baselinePath), { recursive: true })
await mkdir(outputDir, { recursive: true })
let baseline
try { baseline = JSON.parse(await readFile(baselinePath, 'utf8')) } catch (error) {
  if (error.code !== 'ENOENT') throw new Error('旧插件保护基线格式无效，请先人工核对而不是覆盖它：' + baselinePath)
}
if (!baseline) {
  baseline = { schema: 'dsh-lab-scholar-collab.preservation-baseline.v1', capturedAt: new Date().toISOString(), plugins: {} }
  for (const name of names) baseline.plugins[name] = await capture(name)
  await writeFile(baselinePath, JSON.stringify(baseline, null, 2) + '\n', { mode: 0o600 })
}

const results = []
for (const name of names) {
  const before = baseline.plugins[name]
  const current = await capture(name)
  const unchanged = before.present === current.present && before.manifestSha256 === current.manifestSha256 && before.fileCount === current.fileCount
  const history = historical[name]
  const historicalPresent = name !== 'labradar' || history.hash !== current.manifestSha256 || current.present
  results.push({
    plugin: name,
    unchanged,
    baselinePresent: before.present,
    currentlyPresent: current.present,
    changedSinceBaseline: !unchanged,
    historicalChangedBeforeBaseline: history.hash !== current.manifestSha256 || (history.hash && !current.present && name === 'labradar'),
    historicalReferenceCapturedAt: history.capturedAt,
    historicalManifestSha256: history.hash,
    expectedManifestSha256: before.manifestSha256,
    actualManifestSha256: current.manifestSha256,
    expectedFileCount: before.fileCount,
    actualFileCount: current.fileCount,
    gitExitCode: current.gitExitCode,
    gitStatus: current.gitStatus,
    historicalPresent,
    note: unchanged
      ? '自建校验基线时至今，文件清单与 SHA-256 相同；此前的外部并发改动仍记录，不回滚、不掩盖。'
      : '基线之后出现变化；必须人工核对，不能自动重建、删除或覆盖旧插件。',
  })
}
const output = {
  schema: 'dsh-lab-scholar-collab.preservation.v2',
  checkedAt: new Date().toISOString(),
  baselineCapturedAt: baseline.capturedAt,
  coverage: 'File contents are compared immediately before and after this validation round. Historical external changes are separately retained and are not reverted or reported as task edits.',
  results,
  passed: results.every(result => result.unchanged),
}
const serialized = JSON.stringify(output, null, 2) + '\n'
await writeFile(resolve(outputDir, 'preservation.json'), serialized, { mode: 0o600 })
console.log(serialized)
if (!output.passed) process.exitCode = 1
