/** Scope author CSS to one root selector. The server has already rejected scripts, imports and unsafe urls;
 *  this keeps every rule inside the author's own page. */
const ROOT_ALIASES = /^(:root|html|body|&)(?![\w-])/i

function splitTopLevel(text: string, separator: string): string[] {
  const parts: string[] = []
  let depth = 0
  let quote = ''
  let current = ''
  for (const char of text) {
    if (quote) { current += char; if (char === quote) quote = ''; continue }
    if (char === '"' || char === "'") { quote = char; current += char; continue }
    if (char === '(' || char === '[') depth++
    if (char === ')' || char === ']') depth--
    if (char === separator && depth === 0) { parts.push(current); current = ''; continue }
    current += char
  }
  parts.push(current)
  return parts
}

function scopeSelector(selector: string, scope: string): string {
  const trimmed = selector.trim()
  if (!trimmed) return ''
  if (trimmed.startsWith(scope)) return trimmed
  if (ROOT_ALIASES.test(trimmed)) return trimmed.replace(ROOT_ALIASES, scope)
  return `${scope} ${trimmed}`
}

/** Index of the brace that closes the block opened at `open`, or -1. */
function findBlockEnd(css: string, open: number): number {
  let depth = 0
  let quote = ''
  for (let index = open; index < css.length; index++) {
    const char = css[index]
    if (quote) { if (char === quote) quote = ''; continue }
    if (char === '"' || char === "'") { quote = char; continue }
    if (char === '{') depth++
    if (char === '}' && --depth === 0) return index
  }
  return -1
}

export function scopeCss(css: string, scope = '.studio-site-root'): string {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '')
  let output = ''
  let cursor = 0
  while (cursor < source.length) {
    const open = source.indexOf('{', cursor)
    if (open === -1) break
    const end = findBlockEnd(source, open)
    if (end === -1) break
    const prelude = source.slice(cursor, open).trim()
    const inner = source.slice(open + 1, end)
    cursor = end + 1
    if (!prelude) continue
    if (prelude.startsWith('@')) {
      const name = prelude.slice(1).split(/[\s({]/)[0].toLowerCase()
      if (name === 'media' || name === 'supports') output += `${prelude} { ${scopeCss(inner, scope)} }\n`
      else if (name === 'keyframes' || name === '-webkit-keyframes') output += `${prelude} { ${inner.trim()} }\n`
      continue
    }
    const selectors = splitTopLevel(prelude, ',').map(item => scopeSelector(item, scope)).filter(Boolean)
    if (selectors.length) output += `${selectors.join(', ')} { ${inner.trim()} }\n`
  }
  return output
}
