import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * chromokit's rule, held here as chromokit holds it (its test/sizes.test.mjs):
 * nothing on screen is smaller than 11 px. Every font size in the app's
 * stylesheet is a chromokit step (the smallest, `--cx-step--2`, is 11.52 px),
 * or a length that is checked here.
 */
describe('type sizes', () => {
  const css = readFileSync(new URL('../src/ui/styles.css', import.meta.url), 'utf8')

  it('sets no font under 11 px', () => {
    const sizes = [...css.matchAll(/font(?:-size)?\s*:[^;]*?(\d+(?:\.\d+)?)(px|rem|em)\b/g)]
    const small: string[] = []
    for (const [whole, value, unit] of sizes) {
      const px = unit === 'px' ? Number(value) : Number(value) * 16
      // An `em` is relative to its parent, so only its own size can be read here: a
      // line-height or a weight is not a size.
      if (/\d\s*\/\s*\d/.test(whole) && unit !== 'px') continue
      if (px < 11) small.push(whole.trim())
    }
    expect(small).toEqual([])
  })

  it('uses chromokit’s steps for type, never one smaller than --cx-step--2', () => {
    const steps = [...css.matchAll(/var\(--cx-step-(-?\d)\)/g)].map((match) => Number(match[1]))
    expect(Math.min(...steps)).toBeGreaterThanOrEqual(-2)
  })
})
