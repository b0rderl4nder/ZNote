export const date = (d) =>
  new Date(d).toLocaleDateString("zh-CN", { month: "short", day: "numeric" });

export async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext)
    return navigator.clipboard.writeText(text);
  const element = document.createElement("textarea");
  element.value = text;
  element.style.position = "fixed";
  element.style.opacity = "0";
  const active = document.activeElement;
  (document.querySelector('dialog[open]') || document.querySelector('[role="dialog"]') || document.body).append(element);
  element.select();
  const ok = document.execCommand("copy");
  element.remove();
  active?.focus({preventScroll:true});
  if (!ok) throw new Error("无法复制");
}
