export function ElsewhereMark({ className = 'elsewhere-mark' }: { className?: string }) {
  return <svg className={className} xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" aria-hidden="true" focusable="false">
    <rect width="512" height="512" fill="#111111"/>
    <g fill="none" stroke="#FFFFFF" strokeWidth="32" strokeLinecap="square" strokeLinejoin="miter">
      <path d="M176 112H96V400H176"/>
      <path d="M96 256H304"/>
      <path d="M176 400H336V320"/>
      <path d="M336 192V112H416"/>
    </g>
  </svg>
}
