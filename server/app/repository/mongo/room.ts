import { MongoServerError, ObjectId } from "mongodb";
import Database from "@/db";
import type { MessageStruct } from "@/model/message";
import { COLLECTION_NAMES } from "./message";

type RoomGreeting = {
  session_id: ObjectId;
  user_id: string;
};

type RoomMessage = MessageStruct & {
  room_previous_id?: ObjectId | null;
  room_greeting?: RoomGreeting;
  room_contact_user_id?: string;
  room_session_registered?: boolean;
  room_reply_session_id?: ObjectId;
  room_closing_session_id?: ObjectId;
};

type RoomAudience = { member: boolean; agent: boolean };
type RoomWriteOptions = { greeting?: RoomGreeting; contactUser?: string; replySession?: ObjectId; closingSession?: ObjectId; senderName?: string };

let roomIndexes: Promise<unknown> | undefined;

async function messages() {
  const collection = await Database.getMongoCollection<RoomMessage>(COLLECTION_NAMES.room);
  roomIndexes ??= collection.createIndexes([
    { key: { recipient_id: 1, _id: 1 } },
    {
      key: { room_closing_session_id: 1 },
      unique: true,
      partialFilterExpression: { room_closing_session_id: { $exists: true } },
    },
    {
      key: { "room_greeting.session_id": 1 },
      unique: true,
      partialFilterExpression: { "room_greeting.session_id": { $exists: true } },
    },
    {
      key: { recipient_id: 1, room_previous_id: 1 },
      unique: true,
      partialFilterExpression: { room_previous_id: { $exists: true } },
    },
  ]).catch((error) => {
    roomIndexes = undefined;
    throw error;
  });
  await roomIndexes;
  return collection;
}

function nextId(id: ObjectId): ObjectId {
  const hex = (BigInt(`0x${id.toHexString()}`) + BigInt(1)).toString(16);
  return new ObjectId(hex.padStart(24, "0"));
}

export const RoomRepository = {
  async append(message: MessageStruct, { greeting, contactUser, replySession, closingSession, senderName }: RoomWriteOptions = {}): Promise<ObjectId | null> {
    const collection = await messages();
    const recipient_id = message.recipient_id;
    const {
      room_greeting: _untrustedGreeting,
      room_contact_user_id: _untrustedContact,
      room_session_registered: _untrustedRegistration,
      room_reply_session_id: _untrustedReplySession,
      room_closing_session_id: _untrustedClosingSession,
      sender_display_name: _untrustedSenderName,
      ...content
    } = message as RoomMessage;
    for (;;) {
      const latest = await collection.findOne(
        { recipient_id },
        { projection: { _id: 1 }, sort: { _id: -1 } },
      );
      const previous = latest?._id ?? null;
      let id = new ObjectId();
      if (previous && id.toHexString() <= previous.toHexString()) id = nextId(previous);

      // The unique predecessor gives each room one append order across gRPC replicas.
      for (;;) {
        try {
          const result = await collection.insertOne({
            ...content, _id: id, room_previous_id: previous,
            ...(greeting && { room_greeting: greeting }),
            ...(contactUser && { room_contact_user_id: contactUser }),
            ...(replySession && { room_reply_session_id: replySession }),
            ...(closingSession && { room_closing_session_id: closingSession }),
            ...(senderName && { sender_display_name: senderName }),
          });
          return result.acknowledged ? result.insertedId : null;
        } catch (error) {
          if (!(error instanceof MongoServerError) || error.code !== 11000) throw error;
          if (greeting && error.keyPattern?.["room_greeting.session_id"]) {
            return (await collection.findOne({ "room_greeting.session_id": greeting.session_id }, { projection: { _id: 1 } }))?._id ?? null;
          }
          if (closingSession && error.keyPattern?.room_closing_session_id) {
            return (await collection.findOne({ room_closing_session_id: closingSession }, { projection: { _id: 1 } }))?._id ?? null;
          }
          if (error.keyPattern?.room_previous_id) break;
          if (!error.keyPattern?._id) throw error;
          id = nextId(id);
        }
      }
    }
  },

  async contains(room_id: string, user_id: string, through: ObjectId, audience: RoomAudience): Promise<boolean> {
    const collection = await messages();
    return (await collection.findOne(
      { _id: through, recipient_id: room_id, ...visibleTo(user_id, audience) },
      { projection: { _id: 1 } },
    )) !== null;
  },

  async receiptMessages(room_id: string, user_id: string, after: ObjectId | null, through: ObjectId, audience: RoomAudience) {
    return (await messages()).find({
      recipient_id: room_id,
      sender_id: { $ne: user_id },
      ...visibleTo(user_id, audience),
      _id: { ...(after && { $gt: after }), $lte: through },
      ...(audience.agent && { sender_display_name: { $exists: false } }),
    }, { projection: { sender_id: 1, client_id: 1, message_uuid: 1 } }).toArray();
  },

  async read(room_id: string, user_id: string, after: ObjectId | null, limit: number, audience: RoomAudience): Promise<MessageStruct[]> {
    const collection = await messages();
    return collection.find(
      { recipient_id: room_id, ...visibleTo(user_id, audience), ...(after && { _id: { $gt: after } }) },
      { projection: publicFields },
    ).sort({ _id: 1 }).limit(limit).toArray();
  },

  async findReply(room_id: string, message_uuid: string, user_id: string, audience: RoomAudience) {
    return (await messages()).findOne(
      { recipient_id: room_id, message_uuid, ...visibleTo(user_id, audience) },
      { projection: { room_contact_user_id: 1, "room_greeting.user_id": 1 } },
    );
  },

  async readContact(room_id: string, user_id: string, session_id: ObjectId, after?: ObjectId, before?: ObjectId, through?: ObjectId) {
    const collection = await messages();
    return collection.find(
      {
        recipient_id: room_id,
        $or: [
          { "room_greeting.session_id": session_id },
          { room_reply_session_id: session_id },
          { room_closing_session_id: session_id },
          {
            room_contact_user_id: user_id,
            room_reply_session_id: { $exists: false },
            room_closing_session_id: { $exists: false },
            ...((after || before || through) && { _id: {
              ...(after && { $gt: after }),
              ...(before && { $lt: before }),
              ...(through && { $lte: through }),
            } }),
          },
        ],
      },
      { projection: publicFields },
    ).sort({ _id: -1 }).limit(100).toArray().then((page) => page.reverse());
  },
};

const publicFields = {
  room_previous_id: 0, room_greeting: 0, room_contact_user_id: 0,
  room_session_registered: 0, room_reply_session_id: 0, room_closing_session_id: 0,
} as const;

function visibleTo(user_id: string, { member, agent }: RoomAudience) {
  return {
    $or: [
      agent ? { room_greeting: { $exists: true } } : { "room_greeting.user_id": user_id },
      agent ? { room_contact_user_id: { $exists: true } } : { room_contact_user_id: user_id },
      ...(member ? [{ room_greeting: { $exists: false }, room_contact_user_id: { $exists: false } }] : []),
    ],
  };
}
