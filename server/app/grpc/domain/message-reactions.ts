import { ObjectId } from "mongodb";
import Database from "@/db";
import type { MessageStruct } from "@/model/message";
import { MESSAGE_REACTION_TYPES, type MessageReactionType } from "@/model/message.reaction";
import { MessageReactionsRepository } from "@/repository/mongo/message.reactions";
import { GroupParticipants } from "@/repository/mongo/groups/group.participants";
import { COLLECTION_NAMES } from "@/repository/mongo/message";

function isReaction(value: unknown): value is MessageReactionType {
  return typeof value === "string" && MESSAGE_REACTION_TYPES.includes(value as MessageReactionType);
}

export const MessageReactionsAction = {
  async set(user_id: string, message_uuid: string, reaction: unknown, active: boolean) {
    if (!user_id || !message_uuid || !isReaction(reaction) || typeof active !== "boolean") {
      throw new Error("Invalid message reaction request");
    }

    const primaryMessages = await Database.getMongoCollection<MessageStruct>(COLLECTION_NAMES.primary);
    const primary = await primaryMessages.findOne(
      { message_uuid },
      { projection: { sender_id: 1, recipient_id: 1 } },
    );
    if (primary) {
      const audience = [primary.sender_id, primary.recipient_id];
      if (!audience.includes(user_id)) throw new Error("You cannot react to this message");
      const count = await MessageReactionsRepository.set(message_uuid, user_id, reaction, active);
      return { message_uuid, user_id, reaction, active, count, audience_user_ids: [...new Set(audience)] };
    }

    const primaryTarget = await MessageReactionsRepository.getPrimaryTarget(message_uuid);
    if (primaryTarget) {
      const audience = [primaryTarget.sender_id, primaryTarget.recipient_id];
      if (!audience.includes(user_id)) throw new Error("You cannot react to this message");
      const count = await MessageReactionsRepository.set(message_uuid, user_id, reaction, active);
      return { message_uuid, user_id, reaction, active, count, audience_user_ids: [...new Set(audience)] };
    }

    const groupMessages = await Database.getMongoCollection<MessageStruct>(COLLECTION_NAMES.group);
    const groupMessage = await groupMessages.findOne(
      { message_uuid },
      { projection: { sender_id: 1, recipient_id: 1 } },
    );
    if (groupMessage) {
      if (!ObjectId.isValid(groupMessage.recipient_id)) throw new Error("Invalid group message recipient");
      const group_id = new ObjectId(groupMessage.recipient_id);
      if (!(await GroupParticipants.getUser(user_id, group_id))) {
        throw new Error("You cannot react to this message");
      }
      const members = await GroupParticipants.getGroupUsers(group_id);
      const audience = members.map((member) => member.user_id);
      const count = await MessageReactionsRepository.set(message_uuid, user_id, reaction, active);
      return { message_uuid, user_id, reaction, active, count, audience_user_ids: [...new Set(audience)] };
    }

    const roomMessages = await Database.getMongoCollection<MessageStruct>(COLLECTION_NAMES.room);
    const roomMessage = await roomMessages.findOne({ message_uuid }, { projection: { _id: 1 } });
    if (roomMessage) {
      throw new Error("Room reactions require room membership support");
    }

    throw new Error("Message not found");
  },
};
