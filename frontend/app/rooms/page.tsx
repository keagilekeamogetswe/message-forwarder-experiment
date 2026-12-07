"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ClientWebsocketDaemon } from "../websocket";
import { roomHistory, storeRoomMessages, type RoomMessage } from "../room.history";

type Room = { room_id: string; name: string; role: "owner" | "member" };
type Invite = { invite_id: string; name: string; display_name: string };
type Studio = { rooms: Room[]; invites: Invite[]; can_create: boolean };
type Page = { room_id: string; messages: RoomMessage[]; has_more: boolean; read_through: string | null };

const field = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900";
const button = "rounded-lg bg-indigo-700 px-3 py-2 text-sm font-medium text-white hover:bg-indigo-800 disabled:opacity-50";
const quiet = "rounded-lg border border-slate-300 px-3 py-2 text-sm hover:bg-slate-100";

export default function RoomStudio() {
  const [identity, setIdentity] = useState("");
  const [user, setUser] = useState("");
  const [status, setStatus] = useState("disconnected");
  const [notice, setNotice] = useState("");
  const [studio, setStudio] = useState<Studio>({ rooms: [], invites: [], can_create: false });
  const [selected, setSelected] = useState("");
  const [messages, setMessages] = useState<RoomMessage[]>([]);
  const [readThrough, setReadThrough] = useState<string | null>(null);
  const [deliveredThrough, setDeliveredThrough] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [invitee, setInvitee] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [caption, setCaption] = useState("");
  const active = useRef({ user: "", room: "" });
  const more = useRef(new Set<string>());

  const request = useCallback((action: string, payload: Record<string, unknown> = {}) => {
    try {
      ClientWebsocketDaemon.send({ channel: "room", action, payload });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Room request failed");
    }
  }, []);

  const open = useCallback((room: string) => {
    active.current.room = room;
    setSelected(room);
    setMessages(roomHistory(active.current.user, room));
    setReadThrough(null);
    setDeliveredThrough(null);
    request("read", { room_id: room });
  }, [request]);

  useEffect(() => {
    const unsubscribe = [
      ClientWebsocketDaemon.on("system", "connection", ({ payload }) => {
        const state = payload as { state: string; user_id?: string };
        setStatus(state.state);
        if (state.state === "connected" && state.user_id) {
          active.current.user = state.user_id;
          setUser(state.user_id);
          request("list");
          if (active.current.room) request("read", { room_id: active.current.room });
        }
      }),
      ClientWebsocketDaemon.on("room", "list", ({ payload }) => setStudio(payload as Studio)),
      ...["created", "accepted"].map((action) => ClientWebsocketDaemon.on("room", action, ({ payload }) => {
        const room = payload as Room;
        setNotice("");
        open(room.room_id);
        request("list");
      })),
      ClientWebsocketDaemon.on("room", "invited", () => {
        setNotice("Invitation sent");
        setInvitee("");
        setDisplayName("");
      }),
      ClientWebsocketDaemon.on("room", "error", ({ payload }) => setNotice((payload as { message: string }).message)),
      ClientWebsocketDaemon.on("system", "error", ({ payload }) => setNotice((payload as { message: string }).message)),
      ClientWebsocketDaemon.on("room", "delivery", ({ payload }) => {
        const delivery = payload as { room_id: string; user_id: string };
        if (delivery.room_id === active.current.room && delivery.user_id === active.current.user) {
          setMessages(roomHistory(delivery.user_id, delivery.room_id));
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
  }, [open, request]);

  function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice("");
    setStudio({ rooms: [], invites: [], can_create: false });
    active.current = { user: "", room: "" };
    more.current.clear();
    setSelected("");
    setMessages([]);
    ClientWebsocketDaemon.start(identity);
  }

  const connected = status === "connected" || status === "ready";
  const room = studio.rooms.find(({ room_id }) => room_id === selected);
  const latest = messages.at(-1);

  return (
    <main className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5">
          <h1 className="text-xl font-semibold">Room studio</h1>
          <Link href="/" className="text-sm font-medium text-indigo-700">Chats</Link>
        </div>
      </header>
      <div className="mx-auto max-w-6xl px-5 py-6">
        <form className="mb-5 flex max-w-md gap-2" onSubmit={connect}>
          <input className={field} aria-label="User ID" placeholder="User ID" value={identity} onChange={(event) => setIdentity(event.target.value)} required />
          <button className={button} disabled={!identity.trim() || status === "connecting" || (connected && user === identity.trim())}>Connect</button>
        </form>
        {notice && <p role="status" className="mb-5 rounded-lg bg-indigo-50 px-3 py-2 text-sm text-indigo-900">{notice}</p>}
        {connected && (
          <div className="grid gap-5 md:grid-cols-[18rem_1fr]">
            <aside className="space-y-5 rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-semibold">Your rooms</h2>
                <button className={quiet} onClick={() => request("list")}>Refresh</button>
              </div>
              {studio.can_create ? (
                <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); request("create", { name }); setName(""); }}>
                  <input className={field} aria-label="Room name" placeholder="Room name" value={name} maxLength={100} onChange={(event) => setName(event.target.value)} required />
                  <button className={button}>Create room</button>
                </form>
              ) : <p className="text-sm text-slate-600">A primary account is required to create a room.</p>}
              <div className="space-y-1">
                {studio.rooms.map((item) => (
                  <button key={item.room_id} onClick={() => open(item.room_id)} aria-current={selected === item.room_id}
                    className={`block w-full rounded-lg px-3 py-2 text-left text-sm ${selected === item.room_id ? "bg-indigo-100 text-indigo-900" : "hover:bg-slate-100"}`}>
                    {item.name}
                  </button>
                ))}
              </div>
              {studio.invites.length > 0 && <section className="space-y-2 border-t border-slate-200 pt-4">
                <h2 className="font-semibold">Invitations</h2>
                {studio.invites.map((item) => <div key={item.invite_id} className="flex items-center justify-between gap-2 text-sm">
                  <span>{item.name}{item.display_name && <span className="block text-slate-500">Join as {item.display_name}</span>}</span>
                  <button className={quiet} onClick={() => request("accept", { invite_id: item.invite_id })}>Accept</button>
                </div>)}
              </section>}
            </aside>
            <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
              {room ? <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-lg font-semibold">{room.name}</h2>
                  <button className={quiet} disabled={!latest || !deliveredThrough || latest._id > deliveredThrough || latest._id === readThrough} onClick={() => {
                    if (latest) request("mark_read", { room_id: room.room_id, through: latest._id });
                  }}>Mark read</button>
                </div>
                {room.role === "owner" && (
                  <form className="grid gap-2 border-t border-slate-200 pt-4 sm:grid-cols-[1fr_1fr_auto]" onSubmit={(event) => {
                    event.preventDefault();
                    request("invite", { room_id: room.room_id, user_id: invitee, display_name: displayName });
                  }}>
                    <input className={field} aria-label="Invitee user ID" placeholder="Invitee user ID" value={invitee} onChange={(event) => setInvitee(event.target.value)} required />
                    <input className={field} aria-label="Invitee display name" placeholder="Display name" value={displayName} maxLength={100} onChange={(event) => setDisplayName(event.target.value)} required />
                    <button className={quiet}>Invite</button>
                  </form>
                )}
                <div role="log" aria-label="Room messages" className="min-h-52 space-y-3 rounded-lg bg-slate-50 p-4">
                  {messages.length === 0 && <p className="text-sm text-slate-500">No messages in this browser yet.</p>}
                  {messages.map((message) => (
                    <div key={message._id}>
                      <p className="text-xs font-semibold text-slate-500">{message.sender_id === user ? "You" : message.sender_id}</p>
                      <p className="whitespace-pre-wrap break-words text-sm">{message.caption}</p>
                    </div>
                  ))}
                </div>
                <form className="flex gap-2" onSubmit={(event) => {
                  event.preventDefault();
                  if (!caption.trim()) return;
                  try {
                    ClientWebsocketDaemon.send({ channel: "chat", action: "send", payload: {
                      recipient_id: `@${room.room_id}`, caption: caption.trim(), media_uploads: [], client_id: crypto.randomUUID(),
                    } });
                    setCaption("");
                  } catch (error) {
                    setNotice(error instanceof Error ? error.message : "Message could not be sent");
                  }
                }}>
                  <input className={field} aria-label="Room message" placeholder="Write a message" value={caption} onChange={(event) => setCaption(event.target.value)} required />
                  <button className={button}>Send</button>
                </form>
              </> : <p className="text-sm text-slate-600">Choose a room to open its conversation.</p>}
            </section>
          </div>
        )}
      </div>
    </main>
  );
}
