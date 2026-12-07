import type { ObjectId } from "mongodb";
import type { UserPayload } from "@/types/user.payload";
import type { RoomStudio, RoomSummary } from "@/model/room.studio";
import { RoomRegistry } from "@/repository/mongo/rooms/room.registry";
import { RoomUsers } from "@/repository/mongo/rooms/room.user";

function summary(room: { _id: string; name: string; owner_id: string }, user_id: string): RoomSummary {
  return { room_id: room._id, name: room.name, role: room.owner_id === user_id ? "owner" : "member" };
}

export const RoomStudioActions = {
  async create(user: UserPayload, name: string): Promise<RoomSummary | null> {
    if (user.account_type !== "primary") return null;
    return summary(await RoomRegistry.create(user.user_id, name), user.user_id);
  },

  async list(user_id: string): Promise<RoomStudio> {
    const invitations = await RoomUsers.listForUser(user_id);
    const rooms = await RoomRegistry.list(user_id, invitations.map(({ room_id }) => room_id));
    const pending = new Map(invitations.filter((invite) => !invite.accepted_at).map((invite) => [invite.room_id, invite]));
    return {
      rooms: rooms.filter((room) => !pending.has(room._id) || room.owner_id === user_id).map((room) => summary(room, user_id)),
      invites: rooms.flatMap((room) => {
        const invite = pending.get(room._id);
        return invite ? [{
          room_id: room._id,
          invite_id: invite._id.toHexString(),
          name: room.name,
          display_name: invite.display_name ?? "",
        }] : [];
      }),
    };
  },

  async invite(actor_id: string, room_id: string, user_id: string, display_name: string) {
    const room = await RoomRegistry.get(room_id);
    if (room?.owner_id !== actor_id || actor_id === user_id) return null;
    const invite = await RoomUsers.inviteParticipant.byUserId(room_id, user_id, display_name);
    return invite?.toHexString() ?? null;
  },

  async accept(user_id: string, invite_id: ObjectId): Promise<RoomSummary | null> {
    const invite = await RoomUsers.getInvite(invite_id, user_id);
    if (!invite) return null;
    const room = await RoomRegistry.get(invite.room_id);
    if (!room || !await RoomUsers.AcceptInvite.withUserID(invite_id, user_id)) return null;
    return summary(room, user_id);
  },

  async canAccess(room_id: string, user_id: string): Promise<boolean> {
    const room = await RoomRegistry.get(room_id);
    return !room || room.owner_id === user_id || await RoomUsers.isParticipant(room_id, user_id);
  },

  async recipients(room_id: string): Promise<string[] | null> {
    const room = await RoomRegistry.get(room_id);
    if (!room) return null;
    return [room.owner_id, ...await RoomUsers.participantIds(room_id)];
  },
};
