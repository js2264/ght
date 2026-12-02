/**
 * Patch a live tree into the shape of a freshly drawn one, keeping every
 * element that is still the same thing (SPECS §6.5).
 *
 * The views draw themselves from scratch — simple to write, simple to read —
 * and the engine sends a repository's state whole whenever anything in it
 * moves: a running workflow's jobs every few seconds, the budget after every
 * response. Replacing the drawn elements each time was what made a dropdown
 * close under the reader's hand and a tooltip vanish within a second: the
 * element they were pointing at was no longer in the page. So the fresh tree
 * is drawn off-page and *morphed* into the live one: an element that is still
 * the same tag (and the same `data-key`, where it has one) is kept and only its
 * attributes and text are brought up to date. The element under the pointer,
 * with its tooltip, and an open `<select>` survive any update that does not
 * change them.
 *
 * Three things are never taken away by a morph, because the reader put them
 * there rather than the drawing: a `<details>` that was opened, the value of
 * a field that has the keyboard, and the transient classes of an animation
 * still running ({@link TRANSIENT}).
 *
 * Listeners stay with the element that was kept, so a handler must read what
 * it needs when it runs (`this.filters`, a key it was given) rather than from
 * a closure over the drawing that made it.
 */

/** Classes an animation or a gesture puts on an element, which a redraw does not know about. */
export const TRANSIENT = ['is-updated', 'is-pinged', 'is-spinning', 'is-drag-source', 'drop-before', 'drop-after', 'drop-into', 'is-armed']

function keyOf(node: Node): string | null {
  if (!(node instanceof Element)) return null
  return node.getAttribute('data-key') ?? node.getAttribute('data-morph')
}

function sameKind(a: Node, b: Node): boolean {
  if (a.nodeType !== b.nodeType) return false
  if (!(a instanceof Element) || !(b instanceof Element)) return true
  return a.tagName === b.tagName && keyOf(a) === keyOf(b)
}

function patchAttributes(from: Element, to: Element): void {
  for (const attr of [...from.attributes]) {
    if (to.hasAttribute(attr.name)) continue
    if (attr.name === 'open' && from.tagName === 'DETAILS') continue
    from.removeAttribute(attr.name)
  }
  for (const attr of [...to.attributes]) {
    if (attr.name === 'class') {
      const next = new Set(to.classList)
      for (const name of TRANSIENT) if (from.classList.contains(name)) next.add(name)
      const value = [...next].join(' ')
      if (from.getAttribute('class') !== value) from.setAttribute('class', value)
      continue
    }
    if (from.getAttribute(attr.name) !== attr.value) from.setAttribute(attr.name, attr.value)
  }
  // A field's value is a property, not an attribute; the one with the keyboard keeps what is being typed.
  if ((from instanceof HTMLInputElement || from instanceof HTMLSelectElement || from instanceof HTMLTextAreaElement) && from !== document.activeElement) {
    const value = (to as HTMLInputElement).value
    if (from.value !== value) from.value = value
  }
  if (from instanceof HTMLInputElement && from.type === 'checkbox' && from !== document.activeElement) {
    from.checked = (to as HTMLInputElement).checked
    from.indeterminate = (to as HTMLInputElement).indeterminate
  }
}

/** Make `from` look like `to`, keeping `from` where it can; returns the node now in the page. */
export function morph(from: Node, to: Node): Node {
  if (!sameKind(from, to)) {
    ;(from as ChildNode).replaceWith(to)
    return to
  }
  if (!(from instanceof Element) || !(to instanceof Element)) {
    if (from.nodeValue !== to.nodeValue) from.nodeValue = to.nodeValue
    return from
  }
  patchAttributes(from, to)
  morphChildren(from, to)
  return from
}

/**
 * Make `from`'s children look like `to`'s. Keyed children are matched by
 * key wherever they stand, and moved rather than rebuilt; the rest by their
 * place and their tag.
 */
export function morphChildren(from: Element, to: Element | DocumentFragment): void {
  const keyed = new Map<string, Node>()
  for (const child of from.childNodes) {
    const key = keyOf(child)
    if (key !== null) keyed.set(key, child)
  }
  let cursor: ChildNode | null = from.firstChild
  for (const next of [...to.childNodes]) {
    const key = keyOf(next)
    let match: Node | null = null
    if (key !== null) {
      match = keyed.get(key) ?? null
      keyed.delete(key)
    } else {
      // Unkeyed: the next unkeyed node in place, if it is the same kind.
      while (cursor !== null && keyOf(cursor) !== null && !keyed.has(keyOf(cursor) as string)) cursor = cursor.nextSibling
      if (cursor !== null && keyOf(cursor) === null && sameKind(cursor, next)) match = cursor
    }
    if (match === null) {
      from.insertBefore(next, cursor)
      continue
    }
    if (match === cursor) cursor = cursor.nextSibling
    else from.insertBefore(match, cursor)
    morph(match, next)
  }
  while (cursor !== null) {
    const rest: ChildNode | null = cursor.nextSibling
    cursor.remove()
    cursor = rest
  }
  // Keyed nodes the new drawing no longer has, wherever they stood.
  for (const stale of keyed.values()) if (stale.parentNode === from) stale.parentNode.removeChild(stale)
}

/** Replace an element's children with new ones, by morph. */
export function setChildren(parent: Element, ...children: Node[]): void {
  const fragment = document.createDocumentFragment()
  for (const child of children) fragment.appendChild(child)
  morphChildren(parent, fragment)
}
