import type { MessageStruct } from "@/model/message";
import { ChatPersistenceClient } from "@/grpc-clients/chat.persistence";

export const RoomMessageActions = {
  persistMessage(message: MessageStruct): Promise<boolean> {
    return ChatPersistenceClient.execute<boolean>("room.persist", { message });
  },
};
