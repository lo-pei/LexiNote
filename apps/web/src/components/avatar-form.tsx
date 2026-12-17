'use client';

import { useRouter } from 'next/navigation';
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { api, errorMessage } from '@/lib/client';

/**
 * 设置 › 账号 › 头像。
 *
 * 选图后先进入裁切：自动对准照片中的人脸（浏览器支持 FaceDetector 时），
 * 否则默认居中；用户可以拖动、缩放，把方框里的部分留作头像。
 * 确认后压成 256×256 的 jpeg data URL 再上传——不走 multipart，
 * 头像和其余数据一样落在本机 SQLite 里，备份时不会漏。
 *
 * 位置与缩放的换算都在「舞台坐标」里做：舞台是 240px 的方框，
 * 输出时按同一比例放大到 256px，拖到哪儿就裁到哪儿，所见即所得。
 */

const STAGE = 240;
const SIZE = 256;
const MAX_ZOOM = 3;
const MAX_FILE = 10 * 1024 * 1024;

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

interface CropState {
  url: string;
  image: HTMLImageElement;
  natW: number;
  natH: number;
  /** zoom = 1 时，短边正好填满舞台 */
  base: number;
  zoom: number;
  /** 图片左上角在舞台内的位置（px，≤0） */
  x: number;
  y: number;
}

interface FaceBox {
  boundingBox: { x: number; y: number; width: number; height: number };
}
interface FaceDetectorLike {
  detect(source: HTMLImageElement): Promise<FaceBox[]>;
}
interface FaceDetectorCtorLike {
  new (options?: { maxDetectedFaces?: number; fastMode?: boolean }): FaceDetectorLike;
}

/** 浏览器带 Shape Detection API 时先把人脸放到正中；没有就保持居中 */
async function detectFace(image: HTMLImageElement): Promise<FaceBox | null> {
  const Ctor = (window as unknown as { FaceDetector?: FaceDetectorCtorLike }).FaceDetector;
  if (!Ctor) return null;
  try {
    const detector = new Ctor({ maxDetectedFaces: 1, fastMode: true });
    const faces = await detector.detect(image);
    return faces[0] ?? null;
  } catch {
    return null;
  }
}

function drawSize(crop: CropState): { width: number; height: number } {
  return { width: crop.natW * crop.base * crop.zoom, height: crop.natH * crop.base * crop.zoom };
}

function withClamp(crop: CropState): CropState {
  const { width, height } = drawSize(crop);
  return {
    ...crop,
    x: clamp(crop.x, STAGE - width, 0),
    y: clamp(crop.y, STAGE - height, 0),
  };
}

async function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const element = new Image();
    element.onload = () => resolve(element);
    element.onerror = () => reject(new Error('这张图片读不出来，换一张试试。'));
    element.src = url;
  });
}

export function AvatarForm({ initial }: { initial: string | null }) {
  const router = useRouter();
  const [preview, setPreview] = useState<string | null>(initial);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);
  const [crop, setCrop] = useState<CropState | null>(null);
  const [faceTip, setFaceTip] = useState('');
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const urlRef = useRef<string | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  const releaseUrl = () => {
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    }
  };

  // 弹窗随时可能被关掉，object URL 要跟着释放
  useEffect(() => {
    return () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    };
  }, []);

  const cancelCrop = () => {
    setCrop(null);
    setFaceTip('');
    setDragging(false);
    dragRef.current = null;
    releaseUrl();
  };

  const pick = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      setNote({ tone: 'bad', text: '只支持 PNG、JPEG、WebP 图片。' });
      return;
    }
    if (file.size > MAX_FILE) {
      setNote({ tone: 'bad', text: '图片太大，请选 10MB 以内的。' });
      return;
    }
    setBusy(true);
    setNote(null);
    let url = '';
    try {
      url = URL.createObjectURL(file);
      const image = await loadImage(url);
      const natW = image.naturalWidth;
      const natH = image.naturalHeight;
      if (!natW || !natH) throw new Error('这张图片读不出来，换一张试试。');
      const base = STAGE / Math.min(natW, natH);
      releaseUrl();
      urlRef.current = url;
      const initialCrop = withClamp({
        url,
        image,
        natW,
        natH,
        base,
        zoom: 1,
        x: (STAGE - natW * base) / 2,
        y: (STAGE - natH * base) / 2,
      });
      setCrop(initialCrop);
      setFaceTip('');

      const face = await detectFace(image);
      if (!face) {
        setFaceTip('拖动图片调整位置，滑杆缩放；方框里的部分就是头像。');
        return;
      }
      setFaceTip('已自动对准照片中的人脸；还可以再拖动或缩放。');
      setCrop((current) => {
        // 检测回来之前用户可能已经取消或换了图
        if (!current || current.url !== url) return current;
        const box = face.boundingBox;
        const zoom = clamp((0.52 * STAGE) / Math.max(1, box.height * current.base), 1, MAX_ZOOM);
        const drawW = current.natW * current.base * zoom;
        const drawH = current.natH * current.base * zoom;
        const centerX = (box.x + box.width / 2) * current.base * zoom;
        const centerY = (box.y + box.height / 2) * current.base * zoom;
        return {
          ...current,
          zoom,
          x: clamp(STAGE / 2 - centerX, STAGE - drawW, 0),
          y: clamp(STAGE / 2 - centerY, STAGE - drawH, 0),
        };
      });
    } catch (cause) {
      if (url && urlRef.current !== url) URL.revokeObjectURL(url);
      setNote({ tone: 'bad', text: cause instanceof Error ? cause.message : '这张图片读不出来，换一张试试。' });
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const zoomTo = (next: number) => {
    setCrop((current) => {
      if (!current) return current;
      const zoom = clamp(next, 1, MAX_ZOOM);
      const ratio = zoom / current.zoom;
      return withClamp({
        ...current,
        zoom,
        x: STAGE / 2 - (STAGE / 2 - current.x) * ratio,
        y: STAGE / 2 - (STAGE / 2 - current.y) * ratio,
      });
    });
  };

  const nudge = (dx: number, dy: number) => {
    setCrop((current) => (current ? withClamp({ ...current, x: current.x + dx, y: current.y + dy }) : current));
  };

  const onStageDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!crop || busy) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: crop.x,
      originY: crop.y,
    };
    setDragging(true);
  };

  const onStageMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    setCrop((current) =>
      current ? withClamp({ ...current, x: drag.originX + dx, y: drag.originY + dy }) : current,
    );
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragging(false);
  };

  const onStageKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 12 : 4;
    if (event.key === 'ArrowLeft') nudge(step, 0);
    else if (event.key === 'ArrowRight') nudge(-step, 0);
    else if (event.key === 'ArrowUp') nudge(0, step);
    else if (event.key === 'ArrowDown') nudge(0, -step);
    else return;
    event.preventDefault();
  };

  const saveCrop = async () => {
    if (!crop) return;
    setBusy(true);
    setNote(null);
    try {
      const scale = (crop.natW * crop.base * crop.zoom) / crop.natW; // 舞台 px / 原图 px
      const sourceW = STAGE / scale;
      const sx = clamp(-crop.x / scale, 0, crop.natW - sourceW);
      const sy = clamp(-crop.y / scale, 0, crop.natH - sourceW);
      const canvas = document.createElement('canvas');
      canvas.width = SIZE;
      canvas.height = SIZE;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('当前浏览器不支持图片裁剪，请换一个浏览器。');
      context.imageSmoothingQuality = 'high';
      context.drawImage(crop.image, sx, sy, sourceW, sourceW, 0, 0, SIZE, SIZE);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
      await api('/api/account/avatar', { method: 'POST', body: JSON.stringify({ avatar: dataUrl }) });
      setPreview(dataUrl);
      setNote({ tone: 'ok', text: '头像已更新。' });
      cancelCrop();
      // 侧栏的账户按钮在服务端布局里，刷新一次让它跟上
      router.refresh();
    } catch (cause) {
      setNote({ tone: 'bad', text: errorMessage(cause) });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setNote(null);
    try {
      await api('/api/account/avatar', { method: 'DELETE' });
      setPreview(null);
      setNote({ tone: 'ok', text: '头像已移除，改回显示姓名缩写。' });
      router.refresh();
    } catch (cause) {
      setNote({ tone: 'bad', text: errorMessage(cause) });
    } finally {
      setBusy(false);
    }
  };

  const draw = crop ? drawSize(crop) : null;

  return (
    <div className="avatarform">
      <span className="avatarform__pic" aria-hidden="true">
        {preview ? (
          <img src={preview} alt="" />
        ) : (
          <svg viewBox="0 0 24 24" width="22" height="22" focusable="false">
            <circle cx="12" cy="8.4" r="3.6" fill="none" stroke="currentColor" strokeWidth="1.5" />
            <path
              d="M5 19.4c.8-3.1 3.6-5 7-5s6.2 1.9 7 5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
        )}
      </span>
      <div className="avatarform__body">
        <p className="avatarform__title">头像</p>
        <p className="ln-hint">
          显示在侧栏的账户按钮里。选图后可拖动、缩放，方框里的部分裁成 256×256，只保存在本机数据库。
        </p>
        <div className="avatarform__acts">
          <label
            className="ln-btn ln-btn--outline ln-btn--sm"
            aria-disabled={busy ? 'true' : undefined}
          >
            {busy ? '正在处理…' : preview ? '更换图片…' : '选择图片…'}
            <input
              ref={inputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="sr-only"
              disabled={busy}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void pick(file);
              }}
            />
          </label>
          {preview ? (
            <button
              type="button"
              className="ln-btn ln-btn--quiet ln-btn--sm"
              disabled={busy}
              onClick={() => void remove()}
            >
              移除头像
            </button>
          ) : null}
        </div>
        {note ? (
          <p className={`form-note form-note--${note.tone}`} role="status" aria-live="polite">
            {note.text}
          </p>
        ) : null}
      </div>

      {crop && draw ? (
        <div className="avatarform__crop">
          <div
            className="avatarform__stage"
            role="group"
            aria-label="头像裁切方框，可用方向键微调位置"
            tabIndex={0}
            onPointerDown={onStageDown}
            onPointerMove={onStageMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onKeyDown={onStageKey}
          >
            <img
              src={crop.url}
              alt=""
              draggable={false}
              style={{
                width: draw.width,
                height: draw.height,
                transform: `translate(${crop.x}px, ${crop.y}px)`,
                opacity: dragging ? 0.92 : 1,
              }}
            />
          </div>
          <div className="avatarform__zoom">
            <span aria-hidden="true">−</span>
            <input
              type="range"
              min={1}
              max={MAX_ZOOM}
              step={0.01}
              value={crop.zoom}
              aria-label="缩放头像"
              disabled={busy}
              onChange={(event) => zoomTo(Number(event.target.value))}
            />
            <span aria-hidden="true">＋</span>
          </div>
          <div className="avatarform__cropacts">
            <button
              type="button"
              className="ln-btn ln-btn--primary ln-btn--sm"
              disabled={busy}
              onClick={() => void saveCrop()}
            >
              {busy ? '正在保存…' : '保存头像'}
            </button>
            <button type="button" className="ln-btn ln-btn--quiet ln-btn--sm" disabled={busy} onClick={cancelCrop}>
              取消
            </button>
          </div>
          <p className="ln-hint">{faceTip || '拖动图片调整位置，滑杆缩放；方框里的部分就是头像。'}</p>
        </div>
      ) : null}
    </div>
  );
}