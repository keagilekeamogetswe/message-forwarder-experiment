import { randomUUID } from "node:crypto";
import Database from "@/db";

type Room = { _id: string; name: string; owner_id: string };

const rooms = () => Database.getMongoCollection<Room>("rooms");

export const RoomRegistry = {
  async create(owner_id: string, name: string): Promise<Room> {
    const room = { _id: randomUUID(), name, owner_id };
    await (await rooms()).insertOne(room);
    return room;
  },
  async get(room_id: string) {
    return (await rooms()).findOne({ _id: room_id });
  },
  async list(user_id: string, joined: string[]) {
    return (await rooms()).find({ $or: [{ owner_id: user_id }, { _id: { $in: joined } }] }).sort({ name: 1 }).toArray();
  },
};
