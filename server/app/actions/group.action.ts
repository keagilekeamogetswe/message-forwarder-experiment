import type { ObjectId } from "mongodb";
import type { GroupRole } from "@/model/group";
import { ChatPersistenceClient } from "@/grpc-clients/chat.persistence";
import type { MessageStruct } from "@/model/message";

export const GroupActions = {
  getUserGroups: (user_id: string) => ChatPersistenceClient.execute<any[]>("group.list", { user_id }),
  getGroupParticipantIds: (group_id: ObjectId) => ChatPersistenceClient.execute<string[]>("group.participant_ids", { group_id }),
  createGroup: (user_id: string, name: string, context?: string) => ChatPersistenceClient.execute<ObjectId | null>("group.create", { user_id, name, context }),
  promoteParticipant: (actor_id: string, user_id: string, group_id: ObjectId) => ChatPersistenceClient.execute<boolean>("group.promote", { actor_id, user_id, group_id }),
  inviteParticipant: (actor_id: string, user_id: string, group_id: ObjectId) => ChatPersistenceClient.execute<boolean>("group.invite", { actor_id, user_id, group_id }),
  getInviteCatchup: (user_id: string, group_id: ObjectId) => ChatPersistenceClient.execute<{ through: ObjectId; messages: MessageStruct[] } | null>("group.invite_catchup", { user_id, group_id }),
  acceptInvite: (user_id: string, group_id: ObjectId, through: ObjectId) => ChatPersistenceClient.execute<boolean>("group.accept_invite", { user_id, group_id, through }),
  leaveGroup: (user_id: string, group_id: ObjectId) => ChatPersistenceClient.execute<boolean>("group.leave", { user_id, group_id }),
  getPendingInvites: (user_id: string) => ChatPersistenceClient.execute<Array<{ group_id: ObjectId; offset: ObjectId; coverage: ObjectId }>>("group.pending_invites", { user_id }),
  acknowledgeGroupMessage: (user_id: string, group_id: ObjectId, message_id: ObjectId) => ChatPersistenceClient.execute<boolean>("group.acknowledge_message", { user_id, group_id, message_id }),
  getGroup: (group_id: ObjectId) => ChatPersistenceClient.execute<any>("group.get_name", { group_id }),
};

export type { GroupRole };
