// The server reads process.env at call time; the browser has no process.
;(globalThis as any).process = (globalThis as any).process || { env: {} }
;(globalThis as any).process.env = { TEMPO_LOCAL_MODE: 'true', NODE_ENV: 'production', ...(globalThis as any).process.env }
export {}
