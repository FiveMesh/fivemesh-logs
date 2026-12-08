import type {
  LogsSource, ViewerCloseMessage, ViewerOpenMessage, ViewerReply, ViewerRenderSample,
} from "../shared/types";

type NuiCallback = (result: ViewerReply | { success: true }) => void;

const QUERY_EVENT = "fivemesh-logs:query";
const QUERY_RESULT_EVENT = "fivemesh-logs:query-result";
const OPEN_EVENT = "fivemesh-logs:open";
const CANCEL_EVENT = "fivemesh-logs:cancel";
const METRICS_EVENT = "fivemesh-logs:metrics";
const QUERY_TIMEOUT_MS = 35_000;

let pending: { id: string; key?: string; callback: NuiCallback; timeout: ReturnType<typeof setTimeout> } | undefined;
let nuiReady = false;
let session: string | null = null;
let diagnostics = false;
let pendingOpenPayload: ViewerOpenMessage["payload"] | null = null;

onNet(OPEN_EVENT, (payload: ViewerOpenMessage["payload"]) => {
  clearPending("QUERY_CANCELLED", "The Logs viewer was reopened.");
  session = payload.session;
  diagnostics = payload.capabilities.diagnostics === true;
  SetNuiFocus(true, true);
  if (nuiReady) sendNuiMessage({ type: "open", payload });
  else pendingOpenPayload = payload;
});

onNet(QUERY_RESULT_EVENT, (requestId: string, result: ViewerReply) => {
  if (pending?.id !== requestId) return;
  const { callback, timeout } = pending;
  pending = undefined;
  clearTimeout(timeout);
  callback(result);
});

for (const operation of ["query", "detail", "history"] as const) {
  RegisterNuiCallbackType(operation);
  on(`__cfx_nui:${operation}`, (
    payload: { session?: string; source?: LogsSource; key?: string; input?: unknown }, callback: NuiCallback,
  ) => {
    const activeSession = session;
    if (!activeSession || payload?.session !== activeSession ||
        (payload.source !== "local" && payload.source !== "cloud" && payload.source !== "hybrid")) {
      callback({ success: false, error: { code: "VIEWER_CLOSED", message: "Open the Logs viewer to search." } });
      return;
    }
    if (pending) {
      callback({ success: false, error: { code: "QUERY_BUSY", message: "A Logs request is already in progress." } });
      return;
    }
    const id = createRequestId();
    const timeout = setTimeout(() => {
      if (pending?.id !== id) return;
      emitNet(CANCEL_EVENT, activeSession, id);
      clearPending("QUERY_TIMEOUT", "FiveMesh Logs did not respond in time.");
    }, QUERY_TIMEOUT_MS);
    const key = typeof payload.key === "string" && payload.key.length <= 16 ? payload.key : undefined;
    pending = { id, key, callback, timeout };
    emitNet(QUERY_EVENT, activeSession, id, payload.source, operation, payload.input);
  });
}

RegisterNuiCallbackType("cancel");
on("__cfx_nui:cancel", (payload: { session?: string; key?: string }, callback: NuiCallback) => {
  if (session && payload?.session === session && pending && (payload.key === undefined || payload.key === pending.key)) {
    emitNet(CANCEL_EVENT, session, pending.id);
    clearPending("QUERY_CANCELLED", "The Logs search was cancelled.");
  }
  callback({ success: true });
});

RegisterNuiCallbackType("metrics");
on("__cfx_nui:metrics", (payload: { session?: string; sample?: ViewerRenderSample }, callback: NuiCallback) => {
  if (diagnostics && session && payload?.session === session && payload.sample) {
    emitNet(METRICS_EVENT, session, payload.sample);
  }
  callback({ success: true });
});

RegisterNuiCallbackType("close");
on("__cfx_nui:close", (payload: { session?: string }, callback: NuiCallback) => {
  if (payload?.session === session) closeViewer();
  callback({ success: true });
});

RegisterNuiCallbackType("ready");
on("__cfx_nui:ready", (_payload: unknown, callback: NuiCallback) => {
  nuiReady = true;
  callback({ success: true });
  if (!pendingOpenPayload) return;

  const payload = pendingOpenPayload;
  pendingOpenPayload = null;
  sendNuiMessage({ type: "open", payload });
});

on("onClientResourceStop", (resourceName: string) => {
  if (resourceName === GetCurrentResourceName()) closeViewer();
});

function clearPending(code: string, message: string): void {
  if (!pending) return;
  const { callback, timeout } = pending;
  pending = undefined;
  clearTimeout(timeout);
  callback({ success: false, error: { code, message } });
}

function closeViewer(): void {
  if (session) emitNet(CANCEL_EVENT, session);
  session = null;
  diagnostics = false;
  clearPending("QUERY_CANCELLED", "The Logs viewer was closed.");
  pendingOpenPayload = null;
  SetNuiFocus(false, false);
  if (nuiReady) sendNuiMessage({ type: "close" });
}

function sendNuiMessage(message: ViewerOpenMessage | ViewerCloseMessage): void {
  SendNuiMessage(JSON.stringify(message));
}

function createRequestId(): string {
  return `${GetGameTimer().toString(36)}-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;
}
