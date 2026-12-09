# Thread browser transport

## Evidence and decision

Investigated T3 Code at local commit `1e771a25215f4e6de0690d654f563a6020bf4656` in `/home/tomas/projects/t3code`, and its public repository https://github.com/pingdotgg/t3code.

- Desktop embeds a sandboxed native guest. Its CDP relay allows agents and streamed viewers to operate that guest: [DesktopBrowserHost.ts](https://github.com/pingdotgg/t3code/blob/1e771a25215f4e6de0690d654f563a6020bf4656/apps/desktop/src/preview/DesktopBrowserHost.ts), [WebviewPreferences.ts](https://github.com/pingdotgg/t3code/blob/1e771a25215f4e6de0690d654f563a6020bf4656/apps/desktop/src/preview/WebviewPreferences.ts).
- Server browsers stream CDP screencast frames, acknowledge even discarded frames, bound viewer queues, reduce motion quality, and refine a settled page: [ServerBrowser.ts](https://github.com/pingdotgg/t3code/blob/1e771a25215f4e6de0690d654f563a6020bf4656/apps/server/src/preview/ServerBrowser.ts), especially `startScreencast` and viewer output handling around lines 2490–2640.
- Remote input describes mouse down/move/up, wheel, keys, text and CSS viewport coordinates: [serverBrowserStream.ts](https://github.com/pingdotgg/t3code/blob/1e771a25215f4e6de0690d654f563a6020bf4656/packages/client-runtime/src/preview/serverBrowserStream.ts).

AI Hub currently runs the same Next frontend in a web browser and in an Electron wrapper. Its MCP controls server-owned Playwright contexts. Use CDP streaming for both clients now, rather than introducing a second Electron-owned browser and a new MCP relay. This preserves thread/workspace isolation and agent permissions. It does not claim native Electron rendering parity.

## Implementation

`GET /api/threads/:id/browser?stream=1` is an authenticated SSE connection through the existing workspace middleware. It carries lossless PNG frames and CSS viewport state. Capture runs outside the ordered MCP/action queue. The source retains one queued frame plus the latest pending frame, always acknowledges Chromium, and detaches its CDP session when cancelled or closed. Workspace membership is rechecked on frames and on the 15-second heartbeat.

Motion frames come directly from CDP, without the former 500 ms polling delay or JPEG quality 70 artifacts. After 120 ms without a changed frame, `Page.captureScreenshot` supplies a PNG with an explicit 2× clip scale. Actual PNG dimensions are tested because Chromium's screencast alone initially reports CSS dimensions even with a DPR 2 context. The HiDPI still is discarded if a newer frame arrives during capture.

The UI disconnects capture when collapsed, unmounted, or the document is hidden. EventSource reconnects on transport failure. Manual actions retain their ordering, pointer moves coalesce while a request is pending, and mouse down/up plus pointer capture support hover and dragging. Tab is forwarded into the shared page. Agent screenshot responses retain their existing JPEG contract.

## Verification

Node 24.18.0, isolated dev data, Next dev on port 4391, local HTML fixture on port 4392. Inherited production/Next private environment variables were removed before starting dev.

- `test/thread-browser.test.ts`: real Chromium, lossless PNG signature, 640×480 CSS viewport produces a 1280×960 still, pointer/text input, isolation and MCP permissions. One measured input-to-next-frame run took 28 ms, with a regression threshold of 500 ms. This is a local service measurement, not a network or end-to-end rendering SLA.
- `test/thread-browser-http.test.ts`: stream content and cancellation, invalid credentials and missing threads, existing HTTP/MCP isolation.
- Browser UI: 958×1362 image displayed at 479×681 CSS pixels; typed `Tomáš test`; hover on the target button; wheel moved the target page to scrollY 363 and back; collapse/reopen restored the viewer.
- Typecheck, lint, production build and packaging pass. All 178 tests pass; 5 existing tests skipped.

## Limits

PNG favors crisp local text over bandwidth. Animated or photographic pages can use more CPU and network than T3's adaptive JPEG transport. Motion can be CSS resolution until the page settles; the refinement is fixed at 2× rather than following arbitrary display density. The browser remains on the AI Hub server, so localhost inside it refers to that server, including when a worker runs elsewhere. Clipboard text works; native browser menus, file upload/download UI and native desktop IME behavior are outside this change.
