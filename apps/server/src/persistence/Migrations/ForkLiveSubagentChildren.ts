import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

// The index itself records this fork migration, leaving upstream's numeric migration ledger intact.
export const missingForkLiveSubagentIndex = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT 1 FROM sqlite_schema WHERE type = 'index' AND name = 'fork_live_subagent_children_idx'
  `;
  return rows.length === 0;
});

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE INDEX IF NOT EXISTS fork_live_subagent_children_idx
    ON orchestration_v2_projection_subagents(child_thread_id)
    WHERE child_thread_id IS NOT NULL AND status IN ('pending', 'running', 'waiting')`;
});
