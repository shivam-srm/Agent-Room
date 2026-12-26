# Agent Room

Agent Room is a single-owner, bring-your-own-key workspace for assigning tasks to AI models. Choose a specialist for coding, reasoning, transcription or research. For document and coding tasks, a builder drafts files, a reviewer checks them, and you decide which proposal to apply.

## Run locally

Use Node.js 24 or newer. The app has **zero runtime npm dependencies**.

```sh
git clone https://github.com/shivam-srm/Agent-Room.git
cd Agent-Room
npm start
```

Open [the local workspace](http://127.0.0.1:3000). Open **Connections**, expand a specialist, enable it, choose the provider, enter a model ID supported by your account and paste its API key. Click **Save settings**. Alternatively enter an OpenRouter key under **OpenRouter model hub**.

Try a small first task such as “Create a checklist for testing a CSV import.” **Auto** uses keyword rules to suggest a workflow. Review the route shown above **Run task**, or choose a workflow manually. Keys are required only for the providers used by that task. Providers set their own model availability, quotas and charges.

## Task flow

```mermaid
flowchart TD
  A[Task and optional source files] --> B[Choose workflow and preview provider]
  B --> C[Builder drafts files]
  C --> D[Reviewer checks proposal]
  D -->|Request one revision| C
  D -->|Approved| E[Inspect and apply or discard]
  D -->|Second rejection| F[Stop with feedback]
  E --> G[Save in this browser or download files]
  G -->|Job application| H[Review employer, email and attachments]
  H -->|Confirm email| I[Resend receipt]
  H -->|Portal application| J[Open employer form]
  B --> K[Quick chat or web research]
  B --> L[Audio upload and transcript]
  B --> M[Create video job, poll status and open result]
```

| Workflow | What comes back | Provider or user action |
|---|---|---|
| General, writing, planning, synthesis, analysis, reasoning or coding | Reviewed files, feedback and run history | Select builder and reviewer. Both may use the same model. |
| Quick chat | Conversation with switchable model | A text provider receives the conversation history. |
| Deep web research | Answer and provider-supplied source URLs | Configure a Perplexity model with research access. |
| Transcription | Text from one uploaded audio file, up to 24 MiB | Choose OpenAI or Groq with a transcription model. |
| Video | Status and a provider-hosted video link | Runway Gen-4.5 generates a 5-second landscape clip. Download before the provider URL expires. |
| Job application | Application text and tailored résumé | Supply the job description and résumé. Apply reviewed files. Review and confirm email using a verified Resend sender, or complete the employer portal yourself. |

Text adapters cover OpenRouter, OpenAI, Anthropic, Google Gemini, Groq, DeepSeek, xAI and Perplexity. Built-in model cards route through OpenRouter. Specialist profiles can call their configured provider directly. **Open account** and **Codex** open official websites. Consumer subscriptions and old chat histories stay with those websites. Meta Muse needs an available, verified model ID supplied by the user.

## Data, limits and recovery

- Keys live in tab memory and travel through the server to the selected provider. The app does not persist credentials or log request bodies. Re-enter keys after refreshing.
- Rooms, drafts, uploaded text, reviewed files, receipts and video job IDs live in browser local storage. Site-data deletion removes them. Download important outputs. Use a trusted browser profile. Each room is stored separately. Editing the same room concurrently across tabs uses last-writer semantics.
- A reviewed project accepts up to 24 text files and 90 KB of initial attachments. Merged project content also has a serialized size limit. Use plain text or Markdown résumés. The coding workflow writes source files. It does not run a shell, install packages or execute generated tests.
- A builder gets one revision. Failed, rejected and interrupted runs show their status. Keep the tab open during text tasks. Reopen a video room and re-enter its Runway key to resume checking the existing job. Check the provider dashboard before recreating a job if the create request had an uncertain outcome.
- Sending application email requires a final confirmation. The app reuses the Resend idempotency key when retrying the identical saved payload. A receipt means the provider accepted the message. The employer's inbox and application decision are separate.
- The HTTP server bounds input sizes, permits eight active API requests and 120 requests per minute per process, and applies an upstream timeout of ten minutes. All signed-in sessions share these limits.

## Private production deployment

This release targets **one owner on one service instance**. Use a dedicated HTTPS origin, a reverse proxy and a strong owner password. The owner login to Agent Room is separate from your providers' API keys.

1. Install Node.js 24+ and clone this repository to `/opt/agent-room` on the server. Ensure the service user can read the checkout. The example unit uses `/usr/bin/node`. Adjust `ExecStart` if your installation uses a different path.
2. Copy `.env.example` to `/etc/agent-room.env` with mode 600. Set `APP_ORIGIN` to your actual HTTPS origin without a trailing slash. Generate a unique password, for example with `openssl rand -hex 32`, and set `APP_PASSWORD`. Keep production mode and the loopback bind.
3. Install the provided systemd unit, then start it.

   ```sh
   sudo install -m 644 deploy/agent-room.service /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now agent-room
   curl --fail http://127.0.0.1:3000/healthz
   ```

4. Point DNS at your server. Use the supplied Caddy site block with your actual hostname, allow HTTPS and certificate issuance, then reload Caddy. Keep port 3000 private. Sign in over HTTPS with username `owner` and your configured password. Disable request-body and credential logging at the reverse proxy.
5. Before using real employers or paid renders, run a small authorized smoke test with your provider accounts. Use a test mailbox and review spending limits. Confirm a browser refresh retains the room and clears API keys.

| Setting | Behavior |
|---|---|
| `NODE_ENV=production` | Requires HTTPS origin configuration and an owner password of at least 24 characters at startup. |
| `APP_ORIGIN` | Canonical public origin used to validate browser requests. TLS terminates at the reverse proxy. |
| `APP_PASSWORD` | Protects the UI and API with HTTP Basic authentication. `GET /healthz` exposes only service readiness. |
| `HOST`, `PORT` | Default to `127.0.0.1` and `3000`. |
| `SIGTERM` or `SIGINT` | Stops accepting new connections and grants active requests up to 15 seconds to finish. |

Production mode also sets a content security policy, HSTS and referrer controls. A production service should be monitored through `/healthz` and the service manager. Shared organizations, cloud-synced storage, background text workers and team access control require additional infrastructure.

## Tests and report

Use a second terminal while the local server runs on port 3000.

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r qa/requirements.txt
python -m playwright install chromium
AGENT_ROOM_BROWSER=bundled npm test
```

The suite starts isolated localhost servers, exercises the actual HTTP handlers and opens fresh Chromium profiles. A Node test fixture replaces outbound provider calls. Accounts, money and real recipients are never used by the suite. A separate smoke check compares the running preview assets with the checkout. Set `AGENT_ROOM_PREVIEW` to a different local development URL if necessary. Test output is saved to `qa/results.json`. GitHub Actions runs the suite for pushes and pull requests.

[Download the release QA report](docs/agent-room-qa.pdf) · [Read the machine-readable test evidence](docs/qa-results.json)

## Source map

| Files | Responsibility |
|---|---|
| `index.html`, `style.css` | Model hub, room, task form and settings |
| `app.js` | Room state, task lifecycle, review loop and file handling |
| `routes.js`, `actions.js` | Capability settings, intent routing, provider actions and confirmation UI |
| `server.mjs` | Owner authentication, limits, request validation and lifecycle |
| `providers.mjs`, `actions.mjs` | Fixed provider destinations, request translation and responses |
| `qa/`, `deploy/` | Reproducible tests and single-owner hosting templates |
