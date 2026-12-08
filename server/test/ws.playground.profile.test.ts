import { randomUUID } from "node:crypto";
import type { RowDataPacket } from "mysql2/promise";
import { afterAll, beforeAll, expect, it } from "vitest";
import Database from "@/db";
import jwt from "../../utility/jwt";
import { startWebSocketTestServer, stopWebSocketTestServer } from "./ws.test.helpers";

const port = 3014;
const email = `profile-${randomUUID()}@example.test`;
let server: Awaited<ReturnType<typeof startWebSocketTestServer>>;

beforeAll(async () => {
  server = await startWebSocketTestServer(port, { NODE_ENV: "development", WS_TEST_AUTH_ENABLED: "true" });
}, 45_000);

afterAll(async () => {
  await stopWebSocketTestServer(server);
  const connection = await Database.getSQLConnection();
  try {
    await connection.execute("DELETE FROM user_authentication WHERE email = ?", [email]);
  } finally {
    connection.release();
    await Database.closeConnections();
  }
});

it("saves a passwordless profile and issues WebSocket access for its browser session", async () => {
  const token = await jwt.sign({ user_id: "playground-bootstrap" }, "5m", process.env.JWT_ACCESS_TOKEN_PRIVATE_KEY!);
  const base = `http://127.0.0.1:${port}`;
  const request = (path: string, init?: RequestInit) => fetch(base + path, {
    ...init, headers: { Authorization: `Bearer ${token}`, ...init?.headers },
  });
  expect((await request("/wsaccess")).status).toBe(401);
  expect((await request("/wsaccess?test_user_id=forged")).status).toBe(401);
  const incomplete = await request("/playground/profile", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Morgan" }),
  });
  expect(incomplete.status).toBe(400);
  expect(await incomplete.json()).toEqual({ message: "Last name is required" });
  const dialCodes = await (await request("/playground/profile/dial-codes")).json();
  const dial_code_id = dialCodes.dial_codes[0].id as number;
  const profile = await request("/playground/profile", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      user_id: "forged",
      name: "Morgan",
      lastname: "Taylor",
      dob: "1994-07-22",
      bio: "Testing profile storage",
      profile_picture: "https://example.test/profile.png",
      email,
      dial_code_id,
      phone_number: "123456789",
    }),
  });
  expect(profile.status).toBe(201);
  const { user } = await profile.json();
  expect(user.user_id).toMatch(/^\d+$/);
  const cookieHeader = profile.headers.get("set-cookie")!;
  expect(cookieHeader).toContain("HttpOnly");
  const headers = { Cookie: cookieHeader.split(";")[0] };
  const restored = await request("/playground/profile", { headers });
  expect(await restored.json()).toEqual({ user });
  const access = await request("/wsaccess", { headers });
  expect(access.status).toBe(200);
  const wsToken = access.headers.get("set-cookie")!.split(";")[0].slice("ws_access=".length);
  const identity = await jwt.verify(wsToken, process.env.JWT_ACCESS_TOKEN_PUBLIC_KEY!);
  expect(identity).toMatchObject({ user_id: user.user_id, account_type: "primary" });

  const connection = await Database.getSQLConnection();
  try {
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT a.password_hash, p.name, p.lastname, p.dob, p.bio, p.profile_picture,
              e.email, n.dial_code_id, n.body
       FROM user_authentication a JOIN user_profiles p ON p.user_id = a.id
       JOIN user_emails e ON e.user_id = a.id JOIN phone_numbers n ON n.id = p.phone_id
       WHERE a.id = ?`,
      [user.user_id],
    );
    expect(rows[0]).toMatchObject({
      password_hash: null, name: "Morgan", lastname: "Taylor", dob: "1994-07-22",
      bio: "Testing profile storage", profile_picture: "https://example.test/profile.png",
      email, dial_code_id, body: "123456789",
    });
  } finally {
    connection.release();
  }
  expect((await request("/playground/profile", { method: "DELETE", headers })).status).toBe(204);
  expect((await request("/wsaccess", { headers })).status).toBe(401);
}, 30_000);
