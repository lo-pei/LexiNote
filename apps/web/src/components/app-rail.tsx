'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import type { Role, SessionUser } from '@ln/types';
import { openSettings } from './settings-events';

type IconName = 'home' | 'book' | 'calendar' | 'doc' | 'bookmark' | 'forum' | 'textbook' | 'star';

interface NavItem {
  href: string;
  label: string;
  icon: IconName;
  /** 教师端显示的名字（与 label 不同处只有「我的文档 / 我的课件」） */
  teacherLabel?: string;
  roles?: Role[];
  match?: (path: string) => boolean;
}

/** 八个入口分两组：日常学习在前，阅读资源在后。
 *  一组超过六行就会变成一堵墙，分组标题给了眼睛两个落脚点。 */
interface NavGroup {
  title: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    title: '学习',
    items: [
      // 首页是对话，课程总览并到 /courses；班级已并进课程页，旧 /classes 由路由跳转兜底
      { href: '/', label: '首页', icon: 'home', match: (p) => p === '/' },
      {
        href: '/courses',
        label: '课程',
        icon: 'book',
        match: (p) => p.startsWith('/courses') || p.startsWith('/classes'),
      },
      { href: '/plan', label: '课程安排', icon: 'calendar', match: (p) => p.startsWith('/plan') },
      {
        href: '/library',
        label: '我的文档',
        icon: 'doc',
        teacherLabel: '我的课件',
        match: (p) => p.startsWith('/library') || p.startsWith('/docs'),
      },
      { href: '/wordbooks', label: '生词本', icon: 'bookmark', match: (p) => p.startsWith('/wordbooks') },
      { href: '/forum', label: '讨论区', icon: 'forum', match: (p) => p.startsWith('/forum') },
    ],
  },
  {
    title: '阅读',
    items: [
      // 教材可直接精读，排在纯书目的「推荐阅读」之前
      { href: '/textbooks', label: '教材', icon: 'textbook', match: (p) => p.startsWith('/textbooks') },
      { href: '/readings', label: '推荐阅读', icon: 'star', match: (p) => p.startsWith('/readings') },
    ],
  },
];

/** 每项一枚 16px 线性小图标：深底上先认出形状，再读到字 */
function NavIcon({ name }: { name: IconName }) {
  const shared = {
    viewBox: '0 0 16 16',
    width: 16,
    height: 16,
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.4,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
    focusable: false,
  };
  switch (name) {
    case 'home':
      return (
        <svg {...shared}>
          <path d="M3 3.5h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H7.4l-2.6 2.2v-2.2H3a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1Z" />
        </svg>
      );
    case 'book':
      return (
        <svg {...shared}>
          <path d="M2.6 3.4h4.1c.8 0 1.3.5 1.3 1.3v8.2c0-.8-.5-1.3-1.3-1.3H2.6z" />
          <path d="M13.4 3.4H9.3c-.8 0-1.3.5-1.3 1.3v8.2c0-.8.5-1.3 1.3-1.3h4.1z" />
        </svg>
      );
    case 'calendar':
      return (
        <svg {...shared}>
          <rect x="2.6" y="3.4" width="10.8" height="9.4" rx="1.2" />
          <path d="M2.6 6.5h10.8M5.6 2.2v2.4M10.4 2.2v2.4" />
        </svg>
      );
    case 'doc':
      return (
        <svg {...shared}>
          <path d="M4 2.5h5.2L12 5.3v8.2H4z" />
          <path d="M9.2 2.5v2.8H12M6 8.2h4M6 10.4h4" />
        </svg>
      );
    case 'bookmark':
      return (
        <svg {...shared}>
          <path d="M4.5 2.8h7v10.4L8 10.6l-3.5 2.6z" />
        </svg>
      );
    case 'forum':
      return (
        <svg {...shared}>
          <path d="M2.4 3.4h7.2a1 1 0 0 1 1 1v3.6a1 1 0 0 1-1 1H5.4L3.3 10.9V9h-.9a1 1 0 0 1-1-1V4.4a1 1 0 0 1 1-1Z" />
          <path d="M11.3 6.1h.3a1 1 0 0 1 1 1v3.2a1 1 0 0 1-1 1h-.3v1.8l-2.1-1.8" />
        </svg>
      );
    case 'textbook':
      return (
        <svg {...shared}>
          <path d="M3.4 3h6.3a2.1 2.1 0 0 1 2.1 2.1v8H5.5A2.1 2.1 0 0 1 3.4 11z" />
          <path d="M3.4 11a2.1 2.1 0 0 1 2.1-2h6.3" />
        </svg>
      );
    case 'star':
      return (
        <svg {...shared}>
          <path d="m8 2.6 1.55 3.14 3.47.5-2.51 2.45.59 3.45L8 10.5l-3.1 1.64.59-3.45L2.98 6.24l3.47-.5z" />
        </svg>
      );
  }
}

/**
 * 弹窗留三个动作区：设置；帮助与条款；退出登录。
 *
 * 「设置」不再是页面跳转：设置本身改成了弹窗，从哪一页打开都停在哪一页。
 * 使用说明、隐私政策、使用条款原来只在设置「关于与帮助」里，从程序内要
 * 四次点击才能看到条款；按《App 违法违规收集使用个人信息行为认定方法》
 * 对「便捷访问」的要求，这里再加直达入口，登录后两次点击可达。
 */
const DOC_PATHS = { guide: '/help', privacy: '/help/privacy', terms: '/help/terms' } as const;

function openDoc(name: keyof typeof DOC_PATHS) {
  window.open(DOC_PATHS[name], `ln-doc-${name}`, 'popup=yes,width=920,height=860');
}
const ROLE_LABEL: Record<Role, string> = { ADMIN: '管理员', TEACHER: '教师', STUDENT: '学生' };

/**
 * 默认头像的底色：按用户稳定地挑一组双色渐变。
 *
 * 不用随机色相——随机出来的组合一半会脏。六组颜色都压过对比度
 * （白字在渐变最亮端仍 ≥ 4.5:1），在深墨青侧栏上各自可辨，
 * 同一用户每次登录都是同一种颜色，像一枚个人印章。
 */
const AVATAR_TONES: [string, string][] = [
  ['#5b8def', '#3557c9'], // 靛蓝
  ['#3fb8a3', '#1f7d74'], // 青瓷
  ['#a97ae0', '#7646b8'], // 紫藤
  ['#d98e5f', '#a85c34'], // 陶土
  ['#c9a24d', '#8f641c'], // 黄铜
  ['#68829e', '#3f5266'], // 石青
];

function avatarTone(seed: string): [string, string] {
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
  }
  return AVATAR_TONES[hash % AVATAR_TONES.length] ?? AVATAR_TONES[0]!;
}

/**
 * 头像即菜单入口。原先常驻在侧栏底部的三态明暗、退出登录、四个帮助链接，
 * 全部收进这个弹窗——低频动作不该占版面。
 *
 * 交互按 disclosure 模式做，不用 role="menu"：里面是普通按钮与链接，
 * Tab 能正常走，读屏也不用额外学一套方向键规则。
 */
function UserMenu({ user }: { user: SessionUser }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const [toneFrom, toneTo] = avatarTone(`${user.loginNo}:${user.name}`);

  // 点外部、按 Esc 都关掉；Esc 之后焦点要回到头像，否则读屏会掉到文档开头
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      btnRef.current?.focus();
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const signOut = async () => {
    setBusy(true);
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
      router.push('/login');
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="umenu" ref={rootRef}>
      <button
        ref={btnRef}
        type="button"
        className="rail__user"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={`账户菜单，${user.name}`}
        onClick={() => setOpen((value) => !value)}
      >
        <span
          className="avatar"
          aria-hidden="true"
          style={{ background: `linear-gradient(145deg, ${toneFrom}, ${toneTo})` }}
        >
          {user.avatar ? <img src={user.avatar} alt="" /> : user.initials}
        </span>
        <span className="rail__user-text">
          <span className="rail__user-name">{user.name}</span>
          <span className="rail__user-role">
            {ROLE_LABEL[user.role]} · {user.loginNo}
          </span>
        </span>
        <span className="rail__user-caret" aria-hidden="true">
          <svg viewBox="0 0 12 12" width="10" height="10">
            <path
              d="M3 4.6 6 7.6l3-3"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
      </button>

      {open && (
        <div className="umenu__pop" id={menuId}>
          <nav className="umenu__links" aria-label="设置与帮助">
            <button
              type="button"
              className="umenu__link"
              onClick={() => {
                setOpen(false);
                openSettings('pref-theme');
              }}
            >
              设置
            </button>
          </nav>

          <div className="umenu__sep" aria-hidden="true" />

          <nav className="umenu__links" aria-label="帮助与条款">
            <button
              type="button"
              className="umenu__link"
              onClick={() => {
                setOpen(false);
                openDoc('guide');
              }}
            >
              使用说明
            </button>
            <button
              type="button"
              className="umenu__link"
              onClick={() => {
                setOpen(false);
                openDoc('privacy');
              }}
            >
              隐私政策
            </button>
            <button
              type="button"
              className="umenu__link"
              onClick={() => {
                setOpen(false);
                openDoc('terms');
              }}
            >
              使用条款
            </button>
          </nav>

          <div className="umenu__sep" aria-hidden="true" />

          <button type="button" className="umenu__signout" onClick={signOut} disabled={busy}>
            {busy ? '正在退出…' : '退出登录'}
          </button>
        </div>
      )}
    </div>
  );
}

export function AppRail({ user }: { user: SessionUser }) {
  const pathname = usePathname() ?? '/';

  return (
    <aside className="rail">
      <Link href="/" className="rail__brand" aria-label="LexiNote 首页">
        <span className="rail__mark" aria-hidden="true">
          L
        </span>
        <span>
          <span className="rail__name">LexiNote</span>
          <span className="rail__sub">法律英语精读</span>
        </span>
      </Link>

      <nav className="rail__nav" aria-label="主导航">
        {NAV_GROUPS.map((group) => (
          <div className="rail__group" key={group.title}>
            <span className="rail__label">{group.title}</span>
            {group.items
              .filter((item) => !item.roles || item.roles.includes(user.role))
              .map((item) => {
                const active = item.match ? item.match(pathname) : pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`rail__link${active ? ' rail__link--active' : ''}`}
                    aria-current={active ? 'page' : undefined}
                  >
                    <span className="rail__icon">
                      <NavIcon name={item.icon} />
                    </span>
                    <span className="rail__linktext">
                      {user.role !== 'STUDENT' && item.teacherLabel ? item.teacherLabel : item.label}
                    </span>
                  </Link>
                );
              })}
          </div>
        ))}
      </nav>

      <div className="rail__foot">
        <UserMenu user={user} />
      </div>
    </aside>
  );
}
