import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { afterAll, beforeAll, expect, it } from "vitest";
import { WebSocket } from "ws";
import Database from "@/db";
import jwt from "../../utility/jwt";
import { startWebSocketTestServer, stopWebSocketTestServer } from "./ws.test.helpers";

const port = 3012;
const owner = randomUUID();
const member = randomUUID();
const agent = randomUUID();
const sockets: WebSocket[] = [];
let room_id: string | undefined;
let server: Awaited<ReturnType<typeof startWebSocketTestServer>>;

beforeAll(async () => {
  server = await startWebSocketTestServer(port);
}, 45_000);

afterAll(async () => {
  sockets.forEach((socket) => socket.terminate());
  await stopWebSocketTestServer(server);
  if (!room_id) return;
  await Promise.all([
    (await Database.getMongoCollection<{ _id: string }>("rooms")).deleteOne({ _id: room_id }),
    (await Database.getMongoCollection("room_invites")).deleteMany({ room_id }),
    (await Database.getMongoCollection("room_messages")).deleteMany({ recipient_id: room_id }),
    (await Database.getMongoCollection("room_chat_sessions")).deleteMany({ room_id }),
    (await Database.getMongoCollection<{ _id: string }>("room_message_progress")).deleteMany({
      _id: { $in: [owner, member, agent].map((user_id) => JSON.stringify([user_id, room_id])) },
    }),
    (await Database.getMongoCollection("message_events")).deleteMany({ user_id: { $in: [owner, member] } }),
  ]);
  await Database.closeConnections();
});

async function connect(user_id: string, account_type: "primary" | "ephemeral") {
  const token = await jwt.sign({ user_id, account_type }, "5m", process.env.JWT_ACCESS_TOKEN_PRIVATE_KEY!);
  const access = await fetch(`http://127.0.0.1:${port}/wsaccess`, { headers: { Authorization: `Bearer ${token}` } });
  expect(access.ok).toBe(true);
  const cookie = access.headers.get("set-cookie")!.split(";")[0];
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Cookie: cookie } });
  sockets.push(socket);
  await once(socket, "open");
  return socket;
}

function receive(socket: WebSocket, channel: string, action: string): Promise<Record<string, any>> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off("message", handle);
      reject(new Error(`Expected ${channel}.${action}`));
    }, 5_000);
    function handle(data: Buffer) {
      const frame = JSON.parse(data.toString());
      if (frame.channel !== channel || frame.action !== action) return;
      clearTimeout(timeout);
      socket.off("message", handle);
      resolve(frame.payload);
    }
    socket.on("message", handle);
  });
}

function send(socket: WebSocket, channel: string, action: string, payload: Record<string, unknown>) {
  socket.send(JSON.stringify({ channel, action, payload }));
}

it("requires primary ownership and delivers persisted room messages with per-user progress", async () => {
  const admin = await connect(owner, "primary");
  const participant = await connect(member, "ephemeral");
  const rejected = receive(participant, "room", "error");
  send(participant, "room", "create", { name: "Invalid", account_type: "primary" });
  expect((await rejected).message).toContain("primary account");

  const created = receive(admin, "room", "created");
  send(admin, "room", "create", { name: "Support", handle: `support-${randomUUID()}` });
  const id = (await created).room_id as string;
  room_id = id;
  const invited = receive(admin, "room", "invited");
  send(admin, "room", "invite", { room_id: id, user_id: member, display_name: "Taylor" });
  const invite = await invited;
  const accepted = receive(participant, "room", "accepted");
  send(participant, "room", "accept", { invite_id: invite.invite_id });
  expect((await accepted).room_id).toBe(id);

  const worker = await connect(agent, "ephemeral");
  const agentInvited = receive(admin, "room", "invited");
  send(admin, "room", "invite", { room_id: id, user_id: agent, display_name: "Taylor", role: "agent" });
  const agentAccepted = receive(worker, "room", "accepted");
  send(worker, "room", "accept", { invite_id: (await agentInvited).invite_id });
  expect((await agentAccepted).role).toBe("agent");

  const agentDelivery = receive(worker, "room", "delivery");
  const delivery = receive(participant, "room", "delivery");
  const progress = receive(participant, "room", "delivery_progress");
  send(participant, "chat", "send", {
    recipient_id: `@${id}`, caption: "I need help", client_id: randomUUID(), media_uploads: [],
  });
  const page = await delivery;
  expect(page.messages[0].caption).toBe("I need help");
  expect((await agentDelivery).messages[0].caption).toBe("I need help");
  const through = page.messages[0]._id;
  expect((await progress).acknowledged_through).toBe(through);

  const pending = receive(participant, "room", "messages");
  send(participant, "room", "read", { room_id: id });
  expect((await pending).messages).toEqual([]);
  const queue = receive(worker, "room", "sessions");
  send(worker, "room", "sessions", { room_id: id });
  const { session_id } = (await queue).sessions[0];
  const reply = receive(participant, "room", "delivery");
  const receivedProgress = receive(participant, "room", "delivery_progress");
  const sent = receive(worker, "room", "session_sent");
  const deliveredReceipt = receive(worker, "chat", "delivered_items");
  send(worker, "room", "session_send", { room_id: id, session_id, caption: "Welcome" });
  expect((await sent).session_id).toBe(session_id);
  const customerReply = (await reply).messages[0];
  expect(customerReply).toMatchObject({
    caption: "Welcome", sender_display_name: "Taylor", sender_id: `@${id}`,
  });
  expect((await receivedProgress).acknowledged_through).toBe(customerReply._id);
  expect(await deliveredReceipt).toEqual([expect.objectContaining({ message_uuid: customerReply.message_uuid, recipient_id: id })]);
  const readReceipt = receive(worker, "chat", "read_items");
  send(participant, "room", "mark_read", { room_id: id, through: customerReply._id });
  expect(await readReceipt).toEqual([expect.objectContaining({ message_uuid: customerReply.message_uuid, recipient_id: id })]);
  const stored = await Database.getMongoCollection("room_messages");
  expect(await stored.find({ recipient_id: id }).project({ caption: 1 }).toArray())
    .toEqual(expect.arrayContaining([expect.objectContaining({ caption: "I need help" }), expect.objectContaining({ caption: "Welcome" })]));
});
