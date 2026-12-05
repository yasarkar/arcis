// scripts/build-workflows.mjs
//
// Compiles `workflows/` using `@workflow/builders` into `api/_workflow/` so
// Vercel Serverless Functions (`api/workflow-flow.ts` + `api/bridge.ts`) and
// Vite dev middleware work without replacing the project's Vite + `api/` stack.

import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { BaseBuilder } from '@workflow/builders'

class ApiWorkflowBuilder extends BaseBuilder {
  async build() {
    const outDir = resolve(this.config.workingDir, 'api/_workflow')
    await mkdir(outDir, { recursive: true })

    // Remove legacy step bundle if present from older SDK versions.
    await rm(join(outDir, 'step.mjs'), { force: true })

    const inputFiles = await this.getInputFiles()
    const tsconfigPath = await this.findTsConfigPath()

    await this.createCombinedBundle({
      inputFiles,
      stepsOutfile: join(outDir, '__step_registrations.mjs'),
      flowOutfile: join(outDir, 'flow.mjs'),
      tsconfigPath,
      format: 'esm',
      bundleFinalOutput: true,
    })

    await this.createClientLibrary()

    // TypeScript declarations (.d.mts for .mjs under NodeNext) so `tsc -p tsconfig.api.json` validates `api/workflow-flow.ts` & `api/bridge.ts`.
    await writeFile(
      join(outDir, 'flow.d.mts'),
      [
        'export declare const POST: (req: Request) => Promise<Response>;',
        'export declare const GET: (req: Request) => Promise<Response>;',
        'export declare const HEAD: (req: Request) => Promise<Response>;',
        'export declare const OPTIONS: (req: Request) => Promise<Response>;',
        '',
      ].join('\n')
    )

    await writeFile(
      join(outDir, 'client.d.mts'),
      [
        "import type { BridgeDeliveryProbeResult, BridgeDeliveryWorkflowInput } from '../../workflows/bridgeDeliverySteps.js';",
        'export declare const bridgeDeliveryWorkflow: ((input: BridgeDeliveryWorkflowInput) => Promise<BridgeDeliveryProbeResult>) & { workflowId?: string };',
        '',
      ].join('\n')
    )
  }
}

const workingDir = process.cwd()
const builder = new ApiWorkflowBuilder({
  dirs: ['workflows'],
  workingDir,
  buildTarget: 'standalone',
  stepsBundlePath: 'api/_workflow/__step_registrations.mjs',
  workflowsBundlePath: 'api/_workflow/flow.mjs',
  webhookBundlePath: 'api/_workflow/webhook.mjs',
  clientBundlePath: 'api/_workflow/client.mjs',
  suppressCreateWorkflowsBundleWarnings: false,
})

await builder.build()
console.log('[build-workflows] Compiled workflows into api/_workflow/')
