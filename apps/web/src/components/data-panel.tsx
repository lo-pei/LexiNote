'use client';

import { useState } from 'react';
import { DangerAction, PrefRow } from './settings-ui';

/**
 * 设置 › 数据与隐私。
 *
 * 三件事，全部走已有接口，不新开后门：
 * - 生词本导出：GET /api/wordbooks 找到本人的默认词表（kind='CUSTOM'），
 *   直接指向 /api/wordbooks/{id}/export?format=xlsx；
 * - 对话导出：GET /api/chat/export 取回整份 JSON，在浏览器里生成下载，
 *   文件名带上日期，便于多份并存；
 * - 清空对话：DELETE /api/chat/threads?all=1，两段式确认，不可恢复。
 *
 * 生词与个人技能不在清空范围内——「清空对话」只删对话与消息。
 */

interface Wordbook {
  id: string;
  name: string;
  kind: string;
  itemCount: number;
}

type Busy = '' | 'book' | 'chat' | 'clear';

function readError(payload: unknown, fallback: string): string {
  const p = payload as { error?: { message?: string } | null } | null;
  return p?.error?.message ?? fallback;
}

function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function DataPanel() {
  const [busy, setBusy] = useState<Busy>('');
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);

  const exportBook = async () => {
    setBusy('book');
    setNote(null);
    try {
      const response = await fetch('/api/wordbooks');
      const payload = (await response.json()) as { data?: Wordbook[]; error?: unknown };
      if (!response.ok || !payload.data) throw new Error(readError(payload, '没能读取生词本。'));
      const book = payload.data.find((item) => item.kind === 'CUSTOM');
      if (!book) throw new Error('还没有默认生词本。');
      const link = document.createElement('a');
      link.href = `/api/wordbooks/${encodeURIComponent(book.id)}/export?format=xlsx`;
      link.download = `${book.name}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setNote({ tone: 'ok', text: `已开始下载「${book.name}」（含 ${book.itemCount} 个词条）。` });
    } catch (cause) {
      setNote({ tone: 'bad', text: cause instanceof Error ? cause.message : '导出失败，请重试。' });
    } finally {
      setBusy('');
    }
  };

  const exportChat = async () => {
    setBusy('chat');
    setNote(null);
    try {
      const response = await fetch('/api/chat/export');
      const payload = (await response.json()) as { data?: unknown; error?: unknown };
      if (!response.ok || payload.data === undefined) {
        throw new Error(readError(payload, '导出失败，请重试。'));
      }
      const blob = new Blob([JSON.stringify(payload.data, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      const day = new Date().toISOString().slice(0, 10);
      saveBlob(blob, `lexinote-chat-${day}.json`);
      setNote({ tone: 'ok', text: '已开始下载对话记录（JSON）。' });
    } catch (cause) {
      setNote({ tone: 'bad', text: cause instanceof Error ? cause.message : '导出失败，请重试。' });
    } finally {
      setBusy('');
    }
  };

  const clearChat = async () => {
    setBusy('clear');
    setNote(null);
    try {
      const response = await fetch('/api/chat/threads?all=1', { method: 'DELETE' });
      const payload = (await response.json().catch(() => null)) as { error?: unknown } | null;
      if (!response.ok) throw new Error(readError(payload, '没清掉，请重试。'));
      setNote({ tone: 'ok', text: '已清空全部对话记录。生词本与个人技能不受影响。' });
    } catch (cause) {
      setNote({ tone: 'bad', text: cause instanceof Error ? cause.message : '没清掉，请重试。' });
    } finally {
      setBusy('');
    }
  };

  return (
    <div>
      <PrefRow title="导出我的生词本" hint="下载为 xlsx，可用 Excel / WPS 打开。">
        <button type="button" className="ln-btn" disabled={busy !== ''} onClick={() => void exportBook()}>
          {busy === 'book' ? '正在打包…' : '下载 xlsx'}
        </button>
      </PrefRow>
      <PrefRow title="导出对话记录" hint="全部对话导出为一个 JSON 文件，便于备份或迁移。">
        <button type="button" className="ln-btn" disabled={busy !== ''} onClick={() => void exportChat()}>
          {busy === 'chat' ? '正在导出…' : '下载 JSON'}
        </button>
      </PrefRow>
      <PrefRow title="清空对话记录" hint="删除全部对话与消息，不可恢复；生词本与个人技能不受影响。">
        <DangerAction
          label="清空对话"
          confirmLabel="确认清空"
          hint="删除后不可恢复。"
          busy={busy === 'clear'}
          onConfirm={() => void clearChat()}
        />
      </PrefRow>

      <p className="ln-hint">
        隐私说明见{' '}
        <button
          type="button"
          className="ln-hintlink"
          onClick={() => window.open('/help/privacy', 'ln-doc-privacy', 'popup=yes,width=920,height=860')}
        >
          隐私政策
        </button>
        。全部数据保存在安装目录下的 <code className="code-inline">data/lexinote.db</code>，卸载时默认保留。
      </p>
      <p className={`prefstatus${note?.tone === 'bad' ? ' prefstatus--bad' : ''}`} aria-live="polite">
        {note?.text ?? ''}
      </p>
    </div>
  );
}