type Child = Node | string | number | null | undefined | false;
type Props = Record<string, unknown>;

/** Tiny hyperscript helper: h('div', { class: 'x', onclick: fn }, child, ...). */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Props | null,
  ...children: (Child | Child[])[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'html') el.innerHTML = String(v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
    else if (k.startsWith('--')) el.style.setProperty(k, String(v));
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : String(c));
  }
  return el;
}

export function svg(markup: string): SVGElement {
  const t = document.createElement('template');
  t.innerHTML = markup.trim();
  return t.content.firstElementChild as SVGElement;
}

export const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

const FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), select, [tabindex]:not([tabindex="-1"])';

/** For a modal: Tab past its last control comes back to its first, and Shift+Tab the other way. */
export function trapTab(scope: HTMLElement, active: () => boolean) {
  // on the document, before any field's own handler can stop the key
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Tab' || !active()) return;
      const all = [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.getClientRects().length > 0 && !x.closest('[inert], [hidden]'));
      if (!all.length) return;
      const first = all[0];
      const last = all[all.length - 1];
      const at = document.activeElement;
      const outside = !scope.contains(at);
      if (e.shiftKey && (at === first || at === scope || outside)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (at === last || outside)) {
        e.preventDefault();
        first.focus();
      }
    },
    true,
  );
}

/** Focus an element that is still fading in (hidden elements refuse focus): try for a few frames. */
export function focusWhenShown(get: () => HTMLElement | null | undefined, tries = 20) {
  const el = get();
  if (el) el.focus({ preventScroll: true });
  if ((!el || document.activeElement !== el) && tries > 0) requestAnimationFrame(() => focusWhenShown(get, tries - 1));
}
