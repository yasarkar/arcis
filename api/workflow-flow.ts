// api/workflow-flow.ts
//
// Combined Vercel Workflow queue consumer & local dev flow endpoint.
// Exposed publicly in local dev at `/.well-known/workflow/v1/flow` via Vite
// middleware, and bound privately on Vercel via `experimentalTriggers` in `vercel.json`.

export { POST, GET, HEAD, OPTIONS } from './_workflow/flow.mjs'
