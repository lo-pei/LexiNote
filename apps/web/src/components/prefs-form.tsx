'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { readEnterSend, writeEnterSend } from '@/lib/composer-pref';
import type { UserPrefs } from '@/server/modules/prefs';
import { PrefRow, Segmented, Switch } from './settings-ui';

/**
 * 设置 › 对话与学习。
 *
 * 交互约定（方案 §5.7）：即时保存、200ms 防抖、行内「已保存」，不设保存按钮。
 * 开关先改本地再请求，失败时把刚才那份补丁并回待发队列并亮出错误——
 * 用户下一次改动会连同失败的值一起重试，不把界面回滚成旧值制造闪烁。
 *
 * 「回车直接发送」只写本机 localStorage（与首页共用 composer-pref），
 * 不落库、不显示服务器保存状态：换一台设备本来就该重新选。
 */

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

interface PrefsPatch {
  chat?: { verbosity?: UserPrefs['chat']['verbosity']; showTrace?: boolean };
  study?: { dailyReviewCap?: number };
}

function mergePatch(base: PrefsPatch, next: PrefsPatch): PrefsPatch {
  return {
    chat: { ...base.chat, ...next.chat },
    study: { ...base.study, ...next.study },
  };
}

function cleanPatch(patch: PrefsPatch): PrefsPatch | null {
  const out: PrefsPatch = {};
  if (patch.chat && Object.keys(patch.chat).length > 0) out.chat = patch.chat;
  if (patch.study && Object.keys(patch.study).length > 0) out.study = patch.study;
  return out.chat || out.study ? out : null;
}

const VERBOSITY_OPTIONS: { value: UserPrefs['chat']['verbosity']; label: string }[] = [
  { value: 'brief', label: '简明' },
  { value: 'standard', label: '标准' },
  { value: 'detailed', label: '详尽' },
];

const CAP_OPTIONS: { value: number; label: string }[] = [
  { value: 10, label: '10' },
  { value: 20, label: '20' },
  { value: 40, label: '40' },
  { value: 0, label: '不限' },
];

export function PrefsForm({ initial }: { initial: UserPrefs }) {
  const [verbosity, setVerbosity] = useState(initial.chat.verbosity);
  const [showTrace, setShowTrace] = useState(initial.chat.showTrace);
  const [cap, setCap] = useState(initial.study.dailyReviewCap);

  const [enterSends, setEnterSends] = useState(true);
  const [ready, setReady] = useState(false);

  const [state, setState] = useState<SaveState>('idle');
  const [errorText, setErrorText] = useState('');

  const pending = useRef<PrefsPatch>({});
  const timer = useRef<number | null>(null);
  const savedTimer = useRef<number | null>(null);
  const chain = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    setEnterSends(readEnterSend());
    setReady(true);
  }, []);

  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
      if (savedTimer.current) window.clearTimeout(savedTimer.current);
    },
    [],
  );

  const flush = useCallback(() => {
    const body = cleanPatch(pending.current);
    pending.current = {};
    if (!body) return;
    setState('saving');
    chain.current = chain.current.then(async () => {
      try {
        const response = await fetch('/api/prefs', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
        const payload = (await response.json()) as {
          data?: { prefs?: UserPrefs };
          error?: { message?: string } | null;
        };
        if (!response.ok || !payload.data?.prefs) {
          throw new Error(payload.error?.message ?? '没保存上，请重试。');
        }
        setErrorText('');
        setState('saved');
        if (savedTimer.current) window.clearTimeout(savedTimer.current);
        savedTimer.current = window.setTimeout(() => setState('idle'), 2_400);
      } catch (cause) {
        setState('error');
        setErrorText(cause instanceof Error ? cause.message : '没保存上，请重试。');
        // 失败的值并回队列；下一次改动会连同它一起再发一次
        pending.current = mergePatch(body, pending.current);
      }
    });
  }, []);

  const queue = useCallback(
    (patch: PrefsPatch) => {
      pending.current = mergePatch(pending.current, patch);
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, 200);
    },
    [flush],
  );

  const chooseVerbosity = (next: UserPrefs['chat']['verbosity']) => {
    setVerbosity(next);
    queue({ chat: { verbosity: next } });
  };

  const chooseTrace = (next: boolean) => {
    setShowTrace(next);
    queue({ chat: { showTrace: next } });
  };

  const chooseCap = (next: number) => {
    setCap(next);
    queue({ study: { dailyReviewCap: next } });
  };

  const chooseEnter = (next: boolean) => {
    setEnterSends(next);
    writeEnterSend(next);
  };

  return (
    <div className="pref" data-ready={ready ? 'true' : 'false'}>
      <PrefRow title="回答详略" hint="影响首页回答的长度与展开程度，下一句提问起生效。">
        <Segmented label="回答详略" value={verbosity} options={VERBOSITY_OPTIONS} onChange={chooseVerbosity} />
      </PrefRow>

      <PrefRow
        title="显示「本次经过」"
        hint="在回答下方收起显示检索词与工具调用，方便了解答案是怎么来的。"
      >
        <Switch label="显示本次经过" checked={showTrace} onChange={chooseTrace} />
      </PrefRow>

      <PrefRow title="回车直接发送" hint="关闭后回车换行，用按钮发送。这项只保存在这台设备。">
        {ready ? <Switch label="回车直接发送" checked={enterSends} onChange={chooseEnter} /> : null}
      </PrefRow>

      <PrefRow
        title="每日复习上限"
        hint="复习页每天最多排多少个词；「不限」时按全部到期词安排。"
      >
        <Segmented label="每日复习上限" value={cap} options={CAP_OPTIONS} onChange={chooseCap} />
      </PrefRow>

      <p
        className={`prefstatus${state === 'error' ? ' prefstatus--bad' : ''}`}
        aria-live="polite"
      >
        {state === 'saving'
          ? '正在保存…'
          : state === 'saved'
            ? '已保存'
            : state === 'error'
              ? `没保存上：${errorText} 再改一次会重试。`
              : ''}
      </p>
    </div>
  );
}