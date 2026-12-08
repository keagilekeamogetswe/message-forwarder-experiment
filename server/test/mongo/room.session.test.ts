import { randomUUID } from "node:crypto";
import { ObjectId } from "mongodb";
import { afterAll, describe, expect, it } from "vitest";
import Database from "@/db";
import type { MessageStruct } from "@/model/message";
import { COLLECTION_NAMES } from "@/repository/mongo/message";
import { ChatSessionManagement as Sessions } from "@/repository/mongo/rooms/session";
import { RoomUsers } from "@/repository/mongo/rooms/room.user";
import { RoomMessageActions } from "@/grpc/domain/room-message.actions";

describe("ChatSessionManagement", () => {
  const room_id = randomUUID();
  const user_id = randomUUID();
  const messages = () => Database.getMongoCollection<MessageStruct>(COLLECTION_NAMES.room);

  async function incoming(sender_id: string = user_id): Promise<ObjectId> {
    const collection = await messages();
    const result = await collection.insertOne({
      recipient_id: room_id,
      recipient_type: "room",
      sender_id,
      message_uuid: randomUUID(),
      client_id: randomUUID(),
      caption: "Help",
      media_uploads: [],
    });
    return result.insertedId;
  }

  afterAll(async () => {
    try {
      const sessions = await Database.getMongoCollection("room_chat_sessions");
      const invites = await Database.getMongoCollection("room_invites");
      await Promise.all([
        (await messages()).deleteMany({ recipient_id: room_id }),
        sessions.deleteMany({ room_id }),
        invites.deleteMany({ room_id }),
      ]);
    } finally {
      await Database.closeConnections();
    }
  });

  it("assigns one agent, closes for the originating user, and opens a new session", async () => {
    expect(await Sessions.pendingSessions(new ObjectId())).toBeNull();
    const first = await incoming();
    const second = await incoming();
    const [pending, duplicate] = await Promise.all([
      Sessions.pendingSessions(first),
      Sessions.pendingSessions(second),
    ]);
    expect(pending?._id).toEqual(duplicate?._id);
    const session = pending!;
    const third = await incoming();
    const stillPending = await Sessions.pendingSessions(third);
    expect(stillPending?._id).toEqual(session._id);
    expect(stillPending?.start_message_id).toEqual(session.start_message_id);
    expect(stillPending?.last_message_id).toEqual(third);
    expect(stillPending?.room_agent_id).toBeUndefined();

    const agents = ["agent-a", "agent-b"];
    expect(await Sessions.pin(session.start_message_id, "uninvited")).toBeNull();
    for (const agent of agents) {
      const invite = await RoomUsers.inviteParticipant.byUserId(room_id, agent, `Name for ${agent}`);
      expect(await RoomUsers.AcceptInvite.withUserID(invite!, agent)).toBe(true);
    }
    const claims = await Promise.all(agents.map((agent) => Sessions.pin(session.start_message_id, agent)));
    expect(claims.filter(Boolean)).toEqual([session._id]);
    const assignedAgent = agents[claims.findIndex(Boolean)];
    const wrongAgent = agents.find((agent) => agent !== assignedAgent)!;
    expect(await Sessions.pin(session.start_message_id, assignedAgent)).toEqual(session._id);
    const page = await RoomMessageActions.readMessages({ user_id, room_id }, 100);
    const greetings = page.messages.filter(({ sender_display_name }) => sender_display_name === `Name for ${assignedAgent}`);
    expect(greetings.map(({ caption }) => caption)).toEqual([
      `Hello. My name is Name for ${assignedAgent}. How can I help you today?`,
    ]);
    expect(greetings[0].sender_id).toBe(`@${room_id}`);
    const otherUser = { user_id: "another-user", room_id };
    const otherPage = await RoomMessageActions.readMessages(otherUser, 100);
    expect(otherPage.messages.some(({ _id }) => _id?.equals(greetings[0]._id))).toBe(false);
    expect(await RoomMessageActions.acknowledge(otherUser, greetings[0]._id!)).toBeNull();
    const fourth = await incoming();
    const pinned = await Sessions.pendingSessions(fourth);
    expect(pinned?._id).toEqual(session._id);
    expect(pinned?.last_message_id).toEqual(fourth);

    const closing = { message_id: new ObjectId(), recipient_id: user_id };
    expect(await Sessions.close(session._id, wrongAgent, closing)).toBe(false);
    expect(await Sessions.close(session._id, assignedAgent, { ...closing, recipient_id: "wrong-user" })).toBe(false);
    expect(await Sessions.close(session._id, assignedAgent, closing)).toBe(true);
    expect(await Sessions.close(session._id, assignedAgent, closing)).toBe(true);
    expect(await Sessions.pin(session.start_message_id, assignedAgent)).toBeNull();

    const next = await Sessions.pendingSessions(await incoming());
    expect(next?._id).not.toEqual(session._id);
    const replay = await Sessions.pendingSessions(second);
    expect(replay?._id).toEqual(session._id);
    expect(replay?.close_message_id).toEqual(closing.message_id);
    expect((await Sessions.pendingSessions(await incoming("another-user")))?._id).not.toEqual(next?._id);
  });
});
