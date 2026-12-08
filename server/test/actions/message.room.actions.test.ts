import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { afterAll, describe, expect, it } from "vitest";
import Database from "@/db";
import { RoomMessageActions } from "@/grpc/domain/room-message.actions";
import { RoomStudioActions } from "@/grpc/domain/room-studio.actions";
import { RoomSessionActions } from "@/grpc/domain/room-session.actions";
import type { MessageStruct } from "@/model/message";
import { COLLECTION_NAMES } from "@/repository/mongo/message";

describe("RoomMessageActions", () => {
  const room_id = randomUUID();
  const otherRoom = randomUUID();
  const user_id = randomUUID();
  const client = { user_id, room_id };
  let contactRoom: string | undefined;

  function message(recipient_id: string = room_id): MessageStruct {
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
      const rooms = await Database.getMongoCollection<{ _id: string }>("rooms");
      const sessions = await Database.getMongoCollection("room_chat_sessions");
      await Promise.all([
        messages.deleteMany({ recipient_id: { $in: [room_id, otherRoom] } }),
        progress.deleteOne({ _id: JSON.stringify([user_id, room_id]) }),
        ...(contactRoom ? [
          rooms.deleteOne({ _id: contactRoom }),
          messages.deleteMany({ recipient_id: contactRoom }),
          sessions.deleteMany({ room_id: contactRoom }),
          (await Database.getMongoCollection("room_invites")).deleteMany({ room_id: contactRoom }),
        ] : []),
      ]);
    } finally {
      await Database.closeConnections();
    }
  });

  it("lets a visitor find and contact a room while isolating messages", async () => {
    const name = `Nike-${randomUUID()}`;
    const room = await RoomStudioActions.create({ user_id, account_type: "primary" }, name);
    contactRoom = room!.room_id;
    const handle = name.toLowerCase();
    expect(await RoomStudioActions.resolve(handle.toUpperCase())).toEqual([{ room_id: contactRoom, name, handle }]);
    await expect(RoomStudioActions.create({ user_id, account_type: "primary" }, "Different name", handle.toUpperCase()))
      .rejects.toThrow("Room handle is already in use");
    const contact = { user_id: "visitor", room_id: contactRoom };
    const other = { ...contact, user_id: "other-visitor" };
    const owner = { ...contact, user_id };
    const shared = { ...message(contactRoom), sender_id: user_id };
    const first = { ...message(contactRoom), sender_id: contact.user_id };
    const second = { ...message(contactRoom), sender_id: other.user_id };
    const memberInvite = await RoomStudioActions.invite(user_id, contactRoom, contact.user_id, "Customer", "member");
    expect((await RoomStudioActions.accept(contact.user_id, new ObjectId(memberInvite!)))?.role).toBe("member");
    await expect(RoomMessageActions.persistMessage(shared)).rejects.toThrow("Agents can only send text");
    const agent = "support-agent";
    const agentInvite = await RoomStudioActions.invite(user_id, contactRoom, agent, "Taylor", "agent");
    await expect(RoomSessionActions.list(contactRoom, agent)).rejects.toThrow("room agents");
    expect((await RoomStudioActions.accept(agent, new ObjectId(agentInvite!)))?.role).toBe("agent");
    await expect(RoomMessageActions.persistMessage({ ...shared, sender_id: agent })).rejects.toThrow("Agents can only send text");
    for (const item of [first, second]) {
      expect(await RoomMessageActions.persistMessage(item)).toBe(true);
    }
    expect((await RoomMessageActions.readMessages(contact, 50)).messages.map(({ message_uuid }) => message_uuid))
      .toEqual([first.message_uuid]);
    expect((await RoomMessageActions.readMessages(other, 50)).messages.map(({ message_uuid }) => message_uuid))
      .toEqual([second.message_uuid]);
    const ownerPage = await RoomMessageActions.readMessages(owner, 50);
    expect(ownerPage.messages).toHaveLength(2);
    expect(await RoomMessageActions.acknowledge(contact, ownerPage.messages[1]._id!)).toBeNull();
    await expect(RoomMessageActions.persistMessage({
      ...message(contactRoom), sender_id: other.user_id, reply_to: first.message_uuid,
    })).rejects.toThrow("room reply target is unavailable");
    const extra = { ...message(contactRoom), sender_id: contact.user_id };
    expect(await RoomMessageActions.persistMessage(extra)).toBe(true);
    await expect(RoomSessionActions.list(contactRoom, contact.user_id)).rejects.toThrow("Only the room owner");
    const queue = await RoomSessionActions.list(contactRoom, agent);
    const pending = queue.filter((session) => session.user_id === contact.user_id);
    expect(pending).toHaveLength(1);
    expect(pending[0].status).toBe("pending");
    const sessionId = new ObjectId(pending[0].session_id);
    expect((await RoomSessionActions.messages(contactRoom, user_id, sessionId))?.map(({ message_uuid }) => message_uuid))
      .toEqual([first.message_uuid, extra.message_uuid]);
    expect(await RoomStudioActions.setGreeting(contactRoom, agent, "Unauthorized")).toBe(false);
    expect(await RoomStudioActions.setGreeting(contactRoom, user_id, "Welcome! This is {{names}}.")).toBe(true);
    expect(await RoomSessionActions.pin(contactRoom, agent, sessionId, "Different name")).toBe(true);
    expect(await RoomSessionActions.pin(contactRoom, agent, sessionId, "")).toBe(true);
    expect(await RoomSessionActions.send(contactRoom, user_id, sessionId, "Wrong agent")).toBe(false);
    expect(await RoomSessionActions.send(contactRoom, agent, sessionId, "Here to help")).toBe(true);
    const privatePage = await RoomMessageActions.readMessages(contact, 50);
    const greeting = privatePage.messages.find(({ caption }) => caption === "Welcome! This is Taylor.");
    expect(greeting?.sender_display_name).toBe("Taylor");
    expect(greeting?.sender_id).toBe(`@${contactRoom}`);
    expect(await RoomSessionActions.close(contactRoom, agent, sessionId, "Thanks for contacting us")).toBe(true);
    expect(await RoomSessionActions.close(contactRoom, agent, sessionId, "Thanks again")).toBe(true);
    expect(await RoomSessionActions.send(contactRoom, agent, sessionId, "Closed")).toBe(false);
    const fresh = { ...message(contactRoom), sender_id: contact.user_id };
    expect(await RoomMessageActions.persistMessage(fresh)).toBe(true);
    expect((await RoomSessionActions.list(contactRoom, user_id)).filter((item) => item.user_id === contact.user_id)
      .map((item) => item.status)).toEqual(["pending", "closed"]);
    const closedMessages = await RoomSessionActions.messages(contactRoom, user_id, sessionId);
    expect(closedMessages?.map(({ caption }) => caption).slice(-3))
      .toEqual(["Welcome! This is Taylor.", "Here to help", "Thanks for contacting us"]);
    expect(closedMessages?.some(({ message_uuid }) => message_uuid === fresh.message_uuid)).toBe(false);
    const freshSession = (await RoomSessionActions.list(contactRoom, user_id))
      .find((item) => item.user_id === contact.user_id && item.status === "pending");
    const freshId = new ObjectId(freshSession!.session_id);
    expect(await RoomSessionActions.send(contactRoom, user_id, freshId, "Room reply", "room")).toBe(true);
    expect(await RoomSessionActions.send(contactRoom, user_id, freshId, "Primary reply", "primary", "Morgan")).toBe(true);
    const finalPage = await RoomMessageActions.readMessages(contact, 50);
    expect(finalPage.messages.slice(-2).map(({ sender_display_name, sender_id }) => [sender_display_name, sender_id]))
      .toEqual([[name, `@${contactRoom}`], ["Morgan", `@${contactRoom}`]]);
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
