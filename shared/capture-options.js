// Keep submissions without annotations byte-compatible with pending legacy
// jobs. The relay compares the serialized input when a phone retries a POST.
export function captureOptions(raw) {
  if (raw.favorite !== undefined && typeof raw.favorite !== 'boolean') {
    throw Object.assign(new Error('收藏选项无效'), {status:400});
  }
  if (raw.remark !== undefined && (typeof raw.remark !== 'string' || raw.remark.trim().length > 2000)) {
    throw Object.assign(new Error('备注须为不超过 2000 字的文本'), {status:400});
  }
  const remark = raw.remark?.trim();
  return {...(raw.favorite ? {favorite:true} : {}), ...(remark ? {remark} : {})};
}
