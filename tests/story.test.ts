import { expect, test } from 'bun:test'
import { backgroundCss, readableOn, STORY_FILTERS } from '../src/lib/story'

test('readableOn picks a legible text colour', () => {
  expect(readableOn('#ffffff')).toBe('#111111')
  expect(readableOn('#000000')).toBe('#ffffff')
  expect(readableOn('not-a-colour')).toBe('#ffffff')
})

test('backgroundCss renders solid, gradient and default backgrounds', () => {
  expect(backgroundCss(undefined)).toBe('#000')
  expect(backgroundCss({ kind: 'solid', color: '#123456' })).toBe('#123456')
  expect(backgroundCss({ kind: 'gradient', from: '#111111', to: '#222222', angle: 90 })).toBe('linear-gradient(90deg, #111111, #222222)')
})

test('every server-accepted filter has a style', () => {
  for (const key of ['none', 'warm', 'cool', 'mono', 'fade', 'vivid', 'noir']) expect(key in STORY_FILTERS).toBe(true)
})
