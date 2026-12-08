import type { MessageStruct } from "@/model/message";
import type { RoomClient, RoomMessagePage, RoomProgress, RoomProgressUpdate } from "@/model/room";
import type { ObjectId } from "mongodb";
import { ChatPersistenceClient } from "@/grpc-clients/chat.persistence";

export const RoomMessageActions = {
  persistMessage(message: MessageStruct): Promise<boolean> {
    return ChatPersistenceClient.execute<boolean>("room.persist", { message });
  },
  readMessages(client: RoomClient, limit: number): Promise<RoomMessagePage> {
    return ChatPersistenceClient.execute("room.read", { client, limit });
  },
  acknowledge(client: RoomClient, through: ObjectId): Promise<RoomProgress | null> {
    return ChatPersistenceClient.execute("room.acknowledge", { client, through });
  },
  markRead(client: RoomClient, through: ObjectId): Promise<RoomProgress | null> {
    return ChatPersistenceClient.execute("room.mark_read", { client, through });
  },
  advanceWithReceipts(client: RoomClient, through: ObjectId, read = false): Promise<RoomProgressUpdate | null> {
    return ChatPersistenceClient.execute("room.advance_receipts", { client, through, read });
  },
};
