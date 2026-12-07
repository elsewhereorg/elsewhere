import { describe, expect, test } from 'bun:test'
import { displayedPost, patchPosts, type SharedPost } from '../src/lib/reposts'

const author = (id: number, handle: string) => ({ id, handle, display_name: '', avatar: null })
const post = (id: number, overrides: Partial<SharedPost> = {}): SharedPost => ({
  id, body: `post ${id}`, visibility: 'public', like_count: 0, liked: false, bookmarked: false, reply_count: 0,
  repost_count: 0, reposted: false, repost_of: null, reposted_post: null, created_at: '2026-01-01T00:00:00Z', author: author(1, 'ana'), ...overrides,
})

describe('displayedPost', () => {
  test('a plain repost shows the original with the reposter', () => {
    const original = post(1)
    const repost = post(2, { body: '', repost_of: 1, reposted_post: original, author: author(2, 'bo') })
    expect(displayedPost(repost)).toEqual({ shown: original, repostedBy: author(2, 'bo') })
  })
  test('a quote and an unavailable repost show themselves', () => {
    const quote = post(3, { body: 'my take', repost_of: 1, reposted_post: post(1) })
    expect(displayedPost(quote).shown).toBe(quote)
    const gone = post(4, { body: '', repost_of: 1, reposted_post: { id: 1, unavailable: true } })
    expect(displayedPost(gone)).toEqual({ shown: gone, repostedBy: null })
  })
})

describe('patchPosts', () => {
  test('patches top-level and nested copies of the same post', () => {
    const items = [post(1), post(2, { body: '', repost_of: 1, reposted_post: post(1) }), post(3)]
    const patched = patchPosts(items, 1, { liked: true, like_count: 1 })
    expect(patched[0].liked).toBe(true)
    expect((patched[1].reposted_post as SharedPost).like_count).toBe(1)
    expect(patched[2]).toBe(items[2])
  })
})
