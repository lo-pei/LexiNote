import type { SessionUser } from '@ln/types';
import { runAgent, type ChatTurn } from './agent/loop';
import type { AgentTrace, ChatSource } from './agent/types';

/**
 * 对话式首页的对外入口。
 *
 * 具体流程已迁到 `agent/loop.ts`（有界工具循环）；这里只保留稳定契约，
 * 免得路由与测试跟着内核一起改签名。`ChatSource` 也从 `agent/types` 转出，
 * 供工具账本、聊天存档与界面共用同一形状。
 */

export type { ChatSource, ChatTurn, AgentTrace };

export interface AssistantReply {
  /** on = 属于法律英语学习；off = 已礼貌回绝 */
  scope: 'on' | 'off';
  /** 这一轮是否拿到了站内证据（决定界面是否显示「出处」） */
  retrieved: boolean;
  /** model = 模型作答；offline = 模型失败，退成站内检索结果；local = 没调模型（预筛/空提问） */
  engine: 'model' | 'offline' | 'local';
  answer: string;
  sources: ChatSource[];
  /** 本次经过：轮次、协议、技能、工具、耗时。落库供「本次经过」面板展示 */
  trace: AgentTrace;
}

export async function askAssistant(input: {
  question: string;
  history: ChatTurn[];
  user: SessionUser;
  /** 随提问上传的材料，已由调用方按归属校验并取回正文 */
  attachments?: { name: string; text: string }[];
  /** 会话 id，只用于把各跳调用串进同一条日志 */
  threadId?: string;
  /** 用户在输入区点选的技能名；缺省由闸门自动挑选 */
  skill?: string;
}): Promise<AssistantReply> {
  return runAgent(input);
}