'use client';

import Link from 'next/link';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { readEnterSend } from '@/lib/composer-pref';
import { insertSkillToken, skillLabel } from '@/lib/skill-mentions';
import { openSettings, SKILLS_CHANGED_EVENT } from './settings-events';

export interface ChatSource {
  id: string;
  title: string;
  href: string;
  kind: string;
  label: string;
  snippet: string;
}

interface TraceTool {
  name: string;
  args: string;
  ms: number;
  ok: boolean;
  note?: string;
  round: number;
}

interface AgentTrace {
  rounds: number;
  protocol: 'native' | 'json';
  skill: string | null;
  queries: string[];
  tools: TraceTool[];
  durationMs: number;
  gateReason?: string;
  mode?: 'qa' | 'agent';
}

interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sources?: ChatSource[];
  engine?: 'model' | 'offline' | 'local' | null;
  scope?: 'on' | 'off' | null;
  attachments?: { id: string; name: string }[];
  /** 本次经过（老消息为 null） */
  trace?: AgentTrace | null;
}

interface ThreadSummary {
  id: string;
  title: string;
  updatedAt: string;
  messageCount: number;
  preview: string;
}

interface Picked {
  id: string;
  name: string;
  chars: number;
}

export interface AiState {
  enabled: boolean;
  model: string | null;
  source: 'stored' | 'env' | null;
}

type ChatMode = 'qa' | 'agent';
type ThinkingLevel = 'low' | 'standard' | 'high';
type ContextWindow = 'short' | 'standard' | 'long';

interface QuickLink {
  name: string;
  url: string;
}

/** 首页需要从服务端带下来的偏好：模式、思考强度、上下文窗口、常用网站 */
export interface ComposerPrefs {
  mode: ChatMode;
  thinking: ThinkingLevel;
  contextWindow: ContextWindow;
  links: QuickLink[];
}

/** 一次最多带几份附件，与服务端 ATTACHMENT_MAX_COUNT 对齐 */
const MAX_FILES = 3;

/** 「+」菜单里三组分段选项的口径；hint 同时给 title 与读屏 */
const MODE_OPTIONS: { value: ChatMode; label: string; hint: string }[] = [
  { value: 'qa', label: '问答', hint: '直接回答：不检索站内资料、不调用工具、不给回答标出处' },
  { value: 'agent', label: '自主', hint: '像通常的助手：可先查站内资料、调用工具，再带着出处作答' },
];

const THINKING_OPTIONS: { value: ThinkingLevel; label: string; hint: string }[] = [
  { value: 'low', label: '低', hint: '更快：模型调用 2 轮，回答更短' },
  { value: 'standard', label: '标准', hint: '均衡：模型调用最多 4 轮' },
  { value: 'high', label: '高', hint: '更深入：模型调用最多 6 轮，会比较多几种理解' },
];

const CONTEXT_OPTIONS: { value: ContextWindow; label: string; hint: string }[] = [
  { value: 'short', label: '精简', hint: '带最近 2 轮对话进模型' },
  { value: 'standard', label: '标准', hint: '带最近 6 轮对话进模型' },
  { value: 'long', label: '长', hint: '带最近 12 轮对话进模型' },
];

/** 输入区技能目录的一项：只取渲染需要的三项 */
interface SkillOption {
  name: string;
  description: string;
  kind: 'AGENT' | 'USER';
}

/* ── 模型面板的数据形状（与 /api/ai/models 的 snapshot 对齐）──── */

interface CatalogModel {
  id: string;
  label: string;
  hint?: string;
}

interface CatalogProvider {
  id: string;
  name: string;
  kind: 'openai' | 'anthropic';
  baseUrl: string;
  keyHint: string;
  consoleUrl: string | null;
  keyOptional: boolean;
  hasKey: boolean;
  keyMask: string;
  models: CatalogModel[];
}

interface ModelSnapshot {
  providers: CatalogProvider[];
  selection: { mode: 'auto' | 'manual'; providerId: string | null; model: string | null };
  active: { providerId: string | null; model: string; kind: string; origin: string } | null;
  status: { enabled: boolean; model: string | null; source: 'stored' | 'env' | null; providerId?: string | null };
}

type ModelPostResult = ModelSnapshot & { saved?: boolean; probe?: { ok: boolean; message: string } | null };

const fmtTime = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  if (sameDay) return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
};

const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
};

const validLink = (url: string): boolean => /^https?:\/\/[^\s]+$/i.test(url);

/* 语音输入走浏览器自带的识别接口（Chrome / Edge 的 Web Speech）。
   DOM 的类型定义里没有这几个成员，按实际用到的最小面自己声明。 */
interface SpeechResultLike {
  readonly length: number;
  readonly [index: number]: { readonly transcript: string };
}

interface SpeechResultListLike {
  readonly length: number;
  readonly [index: number]: SpeechResultLike;
}

interface SpeechRecognitionEventLike extends Event {
  readonly resultIndex: number;
  readonly results: SpeechResultListLike;
}

interface SpeechRecognitionLike extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onend: (() => void) | null;
  onerror: ((event: Event & { readonly error?: string }) => void) | null;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

const getSpeechRecognition = (): SpeechRecognitionCtor | null => {
  if (typeof window === 'undefined') return null;
  const scope = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
};

/* 侧栏在宽屏是并排的常驻栏，点选对话后不收；窄屏是抽屉，选完就收起。
   数值与 globals.css 里侧栏的媒体查询保持一致。 */
const wideSidebar = (): boolean =>
  typeof window !== 'undefined' && window.matchMedia('(min-width: 1080px)').matches;

/** 菜单里的一组分段选项：标签在左，短按钮排在右 */
function SegRow({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: string; label: string; hint: string }[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="chat__pref">
      <span className="chat__preflabel">{label}</span>
      <div className="chat__seg" role="group" aria-label={label}>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            className={`chat__segbtn${option.value === value ? ' chat__segbtn--on' : ''}`}
            title={option.hint}
            aria-pressed={option.value === value}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * 对话式首页。
 *
 * 三件事在服务端：判断相关性、决定要不要检索、检索与作答（`/api/chat`）。
 * 会话本身也落在服务端（`chat_threads` / `chat_messages`），
 * 于是「历史对话」才有可能重命名与删除。
 *
 * 输入区的分工（本轮改版）：
 * - 左下角「+」= 添加入口：附件、技能（在光标处插入 @短名）、模式、
 *   常用网站，以及思考强度 / 上下文窗口两枚快捷偏好；
 * - 右下角依次是模型（默认自动）、语音、发送——语音贴着发送，模型再往左；
 * - 模型面板本身就完成配置：点模型 → 只填 API Key；也有自定义模型入口。
 *   旧版的「去配置 AI 接口」话术与整页门禁都已撤掉。
 */
export function ChatHome({
  name,
  ai,
  showTrace,
  initial,
}: {
  name: string;
  ai: AiState;
  /** 来自账号偏好；false 时回答下方的「本次经过」整块不渲染 */
  showTrace: boolean;
  initial: ComposerPrefs;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [threadId, setThreadId] = useState<string | null>(null);
  /** 历史对话侧栏：宽屏是并排的左栏，窄屏是从左侧滑入的抽屉 */
  const [sideOpen, setSideOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [picked, setPicked] = useState<Picked[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [enterSends, setEnterSends] = useState(true);
  const [renaming, setRenaming] = useState<{ id: string; value: string } | null>(null);
  const [skills, setSkills] = useState<SkillOption[]>([]);

  /* 模型可用性在本页就可变：在模型面板里启用成功后就地放开发送，不用刷新 */
  const [aiState, setAiState] = useState<AiState>(ai);

  /* 快捷偏好：本地先生效，再异步落库；落库失败不挡这一轮 */
  const [mode, setMode] = useState<ChatMode>(initial.mode);
  const [thinking, setThinking] = useState<ThinkingLevel>(initial.thinking);
  const [contextWindow, setContextWindow] = useState<ContextWindow>(initial.contextWindow);
  const [links, setLinks] = useState<QuickLink[]>(initial.links);
  const [linkForm, setLinkForm] = useState({ name: '', url: '' });
  const [linkError, setLinkError] = useState('');

  const [plusOpen, setPlusOpen] = useState(false);
  /** + 菜单的层：根层、技能列表、常用网站 */
  const [plusView, setPlusView] = useState<'root' | 'skills' | 'sites'>('root');
  const [modelOpen, setModelOpen] = useState(false);
  /** 输入区上方的弹层默认向上开；上方不够放下时改成向下（空态输入区居中时常见） */
  const [menuDown, setMenuDown] = useState(false);

  /* 模型面板：目录数据懒加载 + 三种视图 */
  const [modelData, setModelData] = useState<ModelSnapshot | null>(null);
  const [modelView, setModelView] = useState<'list' | 'custom' | { providerId: string; modelId: string }>('list');
  const [keyDraft, setKeyDraft] = useState('');
  const [customForm, setCustomForm] = useState({ baseUrl: '', model: '', apiKey: '' });
  const [modelBusy, setModelBusy] = useState('');
  const [modelMsg, setModelMsg] = useState('');
  const [modelMsgTone, setModelMsgTone] = useState<'' | 'ok' | 'err'>('');

  /** 语音输入：浏览器支持的识别接口，开始时把当前草稿当底稿，识别结果往后接 */
  const [listening, setListening] = useState(false);
  const [voiceReady, setVoiceReady] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const composerRef = useRef<HTMLDivElement>(null);
  const voiceRef = useRef<SpeechRecognitionLike | null>(null);
  const voiceBaseRef = useRef('');

  const empty = messages.length === 0;
  /* 提示只指去路，不做「去配置接口」这种把责任推给用户的话术 */
  const unavailableText = '还没选择模型：点输入框右下角的模型按钮，选一个供应商、粘贴 API Key 即可。';

  /* 偏好落库：只传改动的字段，服务端按字段合并 */
  const savePrefs = useCallback((patch: Record<string, unknown>) => {
    void fetch('/api/prefs', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    }).catch(() => {
      // 本地已经生效；这次没存上，下次改动会再写一遍
    });
  }, []);

  const loadThreads = useCallback(async () => {
    try {
      const response = await fetch('/api/chat/threads');
      const payload = (await response.json()) as { data?: { threads: ThreadSummary[] } };
      if (response.ok && payload.data) setThreads(payload.data.threads);
    } catch {
      // 列表拉不到不影响正在进行的对话
    }
  }, []);

  // 历史对话与模型是否配置无关：接口没接上时也要能翻旧账
  useEffect(() => {
    void loadThreads();
  }, [loadThreads]);

  /* 技能目录在服务端按人过滤（启用的内置 + 本人个人技能）。
     设置弹窗里启用 / 停用技能后会广播 SKILLS_CHANGED_EVENT，这里跟着刷新。 */
  useEffect(() => {
    const load = async () => {
      try {
        const response = await fetch('/api/chat/skills');
        const payload = (await response.json()) as { data?: { skills: SkillOption[] } };
        if (!response.ok || !payload.data) return;
        setSkills(payload.data.skills);
      } catch {
        // 目录拿不到只是不能从菜单插技能，不挡发问
      }
    };
    void load();
    window.addEventListener(SKILLS_CHANGED_EVENT, load);
    return () => window.removeEventListener(SKILLS_CHANGED_EVENT, load);
  }, []);

  // 回车发送是设备级偏好，存 localStorage；设置页改完回到首页即生效
  useEffect(() => {
    setEnterSends(readEnterSend());
  }, []);

  // 语音按钮按浏览器能力显示：不支持 Web Speech 的浏览器干脆不出现，免得点了没反应
  useEffect(() => {
    setVoiceReady(Boolean(getSpeechRecognition()));
  }, []);

  // 侧栏开着时按 Esc 收起（输入区弹层的 Esc 由另一段处理）
  useEffect(() => {
    if (!sideOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSideOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [sideOpen]);

  // 页面卸载时别让识别在后台继续跑
  useEffect(() => {
    return () => {
      voiceRef.current?.abort();
      voiceRef.current = null;
    };
  }, []);

  // 点面板以外或按 Esc 关掉所有弹层
  useEffect(() => {
    if (!modelOpen && !plusOpen) return;
    const closeAll = () => {
      setModelOpen(false);
      setPlusOpen(false);
    };
    const onPointer = (event: PointerEvent) => {
      if (!composerRef.current?.contains(event.target as Node)) closeAll();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeAll();
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [modelOpen, plusOpen]);

  // 输入框跟着内容长高：空态一行半，长问题最多到 160px 再内部滚动
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [draft]);

  // 新消息进来后滚到底：对话区本身不滚动（页面滚），所以两处都推一下。
  // 空态不推——窄屏上侧栏是页首的横条，刚进页面就滚到最底会把它顶出视口。
  useEffect(() => {
    if (!messages.length && !busy) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
    window.scrollTo({ top: document.documentElement.scrollHeight });
  }, [messages, busy]);

  const openThread = async (id: string) => {
    stopVoice();
    if (!wideSidebar()) setSideOpen(false);
    setError('');
    try {
      const response = await fetch(`/api/chat/threads/${id}`);
      const payload = (await response.json()) as {
        data?: { thread: { id: string; title: string }; messages: Message[] };
        error?: { message: string } | null;
      };
      if (!response.ok || !payload.data) throw new Error(payload.error?.message ?? '打不开这段对话。');
      setThreadId(payload.data.thread.id);
      setMessages(payload.data.messages);
      setPicked([]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '打不开这段对话。');
    }
  };

  const newThread = () => {
    stopVoice();
    setThreadId(null);
    setMessages([]);
    setPicked([]);
    setDraft('');
    setError('');
    setNotice('');
    if (!wideSidebar()) setSideOpen(false);
    inputRef.current?.focus();
  };

  /** 改名：先乐观收起输入框，再落库；失败就保持旧名，下次列表刷新自会对齐 */
  const rename = async (id: string, value: string) => {
    const title = value.trim().slice(0, 60);
    setRenaming(null);
    if (!title) return;
    const current = threads.find((item) => item.id === id);
    if (current?.title === title) return;
    try {
      const response = await fetch(`/api/chat/threads/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title }),
      });
      if (!response.ok) return;
      setThreads((prev) => prev.map((item) => (item.id === id ? { ...item, title } : item)));
    } catch {
      // 网络断了就维持原样
    }
  };

  /** 删除：从列表里拿掉；删的是当前这段就回到空态 */
  const remove = async (id: string) => {
    try {
      const response = await fetch(`/api/chat/threads/${id}`, { method: 'DELETE' });
      if (!response.ok) return;
      setThreads((prev) => prev.filter((item) => item.id !== id));
      if (threadId === id) {
        setThreadId(null);
        setMessages([]);
        setPicked([]);
        setError('');
        setNotice('');
      }
    } catch {
      // 没删掉就保持原样，用户可再点一次
    }
  };

  /** 弹层向上开时最多要 340px（约 320 高度 + 间距）；不够且下方更宽裕就改为向下 */
  const measureMenuDir = () => {
    const el = composerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceAbove = rect.top;
    const spaceBelow = window.innerHeight - rect.bottom;
    setMenuDown(spaceAbove < 340 && spaceBelow > spaceAbove);
  };

  const openPlusMenu = (view: 'root' | 'skills' | 'sites' = 'root') => {
    measureMenuDir();
    setModelOpen(false);
    setLinkError('');
    setPlusView(view);
    setPlusOpen(true);
  };

  /* ── 技能：点击后插进草稿的光标处，而不是整条点选 ──────────── */

  const insertSkill = (skillName: string) => {
    const el = inputRef.current;
    const position = el && typeof el.selectionStart === 'number' ? el.selectionStart : draft.length;
    const { next, cursor } = insertSkillToken(draft, position, skillLabel(skillName));
    setDraft(next);
    setPlusOpen(false);
    // 受控输入框在重渲染后光标会跳到末尾；等这一帧画完再收回插入点之后
    requestAnimationFrame(() => {
      const node = inputRef.current;
      if (!node) return;
      node.focus();
      node.setSelectionRange(cursor, cursor);
    });
  };

  /* ── 常用网站：整体替换保存；空数组也是有效选择 ─────────────── */

  const addLink = () => {
    const linkName = linkForm.name.trim().slice(0, 24);
    const url = linkForm.url.trim().slice(0, 300);
    if (!linkName) {
      setLinkError('给这个网站起个短名字。');
      return;
    }
    if (!validLink(url)) {
      setLinkError('链接需要以 http:// 或 https:// 开头。');
      return;
    }
    if (links.length >= 12) {
      setLinkError('最多 12 个，先删一个再添加。');
      return;
    }
    const next = [...links, { name: linkName, url }];
    setLinks(next);
    setLinkForm({ name: '', url: '' });
    setLinkError('');
    savePrefs({ links: next });
  };

  const removeLink = (index: number) => {
    const next = links.filter((_link, order) => order !== index);
    setLinks(next);
    savePrefs({ links: next });
  };

  /* ── 模型目录与启用 ──────────────────────────────────────── */

  const applySnapshot = useCallback((snapshot: ModelSnapshot) => {
    setModelData(snapshot);
    setAiState({ enabled: snapshot.status.enabled, model: snapshot.status.model, source: snapshot.status.source });
  }, []);

  const refreshModels = useCallback(async () => {
    try {
      const response = await fetch('/api/ai/models');
      const payload = (await response.json()) as { data?: ModelSnapshot };
      if (response.ok && payload.data) applySnapshot(payload.data);
    } catch {
      // 拉不到就沿用旧数据；面板里点任何按钮都会再试
    }
  }, [applySnapshot]);

  // 进页面先取一次：模型胶囊要立刻显示「自动」，面板打开也不用等
  useEffect(() => {
    void refreshModels();
  }, [refreshModels]);

  const postModels = async (body: Record<string, unknown>): Promise<ModelPostResult> => {
    const response = await fetch('/api/ai/models', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const payload = (await response.json()) as {
      data?: ModelPostResult;
      error?: { message: string } | null;
    };
    if (!response.ok || !payload.data) throw new Error(payload.error?.message ?? '操作失败，请稍后再试。');
    applySnapshot(payload.data);
    return payload.data;
  };

  const openKeyView = (providerId: string, modelId: string) => {
    setModelView({ providerId, modelId });
    setKeyDraft('');
    setModelMsg('');
    setModelMsgTone('');
  };

  const activateModel = async (provider: CatalogProvider, model: CatalogModel) => {
    // 没有密钥先去填；本地 Ollama 这类允许空密钥的直接启用
    if (!provider.hasKey && !provider.keyOptional) {
      openKeyView(provider.id, model.id);
      return;
    }
    const rowKey = `${provider.id}:${model.id}`;
    setModelBusy(rowKey);
    setModelMsg('');
    setModelMsgTone('');
    try {
      const data = await postModels({ action: 'activate', providerId: provider.id, model: model.id });
      if (data.saved) {
        setModelOpen(false);
      } else {
        setModelMsgTone('err');
        setModelMsg(data.probe?.message ?? '启用失败，请检查配置。');
      }
    } catch (cause) {
      setModelMsgTone('err');
      setModelMsg(cause instanceof Error ? cause.message : '启用失败，请稍后再试。');
    } finally {
      setModelBusy('');
    }
  };

  const chooseAuto = async () => {
    setModelBusy('auto');
    setModelMsg('');
    setModelMsgTone('');
    try {
      await postModels({ action: 'auto' });
      setModelOpen(false);
    } catch (cause) {
      setModelMsgTone('err');
      setModelMsg(cause instanceof Error ? cause.message : '切换失败，请稍后再试。');
    } finally {
      setModelBusy('');
    }
  };

  const submitKey = async (action: 'activate' | 'test') => {
    if (typeof modelView === 'string') return;
    const provider = modelData?.providers.find((item) => item.id === modelView.providerId);
    const model = provider?.models.find((item) => item.id === modelView.modelId) ?? provider?.models[0];
    if (!provider || !model) return;
    const apiKey = keyDraft.trim();
    if (!apiKey && !provider.hasKey) {
      setModelMsgTone('err');
      setModelMsg('请先粘贴 API Key。');
      return;
    }
    setModelBusy(action === 'test' ? 'test' : 'key');
    setModelMsg('');
    setModelMsgTone('');
    try {
      const data = await postModels({
        action,
        providerId: provider.id,
        model: model.id,
        apiKey: apiKey || undefined,
      });
      if (action === 'test') {
        setModelMsgTone(data.probe?.ok ? 'ok' : 'err');
        setModelMsg(data.probe?.message ?? '没有拿到测试结果。');
        return;
      }
      if (data.saved) {
        setModelOpen(false);
      } else {
        setModelMsgTone('err');
        setModelMsg(data.probe?.message ?? '启用失败，请检查密钥。');
      }
    } catch (cause) {
      setModelMsgTone('err');
      setModelMsg(cause instanceof Error ? cause.message : '连接失败，请稍后再试。');
    } finally {
      setModelBusy('');
    }
  };

  const removeKey = async (providerId: string) => {
    setModelBusy('remove');
    setModelMsg('');
    setModelMsgTone('');
    try {
      await postModels({ action: 'remove-key', providerId });
      setModelView('list');
      setKeyDraft('');
      setModelMsgTone('ok');
      setModelMsg('密钥已删除。');
    } catch (cause) {
      setModelMsgTone('err');
      setModelMsg(cause instanceof Error ? cause.message : '删除失败，请稍后再试。');
    } finally {
      setModelBusy('');
    }
  };

  const submitCustom = async (action: 'activate' | 'test') => {
    const baseUrl = customForm.baseUrl.trim();
    const model = customForm.model.trim();
    const apiKey = customForm.apiKey.trim();
    if (!baseUrl || !model) {
      setModelMsgTone('err');
      setModelMsg('Base URL 与模型名称都要填。');
      return;
    }
    setModelBusy(action === 'test' ? 'test' : 'custom');
    setModelMsg('');
    setModelMsgTone('');
    try {
      const data = await postModels({ action, providerId: 'custom', baseUrl, model, apiKey: apiKey || undefined });
      if (action === 'test') {
        setModelMsgTone(data.probe?.ok ? 'ok' : 'err');
        setModelMsg(data.probe?.message ?? '没有拿到测试结果。');
        return;
      }
      if (data.saved) {
        setModelOpen(false);
      } else {
        setModelMsgTone('err');
        setModelMsg(data.probe?.message ?? '启用失败，请检查配置。');
      }
    } catch (cause) {
      setModelMsgTone('err');
      setModelMsg(cause instanceof Error ? cause.message : '连接失败，请稍后再试。');
    } finally {
      setModelBusy('');
    }
  };

  /* ── 语音输入 ────────────────────────────────────────────── */

  /** 主动停掉识别：先摘掉回调再 stop，免得停止瞬间的最后一条结果
     在发送或重开对话后把旧话又塞回输入框 */
  const stopVoice = useCallback(() => {
    const recognition = voiceRef.current;
    if (recognition) {
      recognition.onresult = null;
      recognition.onend = null;
      recognition.onerror = null;
      recognition.stop();
      voiceRef.current = null;
    }
    setListening(false);
  }, []);

  /* 语音输入：把识别结果接在开始时的草稿后面。
     continuous + interimResults：一边说一边把整段文字刷新进输入框，
     再说一句就往后再长，不会每句清空重来。 */
  const toggleVoice = () => {
    if (listening) {
      stopVoice();
      return;
    }
    const Ctor = getSpeechRecognition();
    if (!Ctor) return;

    setError('');
    setNotice('');
    const recognition = new Ctor();
    recognition.lang = 'zh-CN';
    recognition.continuous = true;
    recognition.interimResults = true;
    voiceBaseRef.current = draft;

    recognition.onresult = (event) => {
      let text = '';
      for (let i = 0; i < event.results.length; i += 1) {
        text += event.results[i]?.[0]?.transcript ?? '';
      }
      const base = voiceBaseRef.current;
      setDraft(base ? `${base}${base.endsWith(' ') ? '' : ' '}${text}` : text);
    };
    recognition.onend = () => {
      voiceRef.current = null;
      setListening(false);
      inputRef.current?.focus();
    };
    recognition.onerror = (event) => {
      voiceRef.current = null;
      setListening(false);
      if (event.error && event.error !== 'aborted' && event.error !== 'no-speech') {
        setError(
          event.error === 'not-allowed' || event.error === 'service-not-allowed'
            ? '浏览器拦下了麦克风。允许本站使用麦克风后再试。'
            : '语音识别没能开始，稍后再试，或直接打字。',
        );
      }
    };

    voiceRef.current = recognition;
    setListening(true);
    try {
      recognition.start();
    } catch {
      voiceRef.current = null;
      setListening(false);
    }
  };

  const pickFiles = async (files: FileList | null) => {
    if (!files?.length || uploading) return;
    if (!aiState.enabled) {
      setNotice(unavailableText);
      return;
    }
    const room = MAX_FILES - picked.length;
    if (room <= 0) {
      setError(`一次最多带 ${MAX_FILES} 份附件。`);
      return;
    }
    const list = Array.from(files).slice(0, room);
    const form = new FormData();
    for (const file of list) form.append('files', file);

    setUploading(true);
    setError('');
    try {
      const response = await fetch('/api/chat/attachments', { method: 'POST', body: form });
      const payload = (await response.json()) as {
        data?: { attachments: Picked[] };
        error?: { message: string } | null;
      };
      if (!response.ok || !payload.data) throw new Error(payload.error?.message ?? '文件解析失败。');
      setPicked((prev) => [...prev, ...payload.data!.attachments]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '文件解析失败。');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const send = useCallback(async () => {
    const question = draft.trim();
    if ((!question && !picked.length) || busy || uploading) return;
    if (!aiState.enabled) {
      setNotice(unavailableText);
      return;
    }
    stopVoice();
    setError('');
    setNotice('');
    setDraft('');

    // 乐观插入：让用户立刻看到自己说了什么，服务端回来后再用真实 id 替换
    const localId = `local-${Date.now()}`;
    const mine: Message = {
      id: localId,
      role: 'user',
      content: question || '（上传了材料）',
      attachments: picked.map((item) => ({ id: item.id, name: item.name })),
    };
    setMessages((prev) => [...prev, mine]);
    setBusy(true);

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          threadId: threadId ?? undefined,
          question,
          attachmentIds: picked.map((item) => item.id),
        }),
      });
      const payload = (await response.json()) as {
        data?: {
          thread: { id: string; title: string };
          userMessage: Message;
          assistantMessage: Message;
        };
        error?: { message: string } | null;
      };
      if (!response.ok || !payload.data) throw new Error(payload.error?.message ?? '提问失败，请稍后再试。');

      const saved = payload.data;
      setThreadId(saved.thread.id);
      setMessages((prev) => [
        ...prev.map((item) => (item.id === localId ? saved.userMessage : item)),
        saved.assistantMessage,
      ]);
      setPicked([]);
      void loadThreads();
    } catch (cause) {
      setMessages((prev) => prev.filter((item) => item.id !== localId));
      // 附件没发出去就别丢，用户还能改一下再发
      setDraft(question);
      setError(cause instanceof Error ? cause.message : '提问失败，请稍后再试。');
    } finally {
      setBusy(false);
    }
  }, [aiState.enabled, busy, draft, loadThreads, picked, stopVoice, threadId, unavailableText, uploading]);

  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // 空白输入框里敲「/」直接打开技能列表，不在正文里留下斜杠
    if (event.key === '/' && !draft) {
      event.preventDefault();
      openPlusMenu('skills');
      return;
    }
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    // 关掉「回车发送」后，回车只是换行；发送仍可点按钮
    if (!enterSends) return;
    event.preventDefault();
    void send();
  };

  /* 模型胶囊上的字：自动优先；手动时显示模型名；都没配就请用户选 */
  const chipLabel = !aiState.enabled
    ? '选择模型'
    : modelData?.selection.mode === 'auto'
      ? '自动'
      : (aiState.model ?? modelData?.selection.model ?? '已选模型');

  const activeLine = modelData?.active
    ? `${modelData.active.model}${modelData.selection.mode === 'auto' ? ' · 自动' : ''}`
    : null;

  const keyProvider =
    typeof modelView === 'object' && modelData
      ? (modelData.providers.find((item) => item.id === modelView.providerId) ?? null)
      : null;
  const keyModel = keyProvider
    ? ((typeof modelView === 'object' && keyProvider.models.find((item) => item.id === modelView.modelId)) ||
      keyProvider.models[0] ||
      null)
    : null;

  return (
    <div className={`chat${empty ? ' chat--empty' : ''}`}>
      {empty ? null : <h1 className="sr-only">对话首页</h1>}

      {/* 窄屏打开侧栏时压一层可点的遮罩；宽屏侧栏并排常驻，遮罩与关闭钮都不出现 */}
      {sideOpen ? (
        <button type="button" className="chat__scrim" aria-label="收起历史对话" onClick={() => setSideOpen(false)} />
      ) : null}

      <aside className="chat__side" id="chat-history" aria-label="历史对话">
        <div className="chat__sidehead">
          <p className="chat__sidetitle">
            历史对话
            {threads.length ? <span className="chat__barcount">{threads.length}</span> : null}
          </p>
          <button type="button" className="chat__sideclose" aria-label="收起历史对话" onClick={() => setSideOpen(false)}>
            <svg viewBox="0 0 14 14" width="12" height="12" aria-hidden="true" focusable="false">
              <path d="M3.6 3.6l6.8 6.8M10.4 3.6l-6.8 6.8" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        <button type="button" className="chat__newbtn" onClick={newThread}>
          <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" focusable="false">
            <path d="M8 3.2v9.6M3.2 8h9.6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          新对话
        </button>
        {threads.length ? (
          <ul className="chat__threads">
            {threads.map((item) => (
              <li key={item.id} className={`chat__thread${item.id === threadId ? ' chat__thread--on' : ''}`}>
                {renaming?.id === item.id ? (
                  <input
                    className="chat__rename"
                    value={renaming.value}
                    autoFocus
                    aria-label="重命名对话"
                    onChange={(event) => setRenaming({ id: item.id, value: event.target.value })}
                    onBlur={() => rename(item.id, renaming.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') void rename(item.id, renaming.value);
                      if (event.key === 'Escape') setRenaming(null);
                    }}
                  />
                ) : (
                  <button type="button" className="chat__threadopen" onClick={() => void openThread(item.id)}>
                    <span className="chat__threadtitle">{item.title}</span>
                    <span className="chat__threadmeta">
                      {fmtTime(item.updatedAt)}
                      {item.messageCount ? ` · ${item.messageCount} 条` : ''}
                    </span>
                    {item.preview ? <span className="chat__threadpreview">{item.preview}</span> : null}
                  </button>
                )}
                <span className="chat__threadacts">
                  <button
                    type="button"
                    className="chat__threadact"
                    aria-label={`重命名「${item.title}」`}
                    onClick={() => setRenaming({ id: item.id, value: item.title })}
                  >
                    改名
                  </button>
                  <button
                    type="button"
                    className="chat__threadact chat__threadact--danger"
                    aria-label={`删除「${item.title}」`}
                    onClick={() => void remove(item.id)}
                  >
                    删除
                  </button>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="chat__sideempty">还没有历史对话。问过的问题会留在这里，可重命名或删除。</p>
        )}
      </aside>

      <div className="chat__mainview">
        <div className="chat__bar">
          <button
            type="button"
            className="ln-btn ln-btn--quiet ln-btn--sm"
            aria-expanded={sideOpen}
            aria-controls="chat-history"
            onClick={() => {
              if (!sideOpen) void loadThreads();
              setSideOpen((value) => !value);
            }}
          >
            历史对话
            {threads.length ? <span className="chat__barcount">{threads.length}</span> : null}
          </button>
          {/* 模型状态不再常驻：配没配好已经由输入区的提示说清楚，
              这里只留「重开一段」——对话展开后才出现 */}
          {empty ? null : (
            <button type="button" className="ln-btn ln-btn--quiet ln-btn--sm" onClick={newThread}>
              新对话
            </button>
          )}
        </div>

      <div className="chat__scroll" ref={scrollRef}>
        <div className="chat__inner">
          {empty ? (
            <div className="chat__welcome">
              <h1 className="chat__hello">{name}，今天想读点什么？</h1>
            </div>
          ) : (
            <ol className="chat__list" aria-live="polite">
              {messages.map((item) =>
                item.role === 'user' ? (
                  <li className="chat__turn chat__turn--me" key={item.id}>
                    <div className="chat__bubble">
                      {item.attachments?.length ? (
                        <span className="chat__bubblefiles">
                          {item.attachments.map((file) => (
                            <span className="chat__bubblefile" key={file.id}>
                              {file.name}
                            </span>
                          ))}
                        </span>
                      ) : null}
                      {item.content}
                    </div>
                  </li>
                ) : (
                  <li className="chat__turn chat__turn--ai" key={item.id}>
                    <div className="chat__answer">
                      {item.scope === 'off' ? <span className="chat__tag">不在范围内</span> : null}
                      <p className="chat__text">{item.content}</p>

                      {item.sources?.length ? (
                        <div className="chat__sources">
                          <p className="chat__sources-label">出处</p>
                          <ul>
                            {item.sources.map((source, index) => (
                              <li key={source.id}>
                                <Link href={source.href}>
                                  <span className="chat__sourceno">[{index + 1}]</span>
                                  <span className="chat__sourcetitle">{source.title}</span>
                                  <span className="chat__sourcekind">{source.label}</span>
                                </Link>
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}

                      {showTrace && item.trace ? (
                        <details className="chat__trace">
                          <summary className="chat__tracesum">
                            本次经过 · {item.trace.rounds} 轮 · {(item.trace.durationMs / 1000).toFixed(1)} 秒
                            {item.trace.mode === 'qa' ? ' · 仅问答' : ''}
                            {item.trace.skill ? ` · 技能「${item.trace.skill}」` : ''}
                          </summary>
                          <div className="chat__tracebody">
                            <p className="chat__traceq">
                              工具协议：{item.trace.protocol === 'native' ? '原生工具调用' : 'JSON 回退'}
                              {item.trace.gateReason ? `；闸门：${item.trace.gateReason}` : ''}
                            </p>
                            {item.trace.queries.length ? (
                              <p className="chat__traceq">检索词：{item.trace.queries.join('、')}</p>
                            ) : null}
                            {item.trace.tools.length ? (
                              <ul className="chat__tracetools">
                                {item.trace.tools.map((tool, index) => (
                                  <li key={`${tool.name}-${index}`}>
                                    <span className="chat__tracetool">{tool.name}</span>
                                    <span className="chat__tracetoolmeta">
                                      第 {tool.round} 轮 · {tool.ms} ms · {tool.ok ? '成功' : '未成功'}
                                    </span>
                                    {tool.args ? <span className="chat__tracetoolargs">{tool.args}</span> : null}
                                  </li>
                                ))}
                              </ul>
                            ) : (
                              <p className="chat__traceq">这一轮没有调用站内工具。</p>
                            )}
                          </div>
                        </details>
                      ) : null}

                      {/* 降级的说明现在写在正文第一句（含错误码），
                          这里再补一句「模型未参与作答」就是同义反复。
                          出处列表本身已经说明了资料从哪来。 */}
                    </div>
                  </li>
                ),
              )}

              {busy ? (
                <li className="chat__turn chat__turn--ai">
                  <p className="chat__thinking" aria-live="polite">
                    <span className="chat__dot" />
                    <span className="chat__dot" />
                    <span className="chat__dot" />
                    正在查资料、组织回答
                  </p>
                </li>
              ) : null}
            </ol>
          )}

          {error ? <p className="chat__error">{error}</p> : null}
        </div>
      </div>

      <div className="chat__dock">
        {/* 未选择模型时给一句去路；真正可配置的入口就是右下角的模型按钮 */}
        {notice ? (
          <p className="chat__notice" role="status">
            <span>{notice}</span>
          </p>
        ) : null}

        {picked.length ? (
          <ul className="chat__files">
            {picked.map((file) => (
              <li className="chat__file" key={file.id}>
                <span className="chat__filename">{file.name}</span>
                <span className="chat__filechars">{file.chars.toLocaleString('zh-CN')} 字</span>
                <button
                  type="button"
                  className="chat__filedrop"
                  aria-label={`移除 ${file.name}`}
                  onClick={() => setPicked((prev) => prev.filter((item) => item.id !== file.id))}
                >
                  {/* 原来这个位置是一个「×」字符：字体里的乘号，字重和基线跟着字号走，
                      和全站的 1.4px 描边图标不是一套；顺带一个 13px 的字也撑不出点击区。 */}
                  <svg viewBox="0 0 14 14" width="12" height="12" aria-hidden="true" focusable="false">
                    <path
                      d="M3.6 3.6l6.8 6.8M10.4 3.6l-6.8 6.8"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                    />
                  </svg>
                </button>
              </li>
            ))}
          </ul>
        ) : null}

        <div className="chat__composer" ref={composerRef}>
          <input
            ref={fileRef}
            type="file"
            className="chat__fileinput"
            multiple
            accept=".txt,.md,.markdown,.csv,.tsv,.json,.docx"
            onChange={(event) => void pickFiles(event.target.files)}
          />

          <textarea
            ref={inputRef}
            className="chat__input"
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
              if (notice) setNotice('');
            }}
            onKeyDown={onKeyDown}
            placeholder={
              !aiState.enabled
                ? '还没选择模型 · 阅读、检索与复习不受影响'
                : uploading
                  ? '正在解析文件…'
                  : '描述你想读的、想问的；点 + 插入技能'
            }
            aria-label="提问"
            rows={1}
            spellCheck={false}
          />

          <div className="chat__tools">
            <div className="chat__pluswrap">
              <button
                type="button"
                className="chat__plus"
                aria-label="添加附件、技能、模式与常用网站"
                aria-expanded={plusOpen}
                aria-controls="chat-plus-menu"
                title="添加"
                onClick={() => {
                  if (plusOpen) {
                    setPlusOpen(false);
                    return;
                  }
                  openPlusMenu('root');
                }}
              >
                <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                  <path d="M8 3.6v8.8M3.6 8h8.8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                </svg>
              </button>

              {plusOpen ? (
                <div
                  className={`chat__menu${menuDown ? ' chat__menu--down' : ''}`}
                  id="chat-plus-menu"
                  role="group"
                  aria-label="添加"
                >
                  {plusView === 'root' ? (
                    <>
                      <p className="chat__menugroup">添加</p>
                      <button
                        type="button"
                        className="chat__menubtn"
                        disabled={uploading || busy || picked.length >= MAX_FILES}
                        onClick={() => {
                          setPlusOpen(false);
                          if (!aiState.enabled) {
                            setNotice(unavailableText);
                            return;
                          }
                          fileRef.current?.click();
                        }}
                      >
                        <span className="chat__menuicon" aria-hidden="true">
                          <svg viewBox="0 0 24 24" width="14" height="14">
                            <path
                              d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        </span>
                        <span className="chat__menutext">
                          <span className="chat__menuname">上传附件</span>
                          <span className="chat__menudesc">
                            {uploading
                              ? '正在解析文件…'
                              : busy
                                ? '回答生成中，稍后再添加'
                                : picked.length >= MAX_FILES
                                  ? `已选满 ${MAX_FILES} 份，先移除一份再添加`
                                  : 'txt / md / docx，单份 2MB 以内，最多 3 份'}
                          </span>
                        </span>
                      </button>

                      <button type="button" className="chat__menubtn" onClick={() => setPlusView('skills')}>
                        <span className="chat__menuicon" aria-hidden="true">
                          <svg viewBox="0 0 16 16" width="14" height="14">
                            <path
                              d="M8 2.2c.55 2.61 2.19 4.25 4.8 4.8-2.61.55-4.25 2.19-4.8 4.8-.55-2.61-2.19-4.25-4.8-4.8 2.61-.55 4.25-2.19 4.8-4.8Z"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.3"
                              strokeLinejoin="round"
                            />
                          </svg>
                        </span>
                        <span className="chat__menutext">
                          <span className="chat__menuname">使用技能</span>
                          <span className="chat__menudesc">在光标处插入 @技能；只作用于它后面那段文字</span>
                        </span>
                        <span className="chat__menucheck" aria-hidden="true">
                          <svg viewBox="0 0 12 12" width="10" height="10">
                            <path
                              d="m4.2 2.6 3.3 3.4-3.3 3.4"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.4"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        </span>
                      </button>

                      <button type="button" className="chat__menubtn" onClick={() => setPlusView('sites')}>
                        <span className="chat__menuicon" aria-hidden="true">
                          <svg viewBox="0 0 16 16" width="14" height="14">
                            <circle cx="8" cy="8" r="5.4" fill="none" stroke="currentColor" strokeWidth="1.3" />
                            <path
                              d="M2.6 8h10.8M8 2.6c1.6 1.5 2.4 3.3 2.4 5.4S9.6 12 8 13.4C6.4 11.9 5.6 10.1 5.6 8s.8-3.9 2.4-5.4Z"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.3"
                            />
                          </svg>
                        </span>
                        <span className="chat__menutext">
                          <span className="chat__menuname">常用网站</span>
                          <span className="chat__menudesc">英文法律学习站点，可自己增删</span>
                        </span>
                        <span className="chat__menucheck" aria-hidden="true">
                          <svg viewBox="0 0 12 12" width="10" height="10">
                            <path
                              d="m4.2 2.6 3.3 3.4-3.3 3.4"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.4"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        </span>
                      </button>

                      <p className="chat__menugroup">偏好</p>
                      <SegRow
                        label="模式"
                        options={MODE_OPTIONS}
                        value={mode}
                        onChange={(value) => {
                          const next = value as ChatMode;
                          setMode(next);
                          savePrefs({ chat: { mode: next } });
                        }}
                      />
                      <SegRow
                        label="思考强度"
                        options={THINKING_OPTIONS}
                        value={thinking}
                        onChange={(value) => {
                          const next = value as ThinkingLevel;
                          setThinking(next);
                          savePrefs({ chat: { thinking: next } });
                        }}
                      />
                      <SegRow
                        label="上下文窗口"
                        options={CONTEXT_OPTIONS}
                        value={contextWindow}
                        onChange={(value) => {
                          const next = value as ContextWindow;
                          setContextWindow(next);
                          savePrefs({ chat: { contextWindow: next } });
                        }}
                      />
                    </>
                  ) : plusView === 'skills' ? (
                    <>
                      <div className="chat__menuback">
                        <button
                          type="button"
                          className="chat__backbtn"
                          aria-label="返回"
                          onClick={() => setPlusView('root')}
                        >
                          <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
                            <path
                              d="M7.4 2.6 4.1 6l3.3 3.4"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.4"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        </button>
                        <span>使用技能</span>
                      </div>
                      <p className="chat__menunote">
                        点一个技能，它会以 @短名 插在光标处。每个技能只作用于它后面那段文字，
                        一条消息可以插多个。
                      </p>
                      {skills.length ? (
                        skills.map((item) => (
                          <button
                            key={`${item.kind}-${item.name}`}
                            type="button"
                            className="chat__menubtn"
                            title={item.description}
                            onClick={() => insertSkill(item.name)}
                          >
                            <span className="chat__menuicon" aria-hidden="true">
                              <svg viewBox="0 0 16 16" width="14" height="14">
                                <path
                                  d="M8 2.2c.55 2.61 2.19 4.25 4.8 4.8-2.61.55-4.25 2.19-4.8 4.8-.55-2.61-2.19-4.25-4.8-4.8 2.61-.55 4.25-2.19 4.8-4.8Z"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="1.3"
                                  strokeLinejoin="round"
                                />
                              </svg>
                            </span>
                            <span className="chat__menutext">
                              <span className="chat__menuname">
                                {skillLabel(item.name)}
                                <span className="chat__menutoken" aria-hidden="true">@{skillLabel(item.name)}</span>
                              </span>
                              <span className="chat__menudesc">
                                {item.description || (item.kind === 'AGENT' ? '内置技能' : '个人技能')}
                              </span>
                            </span>
                          </button>
                        ))
                      ) : (
                        <p className="chat__menunote">还没有可用技能。可以在设置里启用内置技能或创建自己的技能。</p>
                      )}
                      <button
                        type="button"
                        className="chat__menufoot"
                        onClick={() => {
                          setPlusOpen(false);
                          openSettings('pref-skills');
                        }}
                      >
                        在设置里管理技能
                      </button>
                    </>
                  ) : (
                    <>
                      <div className="chat__menuback">
                        <button
                          type="button"
                          className="chat__backbtn"
                          aria-label="返回"
                          onClick={() => setPlusView('root')}
                        >
                          <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
                            <path
                              d="M7.4 2.6 4.1 6l3.3 3.4"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.4"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        </button>
                        <span>常用网站</span>
                      </div>
                      {links.length ? (
                        <ul className="chat__sites">
                          {links.map((item, index) => (
                            <li className="chat__site" key={`${item.url}-${index}`}>
                              <a className="chat__sitelink" href={item.url} target="_blank" rel="noreferrer">
                                <span className="chat__sitename">{item.name}</span>
                                <span className="chat__siteurl">{hostOf(item.url)}</span>
                              </a>
                              <button
                                type="button"
                                className="chat__sitedel"
                                aria-label={`移除 ${item.name}`}
                                onClick={() => removeLink(index)}
                              >
                                <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
                                  <path
                                    d="m3.2 3.2 5.6 5.6M8.8 3.2 3.2 8.8"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="1.3"
                                    strokeLinecap="round"
                                  />
                                </svg>
                              </button>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="chat__menunote">清单是空的。在下面添加一个常用站点。</p>
                      )}
                      <div className="chat__linkform">
                        <input
                          className="chat__linkinput"
                          placeholder="名称"
                          maxLength={24}
                          value={linkForm.name}
                          onChange={(event) => setLinkForm((prev) => ({ ...prev, name: event.target.value }))}
                          aria-label="网站名称"
                        />
                        <input
                          className="chat__linkinput"
                          placeholder="https://…"
                          maxLength={300}
                          value={linkForm.url}
                          onChange={(event) => setLinkForm((prev) => ({ ...prev, url: event.target.value }))}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault();
                              addLink();
                            }
                          }}
                          aria-label="网站地址"
                        />
                        <button
                          type="button"
                          className="chat__linkadd"
                          disabled={!linkForm.name.trim() || !linkForm.url.trim() || links.length >= 12}
                          onClick={addLink}
                        >
                          添加
                        </button>
                      </div>
                      {linkError ? <p className="chat__linkerror">{linkError}</p> : null}
                    </>
                  )}
                </div>
              ) : null}
            </div>

            <span className="chat__toolspacer" aria-hidden="true" />

            <div className="chat__modelwrap">
              <button
                type="button"
                className={`chat__model${aiState.enabled ? '' : ' chat__model--off'}`}
                aria-expanded={modelOpen}
                aria-controls="chat-model-menu"
                title={aiState.enabled ? `当前模型：${aiState.model ?? '已配置'}` : '选择一个模型'}
                onClick={() => {
                  if (modelOpen) {
                    setModelOpen(false);
                    return;
                  }
                  measureMenuDir();
                  setPlusOpen(false);
                  setModelView('list');
                  setModelMsg('');
                  setModelMsgTone('');
                  setModelOpen(true);
                  void refreshModels();
                }}
              >
                <span className={`chat__modeldot${aiState.enabled ? '' : ' chat__modeldot--off'}`} aria-hidden="true" />
                <span className="chat__modelname">{chipLabel}</span>
                <svg className="chat__caret" viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">
                  <path
                    d="M3 4.6 6 7.6l3-3"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>

              {modelOpen ? (
                <div
                  className={`chat__menu chat__menu--right chat__menu--model${menuDown ? ' chat__menu--down' : ''}`}
                  id="chat-model-menu"
                  role="group"
                  aria-label="模型"
                >
                  {modelView === 'list' ? (
                    <>
                      <p className="chat__menugroup">模型</p>
                      <button
                        type="button"
                        className={`chat__menubtn${modelData?.selection.mode === 'auto' ? ' chat__menubtn--on' : ''}`}
                        disabled={modelBusy === 'auto'}
                        onClick={() => void chooseAuto()}
                      >
                        <span className="chat__menuicon" aria-hidden="true">
                          <svg viewBox="0 0 16 16" width="14" height="14">
                            <path
                              d="M8 2.2c.55 2.61 2.19 4.25 4.8 4.8-2.61.55-4.25 2.19-4.8 4.8-.55-2.61-2.19-4.25-4.8-4.8 2.61-.55 4.25-2.19 4.8-4.8Z"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.3"
                              strokeLinejoin="round"
                            />
                          </svg>
                        </span>
                        <span className="chat__menutext">
                          <span className="chat__menuname">自动</span>
                          <span className="chat__menudesc">
                            {modelBusy === 'auto' ? '正在切换…' : (activeLine ?? '在已填密钥的供应商里自动选一个')}
                          </span>
                        </span>
                        {modelData?.selection.mode === 'auto' ? (
                          <span className="chat__menucheck" aria-hidden="true">
                            <svg viewBox="0 0 12 12" width="12" height="12">
                              <path
                                d="M2.6 6.2 5 8.6l4.4-4.8"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="1.4"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </svg>
                          </span>
                        ) : null}
                      </button>

                      {modelData ? (
                        modelData.providers.map((provider) => (
                          <Fragment key={provider.id}>
                            <div className="chat__mprov">
                              <span className="chat__mprovname">{provider.name}</span>
                              <button
                                type="button"
                                className={`chat__mprovkey${provider.hasKey ? ' chat__mprovkey--on' : ''}`}
                                title="管理这家供应商的密钥"
                                onClick={() => openKeyView(provider.id, provider.models[0]?.id ?? '')}
                              >
                                {provider.keyOptional
                                  ? '本机 · 可选密钥'
                                  : provider.hasKey
                                    ? `密钥 ${provider.keyMask}`
                                    : '填密钥'}
                              </button>
                            </div>
                            {provider.models.map((model) => {
                              const rowKey = `${provider.id}:${model.id}`;
                              const selected =
                                modelData.selection.mode === 'manual' &&
                                modelData.selection.providerId === provider.id &&
                                modelData.selection.model === model.id;
                              return (
                                <button
                                  key={rowKey}
                                  type="button"
                                  className={`chat__menubtn chat__mmodel${selected ? ' chat__menubtn--on' : ''}`}
                                  disabled={modelBusy === rowKey}
                                  onClick={() => void activateModel(provider, model)}
                                >
                                  <span className="chat__menutext">
                                    <span className="chat__menuname">{model.label}</span>
                                    <span className="chat__menudesc">
                                      {modelBusy === rowKey ? '连接中…' : (model.hint ?? model.id)}
                                    </span>
                                  </span>
                                  {selected ? (
                                    <span className="chat__menucheck" aria-hidden="true">
                                      <svg viewBox="0 0 12 12" width="12" height="12">
                                        <path
                                          d="M2.6 6.2 5 8.6l4.4-4.8"
                                          fill="none"
                                          stroke="currentColor"
                                          strokeWidth="1.4"
                                          strokeLinecap="round"
                                          strokeLinejoin="round"
                                        />
                                      </svg>
                                    </span>
                                  ) : !provider.hasKey && !provider.keyOptional ? (
                                    <span className="chat__needkey">Key</span>
                                  ) : null}
                                </button>
                              );
                            })}
                          </Fragment>
                        ))
                      ) : (
                        <p className="chat__menunote">正在读取模型目录…</p>
                      )}

                      {modelMsg ? <p className={`chat__modelmsg chat__modelmsg--${modelMsgTone}`}>{modelMsg}</p> : null}

                      <button type="button" className="chat__menufoot" onClick={() => setModelView('custom')}>
                        配置自定义模型…
                      </button>
                    </>
                  ) : modelView === 'custom' ? (
                    <div className="chat__mkey">
                      <div className="chat__menuback">
                        <button
                          type="button"
                          className="chat__backbtn"
                          aria-label="返回"
                          onClick={() => {
                            setModelView('list');
                            setModelMsg('');
                            setModelMsgTone('');
                          }}
                        >
                          <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
                            <path
                              d="M7.4 2.6 4.1 6l3.3 3.4"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.4"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        </button>
                        <span>自定义模型</span>
                      </div>
                      <p className="chat__menunote">
                        任何 OpenAI 兼容接口：Base URL 填到 /v1（或供应商给的根路径），再填模型名称与密钥。
                      </p>
                      <input
                        className="chat__textinput"
                        placeholder="Base URL，如 https://api.example.com/v1"
                        value={customForm.baseUrl}
                        onChange={(event) => setCustomForm((prev) => ({ ...prev, baseUrl: event.target.value }))}
                        aria-label="Base URL"
                      />
                      <input
                        className="chat__textinput"
                        placeholder="模型名称，如 gpt-4o-mini"
                        value={customForm.model}
                        onChange={(event) => setCustomForm((prev) => ({ ...prev, model: event.target.value }))}
                        aria-label="模型名称"
                      />
                      <input
                        className="chat__textinput"
                        type="password"
                        placeholder="API Key"
                        value={customForm.apiKey}
                        onChange={(event) => setCustomForm((prev) => ({ ...prev, apiKey: event.target.value }))}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault();
                            void submitCustom('activate');
                          }
                        }}
                        aria-label="API Key"
                      />
                      {modelMsg ? <p className={`chat__modelmsg chat__modelmsg--${modelMsgTone}`}>{modelMsg}</p> : null}
                      <div className="chat__keyacts">
                        <button
                          type="button"
                          className="chat__keybtn"
                          disabled={modelBusy === 'test'}
                          onClick={() => void submitCustom('test')}
                        >
                          {modelBusy === 'test' ? '测试中…' : '测试连接'}
                        </button>
                        <button
                          type="button"
                          className="chat__keybtn chat__keybtn--primary"
                          disabled={modelBusy === 'custom'}
                          onClick={() => void submitCustom('activate')}
                        >
                          {modelBusy === 'custom' ? '连接中…' : '启用'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="chat__mkey">
                      <div className="chat__menuback">
                        <button
                          type="button"
                          className="chat__backbtn"
                          aria-label="返回"
                          onClick={() => {
                            setModelView('list');
                            setModelMsg('');
                            setModelMsgTone('');
                          }}
                        >
                          <svg viewBox="0 0 12 12" width="11" height="11" aria-hidden="true">
                            <path
                              d="M7.4 2.6 4.1 6l3.3 3.4"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.4"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        </button>
                        <span>
                          {keyProvider?.name ?? '填写密钥'}
                          {keyModel ? ` · ${keyModel.label}` : ''}
                        </span>
                      </div>
                      {keyProvider ? (
                        <>
                          <p className="chat__menunote">
                            {keyProvider.keyOptional
                              ? '本机服务不需要密钥，直接启用即可。'
                              : keyProvider.hasKey
                                ? `已保存密钥 ${keyProvider.keyMask}；换新密钥可直接粘贴覆盖。`
                                : `${keyProvider.keyHint}。接口地址与模型已经配好，只差一把密钥。`}
                          </p>
                          {keyProvider.consoleUrl ? (
                            <a
                              className="chat__keylink"
                              href={keyProvider.consoleUrl}
                              target="_blank"
                              rel="noreferrer"
                            >
                              前往官网获取密钥
                            </a>
                          ) : null}
                          {!keyProvider.keyOptional || keyProvider.hasKey ? (
                            <input
                              className="chat__keyinput"
                              type="password"
                              placeholder={keyProvider.hasKey ? '粘贴新密钥以替换' : '粘贴 API Key'}
                              value={keyDraft}
                              onChange={(event) => setKeyDraft(event.target.value)}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                  event.preventDefault();
                                  void submitKey('activate');
                                }
                              }}
                              aria-label="API Key"
                              autoFocus
                            />
                          ) : null}
                          {modelMsg ? (
                            <p className={`chat__modelmsg chat__modelmsg--${modelMsgTone}`}>{modelMsg}</p>
                          ) : null}
                          <div className="chat__keyacts">
                            {keyProvider.hasKey ? (
                              <button
                                type="button"
                                className="chat__keybtn"
                                disabled={modelBusy === 'remove'}
                                onClick={() => void removeKey(keyProvider.id)}
                              >
                                {modelBusy === 'remove' ? '删除中…' : '删除密钥'}
                              </button>
                            ) : null}
                            <span className="chat__keyspacer" aria-hidden="true" />
                            <button
                              type="button"
                              className="chat__keybtn"
                              disabled={modelBusy === 'test'}
                              onClick={() => void submitKey('test')}
                            >
                              {modelBusy === 'test' ? '测试中…' : '测试连接'}
                            </button>
                            <button
                              type="button"
                              className="chat__keybtn chat__keybtn--primary"
                              disabled={modelBusy === 'key'}
                              onClick={() => void submitKey('activate')}
                            >
                              {modelBusy === 'key' ? '连接中…' : '启用'}
                            </button>
                          </div>
                        </>
                      ) : (
                        <p className="chat__menunote">找不到这家供应商，回到列表重新选择。</p>
                      )}
                    </div>
                  )}
                </div>
              ) : null}
            </div>

            {/* 语音输入：用浏览器自带的识别写进输入框，说完再改再发。
                位置贴着发送键，模型选择在它的左边。 */}
            {voiceReady ? (
              <button
                type="button"
                className={`chat__plus chat__mic${listening ? ' chat__mic--on' : ''}`}
                aria-label={listening ? '停止语音输入' : '语音输入'}
                aria-pressed={listening}
                title={listening ? '正在听…再点一下停止' : '语音输入（由浏览器识别，可直接改字后发送）'}
                onClick={toggleVoice}
              >
                {listening ? (
                  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                    <rect x="5.7" y="5.7" width="4.6" height="4.6" rx="1.2" fill="currentColor" />
                  </svg>
                ) : (
                  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                    <rect x="5.9" y="2.2" width="4.2" height="7.4" rx="2.1" fill="none" stroke="currentColor" strokeWidth="1.4" />
                    <path
                      d="M3.9 7.5a4.1 4.1 0 0 0 8.2 0M8 11.6v2.2"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                    />
                  </svg>
                )}
              </button>
            ) : null}

            <button
              type="button"
              className="chat__send"
              aria-disabled={!aiState.enabled}
              disabled={busy || uploading || (!draft.trim() && !picked.length)}
              aria-label="发送"
              title={aiState.enabled ? '发送' : '先选择一个模型'}
              onClick={() => void send()}
            >
              <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
                <path
                  d="M8 13V3.4M8 3.4 3.6 7.8M8 3.4l4.4 4.4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          </div>
        </div>
      </div>
      </div>
    </div>
  );
}