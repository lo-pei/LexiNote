'use client';

import { useCallback, useEffect, useState } from 'react';

interface Preset {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
  hint: string;
}

interface ConfigPayload {
  status: { enabled: boolean; model: string | null; source: 'stored' | 'env' | null };
  config: { baseUrl: string; model: string; keyMask: string };
  defaults: { baseUrl: string; model: string };
  presets: Preset[];
  activeModel: string | null;
}

/**
 * 设置页的「AI 接口」表单。
 *
 * 设计上的两个取舍：
 * 1. **表单和说明放在一起**：密钥去哪申请、填错会报什么错，只有填的时候才需要看，
 *    单独写一篇「配置指南」再让用户跳来跳去，反而找不到。
 * 2. **先测试后保存**：密钥错、Base URL 错、网络不通，三种失败的表现都是「点了没反应」，
 *    所以把测试做成独立按钮，直接回一句人话（401 是密钥、404 是地址、超时是网络）。
 */
export function AiConfigForm() {
  const [data, setData] = useState<ConfigPayload | null>(null);
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [preset, setPreset] = useState('');
  const [busy, setBusy] = useState<'' | 'test' | 'save' | 'clear'>('');
  const [note, setNote] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/ai/config');
      const payload = (await response.json()) as { data?: ConfigPayload };
      if (!response.ok || !payload.data) return;
      setData(payload.data);
      setBaseUrl(payload.data.config.baseUrl || '');
      setModel(payload.data.config.model || '');
      setApiKey('');
    } catch {
      // 拉不到就留空表单，用户仍可填写后保存
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const applyPreset = (id: string) => {
    setPreset(id);
    const hit = data?.presets.find((item) => item.id === id);
    if (!hit) return;
    setBaseUrl(hit.baseUrl);
    setModel(hit.model);
  };

  const post = async (mode: 'test' | 'save' | 'clear') => {
    setBusy(mode);
    setNote(null);
    try {
      const response = await fetch('/api/ai/config', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          baseUrl,
          model,
          ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
          ...(mode === 'test' ? { test: true } : {}),
          ...(mode === 'clear' ? { clear: true } : {}),
        }),
      });
      const payload = (await response.json()) as {
        data?: {
          saved?: boolean;
          status?: ConfigPayload['status'];
          config?: ConfigPayload['config'];
          probe?: { ok: boolean; message: string };
        };
        error?: { message: string } | null;
      };
      if (!response.ok || !payload.data) throw new Error(payload.error?.message ?? '操作失败，请重试。');

      if (mode === 'test') {
        const probe = payload.data.probe;
        setNote({ tone: probe?.ok ? 'ok' : 'bad', text: probe?.message ?? '测试完成。' });
        return;
      }
      if (mode === 'clear') {
        setBaseUrl('');
        setModel('');
        setApiKey('');
        setPreset('');
        setNote({ tone: 'ok', text: '已清除。若部署机配置了环境变量，会回到那套配置。' });
        await load();
        return;
      }
      setNote({ tone: 'ok', text: '已保存，首页立即生效，不需要重启。' });
      await load();
    } catch (cause) {
      setNote({ tone: 'bad', text: cause instanceof Error ? cause.message : '操作失败，请重试。' });
    } finally {
      setBusy('');
    }
  };

  const status = data?.status;
  const configured = Boolean(status?.enabled);

  return (
    <div className="aiconf">
      <p className="aiconf__state">
        {configured ? (
          <>
            <span className="aiconf__dot aiconf__dot--on" aria-hidden="true" />
            已启用 <strong>{status?.model}</strong>
            {status?.source === 'env' ? '（来自部署机的环境变量）' : '（来自本页配置）'}
          </>
        ) : (
          <>
            <span className="aiconf__dot" aria-hidden="true" />
            未配置。阅读、检索与复习不受影响；填好密钥后首页即可提问。
          </>
        )}
      </p>

      <div className="aiconf__presets" role="group" aria-label="服务商预设">
        {(data?.presets ?? []).map((item) => (
          <button
            key={item.id}
            type="button"
            className={`aiconf__preset${preset === item.id ? ' aiconf__preset--on' : ''}`}
            onClick={() => applyPreset(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {preset ? <p className="aiconf__hint">{data?.presets.find((item) => item.id === preset)?.hint}</p> : null}

      <div className="aiconf__fields">
        <label className="aiconf__field">
          <span className="aiconf__label">Base URL</span>
          <input
            className="ln-input"
            value={baseUrl}
            placeholder={data?.defaults.baseUrl ?? 'https://api.deepseek.com/v1'}
            onChange={(event) => setBaseUrl(event.target.value)}
            spellCheck={false}
          />
        </label>
        <label className="aiconf__field">
          <span className="aiconf__label">模型</span>
          <input
            className="ln-input"
            value={model}
            placeholder={data?.defaults.model ?? 'deepseek-chat'}
            onChange={(event) => setModel(event.target.value)}
            spellCheck={false}
          />
        </label>
        <label className="aiconf__field aiconf__field--wide">
          <span className="aiconf__label">
            API Key
            {data?.config.keyMask ? <span className="aiconf__mask">当前 {data.config.keyMask}</span> : null}
          </span>
          <input
            className="ln-input"
            type="password"
            value={apiKey}
            placeholder={data?.config.keyMask ? '留空表示沿用已保存的密钥' : '粘贴密钥，形如 sk-…'}
            onChange={(event) => setApiKey(event.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
        </label>
      </div>

      <div className="aiconf__acts">
        <button type="button" className="ln-btn ln-btn--primary" disabled={busy !== ''} onClick={() => void post('save')}>
          {busy === 'save' ? '正在保存…' : '保存'}
        </button>
        <button type="button" className="ln-btn" disabled={busy !== ''} onClick={() => void post('test')}>
          {busy === 'test' ? '正在测试…' : '测试连接'}
        </button>
        {configured ? (
          <button
            type="button"
            className="ln-btn ln-btn--quiet"
            disabled={busy !== ''}
            onClick={() => void post('clear')}
          >
            清除配置
          </button>
        ) : null}
      </div>

      {note ? <p className={`aiconf__note aiconf__note--${note.tone}`}>{note.text}</p> : null}

      <div className="aiconf__help">
        <h3 className="aiconf__helptitle">怎么拿到密钥</h3>
        <ol className="aiconf__steps">
          <li>
            选一家服务商。国内可直连的有 DeepSeek（platform.deepseek.com）、通义千问（阿里云百炼）、
            智谱 GLM（bigmodel.cn）；也可以在本机跑 Ollama，把 Base URL 指向
            <code className="code-inline">http://127.0.0.1:11434/v1</code>，密钥随意填一个非空值。
          </li>
          <li>在服务商控制台创建 API Key，复制整串（不要漏掉开头几位）。</li>
          <li>粘贴到上面的输入框，先点「测试连接」。看到「连接正常」再点保存。</li>
          <li>回到首页即可提问。之后想换模型，在本页改完保存即可，不用重启服务。</li>
        </ol>
        <h3 className="aiconf__helptitle">几点须知</h3>
        <ul className="aiconf__notes">
          <li>本页保存的是本机全站共用的接口配置：所有登录用户（学生与教师）都能修改，改动对所有账号立即生效。</li>
          <li>密钥以明文保存在本机的数据库文件里（<code className="code-inline">data/lexinote.db</code>），不会上传到任何第三方。请勿把 data 目录同步到公共网盘。</li>
          <li>提问时会把问题与检索到的课文片段发给所选服务商；上传的附件同样如此。涉密材料请不要上传。</li>
          <li>费用由服务商按调用量计费，本平台不做中转，也不记录原文，只统计字符数。</li>
          <li>「清除配置」后，若部署机设置了 <code className="code-inline">AI_API_KEY</code> 环境变量，会回到那套配置。</li>
        </ul>
      </div>
    </div>
  );
}
