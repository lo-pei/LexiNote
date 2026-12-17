'use client';

import { useRef, useState } from 'react';
import type { LibrarySkillView, SkillView } from '@/server/modules/agent/skills';
import { DangerAction, Switch } from './settings-ui';

/**
 * 设置 › 技能。
 *
 * 三层来源在这里对用户可见：
 * - 内置技能（AGENT）：随应用发布、全员共用，只读；停用会影响所有账号，
 *   所以这里只显示状态，不给开关；
 * - 可选技能库（LIBRARY）：产品附带的技能（收录在仓库 skills/ 里），
 *   用户按需「安装」到自己名下，再启用；未安装的绝不进入对话目录；
 * - 我的技能（USER）：本人导入/自建，默认不启用，先读正文再打开；
 *   从技能库安装来的行不在这里重复列出，仍在「可选技能库」里管理。
 *
 * 导入支持 SKILL.md / YAML / zip（取包内 SKILL.md）。zip 解压放在浏览器端
 * （jszip 动态加载），服务端只收一段文本——路由层不必引入 multipart，
 * 文件大小上限也仍在服务端再校验一次。
 */

interface Limits {
  maxPerUser: number;
  maxFileBytes: number;
  maxBodyChars: number;
  maxDescriptionChars: number;
  maxNameChars: number;
}

const SOURCE_LABEL: Record<string, string> = {
  SEED: '随应用提供',
  IMPORT: '导入',
  MANUAL: '自建',
  LIBRARY: '技能库',
};

const TOOL_LABEL: Record<string, string> = {
  search_materials: '检索课文',
  read_document: '读文档',
  my_progress: '我的进度',
  due_reviews: '待复习',
  my_vocab: '我的生词',
  lookup_term: '查术语',
};

interface Editing {
  name: string;
  description: string;
  body: string;
  tools: string[];
}

const charCount = (value: string): number => Array.from(value).length;

function readError(payload: unknown, fallback: string): string {
  const p = payload as { error?: { message?: string } | null } | null;
  return p?.error?.message ?? fallback;
}

const countUserSkills = (list: SkillView[]): number => list.filter((item) => item.kind === 'USER').length;

export function SkillLibrary({
  initial,
  library: initialLibrary,
  tools,
  limits,
}: {
  initial: SkillView[];
  library: LibrarySkillView[];
  tools: readonly string[];
  limits: Limits;
}) {
  const [skills, setSkills] = useState<SkillView[]>(initial);
  const [library, setLibrary] = useState<LibrarySkillView[]>(initialLibrary);
  const [open, setOpen] = useState<string | null>(null);
  const [previewLib, setPreviewLib] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);

  const builtin = skills.filter((item) => item.kind === 'AGENT');
  const mine = skills.filter((item) => item.kind === 'USER' && item.source !== 'LIBRARY');

  const replace = (skill: SkillView) =>
    setSkills((list) => list.map((item) => (item.name === skill.name ? skill : item)));

  const openSkill = (skill: SkillView) => {
    if (open === skill.name) {
      setOpen(null);
      setEditing(null);
      return;
    }
    setOpen(skill.name);
    setEditing({
      name: skill.name,
      description: skill.description,
      body: skill.body,
      tools: skill.tools,
    });
    setNote(null);
  };

  const toggle = async (skill: SkillView, enabled: boolean) => {
    setBusy(skill.name);
    setNote(null);
    // 先乐观更新，失败回滚
    setSkills((list) => list.map((item) => (item.name === skill.name ? { ...item, enabled } : item)));
    try {
      const response = await fetch(`/api/skills/${encodeURIComponent(skill.name)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      const payload = (await response.json()) as { data?: { skill?: SkillView }; error?: unknown };
      if (!response.ok || !payload.data?.skill) throw new Error(readError(payload, '没保存上，请重试。'));
      replace(payload.data.skill);
      setNote({ tone: 'ok', text: enabled ? `已启用「${skill.name}」。` : `已停用「${skill.name}」。` });
    } catch (cause) {
      setSkills((list) => list.map((item) => (item.name === skill.name ? skill : item)));
      setNote({ tone: 'bad', text: cause instanceof Error ? cause.message : '没保存上，请重试。' });
    } finally {
      setBusy(null);
    }
  };

  const saveEdit = async () => {
    if (!editing) return;
    setBusy(editing.name);
    setNote(null);
    try {
      const response = await fetch(`/api/skills/${encodeURIComponent(editing.name)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          description: editing.description,
          body: editing.body,
          tools: editing.tools,
        }),
      });
      const payload = (await response.json()) as { data?: { skill?: SkillView }; error?: unknown };
      if (!response.ok || !payload.data?.skill) throw new Error(readError(payload, '没保存上，请重试。'));
      replace(payload.data.skill);
      setEditing({
        name: payload.data.skill.name,
        description: payload.data.skill.description,
        body: payload.data.skill.body,
        tools: payload.data.skill.tools,
      });
      setNote({ tone: 'ok', text: `已保存「${payload.data.skill.name}」（第 ${payload.data.skill.version} 版）。` });
    } catch (cause) {
      setNote({ tone: 'bad', text: cause instanceof Error ? cause.message : '没保存上，请重试。' });
    } finally {
      setBusy(null);
    }
  };

  const remove = async (skill: SkillView) => {
    setBusy(skill.name);
    setNote(null);
    try {
      const response = await fetch(`/api/skills/${encodeURIComponent(skill.name)}`, { method: 'DELETE' });
      const payload = (await response.json().catch(() => null)) as { error?: unknown } | null;
      if (!response.ok) throw new Error(readError(payload, '没删掉，请重试。'));
      setSkills((list) => list.filter((item) => item.name !== skill.name));
      if (open === skill.name) {
        setOpen(null);
        setEditing(null);
      }
      setNote({ tone: 'ok', text: `已删除「${skill.name}」。` });
    } catch (cause) {
      setNote({ tone: 'bad', text: cause instanceof Error ? cause.message : '没删掉，请重试。' });
    } finally {
      setBusy(null);
    }
  };

  /* ── 可选技能库：安装 / 启停 / 卸载 ─────────────────────── */

  const installLibrary = async (name: string) => {
    setBusy(name);
    setNote(null);
    try {
      const response = await fetch(`/api/skills/library/${encodeURIComponent(name)}`, { method: 'POST' });
      const payload = (await response.json()) as { data?: { skill?: SkillView }; error?: unknown };
      if (!response.ok || !payload.data?.skill) throw new Error(readError(payload, '安装失败，请重试。'));
      const skill = payload.data.skill;
      setSkills((list) => [...list, skill]);
      setLibrary((list) =>
        list.map((item) =>
          item.name === name ? { ...item, installed: true, enabled: false, installedVersion: skill.version } : item,
        ),
      );
      setNote({ tone: 'ok', text: `已安装「${name}」，默认未启用；先查看正文再启用。` });
    } catch (cause) {
      setNote({ tone: 'bad', text: cause instanceof Error ? cause.message : '安装失败，请重试。' });
    } finally {
      setBusy(null);
    }
  };

  const toggleLibrary = async (item: LibrarySkillView, enabled: boolean) => {
    setBusy(item.name);
    setNote(null);
    setLibrary((list) => list.map((row) => (row.name === item.name ? { ...row, enabled } : row)));
    try {
      const response = await fetch(`/api/skills/${encodeURIComponent(item.name)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled }),
      });
      const payload = (await response.json()) as { data?: { skill?: SkillView }; error?: unknown };
      if (!response.ok || !payload.data?.skill) throw new Error(readError(payload, '没保存上，请重试。'));
      replace(payload.data.skill);
      setLibrary((list) =>
        list.map((row) => (row.name === item.name ? { ...row, enabled: payload.data?.skill?.enabled ?? enabled } : row)),
      );
      setNote({ tone: 'ok', text: enabled ? `已启用「${item.name}」。` : `已停用「${item.name}」。` });
    } catch (cause) {
      setLibrary((list) => list.map((row) => (row.name === item.name ? { ...row, enabled: item.enabled } : row)));
      setNote({ tone: 'bad', text: cause instanceof Error ? cause.message : '没保存上，请重试。' });
    } finally {
      setBusy(null);
    }
  };

  const uninstallLibrary = async (name: string) => {
    setBusy(name);
    setNote(null);
    try {
      const response = await fetch(`/api/skills/${encodeURIComponent(name)}`, { method: 'DELETE' });
      const payload = (await response.json().catch(() => null)) as { error?: unknown } | null;
      if (!response.ok) throw new Error(readError(payload, '卸载失败，请重试。'));
      setSkills((list) => list.filter((item) => item.name !== name));
      setLibrary((list) =>
        list.map((item) =>
          item.name === name ? { ...item, installed: false, enabled: false, installedVersion: null } : item,
        ),
      );
      if (open === name) {
        setOpen(null);
        setEditing(null);
      }
      setNote({ tone: 'ok', text: `已卸载「${name}」；库里的原件不受影响。` });
    } catch (cause) {
      setNote({ tone: 'bad', text: cause instanceof Error ? cause.message : '卸载失败，请重试。' });
    } finally {
      setBusy(null);
    }
  };

  const importFile = async (file: File) => {
    setNote(null);
    setBusy('__import__');
    try {
      let content = '';
      if (/\.zip$/i.test(file.name)) {
        if (file.size > 2 * 1024 * 1024) throw new Error('压缩包不能超过 2MB。');
        const JSZip = (await import('jszip')).default;
        const zip = await JSZip.loadAsync(await file.arrayBuffer());
        const candidates = zip.file(/(^|\/)skill\.md$/i) ?? [];
        const entry = candidates.sort((a, b) => a.name.length - b.name.length)[0] ?? null;
        if (!entry) throw new Error('压缩包里没有 SKILL.md。');
        content = await entry.async('string');
      } else if (/\.(md|markdown|ya?ml)$/i.test(file.name)) {
        if (file.size > limits.maxFileBytes) {
          throw new Error(`技能文件最多 ${Math.round(limits.maxFileBytes / 1024)}KB。`);
        }
        content = await file.text();
      } else {
        throw new Error('只支持 .md、.yaml 或 .zip。');
      }

      const response = await fetch('/api/skills/import', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ filename: file.name, content }),
      });
      const payload = (await response.json()) as { data?: { skill?: SkillView }; error?: unknown };
      if (!response.ok || !payload.data?.skill) throw new Error(readError(payload, '导入失败，请检查文件格式。'));
      const skill = payload.data.skill;
      setSkills((list) => [skill, ...list]);
      setOpen(skill.name);
      setEditing({ name: skill.name, description: skill.description, body: skill.body, tools: skill.tools });
      setNote({ tone: 'ok', text: `已导入「${skill.name}」，默认未启用；读一遍正文再打开。` });
    } catch (cause) {
      setNote({ tone: 'bad', text: cause instanceof Error ? cause.message : '导入失败，请检查文件格式。' });
    } finally {
      setBusy(null);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const toggleTool = (name: string) => {
    setEditing((current) => {
      if (!current) return current;
      const next = current.tools.includes(name)
        ? current.tools.filter((item) => item !== name)
        : [...current.tools, name];
      return { ...current, tools: next };
    });
  };

  const full = countUserSkills(skills) >= limits.maxPerUser;

  return (
    <div className="skilllib">
      {/* 导入是一块独立的虚线卡：图标、标题、规格说明与「选择文件」各就各位，
          不再是一枚隐蔽的文字按钮挤着一行小字 */}
      <div className="skilllib__import">
        <span className="skilllib__importicon" aria-hidden="true">
          <svg viewBox="0 0 20 20" width="18" height="18" focusable="false">
            <path
              d="M10 13V3.8M10 3.8 6.3 7.5M10 3.8l3.7 3.7"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M3.6 12.6v2.2a1.8 1.8 0 0 0 1.8 1.8h9.2a1.8 1.8 0 0 0 1.8-1.8v-2.2"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
        <div className="skilllib__importtext">
          <p className="skilllib__importtitle">导入自己的技能</p>
          <p className="skilllib__importsub">
            SKILL.md、YAML，或包含 SKILL.md 的 zip · 单文件 ≤ {Math.round(limits.maxFileBytes / 1024)}KB ·
            正文 ≤ {limits.maxBodyChars} 字
          </p>
        </div>
        <label
          className="ln-btn ln-btn--outline ln-btn--sm skilllib__importbtn"
          aria-disabled={busy === '__import__' || full ? 'true' : undefined}
        >
          {busy === '__import__' ? '正在导入…' : '选择文件…'}
          <input
            ref={fileInput}
            type="file"
            accept=".md,.markdown,.yaml,.yml,.zip"
            className="sr-only"
            disabled={busy !== null || full}
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void importFile(file);
            }}
          />
        </label>
      </div>
      {note ? (
        <p className={`skilllib__note skilllib__note--${note.tone}`} role="status" aria-live="polite">
          {note.text}
        </p>
      ) : null}

      <h3 className="skilllib__group">
        内置技能 <span className="skilllib__groupn">{builtin.length}</span>
      </h3>
      <ul className="skilllist">
        {builtin.map((skill) => (
          <li key={skill.name} className="skillrow">
            <div className="skillrow__head">
              <div className="skillrow__id">
                <span className="skillrow__name">{skill.name}</span>
                <span className="skillrow__badge">内置</span>
                <span className={`skillrow__state${skill.enabled ? ' skillrow__state--on' : ''}`}>
                  {skill.enabled ? '已启用' : '已停用'}
                </span>
              </div>
              <span className="skillrow__meta">v{skill.version} · {SOURCE_LABEL[skill.source] ?? skill.source}</span>
            </div>
            <p className="skillrow__desc">{skill.description}</p>
            {skill.tools.length ? (
              <p className="skillrow__tools">
                {skill.tools.map((tool) => (
                  <span key={tool} className="skillchip">
                    {TOOL_LABEL[tool] ?? tool}
                  </span>
                ))}
              </p>
            ) : null}
          </li>
        ))}
      </ul>

      <h3 className="skilllib__group">
        可选技能库 <span className="skilllib__groupn">{library.length}</span>
      </h3>
      {library.length === 0 ? (
        <p className="ln-hint">技能库为空。</p>
      ) : (
        <ul className="skilllist">
          {library.map((item) => (
            <li key={item.name} className="skillrow">
              <div className="skillrow__head">
                <div className="skillrow__id">
                  <span className="skillrow__name">{item.name}</span>
                  <span className="skillrow__badge skillrow__badge--lib">可选</span>
                  <span
                    className={`skillrow__state${item.installed && item.enabled ? ' skillrow__state--on' : ''}`}
                  >
                    {item.installed ? (item.enabled ? '已安装 · 已启用' : '已安装 · 未启用') : '未安装'}
                  </span>
                </div>
                <div className="skillrow__side">
                  {item.installed ? (
                    <>
                      <Switch
                        label={`启用技能「${item.name}」`}
                        checked={item.enabled}
                        disabled={busy === item.name}
                        onChange={(next) => void toggleLibrary(item, next)}
                      />
                      <DangerAction
                        label="卸载"
                        confirmLabel="确认卸载"
                        hint="卸载后从「我的技能」中移除；库里的原件不受影响。"
                        busy={busy === item.name}
                        onConfirm={() => void uninstallLibrary(item.name)}
                      />
                    </>
                  ) : (
                    <button
                      type="button"
                      className="ln-btn ln-btn--outline ln-btn--sm"
                      disabled={busy !== null || full}
                      onClick={() => void installLibrary(item.name)}
                    >
                      {busy === item.name ? '正在安装…' : '安装'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="ln-btn ln-btn--quiet ln-btn--sm"
                    aria-expanded={previewLib === item.name}
                    onClick={() => setPreviewLib(previewLib === item.name ? null : item.name)}
                  >
                    {previewLib === item.name ? '收起' : '查看正文'}
                  </button>
                </div>
              </div>
              <p className="skillrow__desc">{item.description}</p>
              {item.tools.length ? (
                <p className="skillrow__tools">
                  {item.tools.map((tool) => (
                    <span key={tool} className="skillchip">
                      {TOOL_LABEL[tool] ?? tool}
                    </span>
                  ))}
                </p>
              ) : null}
              {previewLib === item.name ? (
                <pre className="skillpreview" aria-label={`「${item.name}」技能正文`}>
                  {item.body}
                </pre>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <h3 className="skilllib__group">
        我的技能{' '}
        <span className="skilllib__groupn">
          {countUserSkills(skills)}/{limits.maxPerUser}
        </span>
      </h3>
      {mine.length === 0 ? (
        <p className="ln-hint">还没有个人技能。导入一个 SKILL.md 开始；个人技能只对自己生效。</p>
      ) : (
        <ul className="skilllist">
          {mine.map((skill) => (
            <li key={skill.name} className="skillrow">
              <div className="skillrow__head">
                <div className="skillrow__id">
                  <span className="skillrow__name">{skill.name}</span>
                  <span className="skillrow__badge">{SOURCE_LABEL[skill.source] ?? skill.source}</span>
                </div>
                <div className="skillrow__side">
                  <Switch
                    label={`启用技能「${skill.name}」`}
                    checked={skill.enabled}
                    disabled={busy === skill.name}
                    onChange={(next) => void toggle(skill, next)}
                  />
                  <button
                    type="button"
                    className="ln-btn ln-btn--quiet ln-btn--sm"
                    aria-expanded={open === skill.name}
                    onClick={() => openSkill(skill)}
                  >
                    {open === skill.name ? '收起' : '查看与编辑'}
                  </button>
                </div>
              </div>
              <p className="skillrow__desc">{skill.description}</p>
              {skill.tools.length ? (
                <p className="skillrow__tools">
                  {skill.tools.map((tool) => (
                    <span key={tool} className="skillchip">
                      {TOOL_LABEL[tool] ?? tool}
                    </span>
                  ))}
                </p>
              ) : null}

              {open === skill.name && editing ? (
                <div className="skilledit">
                  <label className="skilledit__field">
                    <span className="skilledit__label">
                      说明 <span className="skilledit__n">agent 靠它判断什么时候选这个技能</span>
                      <span className="skilledit__count">
                        {charCount(editing.description)}/{limits.maxDescriptionChars}
                      </span>
                    </span>
                    <textarea
                      className="ln-textarea skilledit__area"
                      rows={2}
                      value={editing.description}
                      maxLength={limits.maxDescriptionChars}
                      onChange={(event) =>
                        setEditing((current) =>
                          current ? { ...current, description: event.target.value } : current,
                        )
                      }
                    />
                  </label>
                  <label className="skilledit__field">
                    <span className="skilledit__label">
                      正文 <span className="skilledit__n">技能的全部指令都写在这里</span>
                      <span className="skilledit__count">
                        {charCount(editing.body)}/{limits.maxBodyChars}
                      </span>
                    </span>
                    <textarea
                      className="ln-textarea skilledit__area skilledit__area--body"
                      rows={9}
                      value={editing.body}
                      maxLength={limits.maxBodyChars}
                      spellCheck={false}
                      onChange={(event) =>
                        setEditing((current) => (current ? { ...current, body: event.target.value } : current))
                      }
                    />
                  </label>
                  <div className="skilledit__tools">
                    <span className="skilledit__label">
                      可用工具 <span className="skilledit__n">不选 = 默认可用全部六只共享工具</span>
                    </span>
                    <div className="skilledit__chips">
                      {tools.map((tool) => {
                        const on = editing.tools.includes(tool);
                        return (
                          <button
                            key={tool}
                            type="button"
                            role="checkbox"
                            aria-checked={on}
                            className={`skillchip skillchip--btn${on ? ' skillchip--on' : ''}`}
                            onClick={() => toggleTool(tool)}
                          >
                            {TOOL_LABEL[tool] ?? tool}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="skilledit__acts">
                    <button
                      type="button"
                      className="ln-btn ln-btn--primary ln-btn--sm"
                      disabled={busy === skill.name}
                      onClick={() => void saveEdit()}
                    >
                      {busy === skill.name ? '正在保存…' : '保存修改'}
                    </button>
                    <DangerAction
                      label="删除技能"
                      confirmLabel="确认删除"
                      hint="删除后不可恢复。"
                      busy={busy === skill.name}
                      onConfirm={() => void remove(skill)}
                    />
                  </div>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <p className="ln-hint">
        技能分三层：内置技能随应用发布、全员共用；可选技能库由你选择安装；个人技能只对自己生效。
        个人技能只能用六只共享只读工具（{tools.map((tool) => TOOL_LABEL[tool] ?? tool).join('、')}），
        不能声明教师专属工具；技能是提示词，不执行任何代码。
      </p>
    </div>
  );
}