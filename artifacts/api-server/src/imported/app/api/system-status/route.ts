const NextResponse = Response;
import { verifyFirebaseRequest } from '../../../lib/serverAuth';

export async function GET(request: Request) {
  if (!(await verifyFirebaseRequest(request))) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  const result = {
    app: { ready: true },
    auth: { configured: Boolean(process.env.CLERK_SECRET_KEY), provider: "Replit-managed Clerk" },
    ai: {
      configured: Boolean(process.env.AI_INTEGRATIONS_OPENAI_BASE_URL && process.env.AI_INTEGRATIONS_OPENAI_API_KEY),
      provider: 'Replit AI Integrations',
      model: process.env.OPENAI_MODEL || 'gpt-6.2-astra',
    },
    database: {
      configured: Boolean(process.env.DATABASE_URL),
    },
    email: {
      configured: Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM),
      domainVerified: false,
      domainStatus: 'unknown',
      sender: process.env.EMAIL_FROM || null,
    },
  };

  const apiKey = process.env.RESEND_API_KEY;
  const domainId = process.env.RESEND_DOMAIN_ID;

  if (apiKey && domainId) {
    try {
      const response = await fetch('https://api.resend.com/domains/' + domainId, {
        headers: { Authorization: 'Bearer ' + apiKey },
        cache: 'no-store',
      });

      if (response.ok) {
        const data = await response.json();
        result.email.domainStatus = String(data?.status || 'unknown');
        result.email.domainVerified = data?.status === 'verified';
      } else {
        result.email.domainStatus = 'provider-check-failed';
      }
    } catch {
      result.email.domainStatus = 'provider-check-failed';
    }
  }

  return NextResponse.json(result, {
    headers: { 'Cache-Control': 'no-store' },
  });
}
