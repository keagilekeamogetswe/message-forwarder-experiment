import type { RowDataPacket } from "mysql2";
import Database from "@/db";

export async function getPrimaryDisplayName(user_id: string): Promise<string | null> {
  if (!/^\d+$/.test(user_id)) return null;
  const connection = await Database.getSQLConnection();
  try {
    const [profiles] = await connection.execute<(RowDataPacket & { name: string | null; lastname: string | null })[]>(
      "SELECT name, lastname FROM user_profiles WHERE user_id = ? ORDER BY id DESC LIMIT 1",
      [user_id],
    );
    const profile = profiles[0];
    return profile ? [profile.name?.trim(), profile.lastname?.trim()].filter(Boolean).join(" ") || null : null;
  } finally {
    connection.release();
  }
}
