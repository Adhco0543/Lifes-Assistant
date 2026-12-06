import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";
import importedRouter from "./routes/imported";
import { clerkMiddleware } from "@clerk/express";
import { publishableKeyFromHost } from "@clerk/shared/keys";
import { CLERK_PROXY_PATH, clerkProxyMiddleware, getClerkProxyHost } from "./middlewares/clerkProxyMiddleware";
import { requireSession } from "./lib/request-session";
import documentRouter from "./routes/documents";
import { DocumentStoreError } from "./lib/document-store";
import assistantRouter from "./routes/assistant";
import accountRouter from "./routes/account";
import conversationRouter from "./routes/conversations";
import lifeRouter from "./routes/life";
import stage4Router from "./routes/stage4";
import { AccountDeletionError } from "./lib/account-lifecycle";
import { securityHeaders } from "../../../config/security-headers.mjs";

const app: Express = express();
app.use((_req, res, next) => { res.set(securityHeaders(process.env.NODE_ENV !== "production")); next(); });

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(CLERK_PROXY_PATH, clerkProxyMiddleware());
app.use(cors({ credentials: true, origin: false }));
app.use(
  clerkMiddleware((req) => ({
    publishableKey: publishableKeyFromHost(
      getClerkProxyHost(req) ?? "",
      process.env.CLERK_PUBLISHABLE_KEY,
    ),
  })),
);
app.use("/api", requireSession);
app.use("/api", express.json({ limit: "4mb", type: "application/json" }), documentRouter, assistantRouter, accountRouter, conversationRouter, lifeRouter, stage4Router);
app.use("/api", express.raw({ type: () => true, limit: "26mb" }), importedRouter);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use("/api", router);
app.use(((error, _req, res, _next) => {
  if (error instanceof DocumentStoreError || error instanceof AccountDeletionError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  logger.error({ kind: error instanceof Error ? error.name : "unknown" }, "API request failed");
  if ((error as { type?: string }).type === "entity.too.large") {
    res.status(413).json({ error: "Upload is too large. Chat attachments have a combined 2.4 MB limit; audio has a 25 MiB limit." });
    return;
  }
  res.status(503).json({ error: "Your workspace is temporarily unavailable. Please retry." });
}) as express.ErrorRequestHandler);

export default app;
