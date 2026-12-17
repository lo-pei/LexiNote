'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * 登录 / 注册页共用的左侧画面：四张新闻照片 + 四句关于「词语与法律」的引文，逐页轮播。
 *
 * 视觉已整体转为白色调（2026-12）：左栏不再是深色满版底图，
 * 而是「白纸上的印张」——照片按自身比例挂在留白里，引文用墨色排在下方。
 *
 * 为什么不用 cover 铺满：四张图比例差得很远（1.91 / 1.50 / 0.79 / 0.80），
 * 统一裁成竖版会把杂志封面那页的刊头与标题切掉。改为**按原比例完整呈现**，
 * 每张图的 aspect-ratio 由上一点给出，尺寸由 max-width / max-height 双向约束。
 */
interface Slide {
  /** 图片文件 */
  photo: string;
  /** 引文正文 */
  quote: string;
  /** 署名 */
  by: string;
}

const SLIDES: Slide[] = [
  {
    photo: '/photos/gate-01.jpg',
    quote: '语言的界限意味着世界的界限。',
    by: '维特根斯坦',
  },
  {
    photo: '/photos/gate-02.jpg',
    quote: '词语终究是符号，符号的意义随接受者心智中的知识与经验而变化。',
    by: '卡多佐',
  },
  {
    photo: '/photos/gate-03.jpg',
    quote: '一个词并非水晶，透明且一成不变；它是活生生思想的外皮，其色彩与内容会随使用时的情境与时间而发生巨大变化。',
    by: '霍姆斯',
  },
  {
    photo: '/photos/gate-04.jpg',
    quote: '法律之明了，不尽在其条文之详尽，乃在其用意之明显，而民得其喻也。',
    by: '霍布斯',
  },
];

const INTERVAL = 3000;

/**
 * 登录 / 注册页的品牌标识，排在右侧白区的表单上方。
 *
 * 原先压在左侧照片上，无论用白字、深字还是垫一块白衬都不成立：
 * 四张新闻图明暗差得远，同一种处理在亮处和暗处必有一边读不清，
 * 垫底衬又像贴上去的卡片。挪到白区之后照片保持纯粹，标识也不必再「打补丁」。
 */
export function GateBrand() {
  return (
    <Link href="/login" className="gate__brand">
      <span className="gate__brand-mark" aria-hidden="true">
        L
      </span>
      <span>
        <span className="gate__brand-name">LexiNote</span>
        <span className="gate__brand-sub">法律英语精读</span>
      </span>
    </Link>
  );
}

export function AuthArt({ footer = 'LAW 2103 · 2026 秋季学期' }: { footer?: string }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const total = SLIDES.length;
  const rootRef = useRef<HTMLElement | null>(null);

  const go = useCallback(
    (delta: number) => setIndex((current) => (current + delta + total) % total),
    [total],
  );

  // 每 3 秒自动前进；鼠标移入、聚焦或切到后台即停。
  // 系统里开了「减少动态效果」就不再自动翻页：CSS 的 prefers-reduced-motion
  // 只管得到 transition / animation，管不到 setInterval；
  // 不加这一句，前庭敏感的用户仍然每三秒被换一屏图。
  // 圆点与左右键手动翻页保留 —— 那是用户主动发起的。
  useEffect(() => {
    if (paused) return;
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (media.matches) return;
    const id = window.setInterval(() => setIndex((current) => (current + 1) % total), INTERVAL);
    return () => window.clearInterval(id);
  }, [paused, total]);

  // 左右方向键翻页；只在这一块有焦点或未聚焦别处时生效
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      go(-1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      go(1);
    }
  };

  return (
    <section
      className="gate__art"
      ref={rootRef}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
      onKeyDown={onKeyDown}
      aria-roledescription="轮播"
      aria-label="关于词语与法律的四则引文"
    >
      {/* 品牌不放在照片上：四张新闻图明暗各异，白字压亮处、深字压暗处都会翻车，
          垫一块白衬又像贴上去的卡片。移到右侧白区（见 <GateBrand />）后，
          左栏就纯粹是一张照片，不再需要在图上挤任何东西。 */}

      {/* 满版底图：四张常驻图层叠放，靠 opacity 交叉淡入，避免切图闪白。
          图片按 cover 铺满整块左栏，上面再垫一层白纱，
          让深色文字在白纸上读得清，同时整页仍是白色调。 */}
      <div className="gate__art-media" aria-hidden="true">
        {SLIDES.map((slide, i) => (
          <div
            key={slide.photo}
            className="gate__art-photo"
            data-on={i === index ? 'true' : 'false'}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={slide.photo} alt="" loading={i === 0 ? 'eager' : 'lazy'} />
          </div>
        ))}
        <div className="gate__art-veil" />
      </div>

      <div className="gate__art-stage">
        <div className="gate__art-slide" key={index}>
          <p className="gate__quote">{SLIDES[index]!.quote}</p>
          {/* 只署名，不附原文：这段是视觉引文不是文献引用，
              中英对照会把视线从照片和引文本身拉走。 */}
          <p className="gate__cite">
            <span className="gate__cite-by">{SLIDES[index]!.by}</span>
          </p>
        </div>
      </div>

      <div className="gate__art-bar">
        {/* 只有页码点，不放左右箭头：四则引文靠自动轮播切换，点圆点可直接跳转 */}
        <span className="gate__art-dots">
          {SLIDES.map((slide, i) => (
            <button
              key={slide.photo}
              type="button"
              className="gate__art-dot"
              data-on={i === index ? 'true' : 'false'}
              onClick={() => setIndex(i)}
              aria-label={`第 ${i + 1} 则：${slide.by}`}
              aria-current={i === index ? 'true' : undefined}
            />
          ))}
        </span>

        <div className="gate__art-foot">
          <span>{footer}</span>
          <span className="gate__art-legal">
            <Link href="/privacy">隐私政策</Link>
            <span aria-hidden="true">·</span>
            <Link href="/terms">使用条款</Link>
          </span>
        </div>
      </div>
    </section>
  );
}