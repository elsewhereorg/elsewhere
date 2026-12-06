import { expect, test } from 'bun:test'
import {
  CANVAS_ANIMATIONS, CANVAS_CATALOG, canvasStyleSheet, clampRotation, clampWidth, layerAnimation, newLayer, renderProfileTemplate,
  starterCanvas, STARTER_CSS, STARTER_HTML, uniqueLayerId, type CanvasLayer,
} from '../src/lib/profileCanvas'

const data = { display_name: 'Ada <b>Lovelace</b>', handle: 'ada', followers: 3, bio: '', avatar: 'https://x.test/a.png', articles: [{ title: 'One', url: 'https://x.test/1' }, { title: 'Two & more', url: 'https://x.test/2' }], posts: [] }

test('template values are always HTML-escaped', () => {
  expect(renderProfileTemplate('<h1>{{display_name}}</h1>', data)).toBe('<h1>Ada &lt;b&gt;Lovelace&lt;/b&gt;</h1>')
  expect(renderProfileTemplate('<a title="{{display_name}}">', { display_name: '" onmouseover="x' })).toBe('<a title="&quot; onmouseover=&quot;x">')
})

test('unknown and structured values render as nothing, never as [object Object]', () => {
  expect(renderProfileTemplate('[{{nope}}][{{articles}}][{{a.b}}]', data)).toBe('[][][]')
})

test('sections repeat lists and show text only when present', () => {
  expect(renderProfileTemplate('{{#articles}}<i>{{title}}</i>{{/articles}}', data)).toBe('<i>One</i><i>Two &amp; more</i>')
  expect(renderProfileTemplate('{{#bio}}has bio{{/bio}}{{^bio}}no bio{{/bio}}', data)).toBe('no bio')
  expect(renderProfileTemplate('{{#avatar}}<img src="{{avatar}}">{{/avatar}}', data)).toBe('<img src="https://x.test/a.png">')
  expect(renderProfileTemplate('{{^posts}}empty{{/posts}}{{#posts}}never{{/posts}}', data)).toBe('empty')
})

test('sections nest, and an unclosed section is left as plain text instead of throwing', () => {
  const nested = { groups: [{ name: 'A', items: [{ n: 1 }, { n: 2 }] }, { name: 'B', items: [] }] }
  expect(renderProfileTemplate('{{#groups}}{{name}}:{{#items}}{{n}}{{/items}}{{^items}}-{{/items}};{{/groups}}', nested)).toBe('A:12;B:-;')
  expect(() => renderProfileTemplate('{{#articles}}never closed', data)).not.toThrow()
})

test('lists are capped so a template cannot be used to build a huge page', () => {
  const many = { rows: Array.from({ length: 500 }, (_, index) => ({ index })) }
  expect(renderProfileTemplate('{{#rows}}x{{/rows}}', many)).toHaveLength(50)
})

test('the starter template renders and keeps the page safe', () => {
  const html = renderProfileTemplate(STARTER_HTML, { ...data, display_name: '<script>alert(1)</script>' })
  expect(html).not.toContain('<script')
  expect(html).toContain('&lt;script&gt;')
  expect(STARTER_CSS).toContain('@keyframes')
})

test('every element type has a catalogue entry and a starter canvas only uses known types', () => {
  expect(Object.keys(CANVAS_CATALOG)).toHaveLength(20)
  for (const layer of starterCanvas().layers ?? []) expect(CANVAS_CATALOG[layer.type]).toBeDefined()
})

test('new elements get unique ids and the type defaults', () => {
  expect(uniqueLayerId('text', ['text-1', 'text-2'])).toBe('text-3')
  const layer = newLayer('button', ['button-1'])
  expect(layer.id).toBe('button-2')
  expect(layer.text).toBe('Open')
  expect(layer.w).toBe(22)
})

test('animations: presets become CSS, none and unknown become nothing, overrides apply', () => {
  const base: CanvasLayer = { id: 'a', type: 'text', x: 0, y: 0, w: 10 }
  expect(layerAnimation(base)).toBeUndefined()
  expect(layerAnimation({ ...base, animation: 'none' })).toBeUndefined()
  expect(layerAnimation({ ...base, animation: 'bogus' as never })).toBeUndefined()
  expect(layerAnimation({ ...base, animation: 'spin' })).toBe(`pcv-spin ${CANVAS_ANIMATIONS.spin.duration}s linear 0s infinite both`)
  expect(layerAnimation({ ...base, animation: 'pulse', duration: 5, delay: 1 })).toBe('pcv-pulse 5s ease-in-out 1s infinite both')
})

test('per-element CSS is scoped to that element only', () => {
  const css = canvasStyleSheet({ layers: [
    { id: 'a', type: 'text', x: 0, y: 0, w: 1, css: '& { color: red } span:hover { color: blue }' },
    { id: 'b', type: 'text', x: 0, y: 0, w: 1 },
    { id: 'c', type: 'text', x: 0, y: 0, w: 1, css: '@keyframes k { to { opacity: 0 } }' },
  ] })
  expect(css).toContain('.pcv-l-a { color: red }')
  expect(css).toContain('.pcv-l-a span:hover { color: blue }')
  expect(css).toContain('@keyframes k')
  expect(css).not.toContain('.pcv-l-b')
})

test('geometry helpers clamp and wrap', () => {
  expect(clampWidth(0)).toBe(2)
  expect(clampWidth(999)).toBe(200)
  expect(clampRotation(190)).toBe(-170)
  expect(clampRotation(-190)).toBe(170)
  expect(clampRotation(45)).toBe(45)
})
