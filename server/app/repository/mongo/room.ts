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
};

let roomIndexes: Promise<unknown> | undefined;

async function messages() {
  const collection = await Database.getMongoCollection<RoomMessage>(COLLECTION_NAMES.room);
  roomIndexes ??= collection.createIndexes([
    { key: { recipient_id: 1, _id: 1 } },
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
  async append(message: MessageStruct, greeting?: RoomGreeting): Promise<boolean> {
    const collection = await messages();
    const recipient_id = message.recipient_id;
    const { room_greeting: _untrustedGreeting, ...content } = message as RoomMessage;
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
          });
          return result.acknowledged;
        } catch (error) {
          if (!(error instanceof MongoServerError) || error.code !== 11000) throw error;
          if (greeting && error.keyPattern?.["room_greeting.session_id"]) return true;
          if (error.keyPattern?.room_previous_id) break;
          if (!error.keyPattern?._id) throw error;
          id = nextId(id);
        }
      }
    }
  },

  async contains(room_id: string, user_id: string, through: ObjectId): Promise<boolean> {
    const collection = await messages();
    return (await collection.findOne(
      { _id: through, recipient_id: room_id, ...visibleTo(user_id) },
      { projection: { _id: 1 } },
    )) !== null;
  },

  async read(room_id: string, user_id: string, after: ObjectId | null, limit: number): Promise<MessageStruct[]> {
    const collection = await messages();
    return collection.find(
      { recipient_id: room_id, ...visibleTo(user_id), ...(after && { _id: { $gt: after } }) },
      { projection: { room_previous_id: 0, room_greeting: 0 } },
    ).sort({ _id: 1 }).limit(limit).toArray();
  },
};

function visibleTo(user_id: string) {
  return {
    $or: [
      { room_greeting: { $exists: false } },
      { "room_greeting.user_id": user_id },
    ],
  };
}
