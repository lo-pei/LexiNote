import fs from 'node:fs';
import path from 'node:path';
import { DB_PATH, getDb } from '../db';
import { badRequest, notFound } from '../http';

/**
 * 数据库备份（维护者用）。
 *
 * 备份写在主库同目录的 backups/ 下：data/backups/（桌面版为安装目录 data/backups/）。
 * 同机保存防的是误操作、迁移翻车与坏数据，防不了磁盘故障；
 * 真要防丢，学期末把整个 data 目录再拷到移动硬盘或网盘（README「数据来源、许可与免责」的备份说明）。
 *
 * 文件名单一格式 lexinote-YYYYMMDD-HHMMSS.db：下载接口按这个正则校验，
 * 任意拼接的路径一律拒绝，杜绝 ../ 之类的目录穿越。
 */
export const BACKUP_DIR = path.join(path.dirname(DB_PATH), 'backups');

const NAME_RE = /^lexinote-\d{8}-\d{6}(-\d+)?\.db$/;

export interface BackupFile {
  name: string;
  size: number;
  /** 文件生成时间（ISO） */
  createdAt: string;
}

function stamp(date: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

export function listBackups(): BackupFile[] {
  let names: string[];
  try {
    names = fs.readdirSync(BACKUP_DIR);
  } catch {
    return [];
  }
  return names
    .filter((name) => NAME_RE.test(name))
    .map((name) => {
      const stat = fs.statSync(path.join(BACKUP_DIR, name));
      return { name, size: stat.size, createdAt: stat.mtime.toISOString() };
    })
    .sort((a, b) => b.name.localeCompare(a.name));
}

export async function createBackup(): Promise<BackupFile> {
  const now = new Date();
  const base = `lexinote-${stamp(now)}`;
  let name = `${base}.db`;
  // 同一秒内连点两次时避免互相覆盖
  for (let i = 1; fs.existsSync(path.join(BACKUP_DIR, name)); i += 1) {
    name = `${base}-${i}.db`;
  }
  const dest = path.join(BACKUP_DIR, name);
  await getDb().backupTo(dest);
  const stat = fs.statSync(dest);
  return { name, size: stat.size, createdAt: stat.mtime.toISOString() };
}

/** 校验文件名并返回绝对路径；下载接口唯一允许的文件来源 */
export function resolveBackup(name: string): string {
  if (!NAME_RE.test(name)) throw badRequest('备份文件名不合法。');
  const file = path.join(BACKUP_DIR, name);
  if (!fs.existsSync(file)) throw notFound('备份不存在，可能已被删除。');
  return file;
}