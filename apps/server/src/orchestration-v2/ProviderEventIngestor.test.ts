import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  EventId,
  NodeId,
  PlanId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  RunId,
  ThreadId,
  type OrchestrationV2PlanArtifact,
} from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as EventSink from "./EventSink.ts";
import * as EventStore from "./EventStore.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderEventIngestor from "./ProviderEventIngestor.ts";
import * as ThreadCommandExecutor from "./ThreadCommandExecutor.ts";

const threadId = ThreadId.make("thread:ingest-plan");
const instanceId = ProviderInstanceId.make("acp");
const originRunId = RunId.make("run:ingest-plan:origin");
const laterRunId = RunId.make("run:ingest-plan:later");

const plan: OrchestrationV2PlanArtifact = {
  id: PlanId.make("plan:ingest-plan"),
  threadId,
  runId: originRunId,
  nodeId: NodeId.make("node:ingest-plan"),
  status: "active",
  kind: "todo_list",
  steps: [{ id: "1", text: "Count to three", status: "running" }],
};

const layer = (() => {
  const database = SqlitePersistence.layerMemory;
  const stores = Layer.merge(
    EventStore.layer,
    ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layer)),
  ).pipe(Layer.provide(database));
  const git = GitVcsDriver.layer.pipe(
    Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "ingest-plan-" })),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
  return ProviderEventIngestor.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        stores,
        EventSink.layer.pipe(Layer.provide(Layer.mergeAll(stores, database))),
        IdAllocator.layer,
        ProjectStore.layer.pipe(Layer.provide(database)),
        ThreadCommandExecutor.layer,
        ProviderInstanceRegistry.layerEmpty,
      ).pipe(Layer.provideMerge(git)),
    ),
  );
})();

const reportedBy = (runId: RunId) =>
  Effect.gen(function* () {
    const ingestor = yield* ProviderEventIngestor.ProviderEventIngestorV2;
    const [event] = yield* ingestor.normalize({
      providerSessionId: ProviderSessionId.make("provider-session:ingest-plan"),
      providerInstanceId: instanceId,
      threadId,
      runId,
      event: { type: "plan.updated", driver: ProviderDriverKind.make("acp"), plan },
    });
    assert(event?.type === "plan.updated" && event.payload.kind === "todo_list");
    assert.equal(event.payload.runId, originRunId);
    return event.payload.reportedByRunId;
  });

const createThread = Effect.gen(function* () {
  const now = yield* DateTime.now;
  const idAllocator = yield* IdAllocator.IdAllocatorV2;
  const eventSink = yield* EventSink.EventSinkV2;
  yield* eventSink.write({
    events: [
      {
        id: yield* idAllocator.allocate.event({ threadId }),
        type: "thread.created",
        threadId,
        occurredAt: now,
        payload: {
          createdBy: "user",
          creationSource: "web",
          id: threadId,
          projectId: ProjectId.make("project:ingest-plan"),
          title: "Plan",
          providerInstanceId: instanceId,
          modelSelection: { instanceId, model: "test" },
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          branchPullRequest: null,
          activeOrderKey: null,
          activeProviderThreadId: null,
          lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
          forkedFrom: null,
          createdAt: now,
          updatedAt: now,
          archivedAt: null,
          settledOverride: null,
          settledAt: null,
          lastVisitedAt: null,
          deletedAt: null,
        },
      },
    ],
  });
});

describe("ProviderEventIngestor plan updates", () => {
  it.effect("records the run that reported each todo list update", () =>
    Effect.gen(function* () {
      yield* createThread;
      assert.equal(yield* reportedBy(laterRunId), laterRunId);
      assert.equal(yield* reportedBy(originRunId), originRunId);
    }).pipe(Effect.provide(layer)),
  );
});

describe("ProviderEventIngestor workspace moves", () => {
  const providerSessionId = ProviderSessionId.make("provider-session:ingest-plan");
  const setProjectRoot = (sequence: number, workspaceRoot: string) =>
    Effect.gen(function* () {
      const projects = yield* ProjectStore.ProjectStoreV2;
      const at = DateTime.formatIso(yield* DateTime.now);
      const projectId = ProjectId.make("project:ingest-plan");
      yield* projects.apply({
        aggregateKind: "project",
        aggregateId: projectId,
        occurredAt: at,
        commandId: null,
        causationEventId: null,
        correlationId: null,
        metadata: {},
        sequence,
        eventId: EventId.make(`event:project-root:${sequence}`),
        ...(sequence === 1
          ? {
              type: "project.created" as const,
              payload: {
                projectId,
                title: "Project",
                workspaceRoot,
                defaultModelSelection: null,
                scripts: [],
                createdAt: at,
                updatedAt: at,
              },
            }
          : {
              type: "project.meta-updated" as const,
              payload: { projectId, workspaceRoot, updatedAt: at },
            }),
      });
    });
  const move = (checkoutPath: string, branch: string | null) =>
    Effect.gen(function* () {
      const ingestor = yield* ProviderEventIngestor.ProviderEventIngestorV2;
      const stored = yield* ingestor.ingestNormalized({
        providerSessionId,
        providerInstanceId: instanceId,
        threadId,
        event: {
          type: "provider_thread.workspace_moved",
          driver: ProviderDriverKind.make("claudeAgent"),
          threadId,
          checkoutPath,
          branch,
        },
      });
      const thread = yield* (yield* ProjectionStore.ProjectionStoreV2).getThread(threadId);
      return {
        events: stored.map(({ event }) => event.type),
        worktreePath: thread.worktreePath,
        branch: thread.branch,
      };
    });

  // The thread follows its provider session into another checkout without a
  // thread.metadata.update command, which would detach that session.
  it.effect("moves the thread's workspace where its provider session moved itself", () =>
    Effect.gen(function* () {
      yield* createThread;
      yield* setProjectRoot(1, "/repo");

      assert.deepEqual(yield* move("/repo/.claude/worktrees/feature", "feature"), {
        events: ["thread.metadata-updated"],
        worktreePath: "/repo/.claude/worktrees/feature",
        branch: "feature",
      });
      assert.deepEqual((yield* move("/repo/.claude/worktrees/feature", "feature")).events, []);
      // Back in the project's own folder (a trailing slash does not matter).
      assert.deepEqual(yield* move("/repo/", "main"), {
        events: ["thread.metadata-updated"],
        worktreePath: null,
        branch: "main",
      });

      // A project rooted in a linked worktree keeps the main checkout as a worktree path.
      yield* setProjectRoot(2, "/repo/.claude/worktrees/feature");
      assert.deepEqual((yield* move("/repo", "main")).worktreePath, "/repo");
      assert.deepEqual(
        (yield* move("/repo/.claude/worktrees/feature", "feature")).worktreePath,
        null,
      );
    }).pipe(Effect.provide(layer)),
  );
});
