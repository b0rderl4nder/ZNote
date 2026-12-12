import React, { useEffect, useState } from 'react';
import { Dialog } from './ui.jsx';

// Start the module request alongside the data request on a card click.
// Closing while it loads must never reopen a dialog or reset the workspace.
export function deferredDialog(importModule, title) {
  let Panel, pending;
  function preload() {
    if (!pending) pending = importModule().then(module => (Panel = module.default)).catch(error => {
      pending = null;
      throw error;
    });
    return pending;
  }
  function DeferredDialog(props) {
    const [attempt, setAttempt] = useState(0);
    const [error, setError] = useState(false);
    const [Loaded, setLoaded] = useState(() => Panel);
    useEffect(() => {
      if (Loaded) return;
      let active = true;
      preload().then(component => { if (active) setLoaded(() => component); }, () => { if (active) setError(true); });
      return () => { active = false; };
    }, [attempt, Loaded]);
    if (Loaded) return <Loaded {...props}/>;
    return <Dialog title={title} onClose={props.onClose} className="small-dialog">
      {error ? <div className="error" role="alert">载入失败，请检查连接。
        <button onClick={() => { setError(false); setAttempt(n => n + 1); }}>重试加载</button></div> :
        <p role="status">正在载入{title}…</p>}
    </Dialog>;
  }
  DeferredDialog.preload = preload;
  return DeferredDialog;
}
