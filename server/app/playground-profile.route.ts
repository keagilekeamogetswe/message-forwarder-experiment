import { Router, type Request } from "express";
import { PlaygroundProfiles, PLAYGROUND_SESSION_MAX_AGE, type ProfileInput } from "@/repository/mysql/playground-profile";

const cookieName = "playground_profile";

export function playgroundEnabled() {
  return process.env.NODE_ENV !== "production" && process.env.WS_TEST_AUTH_ENABLED === "true";
}

export function profileSessionToken(req: Request) {
  return req.headers.cookie?.split(";").map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
}

function optionalText(value: unknown, max: number, field: string): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.trim().length > max) throw new Error(`Enter a valid ${field}`);
  return value.trim() || null;
}

function parseProfile(body: Record<string, unknown> | undefined): ProfileInput {
  if (!body || "password" in body || "password_hash" in body) throw new Error("Enter profile details without a password");
  const name = optionalText(body.name, 100, "name");
  const lastname = optionalText(body.lastname, 100, "last name");
  const dob = optionalText(body.dob, 10, "date of birth");
  const bio = optionalText(body.bio, 500, "bio");
  const profile_picture = optionalText(body.profile_picture, 255, "profile picture URL");
  const email = optionalText(body.email, 255, "email");
  const number = optionalText(body.phone_number, 15, "phone number");
  const dialCode = body.dial_code_id;
  if (!name) throw new Error("Name is required");
  if (!lastname) throw new Error("Last name is required");
  if (dob) {
    const parsed = new Date(dob);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || Number.isNaN(parsed.getTime()) ||
        parsed.toISOString().slice(0, 10) !== dob || parsed > new Date()) throw new Error("Enter a valid date of birth");
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email");
  if (profile_picture) {
    let url: URL;
    try { url = new URL(profile_picture); } catch { throw new Error("Enter a valid profile picture URL"); }
    if (!["http:", "https:"].includes(url.protocol)) throw new Error("Use an HTTP or HTTPS profile picture URL");
  }
  if ((number && (!/^\d{4,15}$/.test(number) || typeof dialCode !== "number" || !Number.isInteger(dialCode) || dialCode < 1)) ||
      (!number && dialCode != null)) throw new Error("Choose a dial code and enter a phone number");
  return { name, lastname, dob, bio, profile_picture, email,
    phone: number && typeof dialCode === "number" ? { dial_code_id: dialCode, body: number } : null };
}

export const PlaygroundProfileRoute = Router()
  .use("/playground/profile", (_req, res, next) => {
    if (!playgroundEnabled()) return res.sendStatus(404);
    res.set("Cache-Control", "no-store");
    next();
  })
  .get("/playground/profile", async (req, res) => {
    const token = profileSessionToken(req);
    const user = token ? await PlaygroundProfiles.findSession(token) : null;
    return res.json({ user });
  })
  .get("/playground/profile/dial-codes", async (_req, res) =>
    res.json({ dial_codes: await PlaygroundProfiles.dialCodes() }))
  .post("/playground/profile", async (req, res) => {
    let profile: ProfileInput;
    try {
      profile = parseProfile(req.body);
    } catch (error) {
      return res.status(400).json({ message: error instanceof Error ? error.message : "Invalid profile" });
    }
    const existing = profileSessionToken(req);
    if (existing && await PlaygroundProfiles.findSession(existing)) {
      return res.status(409).json({ message: "Sign out before creating another profile" });
    }
    try {
      const { token, user } = await PlaygroundProfiles.create(profile);
      res.cookie(cookieName, token, {
        httpOnly: true, secure: process.env.HTTPS_ENABLED === "true",
        sameSite: "strict", path: "/", maxAge: PLAYGROUND_SESSION_MAX_AGE,
      });
      return res.status(201).json({ user });
    } catch (error) {
      if (error && typeof error === "object" && "code" in error) {
        if (error.code === "ER_DUP_ENTRY") return res.status(409).json({ message: "That email is already associated with a profile" });
        if (error.code === "ER_NO_REFERENCED_ROW_2") return res.status(400).json({ message: "Choose a valid dial code" });
      }
      throw error;
    }
  })
  .delete("/playground/profile", async (req, res) => {
    const token = profileSessionToken(req);
    if (token) await PlaygroundProfiles.revokeSession(token);
    res.clearCookie(cookieName, { path: "/", sameSite: "strict", secure: process.env.HTTPS_ENABLED === "true", httpOnly: true });
    return res.sendStatus(204);
  });
