# Development guide

## Project structure

- `index.html`, `styles.css`, and `app.js` implement the public status page.
- `functions/_middleware.js` redirects `*.pages.dev` requests to `status.jyc8369.dev`.
- `functions/api/devices/[device]/status.js` exposes public status reports for `proxy-server-1`, `device-b`, and `device-c` through the `STATUS_GATEWAY` service binding.
- `Status_Gateway/` is the Cloudflare Worker behind the `STATUS_GATEWAY` binding; see its [README](../Status_Gateway/README.md).
- `test/` holds the unit tests for the page and the Pages Function.
- `_headers` defines the static response security headers and Content Security Policy.

The browser requests each device report from `/api/devices/{device}/status`. Successful reports provide CPU usage (`null` until the device has its first sample, shown as a dash) and uptime. The function caches successful reports for 15 seconds; the page refreshes its checks every 30 seconds.

## Local development and checks

`npm test` in the repository root runs the tests for `app.js` and the Pages Function; `npm test` in `Status_Gateway` runs the gateway tests. They use `node:test` and need no dependencies; the gateway's Wrangler tooling needs Node 22.19 or newer. The repository has no build step and no local preview procedure.

The function rejects a device report whose `collected_at` is missing or older than 60 seconds, so frozen data shows as unavailable. It limits the gateway call to 7 seconds, and the page limits each request to 10 seconds.

## Production deployment

The verified Cloudflare Pages project serves the repository root with no build command. Its production branch is `main`, and its production `STATUS_GATEWAY` service binding points to the `status-gateway` service in the production environment. A GitHub push to `main` starts a production Pages deployment; this behavior was confirmed by a successful deployment after a push.

The production status page is [status.jyc8369.dev](https://status.jyc8369.dev). No downloadable GitHub Release has been confirmed; see the [Releases page](https://github.com/jyc8369/Website_Status/releases) for any future releases.
