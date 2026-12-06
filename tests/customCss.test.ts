import { expect, test } from 'bun:test'
import { scopeCss } from '../src/lib/customCss'

test('prefixes every selector in a list', () => {
  expect(scopeCss('h1, .a > b { color: red; }')).toBe('.studio-site-root h1, .studio-site-root .a > b { color: red; }\n')
})
test('maps root aliases onto the scope instead of escaping it', () => {
  const out = scopeCss('body { background: #fff } html .x { color: red } :root { --a: 1 }')
  expect(out).not.toMatch(/(^|\n)(body|html|:root)/)
  expect(out).toContain('.studio-site-root { background: #fff }')
  expect(out).toContain('.studio-site-root .x { color: red }')
})
test('scopes inside @media and leaves @keyframes alone', () => {
  const out = scopeCss('@media (max-width: 600px) { p { margin: 0 } } @keyframes spin { from { opacity: 0 } to { opacity: 1 } }')
  expect(out).toContain('@media (max-width: 600px) { .studio-site-root p { margin: 0 }')
  expect(out).toContain('@keyframes spin { from { opacity: 0 } to { opacity: 1 } }')
  expect(out).not.toContain('.studio-site-root from')
})
test('does not split on commas inside :is() and drops unknown at-rules', () => {
  expect(scopeCss(':is(a, b) { top: 0 }')).toBe('.studio-site-root :is(a, b) { top: 0 }\n')
  expect(scopeCss('@import url(x); @font-face { src: url(y) }')).toBe('')
})
test('ignores comments and unterminated blocks', () => {
  expect(scopeCss('/* x */ a { color: red } b { color')).toBe('.studio-site-root a { color: red }\n')
})
