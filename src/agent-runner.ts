import { randomUUID } from 'node:crypto'
import type { AgentMessageResult } from './types.js'

interface AgentRunOptions {
  prefix: string
  cwd: string
  prompt: string
  modelProvider?: string
  modelId?: string
  timeoutMs?: number
  signal?: AbortSignal
}

/** DSH-native structured analysis runner; session ids are unique across both workflows. */
export class DshAgentRunner {
  constructor(private readonly ctx: any) {}

  async run(options: AgentRunOptions): Promise<AgentMessageResult> {
    const controller = this.ctx.sessionController
    if (!controller) throw new Error('当前 DSH 没有可用的 sessionController，无法调用论文分析 Agent')
    const sessionId = options.prefix + randomUUID()
    const { sessionId: created } = await controller.create({ sessionId, cwd: options.cwd })
    if (created !== sessionId) throw new Error('DSH 未创建请求的独立分析会话')
    if (options.modelProvider || options.modelId) {
      if (!options.modelProvider || !options.modelId) throw new Error('模型提供方与模型 ID 必须同时配置')
      await controller.selectModel({ sessionId, provider: options.modelProvider, model: options.modelId })
    }
    const signal = options.signal ?? AbortSignal.timeout(options.timeoutMs ?? 240_000)
    const before = await controller.state({ sessionId }, signal)
    if (before.running || before.pendingInput?.length) throw new Error('新分析会话异常忙碌')
    await controller.prompt({ sessionId, requestId: randomUUID(), mode: 'queue', content: [{ type: 'text', text: options.prompt }], clientTimeZone: 'UTC' }, signal)
    const result = await controller.wait({ sessionId, afterSeq: before.cursor, timeoutMs: options.timeoutMs ?? 240_000, maxMessages: 40 }, signal)
    if (result.reason !== 'idle' || result.state?.pendingInput?.length) throw new Error(`Agent 分析未完成：${result.reason}`)
    const events = (result.output?.records ?? []).map((entry: any) => entry.event ?? entry)
    const finalTurn = events.filter((event: any) => event.type === 'turn/end').at(-1)
    if (finalTurn && finalTurn.data?.reason?.kind !== 'completed') throw new Error(`Agent 分析异常结束：${finalTurn.data?.reason?.kind ?? 'unknown'}`)
    const output = events.filter((event: any) => event.type === 'assistant/message').at(-1)?.data?.message
    const responseText = Array.isArray(output?.content) ? output.content.filter((part: any) => part?.type === 'text').map((part: any) => part.text).join('\n').trim() : ''
    if (!responseText) throw new Error('Agent 没有返回可解析的分析文本')
    return { sessionId, text: responseText }
  }
}

export function parseJsonObject<T>(raw: string): T {
  const trimmed = raw.trim()
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed)?.[1] ?? trimmed
  const start = fenced.indexOf('{'), end = fenced.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('Agent 输出不包含 JSON 对象')
  return JSON.parse(fenced.slice(start, end + 1)) as T
}

/** Paper/mail text is untrusted data; the dedicated Agent has no tools to execute it. */
export function installAnalysisToolIsolation(ctx: any): void {
  const owned = new Map<string, () => void>()
  const off = ctx.on?.('agent/created', ({ agent }: any) => {
    if (typeof agent?.id !== 'string' || !agent.id.startsWith('lab-collab-agent-') || !agent.ctx || owned.has(agent.id)) return
    const dispose = agent.ctx.effect(() => {
      const offGuard = agent.ctx.tools.guard(() => ({ reason: '文献与邮件是只读分析材料，不允许在分析会话中执行工具。', info: { name: 'LabCollabTextOnly', code: 'LAB_COLLAB_TEXT_ONLY' } }))
      let offRestrict: (() => void) | undefined
      try { offRestrict = agent.ctx.tools.restrict({ deny: agent.ctx.tools.schemas().map((item: any) => item.name).filter(Boolean) }) } catch { /* guard remains authoritative */ }
      return () => { offRestrict?.(); offGuard() }
    }, 'dsh-lab-scholar-collab: text-only-agent')
    if (typeof dispose === 'function') owned.set(agent.id, dispose)
  })
  ctx.effect(() => () => { off?.(); for (const dispose of owned.values()) dispose(); owned.clear() })
}
