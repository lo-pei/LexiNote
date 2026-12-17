'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react';
import type { Role, SessionUser } from '@ln/types';
import type { UserPrefs } from '@/server/modules/prefs';
import { AiConfigForm } from './ai-config-form';
import { AvatarForm } from './avatar-form';
import { DataPanel } from './data-panel';
import { PasswordForm } from './password-form';
import { PrefsForm } from './prefs-form';
import { SkillLibrary } from './skill-library';
import {
  isSettingsSection,
  SETTINGS_OPEN_EVENT,
  SKILLS_CHANGED_EVENT,
  type SettingsSection,
} from './settings-events';
import { ThemeChoice } from './theme-toggle';

/**
 * 设置弹窗。
 *
 * 版式仍是「左侧章节表 + 右侧正文」，只是从整页换成一张宽面板：
 * 七节内容长短差得很远，逐节切换比一屏长滚更容易找到东西。
 * 章节 id 沿用原来的 pref-*，旧链接（如登录后改密的横幅）不失效。
 *
 * 数据获取放在打开时，而不是布局渲染时：偏好与技能目录只有真正打开设置
 * 才需要，没必要让每一次翻页都多查两次库。AI 接口、数据、密码三块各自
 * 自带读取与保存，弹窗只负责挂载。
 */

/** 「账号」放最上面：改名、换头像、改密码是最高频的设置动作 */
const SECTIONS: { id: SettingsSection; title: string }[] = [
  { id: 'pref-account', title: '账号' },
  { id: 'pref-theme', title: '外观' },
  { id: 'pref-chat', title: '对话与学习' },
  { id: 'pref-ai', title: 'AI 接口' },
  { id: 'pref-skills', title: '技能' },
  { id: 'pref-data', title: '数据与隐私' },
  { id: 'pref-about', title: '关于与帮助' },
];

const ROLE_LABEL: Record<Role, string> = { ADMIN: '管理员', TEACHER: '教师', STUDENT: '学生' };

type SkillLibraryProps = ComponentProps<typeof SkillLibrary>;

/**
 * 文档以独立窗口打开：每份文档一个固定的窗口名，重复点击复用同一扇窗，
 * 不会叠出三四扇；窗口尺寸按阅读长文留足高度，用户仍可自行调整。
 */
const DOC_PATHS = { guide: '/help', privacy: '/help/privacy', terms: '/help/terms' } as const;
function openDoc(name: keyof typeof DOC_PATHS) {
  window.open(DOC_PATHS[name], `ln-doc-${name}`, 'popup=yes,width=920,height=860');
}

interface DialogData {
  prefs: UserPrefs;
  skills: SkillLibraryProps['initial'];
  library: SkillLibraryProps['library'];
  tools: SkillLibraryProps['tools'];
  limits: SkillLibraryProps['limits'];
}

function SectionHead({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="section__head">
      <h2 className="section__title">{title}</h2>
      <span className="section__hint">{hint}</span>
    </div>
  );
}

export function SettingsHost({ user, version }: { user: SessionUser; version: string }) {
  const router = useRouter();
  const pathname = usePathname() ?? '/';
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<SettingsSection>('pref-theme');
  const [data, setData] = useState<DialogData | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');

  const loadingRef = useRef(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);

  /* 打开时取一次偏好与技能目录；失败只影响「对话与学习」「技能」两节，
     其余四节仍然可用，因此不在失败时挡住整个弹窗。 */
  const load = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setLoadError('');
    try {
      const [prefsResponse, skillsResponse] = await Promise.all([fetch('/api/prefs'), fetch('/api/skills')]);
      const prefsPayload = (await prefsResponse.json()) as {
        data?: { prefs?: UserPrefs };
        error?: { message?: string } | null;
      };
      const skillsPayload = (await skillsResponse.json()) as {
        data?: {
          skills: SkillLibraryProps['initial'];
          library?: SkillLibraryProps['library'];
          tools: SkillLibraryProps['tools'];
          limits: SkillLibraryProps['limits'];
        };
        error?: { message?: string } | null;
      };
      if (!prefsResponse.ok || !prefsPayload.data?.prefs) {
        throw new Error(prefsPayload.error?.message ?? '读取偏好失败。');
      }
      if (!skillsResponse.ok || !skillsPayload.data) {
        throw new Error(skillsPayload.error?.message ?? '读取技能目录失败。');
      }
      setData({
        prefs: prefsPayload.data.prefs,
        skills: skillsPayload.data.skills,
        library: skillsPayload.data.library ?? [],
        tools: skillsPayload.data.tools,
        limits: skillsPayload.data.limits,
      });
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : '设置读取失败，请重试。');
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, []);

  const close = useCallback(() => {
    setOpen(false);
    // 地址栏上的 ?settings= 只是深链入口，关掉就清掉；
    // 同时 refresh 一次，让首页的 showTrace 等服务器属性跟上刚改的偏好。
    if (new URLSearchParams(window.location.search).has('settings')) {
      router.replace(pathname, { scroll: false });
    } else {
      router.refresh();
    }
    window.dispatchEvent(new Event(SKILLS_CHANGED_EVENT));
    restoreRef.current?.focus();
    restoreRef.current = null;
  }, [pathname, router]);

  /* 外部入口：头像菜单、首页「去配置」、临时口令横幅都走这一个事件 */
  useEffect(() => {
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<{ section?: string }>).detail;
      setActive(isSettingsSection(detail?.section) ? detail.section : 'pref-theme');
      restoreRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setOpen(true);
    };
    window.addEventListener(SETTINGS_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(SETTINGS_OPEN_EVENT, onOpen);
  }, []);

  /* 旧地址 /settings#pref-account 由服务端跳到 /?settings=pref-theme#pref-account，
     hash 比 query 更具体，优先采用。 */
  useEffect(() => {
    const fromQuery = new URLSearchParams(window.location.search).get('settings');
    const fromHash = window.location.hash.replace(/^#/, '');
    if (!fromQuery && !fromHash) return;
    setActive(isSettingsSection(fromHash) ? fromHash : isSettingsSection(fromQuery) ? fromQuery : 'pref-theme');
    setOpen(true);
  }, []);

  useEffect(() => {
    if (!open) return;
    void load();
  }, [open, load]);

  // 打开后把焦点放进面板，关闭时 Esc 也能走
  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, close]);

  if (!open) return null;

  const ready = data !== null;

  return (
    <div
      className="modal modal--settings"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        className="modal__panel modal__panel--settings"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
      >
        <div className="modal__head modal__head--settings">
          <div>
            <h2 className="modal__title" id="settings-title">
              设置
            </h2>
            <p className="settingsdlg__sub">偏好随账号保存；明暗与回车发送只影响这台设备。</p>
          </div>
          <button ref={closeRef} type="button" className="modal__close" onClick={close} aria-label="关闭设置">
            ×
          </button>
        </div>

        <div className="settingsdlg">
          <nav className="settingsdlg__nav" aria-label="设置章节">
            {SECTIONS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`settingsdlg__navbtn${active === item.id ? ' settingsdlg__navbtn--on' : ''}`}
                aria-current={active === item.id ? 'true' : undefined}
                onClick={() => setActive(item.id)}
              >
                {item.title}
              </button>
            ))}
          </nav>

          <div className="settingsdlg__body">
            {active === 'pref-theme' ? (
              <section className="section section--chapter" id="pref-theme">
                <SectionHead title="外观" hint="日间 / 夜间 / 跟随系统" />
                <ThemeChoice />
              </section>
            ) : null}

            {active === 'pref-chat' ? (
              <section className="section section--chapter" id="pref-chat">
                <SectionHead title="对话与学习" hint="改完即存，不需要保存按钮" />
                {data ? (
                  <PrefsForm initial={data.prefs} />
                ) : loadError && !loading ? (
                  <p className="ln-hint">
                    {loadError}{' '}
                    <button type="button" className="ln-btn ln-btn--sm ln-btn--outline" onClick={() => void load()}>
                      重试
                    </button>
                  </p>
                ) : (
                  <p className="ln-hint">正在读取设置…</p>
                )}
              </section>
            ) : null}

            {active === 'pref-ai' ? (
              <section className="section section--chapter" id="pref-ai">
                <SectionHead title="AI 接口" hint="首页问答依赖这项配置" />
                <AiConfigForm />
              </section>
            ) : null}

            {active === 'pref-skills' ? (
              <section className="section section--chapter" id="pref-skills">
                <SectionHead
                  title="技能"
                  hint={
                    data
                      ? `内置 ${data.skills.filter((item) => item.kind === 'AGENT').length} 个 · 全员共用`
                      : '内置技能全员共用'
                  }
                />
                {data ? (
                  <SkillLibrary
                    initial={data.skills}
                    library={data.library}
                    tools={data.tools}
                    limits={data.limits}
                  />
                ) : loadError && !loading ? (
                  <p className="ln-hint">
                    {loadError}{' '}
                    <button type="button" className="ln-btn ln-btn--sm ln-btn--outline" onClick={() => void load()}>
                      重试
                    </button>
                  </p>
                ) : (
                  <p className="ln-hint">正在读取技能目录…</p>
                )}
              </section>
            ) : null}

            {active === 'pref-data' ? (
              <section className="section section--chapter" id="pref-data">
                <SectionHead title="数据与隐私" hint="导出与清理" />
                <DataPanel />
              </section>
            ) : null}

            {active === 'pref-account' ? (
              <section className="section section--chapter" id="pref-account">
                <SectionHead title="账号" hint="资料与密码" />
                <AvatarForm initial={user.avatar ?? null} />
                <dl className="factlist">
                  <div className="factlist__row">
                    <dt>姓名</dt>
                    <dd>{user.name}</dd>
                  </div>
                  <div className="factlist__row">
                    <dt>身份</dt>
                    <dd>{ROLE_LABEL[user.role] ?? user.role}</dd>
                  </div>
                  <div className="factlist__row">
                    <dt>学工号</dt>
                    <dd className="factlist__mono">{user.loginNo}</dd>
                  </div>
                </dl>
                <p className="ln-hint">姓名与学工号由教务数据同步，如需更正请联系任课教师。</p>
                <PasswordForm mustChange={user.mustChangePassword} />
              </section>
            ) : null}

            {active === 'pref-about' ? (
              <section className="section section--chapter" id="pref-about">
                <SectionHead title="关于与帮助" hint="版本、能力与文档" />
                <p className="ln-hint">
                  LexiNote 面向法学院课程的法律英语精读平台：逐句精读、术语标注、译文对照、生词本、讨论区，以及一个能读课文、
                  查笔记、看进度的问答 agent。可离线运行，文档、生词与对话都留在这台设备上。
                </p>
                <dl className="factlist">
                  <div className="factlist__row">
                    <dt>版本</dt>
                    <dd className="factlist__mono">v{version}</dd>
                  </div>
                  <div className="factlist__row">
                    <dt>智能问答</dt>
                    <dd>
                      首页的问答 agent 名叫 Lexi（莱西），会检索你读得到的课文、笔记与生词，按所选技能作答，
                      正文可带出处与「本次经过」。模型接口在「AI 接口」一节配置，密钥由使用者自备、全机共用；
                      未配置时阅读、检索与复习不受影响。
                    </dd>
                  </div>
                  <div className="factlist__row">
                    <dt>技能</dt>
                    <dd>
                      技能是交给 agent 的作答规则（提示词），不执行代码。内置技能随应用提供、全员共用；
                      个人技能在「技能」一节导入或自建，只对自己生效，导入后默认不启用。
                    </dd>
                  </div>
                  <div className="factlist__row">
                    <dt>语音输入</dt>
                    <dd>
                      首页输入框的麦克风把语音转成文字，适合口述问题与长词条。识别由浏览器自带的语音服务完成
                      （Edge、Chrome 会把音频发到浏览器厂商的服务器），不经过本平台。
                    </dd>
                  </div>
                  <div className="factlist__row">
                    <dt>数据位置</dt>
                    <dd>安装目录下的 data 文件夹，卸载时默认保留；导出与清空在「数据与隐私」一节。</dd>
                  </div>
                  <div className="factlist__row">
                    <dt>键盘</dt>
                    <dd>
                      全局搜索 <kbd className="kbd">Ctrl</kbd> <kbd className="kbd">K</kbd>
                      ，选中的文字可一键加进生词本；首页 <kbd className="kbd">Enter</kbd> 发送、
                      <kbd className="kbd">Shift</kbd> + <kbd className="kbd">Enter</kbd> 换行（可在「对话与学习」里换过来）。
                    </dd>
                  </div>
                  <div className="factlist__row">
                    <dt>文档</dt>
                    <dd className="settingsdlg__docacts">
                      <button
                        type="button"
                        className="ln-btn ln-btn--outline ln-btn--sm"
                        title="在独立窗口中打开"
                        onClick={() => openDoc('guide')}
                      >
                        使用说明
                      </button>
                      <button
                        type="button"
                        className="ln-btn ln-btn--outline ln-btn--sm"
                        title="在独立窗口中打开"
                        onClick={() => openDoc('privacy')}
                      >
                        隐私政策
                      </button>
                      <button
                        type="button"
                        className="ln-btn ln-btn--outline ln-btn--sm"
                        title="在独立窗口中打开"
                        onClick={() => openDoc('terms')}
                      >
                        使用条款
                      </button>
                    </dd>
                  </div>
                </dl>
                <p className="ln-hint">文档在独立窗口中打开，可单独打印或另存 PDF。</p>
              </section>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}