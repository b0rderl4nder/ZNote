(() => {
  if (globalThis.ZNoteConfirmRepeat) return;
  globalThis.ZNoteConfirmRepeat = (job, root = document.body) => new Promise(resolve => {
    const active = job.status === 'running' || job.status === 'queued';
    const action = active ? 'view' : job.status === 'failed' ? 'resume' : 'restart';
    const copy = {
      view: ['这个链接正在采集', '可以查看原任务的进度。', '查看进度'],
      resume: ['这个链接还有未完成的采集', '继续原任务，已保存的内容会跳过。', '继续采集'],
      restart: ['这个链接已经采集过', '再次采集会创建新任务，保留已入库的内容。', '再次采集'],
    }[action];
    const dialog = document.createElement('dialog');
    dialog.className = 'znote-repeat-confirmation';
    dialog.setAttribute('aria-labelledby', 'znote-repeat-title');
    dialog.setAttribute('aria-describedby', 'znote-repeat-detail');
    dialog.innerHTML = `<style>
      .znote-repeat-confirmation { position:fixed;inset:0;margin:auto;box-sizing:border-box;width:min(360px,calc(100% - 24px));max-height:calc(100% - 24px);padding:17px;border:1px solid #536481;border-radius:12px;background:#1d2633;color:#edf2f9;font:13px/1.55 system-ui,sans-serif;box-shadow:0 12px 40px #0006;pointer-events:auto;overflow:auto }
      .znote-repeat-confirmation::backdrop { background:#101723b8 }
      .znote-repeat-confirmation h2 { margin:0;font-size:15px;color:inherit }
      .znote-repeat-confirmation p { margin:7px 0;overflow-wrap:anywhere }
      .znote-repeat-confirmation .repeat-work { font-weight:600;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden }
      .znote-repeat-confirmation #znote-repeat-detail { color:#becce0 }
      .znote-repeat-confirmation form { display:flex;justify-content:flex-end;gap:8px;margin:14px 0 0 }
      .znote-repeat-confirmation button { width:auto;min-height:36px;padding:4px 12px;border:1px solid #455773;border-radius:7px;background:#27364a;color:#edf2f9;font:inherit;cursor:pointer }
      .znote-repeat-confirmation button[value='confirm'] { background:#356197;border-color:#5d8dc7 }
      .znote-repeat-confirmation button:focus-visible { outline:2px solid #b7d2f7;outline-offset:2px }
    </style><h2 id="znote-repeat-title"></h2><p class="repeat-work"></p><p id="znote-repeat-detail"></p><form method="dialog"><button type="button" value="cancel" autofocus>取消</button><button type="button" value="confirm"></button></form>`;
    dialog.querySelector('h2').textContent = copy[0];
    dialog.querySelector('.repeat-work').textContent = job.title || job.source_url || '';
    const {saved,expected} = job.media_progress || {};
    dialog.querySelector('#znote-repeat-detail').textContent = (expected > 0 ? `已保存 ${saved || 0} / ${expected} 项。` : '') + copy[1];
    dialog.querySelector('button[value="confirm"]').textContent = copy[2];
    let confirmed = false;
    for (const button of dialog.querySelectorAll('button')) button.addEventListener('click', event => {
      if (!event.isTrusted) return;
      confirmed = button.value === 'confirm';
      dialog.close();
    });
    dialog.addEventListener('keydown', event => event.stopPropagation());
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(confirmed ? action : null);
    }, {once:true});
    root.append(dialog);
    dialog.showModal();
  });
})();
