# Message Forwarder Experiment

A small chat application used to explore WebSocket messaging, persisted delivery, event tracking, and group invitations. The repository contains a Next.js playground and a Node.js WebSocket server.

## How the application is orchestrated

```mermaid
flowchart LR
  UI[Next.js playground :3000] -->|HTTP /wsaccess rewrite| API[Express server :4000]
  UI -->|WebSocket ws://localhost:4000/ws| WS[WebSocket upgrade and connection]
  WS --> Auth[JWT cookie validation]
  Auth --> Redis[Redis: one active connection per cookie jti]
  WS --> Actions[Message and group actions]
  Actions --> Mongo[MongoDB: messages, participants, progress, events]
```

The frontend asks the local test server for an access cookie through `/wsaccess`, then opens `ws://localhost:4000/ws`. The HTTP call is proxied by [frontend/next.config.ts](frontend/next.config.ts). The test launcher creates a local RSA key pair and a bootstrap token for the server and test browser; the browser does not receive private-key environment variables.

On startup, [server/app/index.ts](server/app/index.ts) loads Express middleware and the cookie route, connects Redis, creates an HTTP or HTTPS server, and registers the WebSocket upgrade handler. The upgrade handler verifies the short-lived `ws_access` JWT and locks its `jti` in Redis. The lock is renewed while the socket is alive and released when it closes. After upgrade, the connection restores message event partitions and persisted messages.

The WebSocket channel registry dispatches `chat`, `message_event`, `group`, and `room` actions. Message actions interpret recipient prefixes as follows:

| Prefix | Destination | Storage |
| --- | --- | --- |
| `#` | Direct user | `primary_messages` |
| `@` | Room | `room_messages` |
| `$` | Group | `group_messages` |

Each destination has an action layer responsible for authorization and persistence; handlers do not select Mongo collections directly. Direct messages can be forwarded live or restored after reconnect. Rooms and groups are persisted for later retrieval. Group messages report `sending`/`sent` status only: successful socket writes advance internal invite or delivery coverage but do not emit delivered or read receipts.

Group membership, roles, and invite progress are coordinated by group actions and Mongo repositories. Pending invites store a timestamp `offset` and delivery `coverage` in `user_progression`. On acceptance, the server captures the current latest group message ID, sends any uncovered messages through that boundary, advances the active per-group cursor, and removes the invite only after those sends succeed. Invites expire after 64 days.

## Room messaging

Open **Room studio** at `/rooms` in the playground. Room creation requires a signed `account_type: "primary"` claim; the local test launcher includes it in its bootstrap token. The studio lists rooms you own or have joined. Older `@room-id` streams remain accessible by ID.

In the main playground, use **Add chat** and enter `#user`, `$group`, or a room handle such as `@nike`. Room handles are unique and case-insensitive. Owners can set the default greeting in Room Studio and use `{{names}}` to insert the selected sender name. Owners can reply as the room or use their primary profile name. Customers see the display name for each reply.

Support requests look like ordinary chats in the playground. Customer messages create or continue a support session, including messages from invited members. The room owner and users who accept an Agent invitation see the session queue in Room Studio. They send text from an open session. Pinning sends a private greeting with the agent’s display name, and closing sends the agent’s closing message. A later customer message opens a new session.

Send with `chat / send` or `chat / bulk_send` using an `@room-id` recipient. The server persists messages before publishing a delivery notification. Connected studio room members receive `room / delivery` pages in order. The server advances the authenticated user’s delivery cursor after a successful socket write and reports the new value in `room / delivery_progress`. Pending studio messages resume on reconnect. The delivery cursor is shared across sessions and devices. Marking messages as read remains an explicit client action.

| WebSocket action on `room` | Payload | Response action |
| --- | --- | --- |
| `list` | Empty | `list` with joined rooms, pending invites, and creation eligibility |
| `create` | `name` | `created` |
| `invite` | `room_id`, `user_id`, `display_name`, optional `role` of `member` or `agent` | `invited` |
| `accept` | `invite_id` | `accepted` |
| `read` | `room_id` without the `@` prefix, optional `limit` from 1 to 100 (default 50) | `messages` |
| `acknowledge` | `room_id`, `through` set to the last received message’s `_id` | `acknowledged` |
| `mark_read` | `room_id`, `through` set to the last read message’s `_id` | `marked_read` |

Pages contain `messages`, `has_more`, `acknowledged_through`, and `read_through`. Acknowledge only after receiving all messages through the supplied ID. To fetch the next page, wait for the acknowledgement response, then call `read` again. Unacknowledged messages can be fetched again after reconnect. Both cursors advance cumulatively and never move backward. Marking a message as read requires that the user has already acknowledged through that message. Room history is retained after acknowledgement.

## Local development

The combined playground launcher loads the root `.test.env`, starts the backend on port 4000 and the frontend on port 3000, and creates a local 24-hour bootstrap token:

```sh
node frontend/scripts/start.test.server.mjs
```

If the frontend is already running in this checkout, use `node frontend/scripts/start.test.server.mjs --backend-only` to generate the test access token and start the backend and persistence services.

Open `http://localhost:3000` and create a passwordless playground profile. Name and last name are required. The playground starts a primary session directly, and the browser reuses it to connect with the generated user ID. Use a private browser window for a second test account. The test stack requires MySQL, MongoDB, and Redis. The MySQL schema lives in `server/migrations/mysql` and GitHub Actions applies it with Flyway before running the tests.

Run the Vitest suite from the repository root with `npm test`. Integration tests use `.test.env` and need the configured services available.

## Project map

- [frontend/README.md](frontend/README.md) — playground, WebSocket client, and frontend setup.
- [server/README.md](server/README.md) — server module map and further documentation.
- [server/docs/README.md](server/docs/README.md) — server design notes.
- [server/test/README.md](server/test/README.md) — test areas and service requirements.
