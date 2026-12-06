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

const app: Express = express();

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
app.use("/api", express.json({ limit: "1mb", type: "application/json" }), documentRouter);
app.use("/api", express.raw({ type: () => true, limit: "25mb" }), importedRouter);
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use("/api", router);
app.use(((error, _req, res, _next) => {
  if (error instanceof DocumentStoreError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  logger.error({ err: error }, "API request failed");
  res.status(500).json({ error: "Request could not be completed." });
}) as express.ErrorRequestHandler);

export default app;
