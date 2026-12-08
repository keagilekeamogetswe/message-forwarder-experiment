import ChatSendEventHandler from "@/websocket/channels/chat/send.handler";
import ChatBulkSendEventHandler from "@/websocket/channels/chat/bulk-send.handler";
import { MessageReadItemsEventHandler } from "@/websocket/channels/chat/message.events";
import { IChannel } from "@/websocket/types/ws.router";
import { GroupEventHandler } from "@/websocket/channels/group/group.handler";
import { MessageReactionEventHandler } from "@/websocket/channels/chat/reactions.handler";
import { RoomEventHandler } from "@/websocket/channels/room/room.handler";

export const ChannelRegistry: Record<string, IChannel> = {
  chat: {
    actions: {
      send: ChatSendEventHandler,
      bulk_send: ChatBulkSendEventHandler,
    },
  },
  message_reaction: {
    actions: {
      set: MessageReactionEventHandler,
    },
  },
  message_event: {
    actions: {
      read_items: MessageReadItemsEventHandler,
    },
  },
  group: {
    actions: {
      list: GroupEventHandler,
      create: GroupEventHandler,
      invite: GroupEventHandler,
      accept: GroupEventHandler,
      promote: GroupEventHandler,
    },
  },
  room: {
    actions: {
      list: RoomEventHandler,
      resolve: RoomEventHandler,
      create: RoomEventHandler,
      sessions: RoomEventHandler,
      session_messages: RoomEventHandler,
      session_send: RoomEventHandler,
      set_greeting: RoomEventHandler,
      pin: RoomEventHandler,
      close: RoomEventHandler,
      invite: RoomEventHandler,
      accept: RoomEventHandler,
      read: RoomEventHandler,
      acknowledge: RoomEventHandler,
      mark_read: RoomEventHandler,
    },
  },
};
