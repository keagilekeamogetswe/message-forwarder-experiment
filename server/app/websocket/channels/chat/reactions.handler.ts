import { MESSAGE_REACTION_TYPES, type MessageReactionType } from "@/model/message.reaction";
import { MessageReactionsClient } from "@/grpc-clients/message.reactions";
import { CreateMessageForwarder } from "@/websocket/services/message.forwarder";
import type { WSClient } from "@/websocket/types/ws.client";
import type { WSMessage } from "@/websocket/types/ws.router";

function isReaction(value: unknown): value is MessageReactionType {
  return typeof value === "string" && MESSAGE_REACTION_TYPES.includes(value as MessageReactionType);
}

export async function MessageReactionEventHandler(data: WSMessage, ws: WSClient): Promise<void> {
  const payload = data.payload;
  if (
    !payload ||
    typeof payload.message_uuid !== "string" ||
    !payload.message_uuid.trim() ||
    !isReaction(payload.reaction) ||
    typeof payload.active !== "boolean"
  ) {
    await CreateMessageForwarder(ws.user.user_id, {
      channel: "message_reaction",
      action: "error",
      payload: { message: "Expected message_uuid, reaction 'like', and active boolean" },
    }, () => undefined)();
    return;
  }

  const message_uuid = payload.message_uuid.trim();
  try {
    const update = await MessageReactionsClient.set(
      ws.user.user_id,
      message_uuid,
      payload.reaction,
      payload.active,
    );
    const event = {
      channel: "message_reaction",
      action: "updated",
      payload: {
        message_uuid: update.message_uuid,
        user_id: update.user_id,
        reaction: update.reaction,
        active: update.active,
        count: update.count,
      },
    };
    await Promise.all(update.audience_user_ids.map((user_id) =>
      CreateMessageForwarder(user_id, event, () => undefined)(),
    ));
  } catch (error) {
    const detail = error instanceof Error && "details" in error
      ? String((error as Error & { details?: unknown }).details ?? error.message)
      : error instanceof Error ? error.message : "Message reaction failed";
    const safeMessages = [
      "Invalid message reaction request",
      "You cannot react to this message",
      "Room reactions require room membership support",
      "Message not found",
      "Invalid group message recipient",
    ];
    const message = safeMessages.find((candidate) => detail.includes(candidate)) ?? "Message reaction failed";
    await CreateMessageForwarder(ws.user.user_id, {
      channel: "message_reaction",
      action: "error",
      payload: { message },
    }, () => undefined)();
  }
}
