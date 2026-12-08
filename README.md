# FiveMesh Logs for FiveM

FiveMesh Logs is an in-game staff viewer for logs produced by your FiveM
server. Authorized staff open it with a command, search FiveMesh Cloud, the
SDK's local history, or both, inspect player identifiers and structured event
data, and load older results by scrolling.

The viewer uses `fivemesh-sdk` for all FiveMesh API calls. Cloud search works
with SDK 0.1.6 or newer. Local and Hybrid search need SDK 0.2.0 or newer.

## Preview

These screenshots use synthetic data from the resource's included browser
preview environment.

### Search and inspect events

[![FiveMesh Logs event explorer with event details](docs/images/logs-explorer.png)](docs/images/logs-explorer.png)

Logs Explorer opens to the last hour. Search with free text, stacked filters,
or SQL-style conditions. Selecting an event opens its timing, resource,
player and target-player context without leaving the game. Settings apply
immediately and let you change the window size, row density, and visible columns.

### Structured data and image evidence

[![FiveMesh Logs event details with structured data](docs/images/logs-structured-data.png)](docs/images/logs-structured-data.png)

Structured event data stays readable as JSON. The viewer identifies image URLs
inside nested objects and arrays and loads a preview when staff select **Load image**.

## Install

1. Download the `fivemesh-logs-v*.zip` asset from the
   [latest FiveMesh Logs release](https://github.com/FiveMesh/fivemesh-logs/releases/latest).
   Extract the `fivemesh-logs` folder into your FiveM server's `resources` directory.
2. If you need to install or update the SDK, download `fivemesh-sdk-v*.zip` from the
   [latest FiveMesh SDK release](https://github.com/FiveMesh/sdk/releases/latest).
   Extract the `fivemesh-sdk` folder into the same `resources` directory.
3. In the FiveMesh dashboard, open **Servers** and select your server. Under
   **Server API Key**, select **Generate API key** if you haven't set one up yet.
   If the SDK already uses a Server API Key for this server, reuse it. The key
   identifies the server and covers the SDK's in-game services, including CDN
   uploads, Logs ingestion, and Logs queries.

Set the key in `server.cfg` before starting the SDK. Grant viewer access to your
staff and start the SDK before the viewer.

```cfg
set FIVEMESH_API_KEY "fm_server_..."

add_ace group.admin fivemesh.logs.view allow

ensure fivemesh-sdk
ensure fivemesh-logs
```

Staff with the ACE permission can open the viewer with `/fmlogs`.

## Local and Hybrid Logs

With SDK 0.2.0 the viewer follows the SDK's `logs.mode` in
`fivemesh-sdk/config.json`. A **source** menu next to the page tabs appears
when more than one source is available.

- **Hybrid** is the default in Hybrid mode. Recent results come from the
  server's local store, and older Cloud history fills the rest of the page.
- **Local server** searches only the SDK's Memory and optional SQLite store.
  Its time ranges stop at the configured local retention. It needs no
  FiveMesh account.
- **FiveMesh Cloud** searches only Cloud, within your plan's retention.

Local and Hybrid lists carry summaries. Selecting an event loads its
identifiers and structured data. When local coverage is incomplete, for
example after a restart, a retention cutoff or while SQLite is unavailable, a
note under the search bar says so. If SQLite storage is unavailable or the
viewer lacks its grant, an error above the results says what to fix. Offline
servers never load remote image previews.

Local and Hybrid search need the matching `fivemesh-logs-storage` release, and
the viewer needs access to local history:

```cfg
add_unsafe_worker_permission fivemesh-logs-storage
add_ace resource.fivemesh-logs fivemesh.logs.query allow
ensure fivemesh-logs-storage
ensure fivemesh-sdk
ensure fivemesh-logs
```

If you restart only the SDK, FXServer also stops the viewer. Run
`ensure fivemesh-logs` once the SDK is back.

## Configuration

| ConVar                         | Default              | Description                                                 |
| ------------------------------ | -------------------- | ----------------------------------------------------------- |
| `FIVEMESH_LOGS_VIEWER_COMMAND` | `fmlogs`             | In-game command used to open the viewer.                    |
| `FIVEMESH_LOGS_VIEWER_ACE`     | `fivemesh.logs.view` | ACE permission checked at open, request start and reply.    |

Set these ConVars before `ensure fivemesh-logs`.

You can grant the viewer to a dedicated staff principal instead of all admins:

```cfg
add_principal identifier.discord:123456789012345678 group.logs_staff
add_ace group.logs_staff fivemesh.logs.view allow
```

## Advanced configuration

### Developer API Keys

A Developer API Key used by the viewer needs `logs:read`. If the SDK also
uses the key to ingest Logs, grant it `logs:write` as well. A server-specific
Developer key already identifies its server. A global Developer key requires
`serverId` in `fivemesh-sdk/config.json` set to the server's cfx.re join code
(SDK 0.1.6 reads the legacy `FIVEMESH_SERVER_ID` ConVar instead).

```cfg
set FIVEMESH_API_KEY "fm_live_..."
```

For split credentials, the SDK accepts `FIVEMESH_LOGS_API_KEY` for ingestion
and `FIVEMESH_LOGS_QUERY_API_KEY` for queries. These settings override the
general key for their respective calls. Remove the overrides when migrating to
a single Server API Key.

## Security model

- The resource has a hard dependency on `fivemesh-sdk`.
- The client and NUI never receive the API key.
- NUI requests cannot select a server, workspace, or billing owner.
- The server validates every filter and rejects unknown fields.
- ACE authorization is checked on open, at request start and before sending
  results or details to the requesting player.
- The viewer allows one outstanding request per player and five globally.
  Requests are throttled and tied to the current viewer session. Closing the
  viewer or disconnecting cancels local work and suppresses obsolete replies.
- Each source validates its own opaque pagination cursor. Local list results
  omit identifiers and structured data, which the viewer fetches by event ID.

The browser displays sensitive identifiers only inside an event's detail view.
Grant the ACE permission only to staff who are authorized to view those values.

## Development

```sh
pnpm install
pnpm type-check
pnpm test
pnpm build
```

Run `pnpm dev` for the local browser preview with synthetic data.
See the [viewer development guide](docs/viewer-development.md) for
browser checks and screenshot capture.

## License

MIT
