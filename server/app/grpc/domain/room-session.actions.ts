import { randomUUID } from "node:crypto";
import type { ObjectId } from "mongodb";
import { RoomStudioActions } from "./room-studio.actions";
import { ChatSessionManagement as Sessions } from "@/repository/mongo/rooms/session";
import { RoomRepository } from "@/repository/mongo/room";
import { RoomUsers } from "@/repository/mongo/rooms/room.user";
import { getPrimaryDisplayName } from "@/repository/mysql/primary-profile";

async function requireAgent(room_id: string, actor_id: string) {
  const access = await RoomStudioActions.messageAccess(room_id, actor_id);
  if (!access.agent) throw new Error("Only the room owner and room agents can manage support sessions");
  return access;
}

async function senderName(access: Awaited<ReturnType<typeof requireAgent>>, room_id: string, actor_id: string, mode: "room" | "primary", playgroundName?: string) {
  if (!access.owner) return RoomUsers.getParticipantDisplayName(room_id, actor_id);
  if (mode === "room") return access.room?.name ?? null;
  const profileName = await getPrimaryDisplayName(actor_id);
  return profileName ?? (!/^\d+$/.test(actor_id) && process.env.NODE_ENV !== "production" ? playgroundName?.trim() || null : null);
}

function sessionText(room_id: string, actor_id: string, caption: string) {
  const message_uuid = randomUUID();
  return {
    sender_id: actor_id,
    recipient_id: room_id,
    recipient_type: "room" as const,
    message_uuid,
    client_id: message_uuid,
    caption,
    media_uploads: [],
  };
}

export const RoomSessionActions = {
  async list(room_id: string, actor_id: string) {
    await requireAgent(room_id, actor_id);
    return (await Sessions.list(room_id)).map((session) => ({
      session_id: session._id.toHexString(),
      user_id: session.user_id,
      agent_id: session.room_agent_id ?? null,
      status: !session.active ? "closed" : session.room_agent_id ? "pinned" : "pending",
    }));
  },

  async messages(room_id: string, actor_id: string, session_id: ObjectId) {
    await requireAgent(room_id, actor_id);
    return Sessions.messages(room_id, session_id);
  },

  async pin(room_id: string, actor_id: string, session_id: ObjectId, display_name: string, mode: "room" | "primary" = "primary") {
    const access = await requireAgent(room_id, actor_id);
    const name = await senderName(access, room_id, actor_id, mode, display_name);
    if (!name) throw new Error("A primary profile name is required");
    const session = await Sessions.get(room_id, session_id);
    return !!session && !!await Sessions.pin(session.start_message_id, actor_id, name, access.room?.greeting_template);
  },

  async send(room_id: string, actor_id: string, session_id: ObjectId, caption: string, mode: "room" | "primary" = "room", display_name?: string) {
    const access = await requireAgent(room_id, actor_id);
    const text = caption.trim();
    if (!text || text.length > 2000) return false;
    const session = await Sessions.get(room_id, session_id);
    if (!session?.active || (session.room_agent_id && session.room_agent_id !== actor_id)) return false;
    const name = await senderName(access, room_id, actor_id, mode, display_name);
    if (!name) throw new Error("A primary profile name is required");
    return !!await RoomRepository.append(sessionText(room_id, actor_id, text), { contactUser: session.user_id, replySession: session_id, senderName: name });
  },

  async close(room_id: string, actor_id: string, session_id: ObjectId, caption: string, mode: "room" | "primary" = "room", display_name?: string) {
    const access = await requireAgent(room_id, actor_id);
    const session = await Sessions.get(room_id, session_id);
    if (!session || session.room_agent_id !== actor_id) return false;
    if (!session.active) return !!session.close_message_id;
    const name = await senderName(access, room_id, actor_id, mode, display_name);
    if (!name) throw new Error("A primary profile name is required");
    const message_id = await RoomRepository.append(sessionText(room_id, actor_id, caption),
      { contactUser: session.user_id, closingSession: session_id, senderName: name });
    return !!message_id && Sessions.close(session_id, actor_id, {
      message_id, recipient_id: session.user_id,
    });
  },
};
