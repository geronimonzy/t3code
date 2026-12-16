import * as DateTime from "effect/DateTime";
import type {
  OrchestrationV2ProviderThread,
  OrchestrationV2TurnItem,
  OrchestrationV2ProviderTurn,
} from "@t3tools/contracts";

export interface ContextUsage {
  readonly usedTokens: number | null;
  readonly maxTokens: number | null;
  readonly percentUsed: number | null;
  readonly updatedAt: string | null;
  readonly summary: string;
}

const formatTokens = (tokens: number) =>
  tokens >= 1_000_000
    ? `${(tokens / 1_000_000).toFixed(tokens % 1_000_000 === 0 ? 0 : 1)}m`
    : tokens >= 1_000
      ? `${Math.round(tokens / 1_000)}k`
      : `${tokens}`;

/**
 * The calling thread's context fill for `t3_context_usage`: the newest token usage any of its
 * provider turns reported. Turns update it live, so a call mid-turn sees the current turn.
 */
export function latestContextUsage(
  turns: ReadonlyArray<Pick<OrchestrationV2ProviderTurn, "tokenUsage">>,
  active?: Pick<OrchestrationV2ProviderThread, "contextUsage" | "updatedAt">,
  compaction?: Pick<
    Extract<OrchestrationV2TurnItem, { type: "compaction" }>,
    "completedAt" | "updatedAt" | "afterTokenCount"
  >,
): ContextUsage {
  let latest: NonNullable<OrchestrationV2ProviderTurn["tokenUsage"]> | null = null;
  for (const { tokenUsage } of turns) {
    if (tokenUsage === undefined) continue;
    if (latest === null || Date.parse(tokenUsage.updatedAt) >= Date.parse(latest.updatedAt)) {
      latest = tokenUsage;
    }
  }
  const used = latest?.usedTokens ?? active?.contextUsage?.usedTokens ?? null;
  const maxTokens = latest?.maxTokens ?? active?.contextUsage?.maxTokens ?? null;
  const reportedAt =
    latest?.updatedAt ?? (active?.contextUsage ? DateTime.formatIso(active.updatedAt) : null);
  const compactedAt =
    compaction && DateTime.formatIso(compaction.completedAt ?? compaction.updatedAt);
  const compacted =
    compactedAt !== undefined &&
    (reportedAt === null || Date.parse(compactedAt) > Date.parse(reportedAt));
  const usedTokens = compacted ? (compaction?.afterTokenCount ?? null) : used;
  if (usedTokens === null) {
    return {
      usedTokens: null,
      maxTokens: null,
      percentUsed: null,
      updatedAt: null,
      summary: "No context usage reported yet.",
    };
  }
  const percentUsed =
    maxTokens === null || maxTokens === 0
      ? null
      : Math.min(100, Math.round((usedTokens / maxTokens) * 100));
  return {
    usedTokens,
    maxTokens,
    percentUsed,
    updatedAt: compacted ? compactedAt : reportedAt,
    summary:
      percentUsed === null || maxTokens === null
        ? `${formatTokens(usedTokens)} tokens used (limit unknown)`
        : `${formatTokens(usedTokens)} of ${formatTokens(maxTokens)} tokens used (${percentUsed}%)`,
  };
}
