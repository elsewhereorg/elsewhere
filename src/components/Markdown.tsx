import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

/* Same rule as the server: an @handle that is not glued to a word, an email address or a path. */
const MENTION = /(?<![\w@/.])@([A-Za-z0-9_-]{1,30})/g

function withMentions(text: string, key: number): ReactNode {
  if (!text.includes('@')) return text
  const out: ReactNode[] = []
  let last = 0
  for (const match of text.matchAll(MENTION)) {
    const start = match.index ?? 0
    if (start > last) out.push(text.slice(last, start))
    out.push(<Link key={`${key}-${start}`} className="mention" to={`/profiles/${match[1].toLowerCase()}`}>@{match[1]}</Link>)
    last = start + match[0].length
  }
  if (!out.length) return text
  if (last < text.length) out.push(text.slice(last))
  return <span key={key}>{out}</span>
}

/* --------------------------------------------------------------- markdown */

function renderInlineMarkdown(value: string, images = true, mentions = true): ReactNode[] {
  return value.split(/(!\[[^\]]*\]\(https?:\/\/[^)\s]+\)|\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)]+\))/g).filter(Boolean).map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**')) return <strong key={index}>{part.slice(2, -2)}</strong>
    if (part.startsWith('*') && part.endsWith('*')) return <em key={index}>{part.slice(1, -1)}</em>
    if (part.startsWith('`') && part.endsWith('`')) return <code key={index}>{part.slice(1, -1)}</code>
    const image = part.match(/^!\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)$/)
    if (image && !images) return part
    if (image) return <img key={index} className="st-inline-img" src={image[2]} alt={image[1]} loading="lazy"/>
    const link = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/)
    if (link) return <a key={index} href={link[2]} target="_blank" rel="noreferrer">{link[1]}</a>
    return mentions ? withMentions(part, index) : part
  })
}

/** `images={false}` leaves image syntax as plain text, so a post cannot pull in remote images. */
/** `mentions={false}` keeps @handles as text, for bodies rendered inside another link. */
export function MarkdownPreview({ value, className = 'st-prose', images = true, mentions = true }: { value: string; className?: string; images?: boolean; mentions?: boolean }) {
  const blocks = value.split(/\n{2,}/).filter(block => block.trim())
  return <div className={className}>{blocks.map((block, index) => {
    const trimmed = block.trim()
    if (trimmed.startsWith('```')) return <pre key={index}><code>{trimmed.replace(/^```[^\n]*\n?/, '').replace(/```$/, '')}</code></pre>
    if (/^#{1,3}\s/.test(trimmed)) { const level = Math.min(3, trimmed.match(/^#+/)?.[0].length || 2); const content = renderInlineMarkdown(trimmed.replace(/^#{1,3}\s/, ''), images, mentions); return level === 1 ? <h2 key={index}>{content}</h2> : level === 2 ? <h3 key={index}>{content}</h3> : <h4 key={index}>{content}</h4> }
    if (trimmed.startsWith('> ')) return <blockquote key={index}>{renderInlineMarkdown(trimmed.replace(/^>\s?/, ''), images, mentions)}</blockquote>
    const lines = trimmed.split('\n')
    if (lines.every(line => /^[-*]\s/.test(line))) return <ul key={index}>{lines.map((line, lineIndex) => <li key={lineIndex}>{renderInlineMarkdown(line.replace(/^[-*]\s/, ''), images, mentions)}</li>)}</ul>
    if (lines.every(line => /^\d+\.\s/.test(line))) return <ol key={index}>{lines.map((line, lineIndex) => <li key={lineIndex}>{renderInlineMarkdown(line.replace(/^\d+\.\s/, ''), images, mentions)}</li>)}</ol>
    return <p key={index}>{lines.map((line, lineIndex) => <span key={lineIndex}>{lineIndex > 0 && <br/>}{renderInlineMarkdown(line, images, mentions)}</span>)}</p>
  })}</div>
}

/** A post or reply body: Markdown, text direction picked from the first strong letter, remote images off. */
export function PostBody({ value, className, mentions = true }: { value: string; className: string; mentions?: boolean }) {
  return <div className={className} dir="auto"><MarkdownPreview value={value} className="post-md" images={false} mentions={mentions}/></div>
}
