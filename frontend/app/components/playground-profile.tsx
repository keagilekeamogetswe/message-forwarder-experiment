"use client";

import { useEffect, useState, type FormEvent } from "react";
import { profileRequest, type PlaygroundUser } from "../playground.profile";

type DialCode = { id: number; country: string; dial_code: string };

const field = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900";
const button = "rounded-lg bg-indigo-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-50";

export function PlaygroundProfile({ onConnect, onSignOut }: {
  onConnect: (user: PlaygroundUser) => void;
  onSignOut: () => void;
}) {
  const [user, setUser] = useState<PlaygroundUser | null>(null);
  const [dialCodes, setDialCodes] = useState<DialCode[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let mounted = true;
    void profileRequest<{ user: PlaygroundUser | null }>().then(async ({ user }) => {
      if (!mounted) return;
      setUser(user);
      if (!user) {
        const { dial_codes } = await profileRequest<{ dial_codes: DialCode[] }>("/dial-codes");
        if (mounted) setDialCodes(dial_codes);
      }
    }).catch((failure: Error) => {
      if (mounted) setError(failure.message);
    }).finally(() => {
      if (mounted) setLoading(false);
    });
    return () => { mounted = false; };
  }, []);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSaving(true);
    const values = Object.fromEntries(new FormData(event.currentTarget).entries());
    try {
      const { user } = await profileRequest<{ user: PlaygroundUser }>("", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...values, dial_code_id: values.dial_code_id ? Number(values.dial_code_id) : null }),
      });
      setUser(user);
      onConnect(user);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Profile could not be saved");
    } finally {
      setSaving(false);
    }
  }

  async function signOut() {
    setSaving(true);
    setError("");
    try {
      await profileRequest<void>("", { method: "DELETE" });
      setUser(null);
      onSignOut();
      const { dial_codes } = await profileRequest<{ dial_codes: DialCode[] }>("/dial-codes");
      setDialCodes(dial_codes);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Sign-out failed");
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <p role="status" className="text-sm text-slate-600">Loading profile…</p>;
  return (
    <div className="space-y-4">
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      {user ? (
        <div className="space-y-3">
          <p className="text-sm text-slate-700">{[user.name, user.lastname].filter(Boolean).join(" ")}</p>
          <div className="flex gap-3">
            <button type="button" className={button} disabled={saving} onClick={() => onConnect(user)}>Connect</button>
            <button type="button" className="text-sm font-medium text-indigo-700" disabled={saving} onClick={() => void signOut()}>Sign out</button>
          </div>
        </div>
      ) : (
        <form className="space-y-3" onSubmit={create}>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">Name<input className={field} name="name" required maxLength={100} autoComplete="given-name" /></label>
            <label className="text-sm">Last name<input className={field} name="lastname" required maxLength={100} autoComplete="family-name" /></label>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">Email<input className={field} type="email" name="email" maxLength={255} autoComplete="email" /></label>
            <label className="text-sm">Date of birth<input className={field} type="date" name="dob" autoComplete="bday" /></label>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">Dial code<select className={field} name="dial_code_id" defaultValue="">
              <option value="">Select country</option>
              {dialCodes.map((code) => <option key={code.id} value={code.id}>{code.country} ({code.dial_code})</option>)}
            </select></label>
            <label className="text-sm">Phone number<input className={field} type="tel" name="phone_number" inputMode="numeric" pattern="[0-9]{4,15}" maxLength={15} autoComplete="tel-national" /></label>
          </div>
          <label className="block text-sm">Profile picture URL<input className={field} type="url" name="profile_picture" maxLength={255} /></label>
          <label className="block text-sm">Bio<textarea className={field} name="bio" maxLength={500} rows={2} /></label>
          <button className={button} disabled={saving}>{saving ? "Saving…" : "Create profile"}</button>
        </form>
      )}
    </div>
  );
}
