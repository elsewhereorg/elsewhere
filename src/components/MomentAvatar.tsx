import { nameOf, type Author } from '../lib/moments'

export function MomentAvatar({ author, size = 36 }: { author: Author; size?: number }) {
  return author.avatar
    ? <img className="mm-avatar" src={author.avatar} alt="" style={{ width: size, height: size }}/>
    : <span className="mm-avatar mm-avatar-fallback" aria-hidden="true" style={{ width: size, height: size, fontSize: size * 0.42 }}>{nameOf(author).replace('@', '').slice(0, 1).toUpperCase()}</span>
}
