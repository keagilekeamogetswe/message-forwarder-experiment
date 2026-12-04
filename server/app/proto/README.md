# Persistence protocol

`chat.persistence.proto` defines the unary `ChatPersistence.Execute` RPC used
between the realtime WebSocket service and the persistence service. The request
contains an operation name and JSON payload; JSON is used to preserve the
existing chat domain shapes while ObjectIds are encoded with a dedicated marker
and restored at each process boundary.

The operation dispatch and Mongo backed handlers are in `../grpc.ts` and
`../grpc/domain/`. Keep persistence additions behind this RPC instead of adding
Mongo work to WebSocket channel handlers.
