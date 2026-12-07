import type { ObjectId } from "mongodb";
import type { UserPayload } from "@/types/user.payload";
import type { RoomStudio, RoomSummary } from "@/model/room.studio";
import { ChatPersistenceClient } from "@/grpc-clients/chat.persistence";

export const RoomStudioClient = {
  create: (user: UserPayload, name: string) =>
    ChatPersistenceClient.execute<RoomSummary | null>("room.studio.create", { user, name }),
  list: (user_id: string) =>
    ChatPersistenceClient.execute<RoomStudio>("room.studio.list", { user_id }),
  invite: (actor_id: string, room_id: string, user_id: string, display_name: string) =>
    ChatPersistenceClient.execute<string | null>("room.studio.invite", { actor_id, room_id, user_id, display_name }),
  accept: (user_id: string, invite_id: ObjectId) =>
    ChatPersistenceClient.execute<RoomSummary | null>("room.studio.accept", { user_id, invite_id }),
  recipients: (room_id: string) =>
    ChatPersistenceClient.execute<string[] | null>("room.studio.recipients", { room_id }),
};
