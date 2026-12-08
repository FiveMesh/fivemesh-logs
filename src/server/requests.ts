import { randomUUID } from "node:crypto";
import type { LogsEvent } from "../shared/types";

type Request = {
  id: string;
  token: string;
  cancel?: () => void;
};
type Session = {
  id: string | null;
  request?: Request;
  lastSearch: number;
  lastDetail: number;
  lastDiagnostic: number;
  historyCursor?: string;
};

const MAX_ACTIVE_REQUESTS = 5;
const DETAIL_LIFETIME_MS = 5 * 60_000;

export function createViewerRequests(
  canView: (player: number) => boolean,
  now: () => number = () => performance.now(),
) {
  const sessions = new Map<number, Session>();
  const activePlayers = new Set<number>();
  const cloudDetails = new Map<string, { scope: string; expiresAt: number; events: Map<string, LogsEvent> }>();

  function close(player: number, sessionId?: string): void {
    const session = sessions.get(player);
    if (!session || (sessionId !== undefined && session.id !== sessionId)) return;
    if (sessionId === undefined) sessions.delete(player);
    if (session.id) cloudDetails.delete(session.id);
    session.id = null;
    session.request?.cancel?.();
    delete session.request;
  }

  return {
    open(player: number): string {
      const previous = sessions.get(player);
      close(player);
      const id = randomUUID();
      sessions.set(player, {
        id,
        lastSearch: previous?.lastSearch ?? -Infinity,
        lastDetail: previous?.lastDetail ?? -Infinity,
        lastDiagnostic: previous?.lastDiagnostic ?? -Infinity,
      });
      return id;
    },
    close,
    allowHistory(player: number, sessionId: string, cursor: string): void {
      const session = sessions.get(player);
      if (session?.id === sessionId) session.historyCursor = cursor;
    },
    rememberCloudDetails(sessionId: string, scope: string | undefined, events: LogsEvent[]): void {
      cloudDetails.delete(sessionId);
      if (!scope || !events.length) return;
      if (cloudDetails.size >= MAX_ACTIVE_REQUESTS) cloudDetails.delete(cloudDetails.keys().next().value!);
      cloudDetails.set(sessionId, {
        scope,
        expiresAt: now() + DETAIL_LIFETIME_MS,
        events: new Map(events.map((event) => [event.event_id, event])),
      });
    },
    cloudDetail(sessionId: string, scope: string | undefined, id: string): LogsEvent | undefined {
      const page = cloudDetails.get(sessionId);
      if (!page) return undefined;
      if (page.scope !== scope || page.expiresAt <= now()) {
        cloudDetails.delete(sessionId);
        return undefined;
      }
      return page.events.get(id);
    },
    acceptDiagnostic(player: number, sessionId: string): boolean {
      const session = sessions.get(player);
      const at = now();
      if (!session || session.id !== sessionId || at - session.lastDiagnostic < 100 || !canView(player)) return false;
      session.lastDiagnostic = at;
      return true;
    },
    cancel(player: number, sessionId: string, requestId: string): void {
      const session = sessions.get(player);
      const request = session?.request;
      if (session?.id !== sessionId || !request || request.id !== requestId) return;
      delete session.request;
      request.cancel?.();
    },
    async run<T>(
      player: number,
      sessionId: string,
      requestId: string,
      detail: boolean,
      execute: (request: Request) => Promise<T>,
      send: (result: T) => void,
      fail: (code: string, message: string) => void,
      historyCursor?: string,
    ): Promise<void> {
      const session = sessions.get(player);
      if (!session || session.id !== sessionId) return;
      if (!canView(player)) {
        close(player, sessionId);
        fail("FORBIDDEN", "You are not allowed to view server logs.");
        return;
      }
      const at = now();
      const history = historyCursor !== undefined;
      if (history && (!historyCursor || historyCursor !== session.historyCursor)) {
        fail("LOGS_STALE_CURSOR", "The historical continuation changed. Start a new search.");
        return;
      }
      const throttleKey = detail ? "lastDetail" : "lastSearch";
      if (activePlayers.has(player) || (!history && at - session[throttleKey] < (detail ? 200 : 750))) {
        fail("QUERY_RATE_LIMITED", "Wait for the current Logs request to finish.");
        return;
      }
      if (activePlayers.size >= MAX_ACTIVE_REQUESTS) {
        fail("QUERY_BUSY", "The Logs viewer is busy. Try again shortly.");
        return;
      }
      const request: Request = { id: requestId, token: randomUUID() };
      if (!detail) delete session.historyCursor;
      session.request = request;
      session[throttleKey] = at;
      activePlayers.add(player);
      const canReply = () => sessions.get(player) === session && session.request === request;
      try {
        const result = await execute(request);
        if (!canReply()) return;
        if (canView(player)) send(result);
        else {
          close(player, sessionId);
          fail("FORBIDDEN", "You are not allowed to view server logs.");
        }
      } catch {
        if (canReply()) {
          if (canView(player)) fail("QUERY_FAILED", "FiveMesh Logs is temporarily unavailable.");
          else {
            close(player, sessionId);
            fail("FORBIDDEN", "You are not allowed to view server logs.");
          }
        }
      } finally {
        activePlayers.delete(player);
        if (session.request === request) delete session.request;
      }
    },
  };
}
