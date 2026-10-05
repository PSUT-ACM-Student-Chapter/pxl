import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { hmac, safeEqual } from "./crypto";

const COOKIE = "acm_admin";
const MAX_AGE = 60 * 60 * 12;

function sign(expires: number) {
  return `${expires}.${hmac(`admin:${expires}`)}`;
}

export async function isAdmin() {
  const value = (await cookies()).get(COOKIE)?.value;
  if (!value) return false;
  const [exp] = value.split(".");
  const expires = Number(exp);
  if (!Number.isFinite(expires) || expires < Date.now()) return false;
  return safeEqual(value, sign(expires));
}

// Call at the top of every admin page AND every admin server action:
// actions are reachable by direct POST, so the layout check alone is not enough.
export async function requireAdmin() {
  if (!(await isAdmin())) redirect("/admin/login");
}

export async function checkPassword(password: string) {
  const expected = process.env.ADMIN_PASSWORD;
  if (!expected) throw new Error("ADMIN_PASSWORD is not set");
  return safeEqual(hmac(password), hmac(expected));
}

export async function startSession() {
  const expires = Date.now() + MAX_AGE * 1000;
  (await cookies()).set(COOKIE, sign(expires), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: MAX_AGE,
    path: "/",
  });
}

export async function endSession() {
  (await cookies()).delete(COOKIE);
}
