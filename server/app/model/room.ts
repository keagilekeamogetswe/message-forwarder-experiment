import type { ObjectId } from "mongodb";
import type { MessageStruct } from "./message";

export type RoomClient = {
  user_id: string;
  room_id: string;
};

export type RoomProgress = {
  acknowledged_through: ObjectId | null;
  read_through: ObjectId | null;
};

export type RoomMessagePage = RoomProgress & {
  messages: MessageStruct[];
  has_more: boolean;
};

export type RoomReceipt = Pick<MessageStruct, "sender_id" | "client_id" | "message_uuid">;

export type RoomProgressUpdate = {
  progress: RoomProgress;
  receipts: RoomReceipt[];
};
