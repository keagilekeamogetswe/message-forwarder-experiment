# HTTP middleware

HTTP middleware runs before the WebSocket access-token route. [authentication.ts](authentication.ts) verifies an RS256 bearer token using `JWT_ACCESS_TOKEN_PUBLIC_KEY` and sets `req.user` for downstream routes.

The playground resolves WebSocket identity from the browser’s primary profile session. Automated WebSocket tests can separately enable an explicit test-ID override with `WS_TEST_IDENTITY_OVERRIDE_ENABLED`.
