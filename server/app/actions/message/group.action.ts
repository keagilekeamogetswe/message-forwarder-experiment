import type { MessageStruct } from "@/model/message";
import { ChatPersistenceClient } from "@/grpc-clients/chat.persistence";
import type { ObjectId } from "mongodb";

export const GroupMessageActions = {
  persistMessage: (message: MessageStruct) => ChatPersistenceClient.execute<boolean>("group.persist", { message }),
  async persistMessages(messages: MessageStruct[]): Promise<Map<string, string | null>> {
    const entries = await ChatPersistenceClient.execute<[string, string | null][]>("group.persist_many", { messages });
    return new Map(entries);
  },
  acknowledgeMessages: (user_id: string, message_ids: ObjectId[]) => ChatPersistenceClient.execute<number>("group.acknowledge", { user_id, message_ids }),
  acknowledgeMessage: (user_id: string, group_id: ObjectId, message_id: ObjectId) => ChatPersistenceClient.execute<boolean>("group.acknowledge_one", { user_id, group_id, message_id }),
  readMessages: (user_id: string) => ChatPersistenceClient.execute<MessageStruct[]>("group.read", { user_id }),
};
