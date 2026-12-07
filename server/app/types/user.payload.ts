import type { JWTPayload } from "jose";

export interface UserPayload extends JWTPayload {
  user_id: string;
  account_type?: "primary" | "ephemeral";
  [key: string]: unknown;
}
