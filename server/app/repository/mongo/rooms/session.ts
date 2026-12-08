import Database from "@/db";
import { MongoServerError, ObjectId } from "mongodb";
import { randomUUID } from "node:crypto";
import type { MessageStruct } from "@/model/message";
import { COLLECTION_NAMES } from "../message";
import { RoomRepository } from "../room";
import { RoomUsers } from "./room.user";
import { defaultGreeting } from "./room.registry";

type RoomSession = {
  _id?: ObjectId;
  room_id: string;
  user_id: string;
  start_message_id: ObjectId;
  last_message_id: ObjectId;
  previous_session_id: ObjectId | null;
  active: boolean;
  created_at: Date;
  room_agent_id?: string;
  pinned_at?: Date;
  greeting?: { message_uuid: string; display_name: string; caption?: string };
  close_message_id?: ObjectId;
  closed_at?: Date;
};

type ClosingMessage = {
  message_id: ObjectId;
  recipient_id: string;
};

let sessionIndexes: Promise<string[]> | undefined;

async function sessions() {
  const collection = await Database.getMongoCollection<RoomSession>("room_chat_sessions");
  sessionIndexes ??= collection.createIndexes([
    {
      key: { room_id: 1, user_id: 1, previous_session_id: 1 },
      unique: true,
    },
    { key: { start_message_id: 1 }, unique: true },
    { key: { room_id: 1, user_id: 1, last_message_id: -1 } },
  ]).catch((error) => {
    sessionIndexes = undefined;
    throw error;
  });
  await sessionIndexes;
  return collection;
}

export const ChatSessionManagement = {
  async registerContact(message_id: ObjectId) {
    const session = await this.pendingSessions(message_id);
    if (session) {
      const messages = await Database.getMongoCollection(COLLECTION_NAMES.room);
      await messages.updateOne({ _id: message_id }, { $set: { room_session_registered: true } });
    }
  },

  async list(room_id: string) {
    const messages = await Database.getMongoCollection(COLLECTION_NAMES.room);
    const unregistered = messages.find({
      recipient_id: room_id,
      room_contact_user_id: { $exists: true },
      room_session_registered: { $ne: true },
      $expr: { $eq: ["$sender_id", "$room_contact_user_id"] },
    }, { projection: { _id: 1 } }).sort({ _id: 1 });
    for await (const message of unregistered) await this.registerContact(message._id);
    return (await sessions()).find({ room_id }).sort({ active: -1, last_message_id: -1 }).limit(100).toArray();
  },

  async get(room_id: string, session_id: ObjectId) {
    return (await sessions()).findOne({ room_id, _id: session_id });
  },

  async messages(room_id: string, session_id: ObjectId) {
    const collection = await sessions();
    const session = await this.get(room_id, session_id);
    if (!session) return null;
    const [previous, next] = await Promise.all([
      session.previous_session_id ? this.get(room_id, session.previous_session_id) : null,
      collection.findOne({ room_id, user_id: session.user_id, previous_session_id: session_id }),
    ]);
    const through = session.close_message_id && session.close_message_id.toHexString() > session.last_message_id.toHexString()
      ? session.close_message_id : session.last_message_id;
    return RoomRepository.readContact(room_id, session.user_id, session_id, previous?.last_message_id, next?.start_message_id, session.active ? undefined : through);
  },

  async pendingSessions(message_id: ObjectId) {
    const messages = await Database.getMongoCollection<MessageStruct>(COLLECTION_NAMES.room);
    const message = await messages.findOne(
      { _id: message_id, room_greeting: { $exists: false } },
      { projection: { recipient_id: 1, sender_id: 1 } },
    );
    if (!message) return null;

    const collection = await sessions();
    const participant = { room_id: message.recipient_id, user_id: message.sender_id };
    for (;;) {
      const latest = await collection.findOne(participant, { sort: { last_message_id: -1 } });
      if (latest && message_id.toHexString() <= latest.last_message_id.toHexString()) {
        const closed = await collection.findOne(
          { ...participant, active: false, last_message_id: { $gte: message_id } },
          { sort: { last_message_id: 1 } },
        );
        if (closed) return closed;
      }
      if (latest?.active) {
        const updated = await collection.findOneAndUpdate(
          { _id: latest._id, active: true },
          { $max: { last_message_id: message_id } },
          { returnDocument: "after" },
        );
        if (updated) return updated;
        continue;
      }
      // Only one session can follow a given closed session, even with concurrent arrivals.
      const pending = {
        ...participant,
        active: true,
        previous_session_id: latest?._id ?? null,
        start_message_id: message_id,
        last_message_id: message_id,
        created_at: new Date(),
      };
      try {
        const { insertedId } = await collection.insertOne(pending);
        return { ...pending, _id: insertedId };
      } catch (error) {
        if (!(error instanceof MongoServerError) || error.code !== 11000) throw error;
      }
    }
  },

  async pin(start_message_id: ObjectId, room_agent_id: string, ownerDisplayName?: string, template = defaultGreeting): Promise<ObjectId | null> {
    const collection = await sessions();
    const filter = {
      start_message_id,
      active: true,
      $or: [{ room_agent_id: { $exists: false } }, { room_agent_id }],
    };
    const pending = await collection.findOne(filter);
    if (!pending) return null;
    const name = pending.greeting?.display_name ?? ownerDisplayName ??
      await RoomUsers.getParticipantDisplayName(pending.room_id, room_agent_id);
    if (!name) return null;

    const session = await collection.findOneAndUpdate(
      filter,
      [
        {
          $set: {
            room_agent_id: { $literal: room_agent_id },
            pinned_at: { $ifNull: ["$pinned_at", "$$NOW"] },
            greeting: {
              $ifNull: [
                "$greeting",
                { $literal: { message_uuid: randomUUID(), display_name: name, caption: template.replace(/\{\{\s*names\s*\}\}/g, () => name) } },
              ],
            },
          },
        },
      ],
      { returnDocument: "after" },
    );
    if (!session?.greeting) return null;
    const { message_uuid, display_name } = session.greeting;
    const persisted = await RoomRepository.append(
      {
        sender_id: room_agent_id,
        recipient_id: session.room_id,
        recipient_type: "room",
        client_id: message_uuid,
        message_uuid,
        caption: session.greeting.caption ?? defaultGreeting.replace("{{names}}", () => display_name),
        media_uploads: [],
      },
      { greeting: { session_id: session._id, user_id: session.user_id }, senderName: display_name },
    );
    if (!persisted) throw new Error("The room session greeting could not be persisted");
    return session._id;
  },

  async close(
    session_id: ObjectId,
    room_agent_id: string,
    closing_message: ClosingMessage,
  ): Promise<boolean> {
    const collection = await sessions();
    const session = await collection.findOneAndUpdate(
      {
        _id: session_id,
        room_agent_id,
        user_id: closing_message.recipient_id,
        $or: [{ active: true }, { close_message_id: closing_message.message_id }],
      },
      [
        {
          $set: {
            active: false,
            close_message_id: closing_message.message_id,
            closed_at: { $ifNull: ["$closed_at", "$$NOW"] },
          },
        },
      ],
      { returnDocument: "after" },
    );
    return session !== null;
  },
};
