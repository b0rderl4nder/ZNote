import { useState, useEffect, useRef } from "react";
import { Plus, ArrowUpRight, Download, Copy, Code2, Globe, KeyRound, LogOut } from "lucide-react";
import { api, send } from "./api.js";
import { HelpHint } from './HelpHint.jsx';
import { IconButton, Dialog } from "./ui.jsx";
import { PreferencesSections } from "./features.jsx";
import { WeixinSettings } from './WeixinSettings.jsx';
import { ClientSettings } from './ClientSettings.jsx';
import { CaptureSettings } from './CaptureSettings.jsx';
import { ExternalAssistantSettings } from './ExternalAssistant.jsx';
import { BackupSettings } from './backups.jsx';
import { WebhookSettings } from './webhooks.jsx';
import { date, copyText } from './display-utils.js';

export default function SettingsPanel({
  onClose,
  notify,
  onLogout,
  collections,
  preferences,
  onPreferences,
  theme,
  setTheme,
  onExport,
}) {
  const [storage, setStorage] = useState(null);
  const [info, setInfo] = useState(null);
  const [tokens, setTokens] = useState([]);
  const [name, setName] = useState("");
  const [scope, setScope] = useState("read");
  const [secret, setSecret] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const tokenRequest = useRef(0);
  async function loadTokens(signal) {
    const current = ++tokenRequest.current;
    try {
      const rows = await api('/api/tokens', { signal });
      if (!signal?.aborted && current === tokenRequest.current) setTokens(rows);
    } catch (e) {
      if (!signal?.aborted && current === tokenRequest.current) setError(e.message);
    }
  }
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    for (const [path, update] of [['/api/info', setInfo], ['/api/storage', setStorage]]) {
      api(path, { signal }).then(value => { if (!signal.aborted) update(value); })
        .catch(e => { if (!signal.aborted) setError(e.message); });
    }
    loadTokens(signal);
    return () => { controller.abort(); tokenRequest.current++; };
  }, []);
  return (
    <Dialog title="设置与连接" onClose={onClose} className="settings-dialog">
      <div className="settings-body">
        <PreferencesSections
          collections={collections}
          preferences={preferences}
          onPreferences={onPreferences}
          theme={theme}
          setTheme={setTheme}
          storage={storage}
        />
        <BackupSettings />
        <CaptureSettings />
        <ClientSettings />
        <ExternalAssistantSettings />
        <WeixinSettings collections={collections} onOpen={id=>{onClose();const target='#item/'+id;if(location.hash===target)window.dispatchEvent(new HashChangeEvent('hashchange'));else location.hash=target;}}/>
        <section>
          <div className="settings-title"><h3>浏览器媒体工具</h3><HelpHint label="浏览器采集">悬停看高清大图，默认 S 下载、Z 入库，支持自定义快捷键。视频浮窗专门嗅探 MP4、WebM 和 m3u8，也可将网页正文保存为 Markdown；采集自动保留来源。</HelpHint><HelpHint label="扩展安装与更新">Chrome / Edge 安装后刷新本页，再点击一键连接。更新时覆盖同一目录、重新加载扩展，连接和偏好会保留。0.7 及更早版本首次升级需移除旧版并重新连接一次。m3u8 合并使用本机 ZNote 服务。</HelpHint></div>

          <div className="connection-actions"><a className="button" href="/api/clipper/download"><Download size={16} />下载扩展</a><button className="primary" data-znote-connect onClick={() => notify('请先安装新版扩展并刷新本页，再点击一键连接')}>一键连接扩展</button></div>
          <p id="znote-connect-status" role="status" className="muted"></p>
        </section>
        <section>
          <div className="settings-title"><h3>其他插件</h3><HelpHint label="其他插件接入">其他插件可通过 ZNote API 保存图片、笔记和套图。请从插件自身的设置中连接知识库，并使用写入令牌；令牌可以在下方管理。专用插件独立维护，不随知识库分发。</HelpHint></div>
          <div className="connection-actions"><a className="button" href="/api/docs" target="_blank" rel="noreferrer">API 接入文档</a></div>

        </section>
        <WebhookSettings />
        <section>
          <div className="settings-title">
            <Globe size={20} />
            <h3>局域网访问</h3><HelpHint label="局域网访问">设备需保持开机；无法连接时，请检查路由器隔离和系统防火墙的 3741 端口。</HelpHint>
          </div>
          <p>
            手机、平板和电脑连接同一个局域网，在浏览器打开以下地址，输入访问密码即可。
          </p>
          {info?.addresses.map((url) => (
            <div className="address" key={url}>
              <code>{url}</code>
              <IconButton
                label={`复制 ${url}`}
                onClick={() =>
                  copyText(url)
                    .then(() => notify("地址已复制"))
                    .catch((e) => setError(e.message))
                }
              >
                <Copy size={16} />
              </IconButton>
            </div>
          ))}
          {info && !info.addresses.length && (
            <p>没有检测到局域网地址，请检查设备的网络连接。</p>
          )}

        </section>
        <section>
          <div className="settings-title">
            <Code2 size={20} />
            <h3>开放 API</h3><HelpHint label="API 令牌">使用独立令牌接入脚本、自动化和其他平台，可选择只读或读写权限，也可随时撤销。增量事件可从 GET /api/events?after=0 读取。</HelpHint>
            <a href="/api-docs" target="_blank" rel="noreferrer">
              接口文档 <ArrowUpRight size={15} />
            </a>
          </div>
          <details className="code-example"><summary>查看调用示例</summary><pre>
            curl {window.location.origin}/api/items \ -H "Authorization: Bearer
            YOUR_TOKEN"
          </pre></details>
          <form
            className="token-form"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError("");
              try {
                const token = await send("/api/tokens", { name, scope });
                setSecret(token.token);
                setName("");
                await loadTokens();
              } catch (e) {
                setError(e.message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <input
              aria-label="令牌名称"
              required
              placeholder="令牌名称，例如：浏览器采集助手"
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
            />
            <select
              aria-label="令牌权限"
              value={scope}
              onChange={(e) => setScope(e.target.value)}
            >
              <option value="read">只读</option>
              <option value="write">读写</option>
              <option value="notify">仅通知（不能读写知识库）</option>
            </select>
            <button disabled={busy || !!secret}>
              <Plus size={16} />
              创建令牌
            </button>
          </form>
          {secret && (
            <div className="secret">
              <strong>请保存令牌，仅在此展示一次</strong>
              <code>{secret}</code>
              <button
                onClick={() =>
                  copyText(secret)
                    .then(() => notify("令牌已复制"))
                    .catch((e) => setError(e.message))
                }
              >
                <Copy size={14} />
                复制
              </button>
              <button onClick={() => setSecret("")}>我已保存</button>
            </div>
          )}
          <div className="token-list">
            {tokens.map((token) => (
              <div key={token.id}>
                <KeyRound size={17} />
                <span>
                  <strong>{token.name}</strong>
                  <small>
                    {token.scope === "notify" ? "仅通知" : token.scope === "read" ? "只读" : "读写"} ·{" "}
                    {date(token.created_at)}
                  </small>
                </span>
                <button
                  className="text-button danger"
                  onClick={async () => {
                    try {
                      await api(`/api/tokens/${token.id}`, {
                        method: "DELETE",
                      });
                      await loadTokens();
                      notify("令牌已撤销");
                    } catch (e) {
                      setError(e.message);
                    }
                  }}
                >
                  撤销
                </button>
              </div>
            ))}
          </div>

        </section>
        <section>
          <div className="settings-title">
            <Download size={20} />
            <h3>数据导出</h3><HelpHint label="导出格式">支持图片、Markdown、JSON、离线网页、资料包，以及按需生成、可在其他设备恢复的迁移 ZIP。</HelpHint>
          </div>

          <button onClick={onExport}>
            <Download size={16} />
            选择导出方式
          </button>
        </section>
        {error && <div className="error">{error}</div>}
        <div className="settings-footer">
          <span>
            ZNote {info?.version} · {info?.storage}
          </span>
          <button onClick={() => onLogout().catch((e) => setError(e.message))}>
            <LogOut size={15} />
            退出登录
          </button>
        </div>
      </div>
    </Dialog>
  );
}
