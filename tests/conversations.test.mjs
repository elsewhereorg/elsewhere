import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveConversationIdentity, resolveMessageIdentity } from '../src/lib/conversations.mjs'

const alice = { id: 1, handle: 'alice', display_name: 'Alice Adams', avatar: '/media/alice.png' }
const bob = { id: 2, handle: 'bob', display_name: 'Bob Brown', avatar: '/media/bob.png' }
const direct = { title: 'Bob Brown', is_group: false, participants: [alice, bob] }

test('Alice sees Bob as the direct conversation identity', () => {
  assert.deepEqual(resolveConversationIdentity(direct, alice.id), {
    label: 'Bob Brown', handle: '@bob', avatar: '/media/bob.png', initial: 'B',
  })
})

test('Bob sees Alice as the direct conversation identity', () => {
  assert.deepEqual(resolveConversationIdentity(direct, bob.id), {
    label: 'Alice Adams', handle: '@alice', avatar: '/media/alice.png', initial: 'A',
  })
})

test('message presentation always identifies the real author and viewer-relative alignment', () => {
  const aliceMessage = { sender: alice }
  assert.deepEqual(resolveMessageIdentity(aliceMessage, bob.id), {
    id: 1, label: 'Alice Adams', handle: '@alice', avatar: '/media/alice.png', isOwnMessage: false,
  })
  assert.equal(resolveMessageIdentity(aliceMessage, alice.id).isOwnMessage, true)
})

test('group conversations list every other member and avoid a misleading single avatar', () => {
  const group = { title: 'Project', is_group: true, participants: [alice, bob, { id: 3, handle: 'casey', display_name: 'Casey', avatar: null }] }
  assert.deepEqual(resolveConversationIdentity(group, alice.id), {
    label: 'Bob Brown, Casey', handle: '3 participants', avatar: null, initial: 'B',
  })
})
