import { clerkClient } from "@clerk/express";
import { DocumentStore } from "./document-store";
import { isOwnerEmail } from "./usage";
import type { SessionUser } from "./request-session";

type ClerkProfile = {
  id: string; firstName: string | null; lastName: string | null; username: string | null;
  primaryEmailAddressId: string | null; createdAt: number;
  emailAddresses: Array<{ id: string; emailAddress: string; verification: { status: string } | null }>;
};
export function profileFromClerk(user: ClerkProfile, firstRegisteredId: string | null): SessionUser {
  const primary = user.emailAddresses.find(email => email.id === user.primaryEmailAddressId);
  const emailVerified = primary?.verification?.status === "verified";
  const email = emailVerified ? primary!.emailAddress : "";
  return {
    uid: user.id, email, emailVerified,
    displayName: [user.firstName, user.lastName].filter(Boolean).join(" ").trim() || user.username || "",
    registeredAt: user.createdAt, identitySource: "clerk",
    owner: process.env.OWNER_EMAIL ? isOwnerEmail(email, emailVerified) : user.id === firstRegisteredId,
  };
}
const profiles = new Map<string, { user: SessionUser; expires: number }>();
const pending = new Map<string, Promise<SessionUser>>();
let firstRegistered: { id: string | null; expires: number } | undefined;

/** Refresh trusted metadata at least every minute. SDK/backend failures stay 503. */
export async function verifiedProfile(uid: string, client = clerkClient): Promise<SessionUser> {
  const cached = profiles.get(uid);
  if (cached && cached.expires > Date.now()) return cached.user;
  const current = pending.get(uid);
  if (current) return current;
  const operation = (async () => {
    const profile = await client.users.getUser(uid);
    if (!process.env.OWNER_EMAIL && (!firstRegistered || firstRegistered.expires <= Date.now())) {
      const list = await client.users.getUserList({ orderBy: "+created_at", limit: 1 });
      firstRegistered = { id: list.data[0]?.id ?? null, expires: Date.now() + 300_000 };
    }
    const user = profileFromClerk(profile as ClerkProfile, firstRegistered?.id ?? null);
    const store = new DocumentStore(uid);
    const path = `users/${uid}`;
    const previous = await store.getDocument(path);
    await store.patchDocument(path, {
      id: uid, email: user.email || "", displayName: user.displayName || "",
      emailVerified: user.emailVerified === true, identitySource: "clerk", registeredAt: profile.createdAt,
      ...(!previous ? { createdAt: Date.now() } : {}), updatedAt: Date.now(),
    });
    if (profiles.size > 2000) profiles.delete(profiles.keys().next().value!);
    profiles.set(uid, { user, expires: Date.now() + 60_000 });
    return user;
  })();
  pending.set(uid, operation);
  try { return await operation; } finally { pending.delete(uid); }
}
