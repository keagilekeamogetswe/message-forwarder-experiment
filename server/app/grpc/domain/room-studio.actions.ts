import type { ObjectId } from "mongodb";
import type { UserPayload } from "@/types/user.payload";
import type { RoomInviteRole, RoomStudio, RoomSummary } from "@/model/room.studio";
import { defaultGreeting, RoomRegistry } from "@/repository/mongo/rooms/room.registry";
import { RoomUsers } from "@/repository/mongo/rooms/room.user";

function summary(room: { _id: string; name: string; owner_id: string; handle: string; greeting_template?: string }, user_id: string, role: RoomInviteRole = "member"): RoomSummary {
  const owner = room.owner_id === user_id;
  return { room_id: room._id, name: room.name, handle: room.handle, role: owner ? "owner" : role,
    ...(owner && { greeting_template: room.greeting_template ?? defaultGreeting }) };
}

export const RoomStudioActions = {
  async resolve(target: string) {
    const room = await RoomRegistry.findByHandle(target) ?? await RoomRegistry.get(target);
    return room ? [{ room_id: room._id, name: room.name, handle: room.handle }] : [];
  },

  async create(user: UserPayload, name: string, handle?: string): Promise<RoomSummary | null> {
    if (user.account_type !== "primary") return null;
    return summary(await RoomRegistry.create(user.user_id, name, handle), user.user_id);
  },

  async setGreeting(room_id: string, actor_id: string, template: string) {
    return RoomRegistry.setGreeting(room_id, actor_id, template);
  },

  async list(user_id: string): Promise<RoomStudio> {
    const invitations = await RoomUsers.listForUser(user_id);
    const rooms = await RoomRegistry.list(user_id, invitations.map(({ room_id }) => room_id));
    const pending = new Map(invitations.filter((invite) => !invite.accepted_at).map((invite) => [invite.room_id, invite]));
    const roles = new Map(invitations.map(({ room_id, role }) => [room_id, role]));
    return {
      rooms: rooms.filter((room) => !pending.has(room._id) || room.owner_id === user_id).map((room) => summary(room, user_id, roles.get(room._id))),
      invites: rooms.flatMap((room) => {
        const invite = pending.get(room._id);
        return invite ? [{
          room_id: room._id,
          invite_id: invite._id.toHexString(),
          name: room.name,
          handle: room.handle,
          display_name: invite.display_name ?? "",
          role: invite.role ?? "member",
        }] : [];
      }),
    };
  },

  async invite(actor_id: string, room_id: string, user_id: string, display_name: string, role: RoomInviteRole) {
    const room = await RoomRegistry.get(room_id);
    if (room?.owner_id !== actor_id || actor_id === user_id || !["member", "agent"].includes(role)) return null;
    const invite = await RoomUsers.inviteParticipant.byUserId(room_id, user_id, display_name, role);
    return invite?.toHexString() ?? null;
  },

  async accept(user_id: string, invite_id: ObjectId): Promise<RoomSummary | null> {
    const invite = await RoomUsers.getInvite(invite_id, user_id);
    if (!invite) return null;
    const room = await RoomRegistry.get(invite.room_id);
    if (!room || !await RoomUsers.AcceptInvite.withUserID(invite_id, user_id)) return null;
    return summary(room, user_id, invite.role);
  },

  async messageAccess(room_id: string, user_id: string) {
    const room = await RoomRegistry.get(room_id);
    const owner = room?.owner_id === user_id;
    const participant = room && !owner ? await RoomUsers.getParticipant(room_id, user_id) : null;
    return { room, owner, agent: owner || participant?.role === "agent", managed: !!room, member: !room || owner || !!participant };
  },

  async recipients(room_id: string): Promise<string[] | null> {
    const room = await RoomRegistry.get(room_id);
    if (!room) return null;
    return [room.owner_id, ...await RoomUsers.participantIds(room_id)];
  },
};
