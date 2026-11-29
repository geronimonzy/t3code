import * as NodeWS from "@effect/platform-node/NodeWS";
import {
  DESKTOP_BROWSER_SOCKET_PATH,
  DESKTOP_BROWSER_SOCKET_PROOF_HEADER,
} from "@t3tools/contracts";
import {
  browserNonce,
  validBrowserNonce,
  browserProof,
  matchesBrowserProof,
} from "@t3tools/shared/desktopBrowserProof";
import { HttpClient } from "effect/http";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Duration from "effect/Duration";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Socket from "effect/socket/Socket";
import { DesktopEnvironment } from "../app/DesktopEnvironment.ts";
import { ElectronWindow } from "../electron/ElectronWindow.ts";
import { SERVICE_BROWSER_CONNECTED_CHANNEL } from "../ipc/channels.ts";
import { DesktopBrowserHost } from "./DesktopBrowserHost.ts";

let rendererReady = false;
let readiness = new AbortController();
export function setBrowserRendererReady(value: boolean) {
  if (value === rendererReady) return;
  rendererReady = value;
  readiness.abort();
  readiness = new AbortController();
}

let connected = false;
export const isServiceBrowserConnected = () => connected;
const decodeRuntime = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ origin: Schema.String })),
);
export const readBridgeTarget = Effect.fn("ServiceBrowserBridge.readTarget")(function* (
  stateDir: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const { origin } = yield* fs
    .readFileString(stateDir + "/server-runtime.json")
    .pipe(Effect.flatMap(decodeRuntime));
  const url = URL.parse(origin);
  if (!url || url.protocol !== "http:" || !["127.0.0.1", "[::1]"].includes(url.hostname))
    return undefined;
  const secret = (yield* fs.readFileString(stateDir + "/desktop-browser-secret")).trim();
  if (!secret) return undefined;
  url.protocol = "ws:";
  return { url: new URL(DESKTOP_BROWSER_SOCKET_PATH, url), secret };
});

export function answerBrowserChallenge(
  secret: string,
  client: string,
  endpoint: string,
  challenge?: string,
) {
  const [server, proof] = (challenge ?? "").split(".");
  if (
    !server ||
    !validBrowserNonce(server) ||
    !matchesBrowserProof(browserProof(secret, "server", client, server, endpoint), proof ?? "")
  )
    return undefined;
  return {
    answer: server + "." + browserProof(secret, "desktop", client, server, endpoint),
    confirmation: browserProof(secret, "accepted", client, server, endpoint),
  };
}

export const runServiceBrowserBridge = Effect.gen(function* () {
  const { stateDir } = yield* DesktopEnvironment;
  const host = yield* DesktopBrowserHost;
  const windows = yield* ElectronWindow;
  const setConnected = (value: boolean) =>
    Effect.suspend(() => {
      connected = value;
      return windows.sendAll(SERVICE_BROWSER_CONNECTED_CHANNEL, value);
    });
  const decoder = new TextDecoder();
  yield* Effect.gen(function* () {
    if (!rendererReady) return;
    const readySignal = readiness.signal;
    const target = yield* readBridgeTarget(stateDir);
    if (!target) return;
    const client = browserNonce();
    const endpoint = target.url.hostname + ":" + (target.url.port || "80");
    const discovery = new URL(target.url);
    discovery.protocol = "http:";
    const response = yield* HttpClient.get(discovery, {
      headers: { "x-t3-browser-nonce": client },
    }).pipe(Effect.timeout("5 seconds"));
    if (response.status !== 200) return;
    const proof = answerBrowserChallenge(
      target.secret,
      client,
      endpoint,
      response.headers["x-t3-browser-challenge"],
    );
    if (!proof || readySignal.aborted) return;
    const socket = yield* Socket.makeWebSocket(target.url.href, {
      headers: {
        [DESKTOP_BROWSER_SOCKET_PROOF_HEADER]: proof.answer,
      },
    });
    const reader = yield* socket.reader;
    const writer = yield* socket.writer;
    const [first, ...buffered] = yield* reader.pull.pipe(Effect.timeout("5 seconds"));
    const confirmation = typeof first === "string" ? first : decoder.decode(first);
    if (!matchesBrowserProof(proof.confirmation, confirmation) || readySignal.aborted) return;
    yield* Effect.acquireRelease(setConnected(true), () => setConnected(false));
    const send = host.events.pipe(Stream.runForEach((line) => writer.write(line)));
    const handle = (frames: ReadonlyArray<string | Uint8Array>) =>
      Effect.forEach(
        frames.flatMap((frame) =>
          (typeof frame === "string" ? frame : decoder.decode(frame)).split("\n"),
        ),
        (line) => (line ? host.handleCommandLine(line) : Effect.void),
        { discard: true },
      );
    yield* handle(buffered);
    const receive = reader.pull.pipe(Effect.flatMap(handle), Effect.forever);
    yield* Effect.raceFirst(
      Effect.raceFirst(send, receive),
      Effect.callback<void>((resume) => {
        const stop = () => resume(Effect.void);
        if (readySignal.aborted) return stop();
        readySignal.addEventListener("abort", stop);
        return Effect.sync(() => readySignal.removeEventListener("abort", stop));
      }),
    );
  }).pipe(
    Effect.scoped,
    Effect.ignore,
    Effect.repeat(
      Schedule.exponential("250 millis").pipe(
        Schedule.modifyDelay(({ duration }) =>
          Effect.succeed(Duration.min(duration, Duration.seconds(10))),
        ),
      ),
    ),
  );
}).pipe(Effect.provide(NodeWS.layerWebSocketConstructor));
