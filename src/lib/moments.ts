import type { StoryDesign } from './story'

export type Author = { id: number; handle: string; display_name: string; avatar: string | null }
export type Visibility = 'public' | 'followers' | 'private'
export type MomentItem = {
  id: number; author: Author; kind: 'post' | 'story'; story: StoryDesign; caption: string; media: string; media_type: 'image' | 'video'; alt_text: string
  visibility: Visibility; like_count: number; comment_count: number; view_count: number | null; liked: boolean; viewed: boolean
  created_at: string; expires_at: string | null
}
export type StoryGroup = { author: Author; own: boolean; has_unseen: boolean; latest: string; stories: MomentItem[] }
export type Comment = { id: number; author: Author; body: string; created_at: string }
export type Page<T> = { results: T[]; next: string | null; count: number }

export const STORY_SECONDS = 5
export const nameOf = (author: Author) => author.display_name || `@${author.handle}`

export function timeAgo(value: string) {
  const seconds = Math.max(1, Math.round((Date.now() - new Date(value).getTime()) / 1000))
  if (seconds < 60) return 'now'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.round(hours / 24)
  if (days < 7) return `${days}d`
  return new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

/** Where a group's Story starts: its first unseen item, or the beginning for your own. */
export function firstUnseenIndex(group: StoryGroup) { return Math.max(0, group.stories.findIndex(story => !story.viewed)) }

/**
 * The on-screen box a Story grows out of when it opens (and shrinks back into when it closes):
 * whichever element is marked `data-story-origin="<author id>"`, such as a tray bubble or a card on the Stories page.
 */
export function storyOrigin(group: StoryGroup): DOMRect | null {
  const element = document.querySelector<HTMLElement>(`[data-story-origin="${group.author.id}"]`)
  const rect = element?.getBoundingClientRect()
  return rect && rect.width > 0 && rect.height > 0 ? rect : null
}
