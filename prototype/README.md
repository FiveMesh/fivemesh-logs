# FiveMesh Logs Viewer

From the `fivemesh-logs` directory, run the following with Node 22 or newer.

```powershell
pnpm install --frozen-lockfile
pnpm --filter fivemesh-logs-viewer-prototype dev --port 5178 --strictPort
```

Open the [local preview](http://127.0.0.1:5178/). Effect UI runs the Viewer in a centered, FiveM-style window with simulated events.

- **Logs Explorer** opens directly to one newest-first stream. Scrolling near the end loads more events. Select a row to inspect it. The optional Player column shows the source and target for events that involve two players. Select the same row again or press **Esc** to dismiss the inspector. Press **Esc** with the inspector dismissed to leave the viewer.
- **Search** accepts free text, stacked filters, and typed `WHERE` conditions. Open **Filters** to browse the available fields or type a shortcut such as `resource:inventory` or `target-identifier:citizenid:demo-87`. Identifier filters use an exact `key:value` pair. Use ↑ and ↓ to highlight a suggestion and **Enter** or **Tab** to accept it. Press **Enter** with no highlighted suggestion or select **Search** to submit typed text. **Backspace** on an empty field reopens the last filter.
- **SQL conditions** suggest columns, comparison and pattern operators, and `AND` or `OR`. For example, `WHERE target_player_id IS NOT NULL AND message NOT LIKE '%rejected%'` finds events with a target and excludes rejection messages.
- **Time range** defaults to **Last hour**. Presets cover the last 15 minutes, 1 hour, 3 hours, 6 hours, 24 hours, and 7 days. Changing the preset searches again with the current filters.
- **Settings** lets you choose Compact or Spacious rows, the window size, and the visible table columns. Changes apply immediately and are saved in this browser. **Restore defaults** applies and saves the defaults.

Effect UI is pinned to [snapshot `c89ceca4d61e2ccfe84a48ddce701a192e83f4ca`](https://github.com/Effect-TS/ui/commit/c89ceca4d61e2ccfe84a48ddce701a192e83f4ca).

## FiveM build

Run `pnpm build` from the resource repository to build the refreshed viewer
into `dist/web` alongside the server and client scripts. The FiveM build uses
the existing bridge and the browser build supplies synthetic data. Authorized
staff can open the transparent viewer with `/fmlogs`.

The installed bridge queries cloud logs and returns the event details with each result. The bridge accepts one exact identifier per search. The viewer evaluates SQL-style conditions against returned rows.

## Checks

```powershell
pnpm type-check
pnpm test
pnpm --filter fivemesh-logs-viewer-prototype build
pnpm --filter fivemesh-logs-viewer-prototype test:browser
pnpm --filter fivemesh-logs-viewer-prototype build:nui
pnpm --filter fivemesh-logs-viewer-prototype test:nui
```

Both browser checks run on loopback with synthetic events. They cover search, scrolling, event details, and Settings persistence. The FiveM build check also validates callback bodies with the existing server validator. The checks use locally installed Chrome by default. Set `CHROMIUM_CHANNEL=msedge` to use Edge or `PREVIEW_SCREENSHOTS` to save screenshots in an existing directory.
