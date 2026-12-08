"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ClientWebsocketDaemon } from "../websocket";
import { roomHistory, storeRoomMessages, type RoomMessage } from "../room.history";
import { PlaygroundProfile } from "../components/playground-profile";
import type { PlaygroundUser } from "../playground.profile";

type Room = { room_id: string; name: string; handle: string; greeting_template?: string; role: "owner" | "agent" | "member" };
type Invite = { invite_id: string; name: string; display_name: string; role: "member" | "agent" };
type Studio = { rooms: Room[]; invites: Invite[]; can_create: boolean };
type Page = { room_id: string; messages: RoomMessage[]; has_more: boolean; read_through: string | null };
type Session = { session_id: string; user_id: string; agent_id: string | null; status: "pending" | "pinned" | "closed" };

const field = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900";
const button = "rounded-lg bg-indigo-700 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-800 disabled:opacity-50";
const quiet = "rounded-lg border border-slate-300 px-3 py-2 text-sm hover:bg-slate-100";

export default function RoomStudio() {
  const [user, setUser] = useState("");
  const [status, setStatus] = useState("disconnected");
  const [notice, setNotice] = useState("");
  const [studio, setStudio] = useState<Studio>({ rooms: [], invites: [], can_create: false });
  const [selected, setSelected] = useState("");
  const [messages, setMessages] = useState<RoomMessage[]>([]);
  const [readThrough, setReadThrough] = useState<string | null>(null);
  const [deliveredThrough, setDeliveredThrough] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [handle, setHandle] = useState("");
  const [greetingDraft, setGreetingDraft] = useState<string | null>(null);
  const [senderMode, setSenderMode] = useState<"room" | "primary">("room");
  const [invitee, setInvitee] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [inviteRole, setInviteRole] = useState<Invite["role"]>("member");
  const [caption, setCaption] = useState("");
  const [sessions, setSessions] = useState<Session[]>([]);
  const [selectedSession, setSelectedSession] = useState("");
  const [sessionMessages, setSessionMessages] = useState<RoomMessage[]>([]);
  const [agentName, setAgentName] = useState("");
  const [closingMessage, setClosingMessage] = useState("");
  const [receiptStates, setReceiptStates] = useState<Record<string, "delivered" | "read">>({});
  const active = useRef({ user: "", room: "", agent: false, session: "" });
  const more = useRef(new Set<string>());

  const request = useCallback((action: string, payload: Record<string, unknown> = {}) => {
    try {
      ClientWebsocketDaemon.send({ channel: "room", action, payload });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Room request failed");
    }
  }, []);

  const open = useCallback((room: string, agent: boolean) => {
    active.current.room = room;
    active.current.agent = agent;
    active.current.session = "";
    setSelected(room);
    setGreetingDraft(null);
    setSelectedSession("");
    setSessions([]);
    setSessionMessages([]);
    setClosingMessage("");
    setMessages(roomHistory(active.current.user, room));
    setReadThrough(null);
    setDeliveredThrough(null);
    request("read", { room_id: room });
    if (agent) request("sessions", { room_id: room });
  }, [request]);

  const refreshSessions = useCallback(() => {
    const { room: room_id, agent, session: session_id } = active.current;
    if (!agent || !room_id) return;
    request("sessions", { room_id });
    if (session_id) request("session_messages", { room_id, session_id });
  }, [request]);

  useEffect(() => {
    const updateReceipts = (items: unknown, state: "delivered" | "read") => {
      if (!Array.isArray(items)) return;
      setReceiptStates((current) => {
        const next = { ...current };
        for (const item of items) {
          if (typeof item?.message_uuid === "string" && next[item.message_uuid] !== "read") {
            next[item.message_uuid] = state;
          }
        }
        return next;
      });
    };
    const unsubscribe = [
      ClientWebsocketDaemon.on("chat", "delivered_items", ({ payload }) => updateReceipts(payload, "delivered")),
      ClientWebsocketDaemon.on("chat", "read_items", ({ payload }) => updateReceipts(payload, "read")),
      ClientWebsocketDaemon.on("message_events", "retrive", ({ payload }) => {
        const events = payload as { delivered_items?: unknown; read_items?: unknown } | undefined;
        updateReceipts(events?.delivered_items, "delivered");
        updateReceipts(events?.read_items, "read");
      }),
      ClientWebsocketDaemon.on("system", "connection", ({ payload }) => {
        const state = payload as { state: string; user_id?: string };
        setStatus(state.state);
        if (state.state === "connected" && state.user_id) {
          active.current.user = state.user_id;
          setUser(state.user_id);
          request("list");
          if (active.current.room) request("read", { room_id: active.current.room });
          refreshSessions();
        }
      }),
      ClientWebsocketDaemon.on("room", "list", ({ payload }) => setStudio(payload as Studio)),
      ...["created", "accepted"].map((action) => ClientWebsocketDaemon.on("room", action, ({ payload }) => {
        const room = payload as Room;
        setNotice("");
        if (action === "created") {
          setName("");
          setHandle("");
        }
        open(room.room_id, room.role !== "member");
        request("list");
      })),
      ClientWebsocketDaemon.on("room", "invited", () => {
        setNotice("Invitation sent");
        setInvitee("");
        setDisplayName("");
        setInviteRole("member");
      }),
      ClientWebsocketDaemon.on("room", "greeting_saved", ({ payload }) => {
        const saved = payload as { room_id: string; template: string };
        setStudio((current) => ({ ...current, rooms: current.rooms.map((room) =>
          room.room_id === saved.room_id ? { ...room, greeting_template: saved.template } : room) }));
        if (saved.room_id === active.current.room) {
          setGreetingDraft(null);
          setNotice("Greeting saved");
        }
      }),
      ClientWebsocketDaemon.on("room", "error", ({ payload }) => setNotice((payload as { message: string }).message)),
      ClientWebsocketDaemon.on("system", "error", ({ payload }) => setNotice((payload as { message: string }).message)),
      ClientWebsocketDaemon.on("room", "delivery", ({ payload }) => {
        const delivery = payload as { room_id: string; user_id: string };
        if (delivery.room_id === active.current.room && delivery.user_id === active.current.user) {
          setMessages(roomHistory(delivery.user_id, delivery.room_id));
          refreshSessions();
        }
      }),
      ClientWebsocketDaemon.on("room", "sessions", ({ payload }) => {
        const update = payload as { room_id: string; sessions: Session[] };
        if (update.room_id === active.current.room) setSessions(update.sessions);
      }),
      ClientWebsocketDaemon.on("room", "session_messages", ({ payload }) => {
        const update = payload as { room_id: string; session_id: string; messages: RoomMessage[] };
        if (update.room_id === active.current.room && update.session_id === active.current.session) {
          setSessionMessages(update.messages);
        }
      }),
      ClientWebsocketDaemon.on("room", "session_updated", ({ payload }) => {
        const update = payload as { room_id: string; session_id: string };
        if (update.room_id === active.current.room) refreshSessions();
        if (update.session_id === active.current.session) setClosingMessage("");
      }),
      ClientWebsocketDaemon.on("room", "session_sent", ({ payload }) => {
        const update = payload as { room_id: string; session_id: string };
        if (update.room_id === active.current.room && update.session_id === active.current.session) {
          setCaption("");
          refreshSessions();
        }
      }),
      ClientWebsocketDaemon.on("room", "messages", ({ payload }) => {
        const page = payload as Page & { acknowledged_through: string | null };
        const history = storeRoomMessages(active.current.user, page.room_id, page.messages);
        if (page.room_id === active.current.room) {
          setMessages(history);
          setReadThrough((previous) => previous && (!page.read_through || previous > page.read_through) ? previous : page.read_through);
          setDeliveredThrough((previous) => previous && (!page.acknowledged_through || previous > page.acknowledged_through) ? previous : page.acknowledged_through);
        }
        const through = page.messages.at(-1)?._id;
        if (!through) return;
        if (page.has_more) more.current.add(page.room_id);
        request("acknowledge", { room_id: page.room_id, through });
      }),
      ClientWebsocketDaemon.on("room", "acknowledged", ({ payload }) => {
        const { room_id, acknowledged_through } = payload as { room_id: string; acknowledged_through: string };
        if (room_id === active.current.room) {
          setDeliveredThrough((previous) => previous && previous > acknowledged_through ? previous : acknowledged_through);
        }
        if (more.current.delete(room_id)) request("read", { room_id });
      }),
      ClientWebsocketDaemon.on("room", "delivery_progress", ({ payload }) => {
        const progress = payload as { room_id: string; acknowledged_through: string };
        if (progress.room_id === active.current.room) {
          setDeliveredThrough((previous) => previous && previous > progress.acknowledged_through ? previous : progress.acknowledged_through);
        }
      }),
      ClientWebsocketDaemon.on("room", "marked_read", ({ payload }) => {
        const mark = payload as { room_id: string; read_through: string };
        if (mark.room_id === active.current.room) setReadThrough(mark.read_through);
      }),
    ];
    return () => {
      unsubscribe.forEach((dispose) => dispose());
      ClientWebsocketDaemon.stop();
    };
  }, [open, refreshSessions, request]);

  function connect(profile: PlaygroundUser) {
    setNotice("");
    setStudio({ rooms: [], invites: [], can_create: false });
    active.current = { user: "", room: "", agent: false, session: "" };
    more.current.clear();
    setSelected("");
    setSelectedSession("");
    setSessions([]);
    setReceiptStates({});
    setMessages([]);
    ClientWebsocketDaemon.start(profile.user_id);
  }

  const connected = status === "connected" || status === "ready";
  const room = studio.rooms.find(({ room_id }) => room_id === selected);
  const session = sessions.find(({ session_id }) => session_id === selectedSession);
  const agent = !!room && room.role !== "member";
  const visibleMessages = session ? sessionMessages : agent ? [] : messages;
  const canSend = agent && !!session && session.status !== "closed" && (!session.agent_id || session.agent_id === user);
  const latest = visibleMessages.at(-1);

  function selectSession(session_id: string) {
    active.current.session = session_id;
    setSelectedSession(session_id);
    setSessionMessages([]);
    setCaption("");
    setClosingMessage("");
    if (session_id) request("session_messages", { room_id: active.current.room, session_id });
  }

  return (
    <main className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5">
          <h1 className="text-xl font-semibold">Room studio</h1>
          <Link href="/" className="text-sm font-medium text-indigo-700">Chats</Link>
        </div>
      </header>
      <div className="mx-auto max-w-6xl px-5 py-6">
        {!connected && status !== "connecting" && <div className="mb-5 max-w-lg rounded-xl border border-slate-200 bg-white p-5">
          <PlaygroundProfile onConnect={connect} onSignOut={() => ClientWebsocketDaemon.stop()} />
        </div>}
        {connected && <button type="button" className={`mb-5 ${quiet}`} onClick={() => ClientWebsocketDaemon.stop()}>Disconnect</button>}
        {notice && <p role="status" className="mb-5 rounded-lg bg-indigo-50 px-3 py-2 text-sm text-indigo-900">{notice}</p>}
        {connected && (
          <div className="grid gap-5 md:grid-cols-[18rem_1fr]">
            <aside className="space-y-5 rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-semibold">Your rooms</h2>
                <button className={quiet} onClick={() => request("list")}>Refresh</button>
              </div>
              {studio.can_create ? (
                <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); request("create", { name, handle }); }}>
                  <input className={field} aria-label="Room name" placeholder="Room name" value={name} maxLength={100} onChange={(event) => setName(event.target.value)} required />
                  <input className={field} aria-label="Room handle" placeholder="Handle, e.g. nike" value={handle} maxLength={100}
                    pattern="[A-Za-z0-9]+(-[A-Za-z0-9]+)*" onChange={(event) => setHandle(event.target.value)} />
                  <button className={button}>Create room</button>
                </form>
              ) : <p className="text-sm text-slate-600">A primary account is required to create a room.</p>}
              <div className="space-y-1">
                {studio.rooms.map((item) => (
                  <button key={item.room_id} onClick={() => open(item.room_id, item.role !== "member")} aria-current={selected === item.room_id}
                    className={`block w-full rounded-lg px-3 py-2 text-left text-sm ${selected === item.room_id ? "bg-indigo-100 text-indigo-900" : "hover:bg-slate-100"}`}>
                    {item.name}
                  </button>
                ))}
              </div>
              {agent && <section className="space-y-2 border-t border-slate-200 pt-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-semibold">Support sessions</h2>
                  <button type="button" className={quiet} onClick={refreshSessions}>Refresh</button>
                </div>
                <button type="button" className={quiet} aria-current={!selectedSession} onClick={() => selectSession("")}>Room details</button>
                {sessions.length === 0 && <p className="text-sm text-slate-600">No support sessions yet.</p>}
                {sessions.map((item) => <button type="button" key={item.session_id}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm ${selectedSession === item.session_id ? "bg-indigo-100" : "hover:bg-slate-100"}`}
                  aria-current={selectedSession === item.session_id} onClick={() => selectSession(item.session_id)}>
                  <span className="truncate">{item.user_id}</span><span className="capitalize text-slate-600">{item.status}</span>
                </button>)}
              </section>}
              {studio.invites.length > 0 && <section className="space-y-2 border-t border-slate-200 pt-4">
                <h2 className="font-semibold">Invitations</h2>
                {studio.invites.map((item) => <div key={item.invite_id} className="flex items-center justify-between gap-2 text-sm">
                  <span>{item.name}{item.display_name && <span className="block text-slate-500">Join as {item.display_name}{item.role === "agent" ? " (agent)" : ""}</span>}</span>
                  <button className={quiet} onClick={() => request("accept", { invite_id: item.invite_id })}>Accept</button>
                </div>)}
              </section>}
            </aside>
            <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
              {room ? <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-semibold">{session ? session.user_id : room.name}</h2>
                    <p className="break-all text-xs text-slate-500">@{room.handle}</p>
                  </div>
                  <button className={quiet} disabled={!latest || !deliveredThrough || latest._id > deliveredThrough || latest._id === readThrough} onClick={() => {
                    if (latest) request("mark_read", { room_id: room.room_id, through: latest._id });
                  }}>Mark read</button>
                </div>
                {session && room.role === "owner" && (
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <label htmlFor="room-sender">Respond as</label>
                    <select id="room-sender" className={quiet} value={senderMode}
                      onChange={(event) => setSenderMode(event.target.value === "primary" ? "primary" : "room")}>
                      <option value="room">{room.name}</option><option value="primary">My primary name</option>
                    </select>
                    {senderMode === "primary" && !/^\d+$/.test(user) && <input className={field} aria-label="Playground display name"
                      placeholder="Playground display name" maxLength={100} value={agentName} onChange={(event) => setAgentName(event.target.value)} />}
                  </div>
                )}
                {session?.status === "pending" && (
                  <form className="flex gap-2" onSubmit={(event) => {
                    event.preventDefault();
                    request("pin", { room_id: room.room_id, session_id: session.session_id, display_name: agentName, mode: senderMode });
                  }}>
                    <button className={button}>Pin session</button>
                  </form>
                )}
                {session?.status === "pinned" && session.agent_id === user && (
                  <form className="flex gap-2" onSubmit={(event) => {
                    event.preventDefault();
                    request("close", { room_id: room.room_id, session_id: session.session_id, caption: closingMessage, mode: senderMode, display_name: agentName });
                  }}>
                    <input className={field} aria-label="Closing message" placeholder="Closing message" maxLength={2000}
                      value={closingMessage} onChange={(event) => setClosingMessage(event.target.value)} required />
                    <button className={quiet}>Close session</button>
                  </form>
                )}
                {!session && room.role === "owner" && (
                  <form className="grid gap-2 border-t border-slate-200 pt-4 sm:grid-cols-[1fr_1fr_auto_auto]" onSubmit={(event) => {
                    event.preventDefault();
                    request("invite", { room_id: room.room_id, user_id: invitee, display_name: displayName, role: inviteRole });
                  }}>
                    <input className={field} aria-label="Invitee user ID" placeholder="Invitee user ID" value={invitee} onChange={(event) => setInvitee(event.target.value)} required />
                    <input className={field} aria-label="Invitee display name" placeholder="Display name" value={displayName} maxLength={100} onChange={(event) => setDisplayName(event.target.value)} required />
                    <select className={field} aria-label="Invitation role" value={inviteRole}
                      onChange={(event) => setInviteRole(event.target.value === "agent" ? "agent" : "member")}>
                      <option value="member">Member</option><option value="agent">Agent</option>
                    </select>
                    <button className={quiet}>Invite</button>
                  </form>
                )}
                {!session && room.role === "owner" && (
                  <form className="space-y-2 border-t border-slate-200 pt-4" onSubmit={(event) => {
                    event.preventDefault();
                    request("set_greeting", { room_id: room.room_id, template: greetingDraft ?? room.greeting_template });
                  }}>
                    <label className="block text-sm font-medium" htmlFor="greeting-template">Default greeting</label>
                    <textarea id="greeting-template" className={field} value={greetingDraft ?? room.greeting_template ?? ""}
                      maxLength={2000} onChange={(event) => setGreetingDraft(event.target.value)} required />
                    <p className="text-xs text-slate-600">Use <code>{"{{names}}"}</code> where the sender’s display name should appear.</p>
                    <button className={quiet}>Save greeting</button>
                  </form>
                )}
                {(session || !agent) && <div role="log" aria-label="Messages" className="min-h-52 space-y-3 overflow-y-auto rounded-lg bg-slate-50 p-4">
                  {visibleMessages.length === 0 && <p className="text-sm text-slate-500">No messages yet.</p>}
                  {visibleMessages.map((message) => {
                    const outgoing = message.sender_id === user;
                    return (
                      <article key={message._id} className={`w-fit max-w-[85%] rounded-2xl px-4 py-3 shadow-sm sm:max-w-[72%] ${outgoing
                        ? "ml-auto rounded-br-sm bg-indigo-600 text-white"
                        : "mr-auto rounded-bl-sm border border-slate-200 bg-white text-slate-900"}`}>
                        {!outgoing && <p className="mb-1 text-xs font-semibold text-slate-600">
                          {message.sender_display_name ?? (agent ? message.sender_id : room.name)}
                        </p>}
                        <p className="whitespace-pre-wrap break-words text-sm leading-6">{message.caption}</p>
                        {outgoing && <p className="mt-2 text-right text-[11px] capitalize text-indigo-100">
                          {receiptStates[message.message_uuid] ?? "sent"}
                        </p>}
                      </article>
                    );
                  })}
                </div>}
                {session && canSend && <form className="flex gap-2" onSubmit={(event) => {
                  event.preventDefault();
                  if (!caption.trim()) return;
                  try {
                    ClientWebsocketDaemon.send({ channel: "room", action: "session_send", payload: {
                      room_id: room.room_id, session_id: session.session_id, caption: caption.trim(), mode: senderMode, display_name: agentName,
                    } });
                  } catch (error) {
                    setNotice(error instanceof Error ? error.message : "Message could not be sent");
                  }
                }}>
                  <input className={field} aria-label="Session message" placeholder="Write a message" value={caption} maxLength={2000} onChange={(event) => setCaption(event.target.value)} required />
                  <button className={button}>Send</button>
                </form>}
              </> : <p className="text-sm text-slate-600">Choose a room to open its conversation.</p>}
            </section>
          </div>
        )}
      </div>
    </main>
  );
}
