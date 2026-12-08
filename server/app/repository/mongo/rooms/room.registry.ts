import { randomUUID } from "node:crypto";
import { MongoServerError } from "mongodb";
import Database from "@/db";

type Room = { _id: string; name: string; owner_id: string; handle: string; greeting_template?: string };

const rooms = () => Database.getMongoCollection<Room>("rooms");
let handleIndex: Promise<string> | undefined;

export const defaultGreeting = "Hello. My name is {{names}}. How can I help you today?";

export const RoomRegistry = {
  async create(owner_id: string, name: string, requestedHandle?: string): Promise<Room> {
    const handle = (requestedHandle ?? name.trim().replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "")).trim().toLowerCase();
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(handle) || handle.length > 100) {
      throw new Error("Room handle must contain letters, numbers, or single hyphens");
    }
    const collection = await rooms();
    handleIndex ??= collection.createIndex({ handle: 1 }, { unique: true, sparse: true }).catch((error) => {
      handleIndex = undefined;
      throw error;
    });
    await handleIndex;
    const room = { _id: randomUUID(), name, owner_id, handle };
    try {
      await collection.insertOne(room);
    } catch (error) {
      if (error instanceof MongoServerError && error.code === 11000 && error.keyPattern?.handle) {
        throw new Error("Room handle is already in use");
      }
      throw error;
    }
    return room;
  },
  async get(room_id: string) {
    return (await rooms()).findOne({ _id: room_id });
  },
  async findByHandle(handle: string) {
    return (await rooms()).findOne({ handle: handle.toLowerCase() });
  },
  async setGreeting(room_id: string, owner_id: string, greeting_template: string) {
    return (await (await rooms()).updateOne({ _id: room_id, owner_id }, { $set: { greeting_template } })).matchedCount === 1;
  },
  async list(user_id: string, joined: string[]) {
    return (await rooms()).find({ $or: [{ owner_id: user_id }, { _id: { $in: joined } }] }).sort({ name: 1 }).toArray();
  },
};
