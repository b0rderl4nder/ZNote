import {captureOptions} from '../shared/capture-options.js';

// Keep personal notes out of link detection and media discovery. Append them
// only when writing the final item, never to the shared text or the plan.
export function appendRemark(content = '', remark) {
  if (!remark) return content;
  const block = '采集备注：' + remark;
  if (('\n\n' + content + '\n\n').includes('\n\n' + block + '\n\n')) return content;
  const result = content ? content + '\n\n' + block : block;
  if (result.length > 500000) throw Object.assign(new Error('正文和备注合计过长，未覆盖原内容'), {status:400});
  return result;
}

export function captureFields({favorite, remark}, content = '') {
  return {content:appendRemark(content, remark), ...(favorite && {favorite:true}), ...(remark && {remark})};
}

export function uploadFields(fields) {
  const favorite = fields.favorite === 'true' ? true : fields.favorite === 'false' ? false : fields.favorite;
  const options = captureOptions({favorite, remark:fields.remark});
  return {...fields, ...captureFields(options, fields.content), favorite:!!options.favorite, remark:options.remark};
}

export function sameAnnotations(a, b) {
  return !!a.favorite === !!b.favorite && (a.remark || '') === (b.remark || '');
}
