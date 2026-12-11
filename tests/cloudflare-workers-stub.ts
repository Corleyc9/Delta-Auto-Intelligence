/** Test stand-in for `cloudflare:workers`. runtimeEnv() returns this env object itself. */
export const env = (globalThis as { __payrollRuntimeEnv?: Record<string, unknown> }).__payrollRuntimeEnv;
