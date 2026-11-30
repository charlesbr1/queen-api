# Local HTTP API

**English** · [Français](http-api.fr.md)

The HTTP service runs the configured generator and listens on `127.0.0.1`. A job references an existing photo on the server’s filesystem as an absolute path. The browser demo can use the same API from one explicitly allowed origin.

## Start the service

Complete the [generation setup](generation.md) before starting a job. Create a private token file owned by the account running the service. Its mode must be `0600`. This example creates a 64-character hexadecimal token without printing it.

```sh
mkdir -p .queen-local
(umask 077; node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))' > .queen-local/token)
npm run generator:api -- --manifest /path/to/manifest.local.json \
  --token-file .queen-local/token --port 8787 \
  --allowed-origin http://127.0.0.1:4173
```

Each job request uses `Authorization: Bearer <token>`. The allowed origin must match the origin of the browser page exactly. Port `0` selects an available loopback port.

## Jobs

| Request | Result |
| --- | --- |
| `POST /jobs` | Accepts JSON `{"photo":"/absolute/path/to/portrait.jpg"}` with `Content-Type: application/json`. Returns `202` and a job ID and status URL. |
| `GET /jobs?limit=…&before=…` | Lists retained jobs with bounded pagination. |
| `GET /jobs/{id}` | Reads status, filtered progress, and the output URL, byte length, and digest when available. |
| `DELETE /jobs/{id}` | Cancels a queued job or requests cancellation of an active one. |
| `GET /jobs/{id}/queen` | Retrieves the validated binary result when the job has a verified diagnostic archive. |

The queue can report `queued`, `running`, `cancelling`, `cancelled`, or `failed`. The complete generator returns a `diagnostic` job with an `output` object when the archive is available. That archive has passed transport and archive validation. Review the visual result in the player before relying on its appearance.

The service limits new work and concurrent reads. On download, it verifies the archived length and SHA-256 again. The example client verifies both values before supplying the bytes to the SDK. Retain job history and working inputs locally in the directories set up for the generation recipe. [HTTP client example](../examples/browser/jobs.mjs) · [Generation guide](generation.md)
