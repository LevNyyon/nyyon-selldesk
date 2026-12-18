// 'cloudflare:workers' here: a WorkerEntrypoint is a class that gets the context and env, as on Cloudflare
export class WorkerEntrypoint { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }

// Workers has crypto.subtle.timingSafeEqual; Node has it in node:crypto
import { timingSafeEqual } from 'node:crypto';
const view = b => b instanceof ArrayBuffer ? new Uint8Array(b) : new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
crypto.subtle.timingSafeEqual ??= (a, b) => { if (a.byteLength !== b.byteLength) throw new TypeError('Input buffers must have the same byte length'); return timingSafeEqual(view(a), view(b)); };
