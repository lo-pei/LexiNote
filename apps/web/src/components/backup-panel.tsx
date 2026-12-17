'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, errorMessage } from '@/lib/client';

interface BackupFile {
  name: string;
  size: number;
  createdAt: string;
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatWhen(iso: string): string {
  return iso.replace('T', ' ').slice(0, 19);
}

/**
 * 数据备份面板（维护者页）。
 *
 * 备份是管理员动作里最少失败、最少点子的一项，做成「一个按钮 + 一张列表」：
 * 点一下生成一份，列表里随时下载。不做定时策略——单人维护的部署，
 * 手动在「升级前 / 学期初 / 大改数据前」点一次，比一个没人看的定时任务可靠。
 */
export function BackupPanel() {
  const [files, setFiles] = useState<BackupFile[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api<{ backups: BackupFile[] }>('/api/admin/backups');
      setFiles(data.backups);
    } catch (cause) {
      setNote({ tone: 'bad', text: errorMessage(cause) });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const create = async () => {
    setBusy(true);
    setNote(null);
    try {
      const file = await api<BackupFile>('/api/admin/backup', { method: 'POST' });
      setNote({ tone: 'ok', text: `已生成 ${file.name}（${formatSize(file.size)}）。` });
      await load();
    } catch (cause) {
      setNote({ tone: 'bad', text: errorMessage(cause) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="backup">
      <div className="backup__acts">
        <button className="ln-btn ln-btn--primary" type="button" disabled={busy} onClick={() => void create()}>
          {busy ? '正在备份…' : '立即备份'}
        </button>
        <span className="ln-hint">备份写到 data/backups/，与主库同机保存；升级或大幅改数据前点一次。</span>
      </div>

      {note ? <p className={`form-note form-note--${note.tone}`}>{note.text}</p> : null}

      {files === null ? (
        <p className="ln-hint">正在读取备份列表…</p>
      ) : files.length === 0 ? (
        <p className="ln-hint">还没有备份。</p>
      ) : (
        <ul className="backup__list">
          {files.map((file) => (
            <li className="backup__row" key={file.name}>
              <span className="backup__name">{file.name}</span>
              <span className="backup__meta">
                {formatSize(file.size)} · {formatWhen(file.createdAt)}
              </span>
              <a
                className="ln-btn ln-btn--sm ln-btn--outline"
                href={`/api/admin/backups/${encodeURIComponent(file.name)}`}
              >
                下载
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}