import { ObjectId } from "mongodb";
import { WebSocket } from "ws";
import { RoomMessageActions } from "@/actions/message/room.actions";
import { RoomStudioClient } from "@/actions/room.studio";
import { enqueueRoomDelivery, watchRoom } from "./room-delivery";
import type { WSClient } from "@/websocket/types/ws.client";
import type { WSMessage } from "@/websocket/types/ws.router";

export async function RoomEventHandler(data: WSMessage, ws: WSClient): Promise<void> {
  function send(action: string, payload: unknown) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ channel: "room", action, payload }));
    }
  }

  const user_id = ws.user.user_id;
  const { room_id, through, limit = 50, name, invite_id, user_id: invitee, display_name } = data.payload ?? {};
  try {
    if (data.action === "list") {
      return send("list", { ...await RoomStudioClient.list(user_id), can_create: ws.user.account_type === "primary" });
    }
    if (data.action === "create") {
      if (ws.user.account_type !== "primary") return send("error", { message: "A primary account is required to create a room" });
      if (typeof name !== "string" || !name.trim() || name.trim().length > 100) {
        return send("error", { message: "Enter a room name of up to 100 characters" });
      }
      const room = await RoomStudioClient.create(ws.user, name.trim());
      return room ? send("created", room) : send("error", { message: "Room could not be created" });
    }
    if (data.action === "accept") {
      if (typeof invite_id !== "string" || !ObjectId.isValid(invite_id)) {
        return send("error", { message: "A valid invite ID is required" });
      }
      const room = await RoomStudioClient.accept(user_id, new ObjectId(invite_id));
      if (room) enqueueRoomDelivery(ws, room.room_id);
      return room ? send("accepted", room) : send("error", { message: "Room invitation is unavailable" });
    }
    if (typeof room_id !== "string" || !room_id.trim()) {
      return send("error", { message: "A room_id is required" });
    }
    const context = { room_id: room_id.trim() };
    const client = { user_id, ...context };
    if (data.action === "invite") {
      if (typeof invitee !== "string" || !invitee.trim() ||
          typeof display_name !== "string" || !display_name.trim() || display_name.trim().length > 100) {
        return send("error", { message: "Enter a user ID and a display name of up to 100 characters" });
      }
      const id = await RoomStudioClient.invite(user_id, context.room_id, invitee.trim(), display_name.trim());
      return id ? send("invited", { ...context, invite_id: id }) :
        send("error", { message: "The room owner can invite users who have not joined" });
    }
    if (data.action === "read") {
      if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 100) {
        return send("error", { ...context, message: "Limit must be an integer from 1 to 100" });
      }
      watchRoom(ws, context.room_id);
      const page = await RoomMessageActions.readMessages(client, limit);
      return send("messages", { ...context, ...page });
    }

    if (typeof through !== "string" || !ObjectId.isValid(through)) {
      return send("error", { ...context, message: "A valid through message ID is required" });
    }
    const messageId = new ObjectId(through);
    const markRead = data.action === "mark_read";
    const progress = markRead
      ? await RoomMessageActions.markRead(client, messageId)
      : await RoomMessageActions.acknowledge(client, messageId);
    if (!progress) {
      const message = markRead
        ? "Read progress must reference an acknowledged message in this room"
        : "Message does not belong to this room";
      return send("error", { ...context, message });
    }
    send(markRead ? "marked_read" : "acknowledged", { ...context, ...progress });
  } catch (error) {
    console.error("Room WebSocket action failed:", error);
    const message = error instanceof Error && error.message.includes("Room membership is required")
      ? "Room membership is required" : "Room action failed";
    send("error", { message });
  }
}
