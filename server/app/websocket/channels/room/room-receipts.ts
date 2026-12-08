import type { RoomReceipt } from "@/model/room";
import { DeliveredItemForwarder } from "../chat/forwarders/deliveredItems";
import { ReadItemForwarder } from "../chat/forwarders/readItems";

export async function forwardRoomReceipts(room_id: string, receipts: RoomReceipt[], read = false) {
  const byAuthor = new Map<string, RoomReceipt[]>();
  for (const receipt of receipts) {
    const messages = byAuthor.get(receipt.sender_id) ?? [];
    messages.push(receipt);
    byAuthor.set(receipt.sender_id, messages);
  }
  await Promise.all([...byAuthor].map(([author, messages]) => read
    ? ReadItemForwarder(author, room_id, messages.map(({ message_uuid }) => message_uuid))()
    : DeliveredItemForwarder(author, messages.map((message) => ({ ...message, recipient_id: room_id })))()));
}
