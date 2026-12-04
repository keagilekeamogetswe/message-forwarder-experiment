# Chat services on Kubernetes

The chat server is deployed as two independently scalable workloads:

- `chat-websocket` serves HTTP authentication and WebSocket upgrades on port
  4000. It calls the internal gRPC Service at `chat-grpc:50052`.
- `chat-grpc` owns MongoDB persistence and message retrieval on port 50052.

Build the root `Dockerfile` and publish/tag the image as `chat:latest` (or
replace the image in both manifests with the same registry image). Create a
`chat-persistence-secrets` Secret containing `MONGO_USER`, `MONGO_PASS`,
`MONGO_HOST`, `MONGO_PORT`, and `MONGO_DB`. Create a `chat-websocket-secrets`
Secret with `JWT_ACCESS_TOKEN_PRIVATE_KEY`, `JWT_ACCESS_TOKEN_PUBLIC_KEY`, and
the Redis settings (`REDIS_URL` or `REDIS_HOST`/`REDIS_PORT`, with optional
`REDIS_PASSWORD` and `REDIS_DB`). Apply both manifests in the same namespace.

For local development, `npm run serve` starts both processes. Use
`npm run serve:websocket` and `npm run serve:grpc` when running them separately.
