/** Shapes and helpers for posts that can be reposted or quoted. */
export type PostAuthor = { id: number; handle: string; display_name: string; avatar: string | null }
export type UnavailablePost = { id: number; unavailable: true }
export type SharedPost = {
  id: number
  body: string
  visibility: 'public' | 'followers' | 'private'
  like_count: number
  liked: boolean
  bookmarked: boolean
  reply_count: number
  repost_count: number
  reposted: boolean
  repost_of: number | null
  reply_to?: number | null
  reposted_post: SharedPost | UnavailablePost | null
  created_at: string
  author: PostAuthor
}

export const isUnavailable = (post: SharedPost['reposted_post']): post is UnavailablePost => !!post && 'unavailable' in post

/** A plain repost (empty body) is shown as the original post with a "reposted by" line. */
export function displayedPost(post: SharedPost): { shown: SharedPost; repostedBy: PostAuthor | null } {
  if (!post.body && post.reposted_post && !isUnavailable(post.reposted_post)) return { shown: post.reposted_post, repostedBy: post.author }
  return { shown: post, repostedBy: null }
}

/** Apply a change to every copy of a post in a list, including copies nested inside reposts and quotes. */
export function patchPosts<T extends SharedPost>(items: T[], id: number, patch: Partial<SharedPost>): T[] {
  return items.map(item => {
    let next: T = item.id === id ? { ...item, ...patch } : item
    if (next.reposted_post && !isUnavailable(next.reposted_post) && next.reposted_post.id === id) next = { ...next, reposted_post: { ...next.reposted_post, ...patch } }
    return next
  })
}
