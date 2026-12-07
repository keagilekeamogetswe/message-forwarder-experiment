import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { afterAll, describe, expect, it } from "vitest";
import Database from "@/db";
import { RoomMessageActions } from "@/grpc/domain/room-message.actions";
import type { MessageStruct } from "@/model/message";
import { COLLECTION_NAMES } from "@/repository/mongo/message";

describe("RoomMessageActions", () => {
  const room_id = randomUUID();
  const otherRoom = randomUUID();
  const user_id = randomUUID();
  const client = { user_id, room_id };

  function message(recipient_id = room_id): MessageStruct {
    return {
      recipient_id,
      recipient_type: "room",
      sender_id: "sender",
      message_uuid: randomUUID(),
      client_id: randomUUID(),
      caption: "Room message",
      media_uploads: [],
    };
  }

  afterAll(async () => {
    try {
      const messages = await Database.getMongoCollection(COLLECTION_NAMES.room);
      const progress = await Database.getMongoCollection<{ _id: string }>("room_message_progress");
      await Promise.all([
        messages.deleteMany({ recipient_id: { $in: [room_id, otherRoom] } }),
        progress.deleteOne({ _id: JSON.stringify([user_id, room_id]) }),
      ]);
    } finally {
      await Database.closeConnections();
    }
  });

  it("shares cursors across sessions while preserving history for other users", async () => {
    const messages = await Database.getMongoCollection<MessageStruct>(COLLECTION_NAMES.room);
    const legacy = await messages.insertOne(message());
    await Promise.all(Array.from({ length: 6 }, () => RoomMessageActions.persistMessage(message())));
    await RoomMessageActions.persistMessage(message(otherRoom));
    const other = await messages.findOne({ recipient_id: otherRoom });

    const first = await RoomMessageActions.readMessages(client, 2);
    expect(first.messages).toHaveLength(2);
    expect(first.messages[0]._id).toEqual(legacy.insertedId);
    expect(first.has_more).toBe(true);
    expect((await RoomMessageActions.readMessages(client, 2)).messages).toEqual(first.messages);
    const through = first.messages[1]._id!;

    expect(await RoomMessageActions.markRead(client, through)).toBeNull();
    expect(await RoomMessageActions.acknowledge(client, other!._id)).toBeNull();
    expect(await RoomMessageActions.acknowledge(client, new ObjectId())).toBeNull();
    expect(await RoomMessageActions.acknowledge(client, through)).toEqual({
      acknowledged_through: through,
      read_through: null,
    });
    expect((await RoomMessageActions.acknowledge(client, legacy.insertedId))?.acknowledged_through).toEqual(through);
    expect((await RoomMessageActions.markRead(client, through))?.read_through).toEqual(through);
    expect((await RoomMessageActions.markRead(client, legacy.insertedId))?.read_through).toEqual(through);

    await RoomMessageActions.persistMessage(message());
    const remaining = await RoomMessageActions.readMessages({ user_id, room_id }, 100);
    expect(remaining.messages).toHaveLength(6);
    expect(remaining.has_more).toBe(false);
    expect(remaining.read_through).toEqual(through);
    expect(remaining.messages.every(({ _id }) => _id!.toHexString() > through.toHexString())).toBe(true);
    const history = await RoomMessageActions.readMessages({ ...client, user_id: "other-user" }, 100);
    expect(history.messages).toHaveLength(8);
    expect(history.acknowledged_through).toBeNull();

    const separateRoom = await RoomMessageActions.readMessages({ ...client, room_id: otherRoom }, 100);
    expect(separateRoom.messages).toHaveLength(1);
    expect(separateRoom.acknowledged_through).toBeNull();
  });
});
