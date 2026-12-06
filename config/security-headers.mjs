/** Static-shell and API policy. Development-only allowances support the workspace iframe/HMR. */
export function securityHeaders(development = false) {
  const clerk = "https://*.clerk.accounts.dev https://*.clerk.com";
  return {
    "Content-Security-Policy": [
      "default-src 'self'",
      `script-src 'self' ${clerk} https://challenges.cloudflare.com${development ? " 'unsafe-inline' 'unsafe-eval' https://replit.com https://*.replit.com https://*.replit.dev" : ""}`,
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' data: https://fonts.gstatic.com",
      "img-src 'self' data: blob: https:",
      `connect-src 'self' ${clerk} https://*.protect.clerk.com:* https://clerk-telemetry.com https://challenges.cloudflare.com${development ? " ws: wss: https://replit.com https://*.replit.dev https://*.replit.com" : ""}`,
      `frame-src 'self' ${clerk} https://challenges.cloudflare.com`,
      `frame-ancestors 'self'${development ? " https://replit.com https://*.replit.com https://*.replit.dev" : ""}`,
      "object-src 'none'", "base-uri 'self'", "form-action 'self'", "worker-src 'self' blob:", "manifest-src 'self'",
    ].join("; "),
    "Strict-Transport-Security": "max-age=31536000",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
  };
}
