# Gwen Remote Dashboard

Cloud-hosted Gwen Home dashboard using **Netlify + Supabase + EMQX Cloud**. The design intentionally follows the existing Room ESP dashboard in `Smart_home/esp_smarthome/web`: navy background, dark appliance cards, cyan branding, green switches, animated fan/light visuals, and the same room controls.

## Included features

- Username-only owner login (one manually provisioned Supabase Auth user; no sign-up or password-reset UI).
- Persistent browser session using Supabase Auth refresh tokens and `localStorage`; the owner logs out explicitly.
- Separate device routes: `/devices/portico` and `/devices/room`.
- Portico: authenticated browser → Supabase Edge Function → EMQX Cloud REST Publish API → existing Portico ESP MQTT subscription (or Local LAN via Room ESP gateway).
- Room: authenticated browser → Supabase Edge Function (`room-command`) → EMQX Cloud REST Publish API → Room ESP MQTT subscription, **and** Local LAN direct to Room ESP `192.168.1.50` (which also proxies local Portico requests to `192.168.1.51`).
- Live status (Portico & Room): EMQX Data Integration HTTP rules (`gwen/devices/+/state`, `gwen/devices/+/availability`, `gwen/devices/+/ack`) → `emqx-webhook` Edge Function → Postgres → Supabase Realtime.
- The existing Room ESP's own local dashboard (`http://192.168.1.50/`) remains intact.

## Architecture

```text
                         NETLIFY (HTTPS)
                    Gwen React/Vite Dashboard
                              |
                +-------------+-------------+
                |                           |
          Portico page                  Room page
                |                           |
        Supabase Edge Function        Browser Local Network Access
        (authenticated owner)          permission + direct HTTP
                |                           |
        EMQX REST Publish API          Home Wi-Fi router
                |                           |
           EMQX Cloud                  Room ESP 192.168.1.50
                |                      existing REST + SSE remain
         Portico ESP-01
          MQTT/TLS 8883
                |
          STM8 / relays

EMQX state / availability / ack
                |
        EMQX HTTP Server connector
                |
       Supabase Edge Function webhook
                |
         Supabase Postgres
                |
         Supabase Realtime
                |
          Portico page
```

The browser never receives an EMQX API secret, MQTT password, Supabase secret/service-role key, or webhook secret.

---

## 1. Run locally

Requirements: Node.js 20.19+ or 22.12+, npm, and a Supabase project.

```bash
npm install
cp .env.example .env.local
```

Set `.env.local`:

```env
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_SUPABASE_PUBLISHABLE_KEY
VITE_ROOM_ESP_BASE_URL=http://192.168.1.50
```

Then:

```bash
npm run dev
```

For local development, the Room ESP request may not trigger Chrome's public-to-local network permission prompt when the page is served from localhost. Test the deployed HTTPS site as well.

## 2. Supabase project and single-owner authentication

### 2.1 Create exactly one Auth user

1. Create a Supabase project.
2. In **Authentication → Sign In / Providers** (or the project's Auth settings), disable **Allow new users to sign up**. Do not enable anonymous sign-in or social providers for this owner-only dashboard.
3. In **Authentication → Users**, manually create one confirmed user with an internal email address and a strong password. The dashboard never displays or asks for this email.
4. Copy that user's UUID.
5. Use the private email only in the `OWNER_AUTH_EMAIL` Edge Function secret and the UUID in `OWNER_AUTH_USER_ID`.

The UI asks for a username and password. The `owner-login` Edge Function checks the configured `OWNER_USERNAME`, maps it to the private Supabase Auth email, and delegates password verification to Supabase Auth. Supabase Auth stores the password hash; this project does not create or maintain a custom password-hash table.

### 2.2 Persistent session behavior

The frontend enables:

```ts
persistSession: true,
autoRefreshToken: true,
detectSessionInUrl: false,
storage: window.localStorage
```

This keeps the owner signed in across browser restarts and refreshes access tokens automatically. In Supabase **Authentication → Settings → Sessions**, leave time-boxed session lifetime and inactivity timeout disabled if you want the session to remain active until explicit logout. No web session can be guaranteed literally forever: Supabase can revoke refresh tokens, and the user can clear browser storage or sign out. Do not disable token validation.

### 2.3 Create database tables

Open Supabase **SQL Editor** and run:

`supabase/migrations/0001_gwen_dashboard.sql`

It creates:

- `device_status`: latest Portico online state, network data and relays.
- `device_events`: received state, availability and acknowledgement events.
- `command_history`: command publish and acknowledgement history.

RLS is enabled. Authenticated browser sessions can only read rows belonging to the configured owner UUID. Writes are made by trusted Edge Functions using the server-side secret/service-role key. The three tables are added to Supabase Realtime.

> The migration's three `ALTER PUBLICATION` statements are intended to be run once on a new project. If Supabase reports that a table is already part of `supabase_realtime`, remove only that duplicate `ADD TABLE` line and rerun the remaining statements.

### 2.4 Configure Edge Function secrets

Install the Supabase CLI, authenticate, and link the project:

```bash
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase db push
```

Create a Deployment API Key in the EMQX Cloud deployment Overview page. This is **not** the ESP MQTT username/password and is not the EMQX dashboard login.

Generate a webhook secret:

```bash
openssl rand -hex 32
```

Set function secrets. Replace every placeholder; do not commit these values:

```bash
supabase secrets set \
  OWNER_USERNAME="your-dashboard-username" \
  OWNER_AUTH_EMAIL="the-private-email-of-the-single-supabase-auth-user" \
  OWNER_AUTH_USER_ID="the-supabase-auth-user-uuid" \
  APP_ORIGINS="https://YOUR-SITE.netlify.app" \
  EMQX_API_BASE="https://gf1191f6.ala.asia-southeast1.emqxsl.com:8443/api/v5" \
  EMQX_API_KEY="YOUR_EMQX_DEPLOYMENT_API_KEY" \
  EMQX_API_SECRET="YOUR_EMQX_DEPLOYMENT_API_SECRET" \
  EMQX_WEBHOOK_SECRET="THE_RANDOM_WEBHOOK_SECRET" \
  SUPABASE_ANON_KEY="YOUR_SUPABASE_PUBLISHABLE_OR_LEGACY_ANON_KEY"
```

The Supabase CLI/runtime normally injects `SUPABASE_URL` and the secret/service-role key. The functions support the current `SUPABASE_PUBLISHABLE_KEYS` / `SUPABASE_SECRET_KEYS` environment maps and legacy `SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY` variables. The explicit `SUPABASE_ANON_KEY` secret above ensures the username-login function can call Supabase Auth across project configurations.

Deploy:

```bash
supabase functions deploy owner-login --no-verify-jwt
supabase functions deploy portico-command
supabase functions deploy room-command
supabase functions deploy emqx-webhook --no-verify-jwt
```

Only `owner-login` and `emqx-webhook` are public at the Supabase gateway. `owner-login` is protected by the configured single username and Supabase Auth password verification. `emqx-webhook` is protected by the long random `x-gwen-hook-secret` header. `portico-command` requires a valid Supabase user JWT and checks the owner UUID again inside the function.

---

## 3. EMQX Cloud configuration for Portico

The Portico firmware remains unchanged. It uses:

```text
Broker:    gf1191f6.ala.asia-southeast1.emqxsl.com
MQTT TLS:  8883
Client ID: gwen-portico-esp01
Username:  ashraq
```

Topics:

```text
gwen/devices/portico/command
gwen/devices/portico/state
gwen/devices/portico/availability
gwen/devices/portico/ack
```

The command Edge Function publishes to EMQX's `POST /publish` Message Publishing API with QoS 1 and `retain:false`. It uses the EMQX Deployment API Key/Secret over HTTPS. See [EMQX Message Publishing API](https://docs.emqx.com/en/cloud/latest/api/publish_v5.html).

### 3.1 Keep the ESP authorization rules as they are

The ESP account should retain:

| Topic | Action | Permission |
|---|---|---|
| `gwen/devices/portico/command` | Subscribe | Allow |
| `gwen/devices/portico/state` | Publish | Allow |
| `gwen/devices/portico/availability` | Publish | Allow |
| `gwen/devices/portico/ack` | Publish | Allow |

Keep the All Users `#` deny fallback.

### 3.2 Set up one HTTP connector and three forwarding rules

In EMQX **Data Integration**, create one HTTP Server connector pointing to:

```text
https://YOUR_PROJECT_REF.supabase.co/functions/v1/emqx-webhook
```

Add headers:

```text
Content-Type: application/json
x-gwen-hook-secret: THE_SAME_RANDOM_SECRET_AS_EMQX_WEBHOOK_SECRET
```

Use the same connector for three rules. Each rule uses HTTP `POST` to the connector URL.

**Rule 1 — state**

```sql
SELECT topic, payload, qos, clientid, timestamp
FROM "gwen/devices/portico/state"
```

Body template:

```json
{"topic":"${topic}","payload":${payload},"qos":${qos},"clientid":"${clientid}","timestamp":${timestamp}}
```

**Rule 2 — availability**

```sql
SELECT topic, payload, qos, clientid, timestamp
FROM "gwen/devices/portico/availability"
```

Body template:

```json
{"topic":"${topic}","payload":"${payload}","qos":${qos},"clientid":"${clientid}","timestamp":${timestamp}}
```

**Rule 3 — acknowledgement**

```sql
SELECT topic, payload, qos, clientid, timestamp
FROM "gwen/devices/portico/ack"
```

Body template:

```json
{"topic":"${topic}","payload":${payload},"qos":${qos},"clientid":"${clientid}","timestamp":${timestamp}}
```

The webhook accepts a JSON object or JSON-encoded payload for state and acknowledgements, and plain text `online` / `offline` for availability. Confirm each rule's HTTP action succeeds in EMQX Diagnostics/Logs and that new events appear in `public.device_events`. A state event should update `public.device_status`.

Your Serverless plan's connector/rule allowances should be checked in the current deployment console. This design uses one connector and three rules. It does not need a rule for inbound commands.

### 3.3 Important Portico command behavior

The existing firmware expects exactly:

```json
{"commandId":"generated-uuid","relay":1,"state":true}
```

The dashboard sends a unique command ID for each request. Relay commands are never retained. The firmware's acknowledgement contains `commandId`, `accepted`, `relay`, `state`, and `hardwareFeedbackAvailable`. The STM8 does not return physical contact feedback, so the UI displays the ESP's persisted commanded state, not independently measured relay feedback.

---

## 4. Netlify deployment

1. Push this project to a GitHub repository (or upload the project folder to a new repo).
2. In Netlify, choose **Add new site → Import an existing project** and select the repository.
3. Build command: `npm run build`.
4. Publish directory: `dist`.
5. Add these environment variables in Netlify **Site configuration → Environment variables**:

   ```env
   VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
   VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_SUPABASE_PUBLISHABLE_KEY
   VITE_ROOM_ESP_BASE_URL=http://192.168.1.50
   ```

6. Deploy. Add the final deployed origin to Supabase `APP_ORIGINS` and redeploy the functions if the origin changed.

`netlify.toml` provides SPA routing and the Local Network Access Permissions-Policy header.

---

## 5. Room ESP local control and browser permission

The hosted Room page uses the existing Room ESP API exactly as found in `Smart_home/esp_smarthome/webserver.cpp`:

| Method | Path | Request |
|---|---|---|
| GET | `/status` | Fetch current room state |
| POST | `/toggle` | URL-encoded `d=main`, `tube`, `plug` or `fan` |
| POST | `/speed` | URL-encoded `v=0..100` |
| POST | `/cooler` | URL-encoded `v=0`, `1` or `2` |

The page uses `http://192.168.1.50` by default and polls `/status` every four seconds after connection. It does not run the first local request automatically on page load: the owner presses **Connect to room**, which is the user gesture needed for the browser's Local Network Access permission prompt.

Current Chrome requires public websites to run in a secure context (`https://`) and gates requests to private LAN addresses behind Local Network Access permission. The code declares `targetAddressSpace: 'local'` on the fetch requests. See [Chrome Local Network Access guidance](https://developer.chrome.com/docs/modern-web-guidance/guides/security/local-network-access).

### Room ESP CORS hardening (recommended before publishing)

The repository version currently sets:

```cpp
DefaultHeaders::Instance().addHeader(
    "Access-Control-Allow-Origin",
    "*"
);
```

After your Netlify site name is fixed, change `*` to the exact production origin, for example:

```cpp
DefaultHeaders::Instance().addHeader(
    "Access-Control-Allow-Origin",
    "https://YOUR-SITE.netlify.app"
);
```

The Room page uses simple `GET` and `application/x-www-form-urlencoded` `POST` requests, so it does not need a JSON preflight. Keep the room ESP port accessible only on your trusted home LAN; do not port-forward it. The existing Room API currently has no authentication, so the CORS restriction and LAN boundary are important. The Room ESP's own dashboard stays embedded and continues working independently.

If the browser blocks access, check that the phone/laptop is on the home Wi-Fi, the Room ESP is reachable at `192.168.1.50`, and the browser's site permission for **Local network** is allowed. Chrome LNA behavior is browser/version dependent; Safari and Firefox may behave differently.

---

## 6. Routes and controls

- `/login` — username and password only. No sign-up, no email field, no forgot-password flow.
- `/devices/portico` — Gate Light, Tube Light 1, Tube Light 2 and Bulb, controlled through cloud MQTT.
- `/devices/room` — Master Switch, Tube Light, Plug Point, Fan, fan speed and Mini Cooler, controlled through local Room ESP REST.

The old Room ESP-hosted dashboard remains available directly at `http://192.168.1.50/`. It is not embedded or replaced by this website.

## 7. Validation and limitations

Run:

```bash
npm install
npm run typecheck
npm run build
```

The source is designed around the existing repository APIs and Portico firmware protocol. It has not been flashed to either ESP and requires your own Supabase project, EMQX API key, EMQX HTTP connector/rules and Netlify environment values before end-to-end operation.

The Supabase login has persistent refresh-token behavior, not a mathematically unlimited session. Supabase can revoke refresh tokens. Do not implement a custom password table or store a password hash yourself; Supabase Auth already securely verifies and hashes passwords.
