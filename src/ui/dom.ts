export function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
}

/** Writes text only when it changed, so idle frames cause no layout work. */
export function setText(el: Element, text: string) {
  if (el.textContent !== text) el.textContent = text;
}

export const fillTrack = (input: HTMLInputElement) => {
  const min = Number(input.min);
  const max = Number(input.max);
  input.style.setProperty('--p', `${((Number(input.value) - min) / (max - min)) * 100}%`);
};

export function segmented<T extends string>(
  root: HTMLElement,
  options: readonly (readonly [T, string])[],
  onPick: (value: T) => void,
): (value: T) => void {
  const buttons = options.map(([value, label]) => {
    const b = h('button', { type: 'button', onclick: () => onPick(value) }, label);
    root.append(b);
    return [value, b] as const;
  });
  return (value) => {
    for (const [v, b] of buttons) b.setAttribute('aria-pressed', String(v === value));
  };
}
