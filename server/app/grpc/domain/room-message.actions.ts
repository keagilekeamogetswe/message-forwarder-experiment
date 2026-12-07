import type { MessageStruct } from "@/model/message";
import type { RoomClient, RoomMessagePage, RoomProgress } from "@/model/room";
import type { ObjectId } from "mongodb";
import { RoomRepository } from "@/repository/mongo/room";
import { RoomProgression } from "@/repository/mongo/user.progress";
import { RoomStudioActions } from "./room-studio.actions";

export const RoomMessageActions = {
  async persistMessage(message: MessageStruct): Promise<boolean> {
    if (!await RoomStudioActions.canAccess(message.recipient_id, message.sender_id)) {
      throw new Error("Room membership is required");
    }
    return RoomRepository.append(message);
  },

  async readMessages(client: RoomClient, limit: number): Promise<RoomMessagePage> {
    if (!await RoomStudioActions.canAccess(client.room_id, client.user_id)) {
      throw new Error("Room membership is required");
    }
    const progress = await RoomProgression.get(client);
    const messages = await RoomRepository.read(client.room_id, client.user_id, progress.acknowledged_through, limit + 1);
    return { ...progress, messages: messages.slice(0, limit), has_more: messages.length > limit };
  },

  async acknowledge(client: RoomClient, through: ObjectId): Promise<RoomProgress | null> {
    if (!await RoomStudioActions.canAccess(client.room_id, client.user_id)) return null;
    if (!await RoomRepository.contains(client.room_id, client.user_id, through)) return null;
    return RoomProgression.acknowledge(client, through);
  },

  async markRead(client: RoomClient, through: ObjectId): Promise<RoomProgress | null> {
    if (!await RoomStudioActions.canAccess(client.room_id, client.user_id)) return null;
    if (!await RoomRepository.contains(client.room_id, client.user_id, through)) return null;
    return RoomProgression.markRead(client, through);
  },
};
