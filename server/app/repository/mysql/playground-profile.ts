import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import Database from "@/db";

export type ProfileInput = {
  name: string;
  lastname: string;
  dob: string | null;
  bio: string | null;
  profile_picture: string | null;
  email: string | null;
  phone: { dial_code_id: number; body: string } | null;
};

type PlaygroundUser = { user_id: string; name: string; lastname: string | null };

const sessionDays = 30;
export const PLAYGROUND_SESSION_MAX_AGE = sessionDays * 24 * 60 * 60 * 1000;

function hash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

async function lastInsertId(connection: PoolConnection): Promise<string> {
  const [rows] = await connection.query<(RowDataPacket & { id: string })[]>("SELECT CAST(LAST_INSERT_ID() AS CHAR) AS id");
  return rows[0].id;
}

export const PlaygroundProfiles = {
  async dialCodes() {
    const connection = await Database.getSQLConnection();
    try {
      const [rows] = await connection.query("SELECT id, country, dial_code FROM dial_codes ORDER BY country");
      return rows;
    } finally {
      connection.release();
    }
  },

  async create(profile: ProfileInput): Promise<{ user: PlaygroundUser; token: string }> {
    const connection = await Database.getSQLConnection();
    const jti = randomUUID();
    const token = `${jti}.${randomBytes(32).toString("base64url")}`;
    try {
      await connection.beginTransaction();
      await connection.execute(
        "INSERT INTO user_authentication (email, password_hash) VALUES (?, NULL)",
        [profile.email],
      );
      const user_id = await lastInsertId(connection);
      let phoneId: string | null = null;
      if (profile.phone) {
        await connection.execute("INSERT INTO phone_numbers (dial_code_id, body, initiated_by) VALUES (?, ?, ?)",
          [profile.phone.dial_code_id, profile.phone.body, user_id]);
        phoneId = await lastInsertId(connection);
      }
      await connection.execute(
        "INSERT INTO user_profiles (user_id, name, lastname, dob, bio, profile_picture, phone_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [user_id, profile.name, profile.lastname, profile.dob, profile.bio, profile.profile_picture, phoneId],
      );
      if (profile.email) {
        await connection.execute("INSERT INTO user_emails (user_id, email) VALUES (?, ?)", [user_id, profile.email]);
      }
      await connection.execute(
        `INSERT INTO user_session (user_id, jti, token_hash, fp_hash, expires_at, session_type)
         VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP + INTERVAL ${sessionDays} DAY, 'primary')`,
        [user_id, jti, hash(token), hash(jti)],
      );
      await connection.commit();
      return { token, user: { user_id, name: profile.name, lastname: profile.lastname } };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  },

  async findSession(token: string): Promise<PlaygroundUser | null> {
    if (!/^[a-f0-9-]{36}\.[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const connection = await Database.getSQLConnection();
    try {
      const [rows] = await connection.execute<(RowDataPacket & PlaygroundUser)[]>(
        `SELECT CAST(s.user_id AS CHAR) AS user_id, p.name, p.lastname
         FROM user_session s
         JOIN user_authentication a ON a.id = s.user_id AND a.status = 'active'
         JOIN user_profiles p ON p.user_id = s.user_id
         WHERE s.jti = ? AND s.token_hash = ? AND s.revoked_at IS NULL
           AND s.expires_at > CURRENT_TIMESTAMP AND s.session_type = 'primary'
         ORDER BY p.id DESC LIMIT 1`,
        [token.split(".")[0], hash(token)],
      );
      return rows[0] ?? null;
    } finally {
      connection.release();
    }
  },

  async revokeSession(token: string) {
    const connection = await Database.getSQLConnection();
    try {
      await connection.execute(
        "UPDATE user_session SET revoked_at = CURRENT_TIMESTAMP WHERE jti = ? AND token_hash = ? AND revoked_at IS NULL",
        [token.split(".")[0], hash(token)],
      );
    } finally {
      connection.release();
    }
  },
};
