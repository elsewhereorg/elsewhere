import { useMemo } from 'react'
import { renderProfileTemplate, type TemplateData } from '../lib/profileCanvas'
import type { CodeProfile } from './ProfileCanvas'
import { SandboxedHtml } from './SandboxedHtml'

const absolute = (value: string | null | undefined) => {
  if (!value) return ''
  try { return new URL(value, window.location.origin).href } catch { return '' }
}
const originOf = (value: string) => { try { return new URL(value).origin } catch { return '' } }

/** The values a code-mode template can use. Documented in the designer (`TEMPLATE_FIELDS` / `TEMPLATE_LISTS`). */
export function templateData(profile: CodeProfile): { data: TemplateData; origins: string[] } {
  const profileUrl = absolute(`/profiles/${encodeURIComponent(profile.handle)}`)
  const data: TemplateData = {
    display_name: profile.display_name || profile.handle, handle: profile.handle, bio: profile.bio, about: profile.about,
    title: profile.title ?? '', subtitle: profile.subtitle ?? '', avatar: absolute(profile.avatar), cover: absolute(profile.cover),
    website: profile.website, followers: profile.followers, following: profile.following, profile_url: profileUrl,
    articles: profile.articles.map(item => ({ title: item.title, excerpt: item.excerpt, url: item.path ? absolute(item.path) : profileUrl, cover: absolute((item as { cover?: string | null }).cover), date: item.published_at ? new Date(item.published_at).toLocaleDateString() : '' })),
    posts: profile.posts.map(post => ({ body: post.body, date: new Date(post.created_at).toLocaleDateString(), url: absolute(`/posts/${post.id}`) })),
    moments: profile.moments.map(moment => ({ media: absolute(moment.media), caption: moment.caption, alt: moment.alt_text || moment.caption, is_video: moment.media_type === 'video' })),
    links: profile.links.map(link => ({ label: link.label, url: link.url })),
  }
  const urls = [data.avatar, data.cover, ...(data.articles as { cover: string }[]).map(item => item.cover), ...(data.moments as { media: string }[]).map(item => item.media)] as string[]
  return { data, origins: [...new Set(urls.map(originOf).filter(Boolean))] }
}

/** A profile written from scratch in HTML and CSS. It runs in the locked-down sandbox: no scripts, forms or access to the app. */
export function ProfileCodeView({ html, css, profile, minHeight }: { html: string; css: string; profile: CodeProfile; minHeight?: number }) {
  const { markup, origins } = useMemo(() => {
    const { data, origins } = templateData(profile)
    return { markup: renderProfileTemplate(html, data), origins }
  }, [html, profile])
  return <div className="pcode-page"><SandboxedHtml html={markup} css={css} title={`${profile.display_name || profile.handle}'s profile`} className="pcode-frame" imageOrigins={origins} minHeight={minHeight ?? Math.max(520, window.innerHeight - 140)} fill/></div>
}
