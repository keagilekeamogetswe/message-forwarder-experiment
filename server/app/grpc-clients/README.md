# Chat gRPC clients

`chat.persistence.ts` is the WebSocket service's persistence boundary. It uses
the local contract in `../proto/chat.persistence.proto`, sends unary requests,
defaults to a five second deadline, includes gRPC code/details on transport
errors, and exposes `close()` for process shutdown.

Configure `CHAT_GRPC_HOST` and `CHAT_GRPC_PORT` (defaults: `127.0.0.1` and
`50052`). In Kubernetes the WebSocket Deployment uses the `chat-grpc` Service
DNS name. The proto path can be overridden using
`CHAT_PERSISTENCE_PROTO_PATH`.

`message.events.ts` provides the message event convenience methods used by the
WebSocket channels. The gRPC server owns the MongoDB event and message
repositories; WebSocket code should call these clients or the action facades,
not Mongo repositories directly.
