import postgres from "postgres";

const MIGRATION_LOCK_KEY = 70841129;

/**
 * Room persistence store.
 * Uses PostgreSQL when DATABASE_URL is set, or an in-memory Map for local dev/tests.
 */
export function createRoomStore(databaseUrl = process.env.DATABASE_URL) {
  if (!databaseUrl) {
    const mem = new Map();
    return {
      kind: "memory",
      async init() {},
      async createRoom(room) {
        const now = new Date();
        mem.set(room.id, {
          ...room,
          state: Buffer.from(room.state),
          members: { ...room.members },
          created_at: now,
          updated_at: now,
        });
      },
      async getRoom(id) {
        const row = mem.get(id);
        if (!row) return null;
        return {
          ...row,
          state: Uint8Array.from(row.state),
          members: { ...row.members },
        };
      },
      async saveRoomState(id, state) {
        const row = mem.get(id);
        if (!row) return;
        row.state = Buffer.from(state);
        row.updated_at = new Date();
      },
      async saveRoomMeta(id, patch) {
        const row = mem.get(id);
        if (!row) return;
        if (patch.title !== undefined) row.title = patch.title;
        if (patch.password_hash !== undefined) row.password_hash = patch.password_hash;
        if (patch.join_mode !== undefined) row.join_mode = patch.join_mode;
        if (patch.default_role !== undefined) row.default_role = patch.default_role;
        if (patch.members !== undefined) row.members = { ...patch.members };
        row.updated_at = new Date();
      },
      async deleteRoom(id) {
        mem.delete(id);
      },
      async close() {
        mem.clear();
      },
    };
  }

  const sql = postgres(databaseUrl, {
    max: Number(process.env.DATABASE_POOL_MAX) || 10,
    idle_timeout: 20,
    connect_timeout: 10,
  });

  return {
    kind: "postgres",
    async init() {
      await sql.begin(async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(${MIGRATION_LOCK_KEY})`;
        await tx`
          CREATE TABLE IF NOT EXISTS ide_rooms (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL DEFAULT 'Shared Workspace',
            owner_token_hash TEXT NOT NULL,
            password_hash TEXT,
            join_mode TEXT NOT NULL DEFAULT 'open',
            default_role TEXT NOT NULL DEFAULT 'editor',
            state BYTEA NOT NULL,
            members JSONB NOT NULL DEFAULT '{}'::jsonb,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
          )
        `;
        await tx`CREATE INDEX IF NOT EXISTS ide_rooms_updated_at_idx ON ide_rooms (updated_at)`;
      });
    },
    async createRoom(room) {
      await sql`
        INSERT INTO ide_rooms (id, title, owner_token_hash, password_hash, join_mode, default_role, state, members)
        VALUES (
          ${room.id},
          ${room.title},
          ${room.owner_token_hash},
          ${room.password_hash},
          ${room.join_mode},
          ${room.default_role},
          ${Buffer.from(room.state)},
          ${sql.json(room.members)}
        )
      `;
    },
    async getRoom(id) {
      const rows = await sql`
        SELECT id, title, owner_token_hash, password_hash, join_mode, default_role, state, members, created_at, updated_at
        FROM ide_rooms
        WHERE id = ${id}
        LIMIT 1
      `;
      if (!rows.length) return null;
      const r = rows[0];
      return {
        id: r.id,
        title: r.title,
        owner_token_hash: r.owner_token_hash,
        password_hash: r.password_hash,
        join_mode: r.join_mode,
        default_role: r.default_role,
        state: r.state instanceof Uint8Array ? r.state : Uint8Array.from(r.state),
        members: r.members && typeof r.members === "object" ? r.members : {},
        created_at: r.created_at,
        updated_at: r.updated_at,
      };
    },
    async saveRoomState(id, state) {
      await sql`
        UPDATE ide_rooms
        SET state = ${Buffer.from(state)}, updated_at = NOW()
        WHERE id = ${id}
      `;
    },
    async saveRoomMeta(id, meta) {
      await sql`
        UPDATE ide_rooms
        SET
          title = ${meta.title},
          password_hash = ${meta.password_hash},
          join_mode = ${meta.join_mode},
          default_role = ${meta.default_role},
          members = ${sql.json(meta.members)},
          updated_at = NOW()
        WHERE id = ${id}
      `;
    },
      async deleteRoom(id) {
        await sql`DELETE FROM ide_rooms WHERE id = ${id}`;
      },
      async close() {
        await sql.end({ timeout: 5 });
      },
  };
}
