"use strict";
(() => {
  // src/client/index.ts
  var QUERY_EVENT = "fivemesh-logs:query";
  var QUERY_RESULT_EVENT = "fivemesh-logs:query-result";
  var OPEN_EVENT = "fivemesh-logs:open";
  var CANCEL_EVENT = "fivemesh-logs:cancel";
  var METRICS_EVENT = "fivemesh-logs:metrics";
  var QUERY_TIMEOUT_MS = 35e3;
  var pending;
  var nuiReady = false;
  var session = null;
  var diagnostics = false;
  var pendingOpenPayload = null;
  onNet(OPEN_EVENT, (payload) => {
    clearPending("QUERY_CANCELLED", "The Logs viewer was reopened.");
    session = payload.session;
    diagnostics = payload.capabilities.diagnostics === true;
    SetNuiFocus(true, true);
    if (nuiReady) sendNuiMessage({ type: "open", payload });
    else pendingOpenPayload = payload;
  });
  onNet(QUERY_RESULT_EVENT, (requestId, result) => {
    if (pending?.id !== requestId) return;
    const { callback, timeout } = pending;
    pending = void 0;
    clearTimeout(timeout);
    callback(result);
  });
  for (const operation of ["query", "detail", "history"]) {
    RegisterNuiCallbackType(operation);
    on(`__cfx_nui:${operation}`, (payload, callback) => {
      const activeSession = session;
      if (!activeSession || payload?.session !== activeSession || payload.source !== "local" && payload.source !== "cloud" && payload.source !== "hybrid") {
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
      const key = typeof payload.key === "string" && payload.key.length <= 16 ? payload.key : void 0;
      pending = { id, key, callback, timeout };
      emitNet(QUERY_EVENT, activeSession, id, payload.source, operation, payload.input);
    });
  }
  RegisterNuiCallbackType("cancel");
  on("__cfx_nui:cancel", (payload, callback) => {
    if (session && payload?.session === session && pending && (payload.key === void 0 || payload.key === pending.key)) {
      emitNet(CANCEL_EVENT, session, pending.id);
      clearPending("QUERY_CANCELLED", "The Logs search was cancelled.");
    }
    callback({ success: true });
  });
  RegisterNuiCallbackType("metrics");
  on("__cfx_nui:metrics", (payload, callback) => {
    if (diagnostics && session && payload?.session === session && payload.sample) {
      emitNet(METRICS_EVENT, session, payload.sample);
    }
    callback({ success: true });
  });
  RegisterNuiCallbackType("close");
  on("__cfx_nui:close", (payload, callback) => {
    if (payload?.session === session) closeViewer();
    callback({ success: true });
  });
  RegisterNuiCallbackType("ready");
  on("__cfx_nui:ready", (_payload, callback) => {
    nuiReady = true;
    callback({ success: true });
    if (!pendingOpenPayload) return;
    const payload = pendingOpenPayload;
    pendingOpenPayload = null;
    sendNuiMessage({ type: "open", payload });
  });
  on("onClientResourceStop", (resourceName) => {
    if (resourceName === GetCurrentResourceName()) closeViewer();
  });
  function clearPending(code, message) {
    if (!pending) return;
    const { callback, timeout } = pending;
    pending = void 0;
    clearTimeout(timeout);
    callback({ success: false, error: { code, message } });
  }
  function closeViewer() {
    if (session) emitNet(CANCEL_EVENT, session);
    session = null;
    diagnostics = false;
    clearPending("QUERY_CANCELLED", "The Logs viewer was closed.");
    pendingOpenPayload = null;
    SetNuiFocus(false, false);
    if (nuiReady) sendNuiMessage({ type: "close" });
  }
  function sendNuiMessage(message) {
    SendNuiMessage(JSON.stringify(message));
  }
  function createRequestId() {
    return `${GetGameTimer().toString(36)}-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;
  }
})();
