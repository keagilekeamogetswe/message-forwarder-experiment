import { ObjectId } from "mongodb";
import { WebSocket } from "ws";
import { RoomMessageActions } from "@/actions/message/room.actions";
import type { WSClient } from "@/websocket/types/ws.client";
import type { WSMessage } from "@/websocket/types/ws.router";

export async function RoomEventHandler(data: WSMessage, ws: WSClient): Promise<void> {
  function send(action: string, payload: unknown) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ channel: "room", action, payload }));
    }
  }

  const { room_id, through, limit = 50 } = data.payload ?? {};
  if (typeof room_id !== "string" || !room_id.trim()) {
    return send("error", { message: "A room_id is required" });
  }
  const context = { room_id: room_id.trim() };
  const client = { user_id: ws.user.user_id, ...context };

  try {
    if (data.action === "read") {
      if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 100) {
        return send("error", { ...context, message: "Limit must be an integer from 1 to 100" });
      }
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
    send("error", { ...context, message: "Room action failed" });
  }
}
