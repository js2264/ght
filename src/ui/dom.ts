/**
 * The small amount of DOM plumbing the views share.
 *
 * No framework, as in chromosomix and for its reason: the app is a handful of
 * views over data that arrives as whole repository states, and replacing a
 * card's body when its repository changes is all the reconciliation it needs.
 */

export type Child = Node | string | null | undefined | false

export interface ElementOptions {
  class?: string
  text?: string
  title?: string
  id?: string
  type?: string
  value?: string
  placeholder?: string
  href?: string
  disabled?: boolean
  attrs?: Record<string, string>
  dataset?: Record<string, string>
  on?: Partial<Record<keyof HTMLElementEventMap, (event: never) => void>>
}

/** Create an element, set the usual properties, append the children. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options: ElementOptions = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (options.class !== undefined) node.className = options.class
  if (options.text !== undefined) node.textContent = options.text
  if (options.title !== undefined) node.title = options.title
  if (options.id !== undefined) node.id = options.id
  if (options.href !== undefined) node.setAttribute('href', options.href)
  if (options.type !== undefined) node.setAttribute('type', options.type)
  if (options.placeholder !== undefined) node.setAttribute('placeholder', options.placeholder)
  if (options.value !== undefined) (node as HTMLInputElement).value = options.value
  if (options.disabled === true) node.setAttribute('disabled', '')
  if (options.attrs) for (const [key, value] of Object.entries(options.attrs)) node.setAttribute(key, value)
  if (options.dataset) for (const [key, value] of Object.entries(options.dataset)) node.dataset[key] = value
  if (options.on) {
    for (const [name, handler] of Object.entries(options.on)) node.addEventListener(name, handler as EventListener)
  }
  append(node, children)
  return node
}

/** Append children, skipping the falsy ones so `cond && el(...)` reads well. */
export function append(parent: Node, children: Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue
    parent.appendChild(typeof child === 'string' ? document.createTextNode(child) : child)
  }
}

/** A button that runs `onClick`, with its type set so it never submits a form. */
export function button(label: string, onClick: () => void, options: ElementOptions = {}): HTMLButtonElement {
  const node = el('button', { class: 'btn', type: 'button', ...options, text: label })
  node.addEventListener('click', onClick)
  return node
}

/**
 * A link to GitHub, opened in a new tab.
 *
 * Every SHA, number, name and workflow on screen is one of these (SPECS §5):
 * the app is a map of where to go, and GitHub is where things are done.
 * `noopener` so the page it opens cannot reach back into this one; in the
 * desktop app the main process hands it to the system browser instead.
 */
export function link(href: string, options: ElementOptions = {}, ...children: Child[]): HTMLAnchorElement {
  return el(
    'a',
    {
      ...options,
      href,
      attrs: { target: '_blank', rel: 'noopener noreferrer', ...(options.attrs ?? {}) },
    },
    ...children,
  )
}

/** Remove every child. */
export function clear(node: Node): void {
  while (node.firstChild !== null) node.removeChild(node.firstChild)
}

/** Read and write a small preference in `localStorage`, quietly where storage is refused. */
export function readPref(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

export function writePref(key: string, value: string | null): void {
  try {
    if (value === null) window.localStorage.removeItem(key)
    else window.localStorage.setItem(key, value)
  } catch {
    /* a browser that refuses storage still works for this visit */
  }
}

/** Whether a keystroke belongs to a field rather than to the app. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
}
