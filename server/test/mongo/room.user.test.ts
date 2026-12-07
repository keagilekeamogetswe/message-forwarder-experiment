import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import Database from "@/db";
import { RoomUsers } from "@/repository/mongo/rooms/room.user";

describe("RoomUsers", () => {
  const room_id = randomUUID();
  const user_id = randomUUID();

  afterAll(async () => {
    try {
      const invites = await Database.getMongoCollection("room_invites");
      await invites.deleteMany({ room_id });
    } finally {
      await Database.closeConnections();
    }
  });

  it("deduplicates active invitations and only accepts the intended user", async () => {
    const [first, duplicate] = await Promise.all([
      RoomUsers.inviteParticipant.byUserId(room_id, user_id, "Taylor"),
      RoomUsers.inviteParticipant.byUserId(room_id, user_id, "Taylor"),
    ]);
    expect(first).not.toBeNull();
    expect(duplicate).toEqual(first);
    expect(await RoomUsers.getInviteInfo(room_id)).toHaveLength(1);
    expect((await RoomUsers.getInviteInfo(room_id))[0].display_name).toBe("Taylor");
    expect(await RoomUsers.AcceptInvite.withUserID(first!, "another-user")).toBe(false);
    expect(await RoomUsers.isParticipant(room_id, user_id)).toBe(false);

    expect(await RoomUsers.cancelInvite(first!)).toBe(true);
    expect(await RoomUsers.AcceptInvite.withUserID(first!, user_id)).toBe(false);
    const replacement = await RoomUsers.inviteParticipant.byUserId(room_id, user_id, "Taylor");
    expect(replacement).not.toBeNull();
    expect(replacement).not.toEqual(first);

    expect(await RoomUsers.AcceptInvite.withUserID(replacement!, user_id)).toBe(true);
    expect(await RoomUsers.AcceptInvite.withUserID(replacement!, user_id)).toBe(true);
    expect(await RoomUsers.getInviteInfo(room_id)).toEqual([]);
    expect(await RoomUsers.cancelInvite(replacement!)).toBe(false);
    expect(await RoomUsers.isParticipant(room_id, user_id)).toBe(true);
    expect(await RoomUsers.getParticipantDisplayName(room_id, user_id)).toBe("Taylor");
    expect(await RoomUsers.inviteParticipant.byUserId(room_id, user_id, "Taylor")).toBeNull();
  });
});
