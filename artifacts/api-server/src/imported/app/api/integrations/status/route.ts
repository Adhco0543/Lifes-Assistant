const NextResponse = Response;

export async function GET(request: Request) {
  const appUrl =
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    new URL(request.url).origin;

  const googleServerOAuthConfigured = Boolean(
    process.env.GOOGLE_CLIENT_ID?.trim() &&
    process.env.GOOGLE_CLIENT_SECRET?.trim() &&
    process.env.INTEGRATION_STATE_SECRET && process.env.INTEGRATION_TOKEN_SECRET
  );

  return NextResponse.json({
    google: {
      configured: googleServerOAuthConfigured,
      mode: googleServerOAuthConfigured ? "server-oauth" : "none",
      setupStatus: googleServerOAuthConfigured ? "ready" : "not set up yet",
      callbackUrl: appUrl + '/api/integrations/google/callback',
      services: ['drive', 'gmail', 'calendar', 'photos'],
    },
    github: {
      configured: Boolean(
        process.env.GITHUB_CLIENT_ID?.trim() &&
        process.env.GITHUB_CLIENT_SECRET?.trim() &&
        process.env.INTEGRATION_STATE_SECRET && process.env.INTEGRATION_TOKEN_SECRET
      ),
      callbackUrl: appUrl + '/api/integrations/github/callback',
      supportsPrivateRepositories: true,
    },
    providers: {
      microsoft: 'planned',
      dropbox: 'planned',
      apple: 'native-app-path',
    },
  });
}
