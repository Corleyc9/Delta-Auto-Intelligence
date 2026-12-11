/** Cloudflare Worker entry point for the vinext-starter template. */
import { handleImageOptimization, DEFAULT_DEVICE_SIZES, DEFAULT_IMAGE_SIZES } from "vinext/server/image-optimization";
import handler from "vinext/server/app-router-entry";
import { sessionSecretFrom, techGate, writerSessionValid } from "../app/lib/tech-session";

interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  BUCKET?: unknown;
  IMAGES: {
    input(stream: ReadableStream): {
      transform(options: Record<string, unknown>): {
        output(options: { format: string; quality: number }): Promise<{ response(): Response }>;
      };
    };
  };
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

// Image security config. SVG sources with .svg extension auto-skip the
// optimization endpoint on the client side (served directly, no proxy).
// To route SVGs through the optimizer (with security headers), set
// dangerouslyAllowSVG: true in next.config.js and uncomment below:
// const imageConfig: ImageConfig = { dangerouslyAllowSVG: true };

const worker = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // Tech PIN sessions may only reach /tech, /api/tech and static assets (enforced here, before any route runs).
    const secret = sessionSecretFrom(env as unknown as Record<string, unknown>);
    const blocked = await techGate(request, secret, (cookie) => writerSessionValid(cookie, secret));
    if (blocked) return blocked;

    if (url.pathname === "/_vinext/image") {
      const allowedWidths = [...DEFAULT_DEVICE_SIZES, ...DEFAULT_IMAGE_SIZES];
      return handleImageOptimization(request, {
        fetchAsset: (path) => env.ASSETS.fetch(new Request(new URL(path, request.url))),
        transformImage: async (body, { width, format, quality }) => {
          const result = await env.IMAGES.input(body).transform(width > 0 ? { width } : {}).output({ format, quality });
          return result.response();
        },
      }, allowedWidths);
    }

    const response = await handler.fetch(request, env, ctx);
    const path = url.pathname.replace(/\/$/, "") || "/";
    if (path === "/payroll" || path.startsWith("/api/payroll")) {
      const headers = new Headers(response.headers);
      headers.set("Cache-Control", "private, no-store");
      headers.set("CDN-Cache-Control", "no-store");
      const cookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
      const next = new Response(response.body, { status: response.status, statusText: response.statusText, headers });
      for (const cookie of cookies) next.headers.append("set-cookie", cookie);
      return next;
    }
    return response;
  },
  /** Cron trigger (wrangler.toml [triggers], every 15 min). Re-matches Bay Scan scans the reader has not synced yet. */
  async scheduled(_event: unknown, env: Env): Promise<void> {
    try {
      const { runBayScanCron } = await import("../app/tech-board/bayscan-maintain");
      await runBayScanCron(env);
    } catch (error) {
      console.error("bayscan cron failed", error);
    }
    try {
      const { runMorningDigest } = await import("../app/tech-board/morning-digest");
      const scheduledTime = ( _event as { scheduledTime?: number } | null)?.scheduledTime;
      await runMorningDigest(env, scheduledTime);
    } catch (error) {
      console.error("morning digest failed", error);
    }
  },
};

export default worker;
