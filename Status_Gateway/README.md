# Status Gateway

Cloudflare Worker that forwards registered device status requests to their
status APIs through Cloudflare VPC Service bindings.

## Local configuration

1. Copy `src/devices.example.js` to `src/devices.local.js` and replace the
   example device ID, Tailscale address, API path, and binding name.
2. Copy `wrangler.local.example.toml` to `wrangler.local.toml`. Set the Worker
   name and each VPC Service `service_id`, and keep every `binding` name
   aligned with the device registry. Both local files are ignored by Git.
3. Install dependencies with `npm ci` (Node 22.19 or newer).

`wrangler.toml` and `src/devices.js` contain documentation-only values and do
not identify or connect to real infrastructure. They deploy a separate Worker
named `status-gateway-example`. `npm run deploy` always uses
`wrangler.local.toml`, whose entry point `src/index.local.js` reads
`src/devices.local.js`. Before deploying, verify that only the intended VPC
services and device addresses are configured.

`npm test` runs the unit tests.

## API

- `GET /device/{device-id}/status` forwards to that device's configured status
  API.
- Unknown paths or device IDs return `404`; methods other than `GET` return
  `405`; an upstream connection failure returns `502`, and a device that does
  not answer within 5 seconds returns `504`.
- Responses are not cached.

Deploy with `npm run deploy` after configuring the Worker name, VPC bindings,
and device registry for the target Cloudflare account.
