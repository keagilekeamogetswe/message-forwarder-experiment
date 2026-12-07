# MongoDB repositories

MongoDB repositories persist message data and related state. [message.ts](message.ts) handles primary, room, and group message collections; [message.items.event.ts](message.items.event.ts) stores sender event feedback. Group-specific repositories are under [groups/](groups/README.md).

[room.user.ts](rooms/room.user.ts) stores user-ID invitations, inviter-assigned display names, and accepted room memberships in `room_invites`. A cancelled invite can be replaced, and only the invited user can accept it. The application caller authorizes invite creation, cancellation, and lookup.

[session.ts](rooms/session.ts) keeps one pending or pinned support session per user and room in `room_chat_sessions`. Pinning uses the agent’s accepted room invite to create one personalized greeting, visible only to the user who opened the session on their next room read. Incoming messages continue that session until its assigned agent closes it. The caller handles closing-message delivery and passes the message ID and recipient to the repository. The recipient must match the user who opened the session.

Collections are obtained through the shared connection in `server/app/db.ts`.
