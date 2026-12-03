# FiveMesh Logs for FiveM

FiveMesh Logs is an in-game staff viewer for logs produced by your FiveM
server. Authorized staff open it with a command, search the same source
connected in FiveMesh, inspect player identifiers and structured event data,
and load older results by scrolling.

The resource requires `fivemesh-sdk` 0.1.5 or newer. All FiveMesh API calls
happen in the SDK's server runtime.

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

Build both resources and keep their resource folder names as `fivemesh-sdk` and
`fivemesh-logs`.

```sh
pnpm install
pnpm build
```

Generate a Server API Key from this Server's page, then configure the SDK and
staff permission before starting the resources:

```cfg
set FIVEMESH_API_KEY "fm_server_..."

add_ace group.admin fivemesh.logs.view allow

ensure fivemesh-sdk
ensure fivemesh-logs
```

A Server API Key already names its Server. If you use a global Developer API
Key instead, configure its legacy Cfx.re Logs address explicitly:

```cfg
set FIVEMESH_SERVER_ID "your-cfx-server-id"
```

The SDK checks the key on start and logs the organization, bound server and
permissions to the server console.

Staff with the ACE permission can run:

```txt
/fmlogs
```

Existing installations using separate Developer keys remain supported:

```cfg
set FIVEMESH_LOGS_API_KEY "fm_live_logs_write_key"
set FIVEMESH_LOGS_QUERY_API_KEY "fm_live_logs_read_key"
```

## Configuration

| ConVar                         | Default              | Description                                                 |
| ------------------------------ | -------------------- | ----------------------------------------------------------- |
| `FIVEMESH_LOGS_VIEWER_COMMAND` | `fmlogs`             | In-game command used to open the viewer.                    |
| `FIVEMESH_LOGS_VIEWER_ACE`     | `fivemesh.logs.view` | ACE permission re-checked when opening and on every search. |

Set these ConVars before `ensure fivemesh-logs`.

You can grant the viewer to a dedicated staff principal instead of all admins:

```cfg
add_principal identifier.discord:123456789012345678 group.logs_staff
add_ace group.logs_staff fivemesh.logs.view allow
```

## Security model

- The resource has a hard dependency on `fivemesh-sdk`.
- The client and NUI never receive the API key.
- NUI requests cannot select a server, workspace, or billing owner.
- The server validates every filter and rejects unknown fields.
- ACE authorization is checked for every query, not only when the panel opens.
- Only one query per player can run at a time, with a short per-player throttle.
- Pagination cursors are opaque values created and verified by the FiveMesh API.

The browser displays sensitive identifiers only inside an event's detail view.
Grant the ACE permission only to staff who are authorized to view those values.

## Development

```sh
pnpm type-check
pnpm test
pnpm build
```

Run `pnpm --filter fivemesh-logs-viewer-prototype dev` for the local browser preview
with synthetic data. See the [viewer development guide](prototype/README.md) for
browser checks and screenshot capture.

## License

MIT
