import type { DocKind } from '@ln/types';

/** 站内证据。编号 [n] 由账本分配，模型只能引用已经出现过的编号。 */
export interface ChatSource {
  id: string;
  title: string;
  href: string;
  kind: DocKind;
  label: string;
  snippet: string;
}

/** 一次工具调用的轨迹。只存参数摘要，不存正文。 */
export interface AgentToolStep {
  name: string;
  /** 参数摘要，最多 80 字 */
  args: string;
  ms: number;
  ok: boolean;
  /** 结果摘要，最多 80 字（如「命中 3 条」「读取 1600 字」） */
  note?: string;
  /** 这一轮是第几次模型调用（1–6，随思考强度） */
  round: number;
}

export interface AgentTrace {
  /** 实际发生的模型调用次数（含闸门那一跳就是 +1） */
  rounds: number;
  protocol: 'native' | 'json';
  skill: string | null;
  queries: string[];
  tools: AgentToolStep[];
  durationMs: number;
  /** 闸门判定的理由摘要，排查「为什么拒答」用 */
  gateReason?: string;
  /** 用户当时选的模式：仅问答（单轮直答）或自主（闸门 + 工具循环）。旧记录没有这一项，按自主处理 */
  mode?: 'qa' | 'agent';
}