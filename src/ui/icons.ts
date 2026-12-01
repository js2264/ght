/**
 * Drawn icons: Lucide's shapes (and GitHub's mark), as inline SVG.
 *
 * Inline rather than a sprite or a font, so an icon takes `currentColor` and
 * the page fetches nothing for it. The shapes are generated data
 * (scripts/build-icons.mjs), and `IconName` is their keys, so a misspelt icon
 * is a type error rather than an empty box.
 */

import { GENERATED_ICONS } from './icons.generated'

const SVG_NS = 'http://www.w3.org/2000/svg'

export type IconName = keyof typeof GENERATED_ICONS

interface IconSpec {
  readonly shapes: ReadonlyArray<readonly [string, Record<string, string>]>
  readonly filled?: boolean
}

export function icon(name: IconName, options: { size?: number; class?: string } = {}): SVGElement {
  const spec: IconSpec = GENERATED_ICONS[name]
  const size = options.size ?? 16
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  svg.setAttribute('class', options.class === undefined ? 'icon' : `icon ${options.class}`)
  if (spec.filled === true) {
    svg.setAttribute('fill', 'currentColor')
    svg.setAttribute('stroke', 'none')
  } else {
    svg.setAttribute('fill', 'none')
    svg.setAttribute('stroke', 'currentColor')
    svg.setAttribute('stroke-width', '2')
    svg.setAttribute('stroke-linecap', 'round')
    svg.setAttribute('stroke-linejoin', 'round')
  }
  for (const [tag, attrs] of spec.shapes) {
    const node = document.createElementNS(SVG_NS, tag)
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value)
    svg.appendChild(node)
  }
  return svg
}

/** A square button that is one icon, with its title as its accessible name. */
export function iconButton(
  name: IconName,
  title: string,
  onClick: () => void,
  options: { class?: string; size?: number; pressed?: boolean } = {},
): HTMLButtonElement {
  const node = document.createElement('button')
  node.type = 'button'
  node.className = options.class ?? 'btn btn-icon'
  node.title = title
  node.setAttribute('aria-label', title)
  if (options.pressed !== undefined) node.setAttribute('aria-pressed', String(options.pressed))
  node.appendChild(icon(name, { size: options.size ?? 16 }))
  node.addEventListener('click', onClick)
  return node
}
