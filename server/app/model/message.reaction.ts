export const MESSAGE_REACTION_TYPES = ["like"] as const;
export type MessageReactionType = (typeof MESSAGE_REACTION_TYPES)[number];

export interface MessageReactionUpdate {
  message_uuid: string;
  user_id: string;
  reaction: MessageReactionType;
  active: boolean;
  count: number;
}
