import { ObjectId } from "mongodb";
import { WebSocket } from "ws";
import { RoomMessageActions } from "@/actions/message/room.actions";
import { RoomStudioClient } from "@/actions/room.studio";
import { enqueueRoomDelivery, publishRoomDelivery, watchRoom } from "./room-delivery";
import { forwardRoomReceipts } from "./room-receipts";
import { ChatPersistenceClient } from "@/grpc-clients/chat.persistence";
import type { WSClient } from "@/websocket/types/ws.client";
import type { WSMessage } from "@/websocket/types/ws.router";

export async function RoomEventHandler(data: WSMessage, ws: WSClient): Promise<void> {
  function send(action: string, payload: unknown) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ channel: "room", action, payload }));
    }
  }

  const user_id = ws.user.user_id;
  const { room_id, through, limit = 50, name, invite_id, user_id: invitee, display_name, target } = data.payload ?? {};
  try {
    if (data.action === "list") {
      return send("list", { ...await RoomStudioClient.list(user_id), can_create: ws.user.account_type === "primary" });
    }
    if (data.action === "resolve") {
      if (typeof target !== "string" || !target.trim() || target.trim().length > 100) {
        return send("error", { message: "Enter a room name or ID of up to 100 characters" });
      }
      return send("resolved", { target, rooms: await RoomStudioClient.resolve(target.trim()) });
    }
    if (data.action === "create") {
      if (ws.user.account_type !== "primary") return send("error", { message: "A primary account is required to create a room" });
      if (typeof name !== "string" || !name.trim() || name.trim().length > 100) {
        return send("error", { message: "Enter a room name of up to 100 characters" });
      }
      const handle = data.payload?.handle;
      if (handle !== undefined && typeof handle !== "string") return send("error", { message: "Enter a valid room handle" });
      const room = await RoomStudioClient.create(ws.user, name.trim(), handle?.trim() || undefined);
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
    if (data.action === "set_greeting") {
      const template = data.payload?.template;
      if (typeof template !== "string" || !template.trim() || template.trim().length > 2000) {
        return send("error", { message: "Enter a greeting template of up to 2,000 characters" });
      }
      const saved = await ChatPersistenceClient.execute("room.studio.set_greeting", { ...context, actor_id: user_id, template: template.trim() });
      return saved ? send("greeting_saved", { ...context, template: template.trim() }) :
        send("error", { message: "Only the room owner can update the greeting" });
    }
    if (data.action === "sessions") {
      const sessions = await ChatPersistenceClient.execute("room.session.list", { ...context, actor_id: user_id });
      return send("sessions", { ...context, sessions });
    }
    if (["session_messages", "pin", "close", "session_send"].includes(data.action)) {
      const { session_id, caption } = data.payload ?? {};
      if (typeof session_id !== "string" || !ObjectId.isValid(session_id)) {
        return send("error", { message: "A valid session ID is required" });
      }
      const mode = data.payload?.mode;
      if (mode !== undefined && mode !== "room" && mode !== "primary") return send("error", { message: "Choose a sender identity" });
      const session = { ...context, actor_id: user_id, session_id: new ObjectId(session_id), mode };
      if (data.action === "session_messages") {
        const messages = await ChatPersistenceClient.execute("room.session.messages", session);
        return messages ? send("session_messages", { ...context, session_id, messages }) :
          send("error", { message: "Support session is unavailable" });
      }
      const text = data.action === "pin" ? display_name ?? "" : caption;
      const maxLength = data.action === "pin" ? 100 : 2000;
      if (typeof text !== "string" || (data.action !== "pin" && !text.trim()) || text.trim().length > maxLength) {
        return send("error", { message: data.action === "pin" ? "Enter your agent display name" : "Enter a text message of up to 2,000 characters" });
      }
      const changed = data.action === "pin"
        ? await ChatPersistenceClient.execute("room.session.pin", { ...session, display_name: text.trim() })
        : await ChatPersistenceClient.execute(data.action === "close" ? "room.session.close" : "room.session.send", {
          ...session, caption: text.trim(), display_name: typeof display_name === "string" ? display_name.trim().slice(0, 100) : undefined,
        });
      if (!changed) return send("error", { message: "Support session cannot be updated" });
      await publishRoomDelivery(context.room_id);
      return send(data.action === "session_send" ? "session_sent" : "session_updated", { ...context, session_id });
    }
    if (data.action === "invite") {
      const role = data.payload?.role ?? "member";
      if (typeof invitee !== "string" || !invitee.trim() ||
          typeof display_name !== "string" || !display_name.trim() || display_name.trim().length > 100 ||
          (role !== "member" && role !== "agent")) {
        return send("error", { message: "Enter a user ID and a display name of up to 100 characters" });
      }
      const id = await RoomStudioClient.invite(user_id, context.room_id, invitee.trim(), display_name.trim(), role);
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
    const update = await RoomMessageActions.advanceWithReceipts(client, messageId, markRead);
    if (!update) {
      const message = markRead
        ? "Read progress must reference an acknowledged message in this room"
        : "Message does not belong to this room";
      return send("error", { ...context, message });
    }
    send(markRead ? "marked_read" : "acknowledged", { ...context, ...update.progress });
    await forwardRoomReceipts(context.room_id, update.receipts, markRead);
  } catch (error) {
    console.error("Room WebSocket action failed:", error);
    const detail = error instanceof Error ? error.message : "";
    const known = ["Only the room owner and room agents can manage support sessions", "Room handle is already in use",
      "Room handle must contain letters, numbers, or single hyphens", "A primary profile name is required"];
    send("error", { message: known.find((message) => detail.includes(message)) ?? "Room action failed" });
  }
}
