// Short conversation memory: the last messages per user. Only user text and Perch's final replies
// are kept; tool traffic is not (tool results go stale, the tools are re-run instead).

import type { Db } from "@perch/db";

export type StoredMessage = { role: "user" | "assistant"; content: string };

export interface ConversationStore {
  append(userId: bigint, message: StoredMessage): Promise<void>;
  /** The most recent `limit` messages, oldest first. */
  recent(userId: bigint, limit: number): Promise<StoredMessage[]>;
}

export function postgresConversation(db: Db): ConversationStore {
  return {
    async append(userId, message) {
      await db
        .insertInto("messages")
        .values({ user_id: userId, role: message.role, content: message.content })
        .execute();
    },
    async recent(userId, limit) {
      const rows = await db
        .selectFrom("messages")
        .select(["role", "content"])
        .where("user_id", "=", userId)
        .orderBy("id", "desc")
        .limit(limit)
        .execute();
      return rows.reverse();
    },
  };
}

export function inMemoryConversation(): ConversationStore & { all: Map<bigint, StoredMessage[]> } {
  const all = new Map<bigint, StoredMessage[]>();
  return {
    all,
    append(userId, message) {
      all.set(userId, [...(all.get(userId) ?? []), message]);
      return Promise.resolve();
    },
    recent(userId, limit) {
      return Promise.resolve((all.get(userId) ?? []).slice(-limit));
    },
  };
}
