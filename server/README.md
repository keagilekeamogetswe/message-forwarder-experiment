# Server

The server runs as two independently deployable processes. The WebSocket process
authenticates connections and handles realtime delivery; it calls the chat gRPC
service for persistence, retrieval, message events, and group state. The gRPC
process owns MongoDB access. See [the Kubernetes deployment notes](../deploy/k8s/README.md)
and the [chat persistence clients](app/grpc-clients/README.md).

## Runtime flow

1. [app/index.ts](app/index.ts) configures Express and the WebSocket server, connects Redis, then listens on `HTTP_PORT` (4000 in the local test stack).
2. [app/middleware/authentication.ts](app/middleware/authentication.ts) validates the bearer token for `/wsaccess`. [app/ws.access.token.route.ts](app/ws.access.token.route.ts) issues the short-lived `ws_access` cookie.
3. [app/websocket/upgrade.ts](app/websocket/upgrade.ts) verifies the cookie and uses [app/repository/redis/access.token.ts](app/repository/redis/access.token.ts) to prevent concurrent reuse of its `jti`.
4. [app/websocket/connection.ts](app/websocket/connection.ts) registers the authenticated connection and restores persisted event and message items.
5. [app/websocket/services/channel.ts](app/websocket/services/channel.ts) dispatches chat, message-event, and group operations to their handlers.
6. Handlers call [app/actions/](app/actions/README.md); actions apply the use-case rules and call [app/repository/](app/repository/README.md) for MongoDB or Redis operations.

The delivery notes describe the current implementation and the scope discussed so far. They do not define read receipts; that behavior is intentionally left for later direction.

## Message reactions

Send `message_reaction / set` with `{ message_uuid, reaction: "like", active }`.
The active flag makes retries safe: `true` applies the like and `false` removes
it. `message_reaction / updated` is sent to online direct-message participants
or current group members with the updated count. Reaction types are defined in
`app/model/message.reaction.ts` and stored as separate user/message/type records
in MongoDB. Direct messages also get a small sender/recipient reference so the
reaction can still be authorized after delivery removes the message body. Room
reactions are currently rejected because this server does not yet have a room
membership source for access checks.
