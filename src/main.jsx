import { useState, useEffect, useCallback } from "react";
import { createRoot } from "react-dom/client";
import { Image, FileText, ArrowUpRight, Link, Loader2 } from "lucide-react";
import "./style.css";
import "./features.css";
import "./themes.css";
import "./glitch.css";
import './video.css';
import { AppearanceProvider } from './appearance.jsx';
import { api, send, authenticated } from "./api.js";
import { HelpHint } from './HelpHint.jsx';
import { COLLECTION_EMOJIS, isCollectionEmoji } from '../shared/collection-labels.js';
import './polish.css';
import './preview.css';
import './note-reader.css';
import './group-order.css';
import './compact-views.css';
import { Dialog } from "./ui.jsx";
import { useTheme } from "./features.jsx";
import { TaskProvider } from './Tasks.jsx';
import Workspace from "./Workspace.jsx";
import { deferredDialog } from './deferred-dialog.jsx';

const Detail = deferredDialog(() => import('./ItemDetail.jsx'), '内容详情');
const SettingsPanel = deferredDialog(() => import('./SettingsPanel.jsx'), '设置与连接');

function Auth({ configured, onDone, reason }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className={`auth-page${reason?' auth-recovery':''}`}>
      <div className="auth-art">
        <div className="brand">
          <img src="/icon.svg?v=10" />
          ZNote<span>知识，看得见。</span>
        </div>
        <div className="auth-heading">
          <span className="eyebrow">YOUR PERSONAL KNOWLEDGE SPACE</span>
          <h1>
            收集灵感，
            <br />
            让知识生长。
          </h1>
          <p>
            一张图片，一段文字，一个新的想法。
            <br />
            把值得留住的东西，放在自己的空间里。
          </p>
        </div>
        <div className="auth-tiles">
          <div>
            <Image size={40} />
            <span>图片与灵感</span>
          </div>
          <div>
            <FileText size={40} />
            <span>记录与思考</span>
          </div>
          <div>
            <Link size={40} />
            <span>连接与发现</span>
          </div>
        </div>
        <small>本地存储 · 多端访问 · 开放连接</small>
      </div>
      <form
        className="auth-form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          try {
            await send(`/api/auth/${configured ? "login" : "setup"}`, {
              password,
            });
            onDone();
          } catch (e) {
            setError(e.message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <img className="auth-logo" src="/icon.svg?v=10" />
        <h2>{configured ? "欢迎回到你的知识库" : "创建你的知识空间"}</h2>
        {reason && <div role="status">{reason}</div>}
        <p>
          {configured
            ? "输入访问密码，继续收集与思考。"
            : "先设置一个访问密码，保护你的笔记和图片。"}
        </p>
        <label>
          访问密码 / PIN
          <input
            autoFocus
            type="password"
            autoComplete={configured ? "current-password" : "new-password"}
            minLength={configured ? 1 : 4}
            maxLength={200}
            required
            placeholder={configured ? "输入原来的访问密码或 PIN" : "至少 4 位，可使用四位数字"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error && (
          <div role="alert" className="error">
            {error}
          </div>
        )}
        <button className="primary" disabled={busy}>
          {busy ? (
            <Loader2 className="spin" size={18} />
          ) : (
            <ArrowUpRight size={18} />
          )}{" "}
          {configured ? "进入知识库" : "开始使用 ZNote"}
        </button>
        <small>
          内容保存在运行 ZNote
          的设备上。其他设备连接同一服务，即可访问同一份知识库。
        </small>
      </form>
    </div>
  );
}

function App() {
  const [auth, setAuth] = useState(null),
    [configured, setConfigured] = useState(true),
    [error, setError] = useState("");
  const [hasWorkspace,setHasWorkspace]=useState(false),[authReason,setAuthReason]=useState('');
  const [theme, setTheme, resolvedTheme] = useTheme();
  const checkAuth = useCallback(async () => {
    setError("");
    try {
      try {
        await api("/api/me", {authProbe:true});
        setConfigured(true);
        authenticated();
        setAuth(true);
        setHasWorkspace(true);
        setAuthReason('');
        window.ZNoteCapture?.authorize?.();
        window.dispatchEvent(new Event('znote:refresh'));
      } catch (e) {
        if (e.status !== 401) throw e;
        const status = await api("/api/auth/status");
        setConfigured(status.configured);
        setAuth(false);
      }
    } catch (e) {
      setError(e.message);
    }
  }, []);
  useEffect(() => {
    checkAuth();
  }, [checkAuth]);
  useEffect(()=>{
    const required=()=>{setError('');setAuthReason('登录已失效，请输入原来的 PIN 或访问密码继续。');setAuth(false);};
    const wake=()=>{if(auth&&!document.hidden)api('/api/me').catch(()=>{});};
    window.addEventListener('znote:auth-required',required);
    window.addEventListener('focus',wake);document.addEventListener('visibilitychange',wake);
    return()=>{window.removeEventListener('znote:auth-required',required);window.removeEventListener('focus',wake);document.removeEventListener('visibilitychange',wake);};
  },[auth]);
  if (error)
    return (
      <div className="center-screen">
        <p>{error}</p>
        <button onClick={checkAuth}>重新连接</button>
      </div>
    );
  if (auth === null)
    return (
      <div className="center-screen">
        <Loader2 className="spin" />
        正在连接知识库…
      </div>
    );
  return (
    <>
    {!auth && <Auth configured={configured} onDone={checkAuth} reason={authReason}/>}
    {hasWorkspace && <div hidden={!auth} inert={!auth}>
    <TaskProvider><Workspace
      theme={theme}
      resolvedTheme={resolvedTheme}
      setTheme={setTheme}
      Detail={Detail}
      SettingsPanel={SettingsPanel}
      CollectionDialog={CollectionDialog}
      onLogout={async () => {
        await send("/api/auth/logout", {});
        setHasWorkspace(false);
        setAuthReason('');
        setAuth(false);
      }}
    /></TaskProvider>
    </div>}
    </>
  );
}

function CollectionDialog({ value, onClose, onSave }) {
  const [name, setName] = useState(value.name || "");
  const [color, setColor] = useState(value.color || "#287464");
  const [emoji, setEmoji] = useState(value.emoji);
  const [emojiError, setEmojiError] = useState('');
  const [busy, setBusy] = useState(false);
  const chooseEmoji = icon => { setEmoji(icon); setEmojiError(''); };
  return (
    <Dialog
      title={value.id ? "管理知识库" : "创建知识库"}
      onClose={()=>!busy&&onClose()}
      className="small-dialog"
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const icon = emoji?.trim();
          if (icon && !isCollectionEmoji(icon)) {
            setEmojiError('请输入一个 Emoji');
            return;
          }
          setBusy(true);
          try { await onSave({ name, color, emoji:icon }); }
          finally { setBusy(false); }
        }}
      >
        <p>用一个主题，把相关的图片和笔记放在一起。</p>
        <label>
          知识库名称
          <input
            required
            maxLength={80}
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="例如：设计灵感、学习笔记"
          />
        </label>
        <div className="collection-emoji-field">
          <label>知识库图标<input value={emoji ?? ''} maxLength={64} aria-invalid={!!emojiError} aria-describedby={emojiError ? 'collection-emoji-error' : undefined} placeholder={emoji === undefined ? '自动分配' : '粘贴一个 Emoji'} onChange={e=>chooseEmoji(e.target.value)} /></label>
          <HelpHint label="知识库图标说明">选择或粘贴一个 Emoji，手机和浏览器扩展刷新知识库列表后也会显示。</HelpHint>
        </div>
        <div className="collection-emoji-choices" role="group" aria-label="常用知识库图标">
          {COLLECTION_EMOJIS.map(icon => <button key={icon} type="button" aria-label={`选择图标 ${icon}`} aria-pressed={emoji===icon} onClick={()=>chooseEmoji(icon)}>{icon}</button>)}
          <button type="button" aria-pressed={emoji===''} onClick={()=>chooseEmoji('')}>无图标</button>
        </div>
        {emojiError && <p id="collection-emoji-error" role="alert">{emojiError}</p>}
        <label>
          标记颜色
          <input
            type="color"
            value={color}
            onChange={(e) => setColor(e.target.value)}
          />
        </label>
        <div className="dialog-actions">
          {value.id && (
            <button
              type="button"
              className="danger text-button"
              disabled={busy}
              onClick={() => onSave(null, true)}
            >
              删除知识库（保留内容）
            </button>
          )}
          <button className="primary" disabled={busy}>
            保存知识库
          </button>
        </div>
      </form>
    </Dialog>
  );
}

createRoot(document.getElementById("root")).render(<AppearanceProvider><App /></AppearanceProvider>);
