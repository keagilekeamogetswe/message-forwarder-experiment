import grpc from "@grpc/grpc-js";
import protoLoader from "@grpc/proto-loader";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ObjectId } from "mongodb";
import { Database } from "@/db";
import { MessageEventsRepository } from "@/repository/mongo/message.items.event";
import { PrimaryMessageActions } from "@/grpc/domain/primary-message.actions";
import { GroupMessageActions } from "@/grpc/domain/group-message.actions";
import { RoomMessageActions } from "@/grpc/domain/room-message.actions";
import { RoomStudioActions } from "@/grpc/domain/room-studio.actions";
import { RoomSessionActions } from "@/grpc/domain/room-session.actions";
import { GroupActions } from "@/grpc/domain/group.actions";
import MessageRepository, { COLLECTION_NAMES } from "@/repository/mongo/message";
import GroupRegistry from "@/repository/mongo/groups/group.registry";
import { MessageReactionsAction } from "@/grpc/domain/message-reactions";
import { MessageReactionsRepository } from "@/repository/mongo/message.reactions";

const directory = path.dirname(fileURLToPath(import.meta.url));
const definition = protoLoader.loadSync(
  process.env.CHAT_PERSISTENCE_PROTO_PATH ?? path.join(directory, "proto/chat.persistence.proto"),
  { keepCase: true, longs: String, enums: String, defaults: true, oneofs: true },
);
const loaded = grpc.loadPackageDefinition(definition) as any;
const ChatPersistence = loaded.chat?.persistence?.ChatPersistence;
if (!ChatPersistence) throw new Error("Failed to load chat.persistence.ChatPersistence from proto schema");

function decode(value: string): any {
  return JSON.parse(value || "{}", (_key, item) =>
    item && typeof item === "object" && typeof item.$chat_object_id === "string"
      ? new ObjectId(item.$chat_object_id)
      : item,
  );
}

function encode(value: unknown): string {
  const normalize = (item: any): any => {
    if (item instanceof ObjectId) return { $chat_object_id: item.toHexString() };
    if (Array.isArray(item)) return item.map(normalize);
    if (item && typeof item === "object" && !(item instanceof Date)) {
      return Object.fromEntries(Object.entries(item).map(([key, value]) => [key, normalize(value)]));
    }
    return item;
  };
  return JSON.stringify(normalize(value)) ?? "null";
}

async function execute(operation: string, input: any): Promise<unknown> {
  switch (operation) {
    case "primary.persist": {
      const persisted = await PrimaryMessageActions.persistMessage(input.message);
      if (persisted) {
        await MessageReactionsRepository.registerPrimaryTarget(
          input.message.message_uuid,
          input.message.sender_id,
          input.message.recipient_id,
        );
      }
      return persisted;
    }
    case "primary.acknowledge": return PrimaryMessageActions.acknowledgeMessages(input.user_id, input.message_ids);
    case "primary.read": return PrimaryMessageActions.readMessages(input.user_id);
    case "room.persist": return RoomMessageActions.persistMessage(input.message);
    case "room.read": return RoomMessageActions.readMessages(input.client, input.limit);
    case "room.acknowledge": return RoomMessageActions.acknowledge(input.client, input.through);
    case "room.mark_read": return RoomMessageActions.markRead(input.client, input.through);
    case "room.advance_receipts": return RoomMessageActions.advanceWithReceipts(input.client, input.through, input.read);
    case "room.studio.create": return RoomStudioActions.create(input.user, input.name, input.handle);
    case "room.studio.set_greeting": return RoomStudioActions.setGreeting(input.room_id, input.actor_id, input.template);
    case "room.studio.resolve": return RoomStudioActions.resolve(input.target);
    case "room.studio.list": return RoomStudioActions.list(input.user_id);
    case "room.studio.invite": return RoomStudioActions.invite(input.actor_id, input.room_id, input.user_id, input.display_name, input.role ?? "member");
    case "room.studio.accept": return RoomStudioActions.accept(input.user_id, input.invite_id);
    case "room.studio.recipients": return RoomStudioActions.recipients(input.room_id);
    case "room.session.list": return RoomSessionActions.list(input.room_id, input.actor_id);
    case "room.session.messages": return RoomSessionActions.messages(input.room_id, input.actor_id, input.session_id);
    case "room.session.pin": return RoomSessionActions.pin(input.room_id, input.actor_id, input.session_id, input.display_name, input.mode);
    case "room.session.close": return RoomSessionActions.close(input.room_id, input.actor_id, input.session_id, input.caption, input.mode, input.display_name);
    case "room.session.send": return RoomSessionActions.send(input.room_id, input.actor_id, input.session_id, input.caption, input.mode, input.display_name);
    case "messages.persist_many": {
      if (input.type === "room") {
        for (const message of input.messages) {
          if (!await RoomMessageActions.persistMessage(message)) return false;
        }
        return true;
      }
      const persisted = await MessageRepository.persistMessages(COLLECTION_NAMES.primary, input.messages);
      if (persisted && input.type === "primary") {
        await Promise.all(input.messages.map((message: any) =>
          MessageReactionsRepository.registerPrimaryTarget(
            message.message_uuid,
            message.sender_id,
            message.recipient_id,
          ),
        ));
      }
      return persisted;
    }
    case "group.persist": return GroupMessageActions.persistMessage(input.message);
    case "group.persist_many": return [...(await GroupMessageActions.persistMessages(input.messages)).entries()];
    case "group.acknowledge": return GroupMessageActions.acknowledgeMessages(input.user_id, input.message_ids);
    case "group.acknowledge_one": return GroupMessageActions.acknowledgeMessage(input.user_id, input.group_id, input.message_id);
    case "group.read": return GroupMessageActions.readMessages(input.user_id);
    case "group.list": return GroupActions.getUserGroups(input.user_id);
    case "group.participant_ids": return GroupActions.getGroupParticipantIds(input.group_id);
    case "group.create": return GroupActions.createGroup(input.user_id, input.name, input.context);
    case "group.promote": return GroupActions.promoteParticipant(input.actor_id, input.user_id, input.group_id);
    case "group.invite": return GroupActions.inviteParticipant(input.actor_id, input.user_id, input.group_id);
    case "group.invite_catchup": return GroupActions.getInviteCatchup(input.user_id, input.group_id);
    case "group.accept_invite": return GroupActions.acceptInvite(input.user_id, input.group_id, input.through);
    case "group.leave": return GroupActions.leaveGroup(input.user_id, input.group_id);
    case "group.pending_invites": return GroupActions.getPendingInvites(input.user_id);
    case "group.acknowledge_message": return GroupActions.acknowledgeGroupMessage(input.user_id, input.group_id, input.message_id);
    case "group.get_name": return GroupRegistry.getGroup(input.group_id);
    case "events.group_message_uuids": return [...(await MessageEventsRepository.getGroupMessageUUIDs(input.message_ids))];
    case "events.non_direct_message_uuids": {
      const [groups, rooms] = await Promise.all([
        MessageEventsRepository.getGroupMessageUUIDs(input.message_ids),
        Database.getMongoCollection("room_messages").then((collection) =>
          collection.distinct("message_uuid", { message_uuid: { $in: input.message_ids } })),
      ]);
      return [...groups, ...rooms];
    }
    case "events.sent.persist": return MessageEventsRepository.sentItems.persist(input.user_id, input.items);
    case "events.delivered.persist": return MessageEventsRepository.deliveredItems.persist(input.user_id, input.message_ids, input.recipient_id, input.client_ids);
    case "events.read.persist": return MessageEventsRepository.readItems.persist(input.user_id, input.message_ids, input.recipient_id);
    case "events.get": return MessageEventsRepository.get(input.user_id, input.limit);
    case "events.acknowledge_partition":
      await MessageEventsRepository.acknowledgePartition(input.user_id, input.partition);
      return true;
    case "message.reactions.set":
      return MessageReactionsAction.set(input.user_id, input.message_uuid, input.reaction, input.active);
    case "message.reactions.register_primary":
      await MessageReactionsRepository.registerPrimaryTarget(input.message_uuid, input.sender_id, input.recipient_id);
      return true;
    default: throw new Error(`Unknown persistence operation: ${operation}`);
  }
}

const server = new grpc.Server();
server.addService(ChatPersistence.service, {
  Execute(call: any, callback: (error: any, response?: unknown) => void) {
    let input: any;
    try {
      input = decode(call.request.payload_json);
    } catch (error) {
      callback({ code: grpc.status.INVALID_ARGUMENT, details: error instanceof Error ? error.message : "Invalid JSON payload" });
      return;
    }
    execute(call.request.operation, input).then(
      (result) => callback(null, { payload_json: encode(result) }),
      (error) => callback({ code: grpc.status.INTERNAL, details: error instanceof Error ? error.message : "Persistence operation failed" }),
    );
  },
});

const port = process.env.CHAT_GRPC_PORT ?? "50052";
server.bindAsync(`0.0.0.0:${port}`, grpc.ServerCredentials.createInsecure(), (error) => {
  if (error) {
    console.error("Unable to start chat persistence gRPC service:", error);
    process.exitCode = 1;
    return;
  }
  console.log(`Chat persistence gRPC listening on :${port}`);
});

async function shutdown() {
  await new Promise<void>((resolve) => server.tryShutdown(() => resolve()));
  await Database.closeConnections();
}
process.once("SIGTERM", () => void shutdown());
process.once("SIGINT", () => void shutdown());
