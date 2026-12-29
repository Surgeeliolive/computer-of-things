// What's been said to the tutor in each room. Kept while the app is open, so closing the panel or leaving the room loses nothing.
import type { OfflineState } from '../lib/ai/hints'

export interface Message {
  id: number
  role: 'user' | 'assistant'
  text: string
  /** Terminal output the learner attached. */
  attachment?: string
  /** Why the AI couldn't answer; the offline reply follows it. */
  problem?: string
  /** The learner pressed Stop. */
  stopped?: boolean
  /** Part of the reply gave an answer away and was hidden. */
  hidden?: boolean
}

export interface Conversation {
  messages: Message[]
  offline: OfflineState
}

const conversations = new Map<string, Conversation>()
let lastId = 0

export const nextMessageId = () => ++lastId

export function getConversation(roomId: string): Conversation {
  let c = conversations.get(roomId)
  if (!c) conversations.set(roomId, (c = { messages: [], offline: { hintIndex: {} } }))
  return c
}

/** Everything, for "Reset my progress". */
export function clearConversations(): void {
  conversations.clear()
}
