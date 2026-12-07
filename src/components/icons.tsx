import type { ReactNode } from 'react'

type IconName =
  | 'bell' | 'bookmark' | 'chevron-down' | 'chevron-right' | 'compass' | 'feather'
  | 'globe' | 'hash' | 'heart' | 'home' | 'image' | 'layers' | 'logout'
  | 'message-circle' | 'message-square' | 'menu' | 'moon' | 'more' | 'plus'
  | 'search' | 'send' | 'shield' | 'sun' | 'close' | 'arrow-left' | 'arrow-right'
  | 'arrow-up-right' | 'check' | 'lock' | 'upload' | 'users' | 'wand'
  | 'repeat' | 'quote' | 'calendar' | 'megaphone' | 'rss' | 'flag' | 'slash' | 'volume-x' | 'trash'

type IconProps = { size?: number; strokeWidth?: number; fill?: string; className?: string }

const drawings: Record<IconName, ReactNode> = {
  bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/></>,
  bookmark: <path d="M6 3.5h12v17l-6-4-6 4z"/>,
  'chevron-down': <path d="m6 9 6 6 6-6"/>,
  'chevron-right': <path d="m9 6 6 6-6 6"/>,
  compass: <><circle cx="12" cy="12" r="9"/><path d="m15.8 8.2-2.4 5.2-5.2 2.4 2.4-5.2z"/></>,
  feather: <><path d="M20.5 3.5C14 2 6 6 5 13c-.4 3 1.3 5.5 4.5 5.5 6.5 0 10.5-7 11-15Z"/><path d="M3 21c3-5 7-8 12-11M8 16l-3-.5M12 12l-.5-3"/></>,
  globe: <><circle cx="12" cy="12" r="9"/><path d="M3.5 12h17M12 3c2.4 2.5 3.5 5.5 3.5 9S14.4 18.5 12 21c-2.4-2.5-3.5-5.5-3.5-9S9.6 5.5 12 3Z"/></>,
  hash: <path d="M9 3 7 21M17 3l-2 18M4 9h17M3 15h17"/>,
  heart: <path d="M20.5 8.8c0 4.3-8.5 10-8.5 10s-8.5-5.7-8.5-10A4.6 4.6 0 0 1 12 6.4a4.6 4.6 0 0 1 8.5 2.4Z"/>,
  home: <><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/></>,
  image: <><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9" r="1.5"/><path d="m21 15-5-5L5 20"/></>,
  layers: <><path d="m12 3 9 5-9 5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5"/></>,
  logout: <><path d="M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5M15 16l5-4-5-4M20 12H9"/></>,
  'message-circle': <><path d="M20.5 11.5a8.5 8.5 0 0 1-12.8 7.3L3 20l1.2-4.4a8.5 8.5 0 1 1 16.3-4.1Z"/></>,
  'message-square': <><path d="M4 4h16v13H9l-5 4z"/><path d="M8 9h8M8 13h5"/></>,
  menu: <path d="M4 6h16M4 12h16M4 18h16"/>,
  moon: <path d="M19.5 15.5A8 8 0 0 1 8.5 4.5 8.5 8.5 0 1 0 19.5 15.5Z"/>,
  more: <><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></>,
  plus: <path d="M12 5v14M5 12h14"/>,
  search: <><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 5 5"/></>,
  send: <><path d="m21 3-7.5 18-3.7-7.8L2 9.5z"/><path d="M21 3 9.8 13.2"/></>,
  shield: <path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z"/>,
  sun: <><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></>,
  close: <path d="m6 6 12 12M18 6 6 18"/>,
  'arrow-left': <path d="m14 5-7 7 7 7M7 12h14"/>,
  'arrow-right': <path d="m10 5 7 7-7 7M17 12H3"/>,
  'arrow-up-right': <path d="M7 17 17 7M7 7h10v10"/>,
  check: <path d="m4 12 5 5L20 6"/>,
  lock: <><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></>,
  upload: <><path d="M12 16V4m-5 5 5-5 5 5"/><path d="M4 16v4h16v-4"/></>,
  users: <><path d="M16 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2M9.5 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM17 3.2a4 4 0 0 1 0 7.6M21 21v-2a4 4 0 0 0-3-3.9"/></>,
  repeat: <><path d="m17 2 4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/></>,
  quote: <><path d="M4 11h5v6H4zM4 11c0-3 1.5-5 4-6M14 11h5v6h-5zM14 11c0-3 1.5-5 4-6"/></>,
  calendar: <><rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M8 3v4M16 3v4M3.5 10h17"/></>,
  megaphone: <><path d="M3 10v4a1 1 0 0 0 1 1h2l4 4V5L6 9H4a1 1 0 0 0-1 1ZM14 8.5a5 5 0 0 1 0 7M17 6a8.5 8.5 0 0 1 0 12"/></>,
  rss: <><path d="M5 11a8 8 0 0 1 8 8M5 5a14 14 0 0 1 14 14"/><circle cx="6" cy="18" r="1.2"/></>,
  flag: <><path d="M5 21V4M5 4h11l-2 4 2 4H5"/></>,
  slash: <><circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/></>,
  'volume-x': <><path d="M11 5 6 9H3v6h3l5 4zM22 9l-6 6M16 9l6 6"/></>,
  trash: <><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></>,
  wand: <><path d="m15 4 5 5M4 20 17 7M3 7l2 2m4-6 1 3m9 8 3 1m-6 4 1 3"/><path d="m14 3 1-2m6 9 2-1"/></>,
}

function makeIcon(name: IconName) {
  return function Icon({ size = 24, strokeWidth = 1.8, fill = 'none', className }: IconProps) {
    return <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill={fill} stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{drawings[name]}</svg>
  }
}

export const Bell = makeIcon('bell')
export const Bookmark = makeIcon('bookmark')
export const ChevronDown = makeIcon('chevron-down')
export const ChevronRight = makeIcon('chevron-right')
export const Compass = makeIcon('compass')
export const Feather = makeIcon('feather')
export const Globe2 = makeIcon('globe')
export const Hash = makeIcon('hash')
export const Heart = makeIcon('heart')
export const Home = makeIcon('home')
export const Image = makeIcon('image')
export const Layers3 = makeIcon('layers')
export const LogOut = makeIcon('logout')
export const MessageCircle = makeIcon('message-circle')
export const MessageSquareText = makeIcon('message-square')
export const Menu = makeIcon('menu')
export const Moon = makeIcon('moon')
export const MoreHorizontal = makeIcon('more')
export const Plus = makeIcon('plus')
export const Search = makeIcon('search')
export const Send = makeIcon('send')
export const Shield = makeIcon('shield')
export const Sun = makeIcon('sun')
export const X = makeIcon('close')
export const ArrowLeft = makeIcon('arrow-left')
export const ArrowRight = makeIcon('arrow-right')
export const ArrowUpRight = makeIcon('arrow-up-right')
export const Check = makeIcon('check')
export const Lock = makeIcon('lock')
export const Upload = makeIcon('upload')
export const Users = makeIcon('users')
export const WandSparkles = makeIcon('wand')
export const Repeat = makeIcon('repeat')
export const Quote = makeIcon('quote')
export const Calendar = makeIcon('calendar')
export const Megaphone = makeIcon('megaphone')
export const Rss = makeIcon('rss')
export const Flag = makeIcon('flag')
export const Slash = makeIcon('slash')
export const VolumeX = makeIcon('volume-x')
export const Trash = makeIcon('trash')
