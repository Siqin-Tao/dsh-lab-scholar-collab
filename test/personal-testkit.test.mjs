import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, mkdir, readFile, writeFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { stripTypeScriptTypes } from 'node:module'

export const packageRoot = fileURLToPath(new URL('..', import.meta.url))
let transformedRoot

/** Node >=24 is an engine requirement. Compilation stays in a tmpdir, never lib/. */
async function transformPersonalSources() {
  if (transformedRoot) return transformedRoot
  const target = await mkdtemp(join(tmpdir(), 'lab-collab-personal-ts-'))
  const sourceRoot = resolve(packageRoot, 'src')
  const files = [
    'types.ts', 'atomic-json.ts', 'agent-runner.ts',
    ...(await readdir(join(sourceRoot, 'personal'))).filter(name => name.endsWith('.ts')).map(name => 'personal/' + name),
  ]
  for (const relative of files) {
    const source = await readFile(join(sourceRoot, relative), 'utf8')
    const output = join(target, relative.replace(/\.ts$/, '.js'))
    await mkdir(dirname(output), { recursive: true })
    await writeFile(output, stripTypeScriptTypes(source, { mode: 'transform', sourceMap: false }), 'utf8')
  }
  await writeFile(join(target, 'package.json'), '{"type":"module"}\n', 'utf8')
  transformedRoot = target
  return target
}
export async function loadPersonal(name = 'index') {
  const root = await transformPersonalSources()
  return import(pathToFileURL(join(root, 'personal', name + '.js')).href)
}
export async function temporaryPath(prefix = 'lab-collab-personal-test-') { return mkdtemp(join(tmpdir(), prefix)) }

export async function createPersonalApplication(overrides = {}) {
  const { PersonalApplication } = await loadPersonal()
  const dataRoot = overrides.dataRoot ?? join(await temporaryPath(), 'data')
  let activeMemberId = overrides.activeMemberId ?? 'memberA'
  const records = new Map(), calls = { agent: 0, credentials: 0, sessionController: 0 }
  const throwAgent = () => { throw new Error('Unit test contract forbids Agent/network') }
  const ctx = {
    credentials: {
      async readRecord(key) { calls.credentials++; return records.get(key) },
      async modifyRecord(key, mutate) { calls.credentials++; const result = await mutate(records.get(key)); if (result !== undefined) records.set(key, result); return result },
    },
    sessionController: { create: throwAgent, selectModel: throwAgent, state: throwAgent, prompt: throwAgent, wait: throwAgent },
    on() { return () => {} },
    effect(dispose) { return dispose },
    logger: { warn() {} },
  }
  const app = new PersonalApplication({
    ctx, dataRoot, samplesDir: overrides.samplesDir ?? resolve(packageRoot, 'samples'),
    getMode: overrides.getMode ?? (() => 'sandbox'),
    getActiveMemberId: () => activeMemberId,
    mailbox: overrides.mailbox,
    clusterRunner: overrides.clusterRunner,
    analysisDependencies: overrides.analysisDependencies,
  })
  return {
    app, ctx, records, calls, dataRoot,
    setActiveMemberId(value) { activeMemberId = value },
    async cleanup() { await app.stop() },
  }
}

test('personal testkit transforms only temporary sources and loads without Agent/network', async () => {
  const filter = await loadPersonal('filter')
  assert.equal(filter.normalizeAuthorName(' A. Y.   Ting '), 'a y ting')
  assert.match(await readFile(join(packageRoot, 'samples', 'sandbox', 'personal.json'), 'utf8'), /sandbox-fixture/)
})
