import { Command, Component, Subscription } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { Effect, Layer, Queue, Schema, Stream } from "effect";
import {
  initial,
  update,
  type Message,
  type Model,
  type Work,
} from "./model.ts";
import { createRunner, observeViewer, type Transport } from "./transport.ts";
import { viewer } from "./view.ts";
import {
  isWindowSize,
  readPreferences,
  savePreferences,
  type Preferences,
} from "./preferences.ts";

// These in-memory payloads come from the typed reducer and the mock transport.
const ModelSchema = Schema.declare(
  (value): value is Model =>
    !!value &&
    typeof value === "object" &&
    "sequence" in value &&
    "search" in value &&
    "preferences" in value,
);
const MessageSchema = Schema.declare(
  (value): value is Message =>
    !!value && typeof value === "object" && "_tag" in value && "at" in value,
);
const WorkSchema = Schema.declare(
  (value): value is Work =>
    !!value && typeof value === "object" && "job" in value && "key" in value,
);
const PreferencesSchema = Schema.declare(
  (value): value is Preferences =>
    !!value &&
    typeof value === "object" &&
    "columns" in value &&
    "layout" in value &&
    (value.layout === "Compact" || value.layout === "Spacious") &&
    "windowSize" in value &&
    isWindowSize(value.windowSize),
);

export function mount(container: HTMLElement, transport: Transport) {
  const preferences = readPreferences();
  const run = createRunner(transport);
  const runWork = Command.make(
    "Viewer/RunWork",
    { args: { work: WorkSchema }, mode: "switch" },
    ({ work }) =>
      Effect.promise(
        async (signal) => (await run(work, signal)) ?? Component.noop,
      ),
  );
  const persist = Command.make(
    "Viewer/SavePreferences",
    { args: { preferences: PreferencesSchema }, mode: "switch" },
    ({ preferences }) =>
      Effect.sync(
        (): Message => ({
          _tag: "PreferencesSaved",
          saved: savePreferences(preferences),
          preferences,
          at: Date.now(),
        }),
      ),
  );
  const events = Stream.callback<Message>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() =>
        observeViewer(transport, (message) => {
          Queue.offerUnsafe(queue, message);
        }),
      ),
      (dispose) => Effect.sync(dispose),
    ),
  );

  const Viewer = Html.component({
    name: "LogsViewer",
    model: ModelSchema,
    message: MessageSchema,
  }).make({
    init: () => ({ ...initial, preferences, inGame: transport.nui === true }),
    update: ($, message) => {
      const next = update($.model, message);
      const commands = [
        ...(next.work && next.work !== $.model.work
          ? [runWork.make({ work: next.work })]
          : []),
        ...(next.preferences !== $.model.preferences
          ? [persist.make({ preferences: next.preferences })]
          : []),
      ];
      return commands.length ? $.set(next).run(...commands) : next;
    },
    subscriptions: () => [Subscription.make("ViewerEvents", events)],
    view: viewer,
  });
  Effect.runFork(Layer.launch(BrowserHost.mount(Viewer, {}, container)));
}
