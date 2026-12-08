// Offline TS loader and factories shared by team-*.test.mjs. No package install is needed on Node >=24.
import { registerHooks } from 'node:module'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith('.js') && context.parentURL?.includes('/src/')) {
      const candidate = new URL(specifier.slice(0, -3) + '.ts', context.parentURL)
      if (existsSync(fileURLToPath(candidate))) return { url: candidate.href, shortCircuit: true }
    }
    return nextResolve(specifier, context)
  },
})

export const PACKAGE_ROOT = fileURLToPath(new URL('..', import.meta.url))
export const SAMPLES_DIR = join(PACKAGE_ROOT, 'samples')

export async function loadTeam() {
  return import('../src/team/index.ts')
}

export function hostConfig(overrides = {}) {
  return {
    mode: 'sandbox',
    labSpaceId: 'sandbox-lab',
    memberId: 'memberA',
    supabaseUrl: '',
    supabaseAnonKey: '',
    pollSeconds: 15,
    realtime: false,
    clusterRefreshOnShare: false,
    ...overrides,
  }
}

export async function makeSandbox(ctx = {}, options = {}) {
  const { TeamApplication } = await loadTeam()
  const temporaryRoot = await mkdtemp(join(tmpdir(), 'dsh-team-offline-'))
  const dataRoot = join(temporaryRoot, 'plugin', 'data')
  await mkdir(dataRoot, { recursive: true, mode: 0o700 })
  const config = hostConfig(options.config)
  const app = new TeamApplication({
    ctx,
    dataRoot,
    samplesDir: options.samplesDir ?? SAMPLES_DIR,
    getMode: () => options.mode ?? 'sandbox',
    getConfig: () => config,
    getActiveMemberId: () => 'memberA',
  })
  return {
    app,
    dataRoot,
    config,
    makeAnother(nextCtx = ctx) {
      return new TeamApplication({
        ctx: nextCtx,
        dataRoot,
        samplesDir: options.samplesDir ?? SAMPLES_DIR,
        getMode: () => options.mode ?? 'sandbox',
        getConfig: () => config,
        getActiveMemberId: () => 'memberB',
      })
    },
    async cleanup() {
      await app.stop()
      await rm(temporaryRoot, { recursive: true, force: true })
    },
  }
}

export function personalFixture(overrides = {}) {
  return {
    id: 'personal-sensitive-row',
    paperUid: 'personal-uid-is-recomputed',
    title: 'A sufficiently unique fixture paper about spatial RNA mapping',
    authors: ['Fixture Author One', 'Fixture Author Two'],
    correspondingAuthor: 'Fixture Author One',
    journal: 'Fixture Methods Journal',
    publishedAt: '2026-12-01',
    paperType: 'Research',
    originalUrl: 'https://doi.org/10.9999/test.123?access_token=DO_NOT_UPLOAD',
    doi: 'https://doi.org/10.9999/TEST.123',
    abstract: 'fixture abstract',
    evidenceScope: 'abstract',
    matchedAuthor: '',
    relation: 'authored',
    analysis: {
      oneSentence: '安全的单句团队展示摘要。',
      background: '安全的研究背景。',
      scientificQuestion: '不应缺少团队投影。',
      findings: ['安全的发现。'],
      methodsAndEvidence: ['安全的方法。'],
      experimentIdeas: [],
      keywords: ['fixture', 'RNA'],
      score: 88,
      limitations: [],
    },
    sources: [{ provider: 'manual-import', url: 'https://mail.google.com/raw-secret', retrievedAt: '2026-12-01', fields: [], token: 'SOURCE_TOKEN_FORBIDDEN' }],
    metadataErrors: [],
    analysisSessionId: 'SESSION_ID_EXPORT_FORBIDDEN',
    read: false,
    favorite: false,
    shared: false,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    rawMail: 'RAW_MAIL_EXPORT_FORBIDDEN',
    settings: { gmailAddress: 'private-account@example.com', refreshToken: 'REFRESH_TOKEN_FORBIDDEN' },
    ...overrides,
  }
}
