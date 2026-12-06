// Who is calling the mini app API: Telegram signs the launch data it hands the mini app with the
// bot token, so a valid signature proves the Telegram account. That account maps to a Perch user
// only if it already talks to the bot; the API never creates users.

import { validate } from "@tma.js/init-data-node";
import { z } from "zod";

import type { Db } from "@perch/db";

/** Launch data older than this is refused; the app reloads it on open. */
const MAX_AGE_SECONDS = 24 * 60 * 60;
/** Only the user ID is needed, read after the signature check covered the whole string. */
const telegramUser = z.object({ id: z.number().int().positive() });

/** The Perch user behind an `Authorization: tma <initData>` header, or null when it is not valid. */
export async function miniappUser(db: Db, botToken: string, authorization: string | undefined): Promise<bigint | null> {
  const initData = authorization?.startsWith("tma ") ? authorization.slice(4) : null;
  if (!initData) return null;
  try {
    validate(initData, botToken, { expiresIn: MAX_AGE_SECONDS });
  } catch {
    return null;
  }
  const user = telegramUser.safeParse(parseJson(new URLSearchParams(initData).get("user")));
  if (!user.success) return null;
  const telegramId = user.data.id;
  const row = await db
    .selectFrom("user_identities")
    .select("user_id")
    .where("channel", "=", "telegram")
    .where("external_id", "=", String(telegramId))
    .executeTakeFirst();
  return row?.user_id ?? null;
}

function parseJson(text: string | null): unknown {
  try {
    return text === null ? null : JSON.parse(text);
  } catch {
    return null;
  }
}
