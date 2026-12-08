export type RoomMessage = {
  _id: string;
  message_uuid: string;
  client_id?: string;
  sender_id: string;
  sender_display_name?: string;
  caption: string;
};

const memory = new Map<string, RoomMessage[]>();

function key(user: string, room: string) {
  return `room-history:${JSON.stringify([user, room])}`;
}

export function roomHistory(user: string, room: string): RoomMessage[] {
  const id = key(user, room);
  const current = memory.get(id);
  if (current) return current;
  try {
    const saved = JSON.parse(localStorage.getItem(id) ?? "[]") as RoomMessage[];
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

export function storeRoomMessages(user: string, room: string, incoming: RoomMessage[]) {
  const messages = new Map(roomHistory(user, room).map((message) => [message._id, message]));
  for (const message of incoming) messages.set(message._id, message);
  const history = [...messages.values()].sort((left, right) => left._id.localeCompare(right._id));
  const id = key(user, room);
  memory.set(id, history);
  try {
    localStorage.setItem(id, JSON.stringify(history));
  } catch {
    // Keep the current session usable when browser storage is unavailable.
  }
  return history;
}
