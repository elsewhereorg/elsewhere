import { useEffect, useMemo, useRef, useState } from 'react'

const BLOCKED = 'script,iframe,frame,frameset,object,embed,applet,meta,base,link,form,noscript,template,portal,dialog'

/** Remove anything that could run, navigate or load a document, using an inert parser.
 *  This is a second line of defence: the CSP and sandbox below are what actually contain the markup. */
function cleanHtml(html: string): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  doc.querySelectorAll(BLOCKED).forEach(node => node.remove())
  doc.body.querySelectorAll('*').forEach(node => {
    for (const attribute of Array.from(node.attributes)) {
      const name = attribute.name.toLowerCase()
      const value = attribute.value.trim().toLowerCase().split('').filter(char => char.charCodeAt(0) > 32).join('')
      if (name.startsWith('on') || name === 'srcdoc' || name === 'formaction' || ((name === 'href' || name === 'src' || name === 'xlink:href' || name === 'action') && /^(javascript|vbscript|data:text)/.test(value))) node.removeAttribute(attribute.name)
    }
  })
  return doc.body.innerHTML
}

function makeNonce() {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

/** Renders author-supplied HTML (and optional CSS) in a locked-down iframe:
 *  opaque origin, no forms, no author scripts (CSP nonce reserved for our own resize helper),
 *  and only https/data resources. It can never touch the app's DOM, cookies or storage. */
/** Origins (e.g. the API host in development, where uploads are served over http) the markup may load images from, on top of https. */
const safeOrigins = (origins: string[]) => origins.filter(origin => /^https?:\/\/[\w.-]+(:\d{1,5})?$/.test(origin)).join(' ')

export function SandboxedHtml({ html, css = '', title = 'Custom content', className = '', imageOrigins = [], minHeight = 24, fill = false }: { html: string; css?: string; title?: string; className?: string; imageOrigins?: string[]; minHeight?: number; fill?: boolean }) {
  const frame = useRef<HTMLIFrameElement | null>(null)
  const [height, setHeight] = useState(Math.max(48, minHeight))
  const [color, setColor] = useState('#222')
  const originsKey = imageOrigins.join(' ')
  const { id, srcDoc } = useMemo(() => {
    const nonce = makeNonce()
    const id = makeNonce()
    const extra = safeOrigins(originsKey ? originsKey.split(' ') : [])
    const policy = `default-src 'none'; img-src https: data: ${extra}; media-src https: ${extra}; style-src 'unsafe-inline'; font-src data:; script-src 'nonce-${nonce}'; form-action 'none'; base-uri 'none'; frame-src 'none'`
    const helper = `const id=${JSON.stringify(id)};const send=()=>parent.postMessage({sandboxedHtml:id,height:document.body.scrollHeight},'*');document.querySelectorAll('a[href]').forEach(a=>{a.target='_blank';a.rel='noopener noreferrer nofollow ugc'});new ResizeObserver(send).observe(document.body);addEventListener('load',send);send();`
    const safeCss = css.replace(/<\/style/gi, '')
    return {
      id,
      srcDoc: `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;background:transparent}${fill ? 'body{min-height:100vh}' : ''}body{color:${color};font:16px/1.6 system-ui,-apple-system,sans-serif;overflow-wrap:anywhere}img,video{max-width:100%;height:auto}</style><style>${safeCss}</style></head><body>${cleanHtml(html)}<script nonce="${nonce}">${helper}</script></body></html>`,
    }
  }, [html, css, color, fill, originsKey])
  useEffect(() => {
    const node = frame.current
    if (node) setColor(getComputedStyle(node).color)
  }, [])
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { sandboxedHtml?: string; height?: number } | null
      if (!data || data.sandboxedHtml !== id || event.source !== frame.current?.contentWindow || typeof data.height !== 'number') return
      setHeight(Math.min(4000, Math.max(minHeight, Math.ceil(data.height))))
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [id, minHeight])
  return <iframe ref={frame} className={`sandboxed-html ${className}`.trim()} title={title} srcDoc={srcDoc} sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" loading="lazy" style={{ height }} />
}
