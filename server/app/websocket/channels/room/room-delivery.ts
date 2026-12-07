import { WebSocket } from "ws";
import { redis } from "@/redis";
import { RoomMessageActions } from "@/actions/message/room.actions";
import { RoomStudioClient } from "@/actions/room.studio";
import { ClientRegistry } from "@/websocket/services/client.registry";
import type { WSClient } from "@/websocket/types/ws.client";

const channel = "chat:room:delivery";
const legacySubscriptions = new WeakMap<WSClient, Set<string>>();
const queues = new WeakMap<WSClient, Map<string, Promise<void>>>();
let subscriber: ReturnType<typeof redis.duplicate> | undefined;

export function watchRoom(ws: WSClient, room_id: string) {
  const rooms = legacySubscriptions.get(ws) ?? new Set<string>();
  rooms.add(room_id);
  legacySubscriptions.set(ws, rooms);
}

async function drain(ws: WSClient, room_id: string) {
  const client = { user_id: ws.user.user_id, room_id };
  while (ws.readyState === WebSocket.OPEN) {
    const page = await RoomMessageActions.readMessages(client, 50);
    const through = page.messages.at(-1)?._id;
    if (!through || ws.readyState !== WebSocket.OPEN) return;
    await new Promise<void>((resolve, reject) => {
      ws.send(JSON.stringify({ channel: "room", action: "delivery", payload: { ...client, messages: page.messages } }),
        (error) => error ? reject(error) : resolve());
    });
    const progress = await RoomMessageActions.acknowledge(client, through);
    if (!progress) return;
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ channel: "room", action: "delivery_progress", payload: { room_id, ...progress } }));
    }
    if (!page.has_more) return;
  }
}

export function enqueueRoomDelivery(ws: WSClient, room_id: string) {
  const rooms = queues.get(ws) ?? new Map<string, Promise<void>>();
  queues.set(ws, rooms);
  const current = (rooms.get(room_id) ?? Promise.resolve()).then(() => drain(ws, room_id)).catch((error) => {
    console.error("Room live delivery failed:", error);
  }).finally(() => {
    if (rooms.get(room_id) === current) rooms.delete(room_id);
  });
  rooms.set(room_id, current);
}

async function deliverHere(room_id: string) {
  const recipients = await RoomStudioClient.recipients(room_id);
  if (recipients) {
    for (const user_id of recipients) {
      const ws = ClientRegistry.get(user_id);
      if (ws) enqueueRoomDelivery(ws, room_id);
    }
    return;
  }
  for (const ws of ClientRegistry.all().values()) {
    if (legacySubscriptions.get(ws)?.has(room_id)) enqueueRoomDelivery(ws, room_id);
  }
}

export async function restoreRoomDelivery(ws: WSClient) {
  const { rooms } = await RoomStudioClient.list(ws.user.user_id);
  for (const { room_id } of rooms) enqueueRoomDelivery(ws, room_id);
}

export async function startRoomDelivery() {
  subscriber = redis.duplicate();
  subscriber.on("error", (error) => console.error("Room delivery subscriber error:", error));
  await subscriber.connect();
  await subscriber.subscribe(channel, (room_id) => {
    void deliverHere(room_id).catch((error) => console.error("Room delivery lookup failed:", error));
  });
}

export async function stopRoomDelivery() {
  if (subscriber?.isOpen) await subscriber.quit();
}

export async function publishRoomDelivery(room_id: string) {
  try {
    await redis.publish(channel, room_id);
  } catch (error) {
    console.error("Room delivery publish failed:", error);
    await deliverHere(room_id).catch((failure) => console.error("Room delivery lookup failed:", failure));
  }
}
