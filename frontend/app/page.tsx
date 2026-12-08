"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  MessageDirectoryService,
  type ChatSummary,
  type MessageDirectoryItem,
  type MessageState,
} from "./message.directory";
import { ClientWebsocketDaemon } from "./websocket";
import { roomHistory, storeRoomMessages, type RoomMessage } from "./room.history";
import { PlaygroundProfile } from "./components/playground-profile";
import type { PlaygroundUser } from "./playground.profile";

const stateLabels: Record<MessageState, string> = {
  sending: "Sending",
  sent: "Sent",
  delivered: "Delivered",
  read: "Read",
  received: "Received",
  failed: "Failed",
};

type GroupSummary = { group_id: string; name: string; role: string };
type GroupInvite = { group_id: string; name: string };
type RoomSummary = { room_id: string; name: string; handle?: string; role?: "owner" | "agent" | "member" };
type RoomInvite = RoomSummary & { invite_id: string };

function addRoomMessages(room_id: string, messages: RoomMessage[]) {
  for (const message of messages) {
    MessageDirectoryService.addIncomingMessage({ ...message, recipient_id: room_id, recipient_type: "room" });
  }
}

function upsertGroup(groups: GroupSummary[], next: GroupSummary): GroupSummary[] {
  return [...groups.filter((group) => group.group_id !== next.group_id), next];
}

function MessageBubble({
  message,
  onReply,
}: {
  message: MessageDirectoryItem;
  onReply: (message: MessageDirectoryItem) => void;
}) {
  const [current, setCurrent] = useState(message);

  useEffect(() => {
    setCurrent(message);
    if (message.state === "read") return;
    return MessageDirectoryService.subscribeToMessageItem(
      message.key,
      setCurrent,
    );
  }, [message.key, message.state]);

  const outgoing = current.direction === "outgoing";

  return (
    <article
      className={`max-w-[85%] rounded-2xl px-4 py-3 shadow-sm sm:max-w-[72%] ${
        outgoing
          ? "ml-auto rounded-br-sm bg-indigo-600 text-white"
          : "mr-auto rounded-bl-sm border border-slate-200 bg-white text-slate-900"
      }`}
    >
      {!outgoing && current.recipient_type === "room" && current.sender_display_name && (
        <p className="mb-1 text-xs font-semibold text-slate-600">{current.sender_display_name}</p>
      )}
      <p className="whitespace-pre-wrap break-words text-sm leading-6">
        {current.caption || (current.media_uploads.length ? "Attachment" : "")}
      </p>
      {current.media_uploads.map((url) => (
        <a
          className={`mt-2 block break-all text-xs underline ${outgoing ? "text-indigo-100" : "text-indigo-700"}`}
          href={url}
          key={url}
          target="_blank"
          rel="noreferrer"
        >
          {url}
        </a>
      ))}
      {current.reply_to && (
        <p
          className={`mt-2 border-l-2 pl-2 text-xs ${outgoing ? "border-indigo-300 text-indigo-100" : "border-slate-300 text-slate-500"}`}
        >
          {current.recipient_type === "room" ? "Reply" : `Reply to ${current.reply_to}`}
        </p>
      )}
      <div className="mt-2 flex items-center justify-end gap-3 text-[11px] opacity-75">
        {current.message_uuid && current.recipient_type !== "room" && (
          <span title={current.message_uuid}>
            {current.message_uuid.slice(0, 8)}
          </span>
        )}
        {outgoing && <span>{stateLabels[current.state]}</span>}
        {current.state === "failed" && <span>Send failed</span>}
        {current.message_uuid && (
          <button
            className="underline underline-offset-2"
            onClick={() => onReply(current)}
            type="button"
          >
            Reply
          </button>
        )}
      </div>
      {current.error && (
        <p className="mt-2 text-xs text-rose-200">{current.error}</p>
      )}
    </article>
  );
}

function ChatListItem({
  chat,
  selected,
  onSelect,
}: {
  chat: ChatSummary;
  selected: boolean;
  onSelect: (chat: ChatSummary) => void;
}) {
  return (
    <button
      className={`w-full rounded-xl px-3 py-3 text-left transition ${selected ? "bg-indigo-50 ring-1 ring-indigo-200" : "hover:bg-slate-50"}`}
      onClick={() => onSelect(chat)}
      type="button"
    >
      <span className="flex items-center justify-between gap-2">
        <span className="truncate font-medium text-slate-900">
          {chat.title}
        </span>
        <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] uppercase text-slate-500">
          {chat.recipient_type}
        </span>
      </span>
      <span className="mt-1 block truncate text-xs text-slate-500">
        {chat.last_message?.caption ||
          chat.last_message?.media_uploads[0] ||
          "No message text"}
      </span>
    </button>
  );
}

export default function Home() {
  const [profileName, setProfileName] = useState("");
  const [activeUserId, setActiveUserId] = useState<string | null>(null);
  const [connectionState, setConnectionState] = useState("disconnected");
  const [connectionError, setConnectionError] = useState("");
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [openedChats, setOpenedChats] = useState<ChatSummary[]>([]);
  const [selectedChatId, setSelectedChatId] = useState<string | null>(null);
  const [caption, setCaption] = useState("");
  const [attachmentUrls, setAttachmentUrls] = useState("");
  const [replyTo, setReplyTo] = useState("");
  const [isAddChatOpen, setIsAddChatOpen] = useState(false);
  const [newChatUserId, setNewChatUserId] = useState("");
  const [newChatError, setNewChatError] = useState("");
  const [roomInvite, setRoomInvite] = useState<RoomInvite | null>(null);
  const [roomChoices, setRoomChoices] = useState<RoomSummary[]>([]);
  const [staffRooms, setStaffRooms] = useState<string[]>([]);
  const currentUser = useRef<string | null>(null);
  const pendingRoom = useRef<string | null>(null);
  const moreRoomPages = useRef(new Set<string>());
  const [roomDelivery, setRoomDelivery] = useState<Record<string, string>>({});
  const roomRead = useRef(new Map<string, string>());
  const [groups, setGroups] = useState<GroupSummary[]>([]);
  const [groupInvites, setGroupInvites] = useState<GroupInvite[]>([]);
  const [newGroupName, setNewGroupName] = useState("");
  const [inviteUserId, setInviteUserId] = useState("");
  const [inviteGroupId, setInviteGroupId] = useState("");

  const openChat = useCallback((chatId: string, type: ChatSummary["recipient_type"], title: string) => {
    setOpenedChats((current) => [
      ...current.filter((chat) => chat.id !== chatId),
      { id: chatId, title, recipient_type: type, message_count: 0 },
    ]);
    setSelectedChatId(chatId);
    setReplyTo("");
    setNewChatUserId("");
    setNewChatError("");
    setRoomInvite(null);
    setRoomChoices([]);
    setIsAddChatOpen(false);
  }, []);

  useEffect(() => {
    const refreshChats = () => {
      const nextChats = MessageDirectoryService.getChats();
      setChats(nextChats);
      setSelectedChatId((selected) => selected ?? nextChats[0]?.id ?? null);
    };
    const unsubscribeInbox =
      MessageDirectoryService.subscribeToMessageInbox(refreshChats);
    const unsubscribeMessageEvents =
      MessageDirectoryService.subscribeToMessageEvent(refreshChats);
    const unsubscribeConnection = ClientWebsocketDaemon.on(
      "system",
      "connection",
      (message) => {
        const payload = message.payload as { state?: string } | undefined;
        if (payload?.state) setConnectionState(payload.state);
      },
    );
    const unsubscribeError = ClientWebsocketDaemon.on(
      "system",
      "error",
      (message) => {
        const payload = message.payload as { message?: string } | undefined;
        setConnectionError(payload?.message ?? "WebSocket error");
      },
    );
    const unsubscribeGroupList = ClientWebsocketDaemon.on("group", "list", (message) => {
      const payload = message.payload as { groups?: GroupSummary[]; invites?: GroupInvite[] } | undefined;
      setGroups(Array.isArray(payload?.groups) ? payload.groups : []);
      setGroupInvites(Array.isArray(payload?.invites) ? payload.invites : []);
    });
    const unsubscribeGroupCreated = ClientWebsocketDaemon.on("group", "created", (message) => {
      const group = message.payload as GroupSummary | undefined;
      if (!group?.group_id || !group.name) return;
      setGroups((current) => upsertGroup(current, group));
      setInviteGroupId(group.group_id);
      setSelectedChatId(`$${group.group_id}`);
      setNewGroupName("");
      setConnectionError(`Created group ${group.name}`);
    });
    const unsubscribeGroupInvited = ClientWebsocketDaemon.on("group", "invited", (message) => {
      const payload = message.payload as { user_id?: string } | undefined;
      setConnectionError(payload?.user_id ? `Invite sent to ${payload.user_id}` : "Invite sent");
      setInviteUserId("");
    });
    const unsubscribeInviteReceived = ClientWebsocketDaemon.on("group", "invite_received", (message) => {
      const invite = message.payload as GroupInvite | undefined;
      if (invite?.group_id && invite.name) {
        setGroupInvites((current) => [...current.filter((item) => item.group_id !== invite.group_id), invite]);
      }
    });
    const unsubscribeGroupAccepted = ClientWebsocketDaemon.on("group", "accepted", (message) => {
      const group = message.payload as GroupSummary | undefined;
      if (!group?.group_id || !group.name) return;
      setGroups((current) => upsertGroup(current, { ...group, role: "member" }));
      setGroupInvites((current) => current.filter((invite) => invite.group_id !== group.group_id));
      setSelectedChatId(`$${group.group_id}`);
      setConnectionError(`Joined ${group.name}`);
    });
    const unsubscribeGroupError = ClientWebsocketDaemon.on("group", "error", (message) => {
      const payload = message.payload as { message?: string } | undefined;
      setConnectionError(payload?.message ?? "Group action failed");
    });
    const roomSubscriptions = [
      ClientWebsocketDaemon.on("room", "list", ({ payload }) => {
        const { rooms, invites } = payload as { rooms: RoomSummary[]; invites: RoomInvite[] };
        setStaffRooms(rooms.filter(({ role }) => role === "owner" || role === "agent").map(({ room_id }) => `@${room_id}`));
        const target = pendingRoom.current;
        if (!target) return;
        pendingRoom.current = null;
        const matches = (room: RoomSummary) => room.handle === target.toLowerCase();
        const match = rooms.find(({ room_id }) => room_id === target);
        const named = rooms.filter(matches);
        const room = named[0] ?? match;
        if (room) {
          openChat(`@${room.room_id}`, "room", room.name);
          return;
        }
        const invitations = invites.filter((invite) => invite.room_id === target || matches(invite));
        if (named.length === 0 && invitations.length === 1) {
          setRoomInvite(invitations[0]);
        } else {
          pendingRoom.current = target;
          ClientWebsocketDaemon.send({ channel: "room", action: "resolve", payload: { target } });
        }
      }),
      ClientWebsocketDaemon.on("room", "resolved", ({ payload }) => {
        const { target, rooms } = payload as { target: string; rooms: RoomSummary[] };
        if (pendingRoom.current !== target) return;
        pendingRoom.current = null;
        if (rooms.length === 1) openChat(`@${rooms[0].room_id}`, "room", rooms[0].name);
        else if (rooms.length > 1) setRoomChoices(rooms);
        else setNewChatError("No room found with that name or ID.");
      }),
      ClientWebsocketDaemon.on("room", "accepted", ({ payload }) => {
        const room = payload as RoomSummary;
        if (room.role === "agent") setStaffRooms((current) => [...current, `@${room.room_id}`]);
        openChat(`@${room.room_id}`, "room", room.name);
      }),
      ClientWebsocketDaemon.on("room", "error", ({ payload }) => {
        pendingRoom.current = null;
        const { message } = payload as { message: string };
        setNewChatError(message);
        setConnectionError(message);
      }),
      ClientWebsocketDaemon.on("room", "delivery", ({ payload }) => {
        const delivery = payload as { user_id: string; room_id: string; messages: RoomMessage[] };
        if (delivery.user_id === currentUser.current) addRoomMessages(delivery.room_id, delivery.messages);
      }),
      ClientWebsocketDaemon.on("room", "messages", ({ payload }) => {
        const user = currentUser.current;
        if (!user) return;
        const { room_id, messages, has_more, acknowledged_through } = payload as {
          room_id: string; messages: RoomMessage[]; has_more: boolean; acknowledged_through: string | null;
        };
        const history = storeRoomMessages(user, room_id, messages);
        addRoomMessages(room_id, history);
        if (acknowledged_through && history.some((message) => message._id === acknowledged_through)) {
          setRoomDelivery((current) => {
            if ((current[room_id] ?? "") >= acknowledged_through) return current;
            return { ...current, [room_id]: acknowledged_through };
          });
        }
        const through = messages.at(-1)?._id;
        if (through) {
          if (has_more) moreRoomPages.current.add(room_id);
          ClientWebsocketDaemon.send({ channel: "room", action: "acknowledge", payload: { room_id, through } });
        }
      }),
      ClientWebsocketDaemon.on("room", "acknowledged", ({ payload }) => {
        const { room_id, acknowledged_through } = payload as { room_id: string; acknowledged_through: string };
        setRoomDelivery((current) => ({ ...current, [room_id]: acknowledged_through }));
        if (moreRoomPages.current.delete(room_id)) {
          ClientWebsocketDaemon.send({ channel: "room", action: "read", payload: { room_id } });
        }
      }),
      ClientWebsocketDaemon.on("room", "delivery_progress", ({ payload }) => {
        const { room_id, acknowledged_through } = payload as { room_id: string; acknowledged_through: string };
        setRoomDelivery((current) => ({ ...current, [room_id]: acknowledged_through }));
      }),
    ];

    return () => {
      unsubscribeInbox();
      unsubscribeMessageEvents();
      unsubscribeConnection();
      unsubscribeError();
      unsubscribeGroupList();
      unsubscribeGroupCreated();
      unsubscribeGroupInvited();
      unsubscribeInviteReceived();
      unsubscribeGroupAccepted();
      unsubscribeGroupError();
      roomSubscriptions.forEach((dispose) => dispose());
      ClientWebsocketDaemon.stop();
    };
  }, [openChat]);

  useEffect(() => {
    if (activeUserId && connectionState === "ready") {
      ClientWebsocketDaemon.send({ channel: "group", action: "list", payload: {} });
      ClientWebsocketDaemon.send({ channel: "room", action: "list" });
    }
  }, [activeUserId, connectionState]);

  const visibleChats = useMemo(() => {
    const byId = new Map(openedChats.map((chat) => [chat.id, chat]));
    for (const chat of chats) byId.set(chat.id, { ...chat, title: byId.get(chat.id)?.title ?? chat.title });
    return [...byId.values()].sort(
      (a, b) => (b.last_message?.created_at ?? 0) - (a.last_message?.created_at ?? 0),
    );
  }, [chats, openedChats]);
  const selectedChat = visibleChats.find((chat) => chat.id === selectedChatId) ?? null;
  const selectedGroup = groups.find((group) => `$${group.group_id}` === selectedChatId) ?? null;
  const selectedStaffRoom = selectedChatId !== null && staffRooms.includes(selectedChatId);
  const dialogueMessages = useMemo(
    () =>
      selectedChatId ? MessageDirectoryService.getMessages(selectedChatId) : [],
    [chats, selectedChatId],
  );

  useEffect(() => {
    if (!activeUserId || connectionState !== "ready" || !selectedChatId?.startsWith("@")) return;
    const room_id = selectedChatId.slice(1);
    addRoomMessages(room_id, roomHistory(activeUserId, room_id));
    ClientWebsocketDaemon.send({ channel: "room", action: "read", payload: { room_id } });
  }, [activeUserId, connectionState, selectedChatId]);

  useEffect(() => {
    if (connectionState !== "ready" || !selectedChatId?.startsWith("@") || selectedStaffRoom) return;
    const room_id = selectedChatId.slice(1);
    const through = roomDelivery[room_id];
    if (!through || (roomRead.current.get(room_id) ?? "") >= through) return;
    ClientWebsocketDaemon.send({ channel: "room", action: "mark_read", payload: { room_id, through } });
    roomRead.current.set(room_id, through);
  }, [connectionState, roomDelivery, selectedChatId, selectedStaffRoom]);

  useEffect(() => {
    if (!activeUserId || connectionState !== "ready" || !selectedChatId) return;

    for (const message of MessageDirectoryService.getMessages(selectedChatId)) {
      if (
        message.direction !== "incoming" ||
        message.recipient_type !== "primary" ||
        message.state !== "received" ||
        !message.message_uuid
      ) {
        continue;
      }

      try {
        ClientWebsocketDaemon.send({
          channel: "message_event",
          action: "read_items",
          payload: {
            sender_id: message.sender_id,
            message_ids: [message.message_uuid],
          },
        });
        MessageDirectoryService.updateMessageState(
          message.message_uuid,
          "read",
        );
      } catch {
        // Leave it as received; it will be marked read when the socket is ready.
      }
    }
  }, [activeUserId, connectionState, selectedChatId, chats]);

  function connect(profile: PlaygroundUser) {
    const normalizedUserId = profile.user_id;
    try {
      setConnectionError("");
      setProfileName([profile.name, profile.lastname].filter(Boolean).join(" "));
      currentUser.current = normalizedUserId;
      MessageDirectoryService.setCurrentUser(normalizedUserId);
      setChats(MessageDirectoryService.getChats());
      setActiveUserId(normalizedUserId);
      ClientWebsocketDaemon.start(normalizedUserId);
    } catch (error) {
      setConnectionError(
        error instanceof Error ? error.message : "Unable to connect",
      );
    }
  }

  function disconnect() {
    ClientWebsocketDaemon.stop();
    currentUser.current = null;
    pendingRoom.current = null;
    moreRoomPages.current.clear();
    roomRead.current.clear();
    setRoomDelivery({});
    setRoomInvite(null);
    setRoomChoices([]);
    setActiveUserId(null);
    setSelectedChatId(null);
    setConnectionState("disconnected");
    setOpenedChats([]);
    setStaffRooms([]);
  }

  function selectChat(chat: ChatSummary) {
    setSelectedChatId(chat.id);
    setReplyTo("");
  }

  function addChat(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = newChatUserId.trim();
    const prefix = /^[#@$]/.test(value) ? value[0] : "#";
    const target = (prefix === value[0] ? value.slice(1) : value).trim();
    if (!target || !activeUserId) return;
    if (prefix === "@") {
      if (connectionState !== "ready") return setNewChatError("Wait for the connection before opening a room.");
      pendingRoom.current = target;
      ClientWebsocketDaemon.send({ channel: "room", action: "list" });
      return;
    }
    if (prefix === "$") {
      const byId = groups.find(({ group_id }) => group_id === target);
      const named = groups.filter(({ name }) => name.toLowerCase() === target.toLowerCase());
      const group = byId ?? (named.length === 1 ? named[0] : undefined);
      if (!group) return setNewChatError(named.length > 1 ? "More than one group has that name. Enter the group ID." : "No joined group found.");
      return openChat(`$${group.group_id}`, "group", group.name);
    }
    if (target === activeUserId) return setNewChatError("Enter a different user ID to start a chat.");
    openChat(`#${target}`, "primary", target);
  }

  function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!activeUserId || connectionState !== "ready" || !selectedChatId || selectedStaffRoom) return;

    const clientId = crypto.randomUUID();
    const mediaUploads = attachmentUrls
      .split(/[\n,]/)
      .map((url) => url.trim())
      .filter(Boolean);
    const payload = {
      recipient_id: selectedChatId,
      caption,
      media_uploads: mediaUploads,
      client_id: clientId,
      ...(replyTo.trim() ? { reply_to: replyTo.trim() } : {}),
    };

    try {
      MessageDirectoryService.addOutgoingMessage(activeUserId, payload);
      ClientWebsocketDaemon.send({ channel: "chat", action: "send", payload });
      setCaption("");
      setAttachmentUrls("");
      setReplyTo("");
      setChats(MessageDirectoryService.getChats());
    } catch (error) {
      MessageDirectoryService.updateMessageState(clientId, "failed");
      setConnectionError(
        error instanceof Error ? error.message : "Message could not be sent",
      );
    }
  }

  function createGroup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = newGroupName.trim();
    if (!name || connectionState !== "ready") return;
    ClientWebsocketDaemon.send({ channel: "group", action: "create", payload: { name } });
  }

  function inviteMember(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const user_id = inviteUserId.trim();
    if (!user_id || !inviteGroupId || connectionState !== "ready") return;
    ClientWebsocketDaemon.send({
      channel: "group",
      action: "invite",
      payload: { group_id: inviteGroupId, user_id },
    });
  }

  function acceptInvite(invite: GroupInvite) {
    if (connectionState !== "ready") return;
    ClientWebsocketDaemon.send({
      channel: "group",
      action: "accept",
      payload: { group_id: invite.group_id },
    });
  }

  if (!activeUserId) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-100 px-4 py-10">
        <section className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-8 shadow-xl shadow-slate-200/70">
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-indigo-600">
            WebSocket Playground
          </p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight text-slate-950">
            Connect to chat
          </h1>
          <p className="mt-2 text-sm leading-6 text-slate-500">
            Create a profile to start chatting. Use a private browser window to test a second account.
          </p>
          <div className="mt-5 space-y-4">
            <PlaygroundProfile onConnect={connect} onSignOut={disconnect} />
            {connectionError && (
              <p className="text-sm text-rose-600">{connectionError}</p>
            )}
          </div>
          <Link href="/rooms" className="mt-4 inline-block text-sm font-medium text-indigo-700">Room studio</Link>
        </section>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-slate-100 p-3 text-slate-900 sm:p-6">
      <div className="mx-auto flex min-h-[calc(100vh-1.5rem)] max-w-7xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-xl shadow-slate-200/70 sm:min-h-[calc(100vh-3rem)] sm:flex-row">
        <aside className="flex w-full flex-col border-b border-slate-200 bg-white sm:w-72 sm:shrink-0 sm:border-b-0 sm:border-r lg:w-80">
          <div className="flex items-start justify-between gap-3 border-b border-slate-100 p-5">
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-indigo-600">
                WebSocket Playground
              </p>
              <h1 className="mt-1 truncate text-lg font-semibold">
                {profileName}
              </h1>
              <p className="mt-1 text-xs text-slate-500">{connectionState} · User ID {activeUserId}</p>
            </div>
            <button
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
              onClick={disconnect}
              type="button"
            >
              Disconnect
            </button>
          </div>
          <div className="flex-1 overflow-y-auto p-3">
            <Link href="/rooms" className="mb-3 block rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-indigo-700">Room studio</Link>
            <section className="mb-5 rounded-xl border border-slate-200 p-3">
              <h2 className="px-1 text-xs font-semibold uppercase tracking-wider text-slate-400">Groups</h2>
              <form className="mt-3 flex gap-2" onSubmit={createGroup}>
                <input
                  aria-label="New group name"
                  className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
                  onChange={(event) => setNewGroupName(event.target.value)}
                  placeholder="Group name"
                  value={newGroupName}
                />
                <button className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-medium text-white disabled:bg-slate-300" disabled={connectionState !== "ready" || !newGroupName.trim()} type="submit">Create</button>
              </form>
              {groups.length > 0 && (
                <div className="mt-3 space-y-1">
                  {groups.map((group) => (
                    <button
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs ${selectedChatId === `$${group.group_id}` ? "bg-indigo-50 text-indigo-700" : "hover:bg-slate-50"}`}
                      key={group.group_id}
                      onClick={() => {
                        setSelectedChatId(`$${group.group_id}`);
                        setReplyTo("");
                        setInviteGroupId(group.group_id);
                      }}
                      type="button"
                    >
                      <span className="truncate">{group.name}</span><span className="ml-2 text-slate-400">{group.role}</span>
                    </button>
                  ))}
                </div>
              )}
              {groups.length > 0 && (groups.some((group) => group.role === "owner" || group.role === "admin")) && (
                <form className="mt-3 space-y-2 border-t border-slate-100 pt-3" onSubmit={inviteMember}>
                  <select
                    aria-label="Group to invite into"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
                    onChange={(event) => setInviteGroupId(event.target.value)}
                    value={inviteGroupId || groups.find((group) => group.role === "owner" || group.role === "admin")?.group_id || ""}
                  >
                    {groups.filter((group) => group.role === "owner" || group.role === "admin").map((group) => <option key={group.group_id} value={group.group_id}>{group.name}</option>)}
                  </select>
                  <div className="flex gap-2">
                    <input
                      aria-label="Member user ID"
                      className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2.5 py-2 text-xs"
                      onChange={(event) => setInviteUserId(event.target.value)}
                      placeholder="Member user ID"
                      value={inviteUserId}
                    />
                    <button className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs font-medium disabled:opacity-50" disabled={connectionState !== "ready" || !inviteUserId.trim()} type="submit">Invite</button>
                  </div>
                </form>
              )}
              {groupInvites.length > 0 && (
                <div className="mt-3 space-y-2 border-t border-slate-100 pt-3">
                  <p className="px-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">Pending invitations</p>
                  {groupInvites.map((invite) => (
                    <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-2" key={invite.group_id}>
                      <span className="truncate text-xs">{invite.name}</span>
                      <button className="shrink-0 rounded-md bg-emerald-600 px-2 py-1 text-[11px] font-medium text-white disabled:bg-slate-300" disabled={connectionState !== "ready"} onClick={() => acceptInvite(invite)} type="button">Accept</button>
                    </div>
                  ))}
                </div>
              )}
            </section>
            <div className="flex items-center justify-between px-2 pb-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Chats
              </h2>
              <button
                className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-700"
                onClick={() => {
                  setNewChatError("");
                  setIsAddChatOpen(true);
                }}
                type="button"
              >
                Add chat
              </button>
            </div>
            {visibleChats.length ? (
              <div className="space-y-1">
                {visibleChats.map((chat) => (
                  <ChatListItem
                    chat={chat}
                    key={chat.id}
                    onSelect={selectChat}
                    selected={chat.id === selectedChatId}
                  />
                ))}
              </div>
            ) : (
              <p className="px-2 py-5 text-sm text-slate-400">
                Messages will create chats here.
              </p>
            )}
          </div>
        </aside>

        <section className="flex min-h-[70vh] min-w-0 flex-1 flex-col sm:min-h-0">
          <header className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
            <div>
              <p className="text-xs uppercase tracking-wider text-slate-400">
                Dialogue
              </p>
              <h2 className="font-semibold">
                {selectedGroup?.name ?? selectedChat?.title ?? selectedChat?.id ?? "New message"}
              </h2>
            </div>
            <span
              className={`rounded-full px-3 py-1 text-xs font-medium ${connectionState === "ready" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}
            >
              {connectionState}
            </span>
          </header>

          <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50/70 p-4 sm:p-6">
            {dialogueMessages.length ? (
              dialogueMessages.map((message) => (
                <MessageBubble
                  key={message.key}
                  message={message}
                  onReply={(item) => setReplyTo(item.message_uuid ?? "")}
                />
              ))
            ) : (
              <div className="flex h-full min-h-40 items-center justify-center text-center text-sm text-slate-400">
                Choose a chat or add one to start a dialogue.
              </div>
            )}
          </div>

          {selectedStaffRoom && <p className="border-t border-slate-100 p-4 text-sm text-slate-600">
            Reply from a support session in <Link href="/rooms" className="font-medium text-indigo-700">Room Studio</Link>.
          </p>}
          {selectedChatId && !selectedStaffRoom && <form
            className="space-y-3 border-t border-slate-200 bg-white p-4 sm:p-5"
            onSubmit={sendMessage}
          >
            {connectionError && (
              <p className="text-sm text-rose-600">{connectionError}</p>
            )}
            {replyTo && (
              <div className="flex items-center justify-between gap-3 rounded-lg border-l-2 border-indigo-500 bg-indigo-50 px-3 py-2 text-xs text-slate-600">
                <span className="truncate">
                  Replying to {MessageDirectoryService.getMessage(replyTo)?.caption || replyTo}
                </span>
                <button
                  aria-label="Cancel reply"
                  className="shrink-0 font-medium text-indigo-700 hover:text-indigo-900"
                  onClick={() => setReplyTo("")}
                  type="button"
                >
                  Cancel
                </button>
              </div>
            )}
            <label className="block text-xs font-medium text-slate-600">
              Message
              <textarea
                className="mt-1.5 min-h-20 w-full resize-y rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                onChange={(event) => setCaption(event.target.value)}
                placeholder="Write a message"
                value={caption}
              />
            </label>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <label className="flex-1 text-xs font-medium text-slate-600">
                Attachment URLs (one per line or comma separated)
                <textarea
                  className="mt-1.5 min-h-14 w-full resize-y rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                  onChange={(event) => setAttachmentUrls(event.target.value)}
                  placeholder="https://example.com/file.jpg"
                  value={attachmentUrls}
                />
              </label>
              <button
                className="rounded-xl bg-indigo-600 px-6 py-3 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300"
                disabled={
                  connectionState !== "ready" ||
                  !selectedChatId ||
                  (!caption.trim() && !attachmentUrls.trim())
                }
                type="submit"
              >
                Send
              </button>
            </div>
          </form>}
        </section>
      </div>
      {isAddChatOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4">
          <section
            aria-labelledby="add-chat-title"
            aria-modal="true"
            className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-2xl"
            role="dialog"
          >
            <h2 className="text-lg font-semibold text-slate-950" id="add-chat-title">
              Add chat
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Enter #user for a direct chat, @room for a room, or $group for a group.
            </p>
            <form className="mt-5 space-y-4" onSubmit={addChat}>
              <label className="block text-sm font-medium text-slate-700" htmlFor="new-chat-user-id">
                Recipient
                <input
                  autoComplete="off"
                  autoFocus
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                  id="new-chat-user-id"
                  onChange={(event) => {
                    pendingRoom.current = null;
                    setNewChatUserId(event.target.value);
                    setNewChatError("");
                    setRoomInvite(null);
                    setRoomChoices([]);
                  }}
                  placeholder="@nike"
                  value={newChatUserId}
                />
              </label>
              {newChatError && <p className="text-sm text-rose-600">{newChatError}</p>}
              {roomChoices.length > 0 && (
                <div className="max-h-60 space-y-2 overflow-y-auto">
                  <p className="text-sm text-slate-600">Choose the room with the ID shown in Room Studio.</p>
                  {roomChoices.map((room) => (
                    <button key={room.room_id} type="button" className="block w-full rounded-lg border border-slate-200 px-3 py-2 text-left text-sm hover:bg-slate-50"
                      onClick={() => openChat(`@${room.room_id}`, "room", room.name)}>
                      <span className="block font-medium">{room.name}</span>
                      <span className="break-all text-xs text-slate-500">{room.room_id}</span>
                    </button>
                  ))}
                </div>
              )}
              {roomInvite && (
                <button type="button" className="text-sm font-medium text-indigo-700"
                  onClick={() => ClientWebsocketDaemon.send({ channel: "room", action: "accept", payload: { invite_id: roomInvite.invite_id } })}>
                  Accept invitation to {roomInvite.name}
                </button>
              )}
              <div className="flex justify-end gap-2">
                <button
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  onClick={() => {
                    pendingRoom.current = null;
                    setRoomInvite(null);
                    setRoomChoices([]);
                    setIsAddChatOpen(false);
                  }}
                  type="button"
                >
                  Cancel
                </button>
                <button
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300"
                  disabled={!newChatUserId.trim().replace(/^[#@$]/, "").trim()}
                  type="submit"
                >
                  OK
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </main>
  );
}
