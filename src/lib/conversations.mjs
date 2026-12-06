export function resolveConversationIdentity(conversation, viewerId) {
  const others = conversation.participants.filter(person => person.id !== viewerId)
  const label = conversation.is_group
    ? others.map(person => person.display_name || `@${person.handle}`).join(', ') || conversation.title || 'Group conversation'
    : others[0]?.display_name || (others[0] ? `@${others[0].handle}` : conversation.title || 'Conversation')
  return {
    label,
    handle: !conversation.is_group && others[0] ? `@${others[0].handle}` : `${others.length + 1} participants`,
    avatar: !conversation.is_group ? others[0]?.avatar ?? null : null,
    initial: label.slice(0, 1).toUpperCase(),
  }
}

export function resolveMessageIdentity(message, viewerId) {
  return {
    id: message.sender.id,
    label: message.sender.display_name || `@${message.sender.handle}`,
    handle: `@${message.sender.handle}`,
    avatar: message.sender.avatar ?? null,
    isOwnMessage: message.sender.id === viewerId,
  }
}
