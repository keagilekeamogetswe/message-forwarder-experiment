import type { MessageStruct } from "@/model/message";
import type { MessageActions } from "@/model/message.actions";
import { ChatPersistenceClient } from "@/grpc-clients/chat.persistence";
import type { ObjectId } from "mongodb";

export const PrimaryMessageActions: MessageActions = {
  persistMessage: (message: MessageStruct) => ChatPersistenceClient.execute<boolean>("primary.persist", { message }),
  acknowledgeMessages: (user_id: string, message_ids: ObjectId[]) => ChatPersistenceClient.execute<number>("primary.acknowledge", { user_id, message_ids }),
  readMessages: (user_id: string) => ChatPersistenceClient.execute<MessageStruct[]>("primary.read", { user_id }),
};
