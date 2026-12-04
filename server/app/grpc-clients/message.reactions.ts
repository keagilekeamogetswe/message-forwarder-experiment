import { ChatPersistenceClient } from "./chat.persistence";
import type { MessageReactionType, MessageReactionUpdate } from "@/model/message.reaction";

export type MessageReactionResult = MessageReactionUpdate & { audience_user_ids: string[] };

export const MessageReactionsClient = {
  registerPrimaryTarget(message_uuid: string, sender_id: string, recipient_id: string) {
    return ChatPersistenceClient.execute<boolean>("message.reactions.register_primary", {
      message_uuid,
      sender_id,
      recipient_id,
    });
  },
  set(user_id: string, message_uuid: string, reaction: MessageReactionType, active: boolean) {
    return ChatPersistenceClient.execute<MessageReactionResult>("message.reactions.set", {
      user_id,
      message_uuid,
      reaction,
      active,
    });
  },
};
