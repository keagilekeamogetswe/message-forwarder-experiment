import { ObjectId } from "mongodb";
import type { MessageStruct } from "@/model/message";
import { GroupActions } from "@/actions/group.action";
import { GroupMessageActions } from "@/actions/message/group.action";
import { CreateMessageForwarder } from "@/websocket/services/message.forwarder";

/** Fan group messages out live while leaving offline messages on the group cursor. */
export async function deliverGroupMessagesLive(
  messages: MessageStruct[],
  sender_id: string,
): Promise<void> {
  const byGroup = new Map<string, MessageStruct[]>();
  for (const message of messages) {
    const groupMessages = byGroup.get(message.recipient_id) ?? [];
    groupMessages.push(message);
    byGroup.set(message.recipient_id, groupMessages);
  }

  await Promise.all([...byGroup.entries()].map(async ([groupId, groupMessages]) => {
    if (!ObjectId.isValid(groupId)) return;
    const group_id = new ObjectId(groupId);
    const member_ids = await GroupActions.getGroupParticipantIds(group_id);
    const orderedMessages = [...groupMessages].sort((left, right) =>
      (left._id?.toHexString() ?? "").localeCompare(right._id?.toHexString() ?? ""),
    );

    await Promise.all(member_ids.filter((user_id) => user_id !== sender_id).map(async (user_id) => {
      for (const message of orderedMessages) {
        if (!message._id) {
          console.error(`Group message ${message.message_uuid} has no persisted ID`);
          continue;
        }
        await CreateMessageForwarder(
          user_id,
          message,
          async () => {
            const acknowledged = await GroupMessageActions.acknowledgeMessage(
              user_id,
              group_id,
              message._id!,
            );
            if (!acknowledged) {
              console.error(`Could not advance group delivery cursor for ${user_id} in ${groupId}`);
            }
          },
        )();
      }
    }));
  }));
}
