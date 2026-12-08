import { ChatPersistenceClient } from "./chat.persistence";
import type { MessageEventsPartition } from "@/model/message.events";

export const MessageEventsClient = {
  async getNonDirectMessageUUIDs(message_ids: string[]): Promise<Set<string>> {
    return new Set(await ChatPersistenceClient.execute<string[]>("events.non_direct_message_uuids", { message_ids }));
  },
  async getGroupMessageUUIDs(message_uuids: string[]): Promise<Set<string>> {
    return new Set(await ChatPersistenceClient.execute<string[]>("events.group_message_uuids", { message_ids: message_uuids }));
  },
  sentItems: {
    persist: (user_id: string, items: { client_id: string; message_uuid: string }[]) => ChatPersistenceClient.execute<boolean>("events.sent.persist", { user_id, items }),
  },
  deliveredItems: {
    persist: (user_id: string, message_ids: string[], recipient_id: string, client_ids?: (string | undefined)[]) => ChatPersistenceClient.execute<boolean>("events.delivered.persist", { user_id, message_ids, recipient_id, client_ids }),
  },
  readItems: {
    persist: (user_id: string, message_ids: string[], recipient_id: string) => ChatPersistenceClient.execute<boolean>("events.read.persist", { user_id, message_ids, recipient_id }),
  },
  get: (user_id: string, limit?: number) => ChatPersistenceClient.execute<MessageEventsPartition>("events.get", { user_id, limit }),
  acknowledgePartition: (user_id: string, partition: MessageEventsPartition) => ChatPersistenceClient.execute<void>("events.acknowledge_partition", { user_id, partition }),
};
