import type { FastifyInstance } from "fastify";
import { authLoginSchema, themeSettingsSchema } from "@mfm/shared";
import type { AppContext } from "../app-context.js";

const cookieName = "mfm_session";

const resolveCookieSecure = (): boolean => {
  if (process.env.COOKIE_SECURE !== undefined) {
    return process.env.COOKIE_SECURE === "true";
  }
  return process.env.NODE_ENV === "production";
};

export const registerAuthRoutes = (app: FastifyInstance, ctx: AppContext): void => {
  const cookieSecure = resolveCookieSecure();

  app.post("/api/auth/login", async (request, reply) => {
    const parsed = authLoginSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ ok: false, error: parsed.error.message });
    }

    try {
      const ip = request.ip;
      const result = ctx.authService.login({ ...parsed.data, ip });
      reply.setCookie(cookieName, result.sessionId, {
        path: "/",
        httpOnly: true,
        sameSite: "lax",
        secure: cookieSecure,
        expires: new Date(result.expiresAt)
      });
      return { ok: true, data: { username: parsed.data.username } };
    } catch (error) {
      const message = error instanceof Error ? error.message : "AUTH_ERROR";
      if (message.startsWith("RATE_LIMIT:")) {
        const retryAfterSec = Number(message.split(":")[1] ?? "60");
        return reply
          .status(429)
          .header("Retry-After", String(retryAfterSec))
          .send({ ok: false, error: `Too many attempts. Try again in ${retryAfterSec}s.` });
      }
      return reply.status(401).send({ ok: false, error: "Invalid credentials" });
    }
  });

  app.post("/api/auth/logout", async (request, reply) => {
    const sessionId = request.cookies[cookieName];
    ctx.authService.logout(sessionId);
    reply.clearCookie(cookieName, { path: "/" });
    return { ok: true, data: true };
  });

  app.get("/api/auth/me", async (request, reply) => {
    const session = ctx.authService.validateSession(request.cookies[cookieName]);
    if (!session) {
      return reply.status(401).send({ ok: false, error: "Unauthorized" });
    }
    return {
      ok: true,
      data: {
        username: session.username,
        theme: { mode: ctx.authService.getThemeMode() }
      }
    };
  });

  app.patch("/api/settings/theme", async (request, reply) => {
    const parsed = themeSettingsSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ ok: false, error: parsed.error.message });
    }
    ctx.authService.setThemeMode(parsed.data.mode);
    return { ok: true, data: parsed.data };
  });
};
