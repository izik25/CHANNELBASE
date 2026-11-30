import { z } from "zod";

// Zod probes `Function("")` to decide whether it may compile fast parsers. In the browser the
// web app's Content-Security-Policy forbids eval, so the probe fails and logs a CSP violation on
// every page. Tell Zod up front not to try; servers keep the faster path.
if ("window" in globalThis) z.config({ jitless: true });
