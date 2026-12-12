const storageKey = 'captureReceipts';

export async function listCaptureReceipts() {
  return (await chrome.storage.local.get(storageKey))[storageKey] || [];
}

export function updateCaptureReceipt(key, fields) {
  // The popup and the service worker can finish requests concurrently.
  const write = async () => {
    const rows = await listCaptureReceipts();
    const previous = rows.find(row => row.key === key);
    if (typeof fields.checkedAt === 'number' && (!previous || previous.jobId !== fields.jobId ||
        (previous.checkedAt || 0) > fields.checkedAt)) return;
    const next = {key, created_at: Date.now(), ...previous, ...fields};
    await chrome.storage.local.set({
      [storageKey]: [next, ...rows.filter(row => row.key !== key)].sort((a,b)=>Number(capturePending(b.state))-Number(capturePending(a.state))||b.created_at-a.created_at).slice(0, 300),
    });
  };
  return globalThis.navigator?.locks ? navigator.locks.request(storageKey, write) : write();
}

export const capturePending = state => ['queued', 'running', 'saving'].includes(state);

export function captureSnapshot(job, checkedAt = Date.now()) {
  return { jobId: job.id, state: job.status, title: job.title, message: job.message,
    itemId: job.item_id || null, progress: job.media_progress || null, checkedAt,
    attempt: job.last_attempt_at ?? job.attempt ?? job.created_at ?? null,
    finishedAt: Date.parse(job.finished_at) || null,
    activeObservedAt: capturePending(job.status) ? checkedAt : null,
    activity: Date.parse(job.finished_at||job.last_attempt_at||job.created_at)||checkedAt };
}

export function captureReceiptSource(text) {
  const value = String(text || '').match(/https?:\/\/[^\s<>"]+/i)?.[0];
  try {
    const url = new URL(value);
    if (url.username || url.password) return '';
    // The receipt needs an identifiable link, not the raw pasted share text.
    return url.href.slice(0, 8192);
  } catch { return ''; }
}
