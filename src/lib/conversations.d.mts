type ConversationPerson = { id: number; handle: string; display_name: string; avatar: string | null }
type ConversationRecord = { title: string; is_group: boolean; participants: ConversationPerson[] }
type MessageRecord = { sender: ConversationPerson }
export function resolveConversationIdentity(conversation: ConversationRecord, viewerId: number | null): { label: string; handle: string; avatar: string | null; initial: string }
export function resolveMessageIdentity(message: MessageRecord, viewerId: number | null): { id: number; label: string; handle: string; avatar: string | null; isOwnMessage: boolean }
