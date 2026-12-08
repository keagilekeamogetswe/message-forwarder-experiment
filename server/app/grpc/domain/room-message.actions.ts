import type { MessageStruct } from "@/model/message";
import type { RoomClient, RoomMessagePage, RoomProgress, RoomProgressUpdate } from "@/model/room";
import type { ObjectId } from "mongodb";
import { RoomRepository } from "@/repository/mongo/room";
import { RoomProgression } from "@/repository/mongo/user.progress";
import { RoomStudioActions } from "./room-studio.actions";
import { ChatSessionManagement } from "@/repository/mongo/rooms/session";

export const RoomMessageActions = {
  async persistMessage(message: MessageStruct): Promise<boolean> {
    const { recipient_id, sender_id, reply_to } = message;
    const audience = await RoomStudioActions.messageAccess(recipient_id, sender_id);
    if (audience.agent) throw new Error("Agents can only send text from a support session in Room Studio");
    const contactUser = audience.managed ? sender_id : undefined;
    if (reply_to) {
      const parent = await RoomRepository.findReply(recipient_id, reply_to, sender_id, audience);
      if (!parent) throw new Error("The room reply target is unavailable");
    }
    const messageId = await RoomRepository.append(message, { contactUser });
    if (messageId && contactUser === sender_id) {
      try {
        await ChatSessionManagement.registerContact(messageId);
      } catch (error) {
        console.error("Support message saved; Studio will retry session registration:", error);
      }
    }
    return !!messageId;
  },

  async readMessages(client: RoomClient, limit: number): Promise<RoomMessagePage> {
    const audience = await RoomStudioActions.messageAccess(client.room_id, client.user_id);
    const progress = await RoomProgression.get(client);
    const messages = await RoomRepository.read(client.room_id, client.user_id, progress.acknowledged_through, limit + 1, audience);
    const page = messages.slice(0, limit);
    return {
      ...progress,
      messages: audience.agent ? page : page.map((message) => message.sender_display_name
        ? { ...message, sender_id: `@${client.room_id}` } : message),
      has_more: messages.length > limit,
    };
  },

  async acknowledge(client: RoomClient, through: ObjectId): Promise<RoomProgress | null> {
    const audience = await RoomStudioActions.messageAccess(client.room_id, client.user_id);
    if (!await RoomRepository.contains(client.room_id, client.user_id, through, audience)) return null;
    return RoomProgression.acknowledge(client, through);
  },

  async markRead(client: RoomClient, through: ObjectId): Promise<RoomProgress | null> {
    const audience = await RoomStudioActions.messageAccess(client.room_id, client.user_id);
    if (!await RoomRepository.contains(client.room_id, client.user_id, through, audience)) return null;
    return RoomProgression.markRead(client, through);
  },

  async advanceWithReceipts(client: RoomClient, through: ObjectId, read: boolean): Promise<RoomProgressUpdate | null> {
    const before = await RoomProgression.get(client);
    const after = read ? before.read_through : before.acknowledged_through;
    const receipts = !after || after.toHexString() < through.toHexString()
      ? await RoomRepository.receiptMessages(client.room_id, client.user_id, after, through,
        await RoomStudioActions.messageAccess(client.room_id, client.user_id))
      : [];
    const progress = read ? await this.markRead(client, through) : await this.acknowledge(client, through);
    return progress ? { progress, receipts } : null;
  },
};
