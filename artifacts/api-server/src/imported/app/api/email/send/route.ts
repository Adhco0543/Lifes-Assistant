const NextResponse = Response;
import { getFirebaseRequestUser } from '../../../../lib/serverAuth';
import { deliverEmail } from '../../../../lib/emailDelivery';
import { createHash } from 'node:crypto';

type EmailRequest = {
  to?: string;
  subject?: string;
  text?: string;
};

export async function POST(request: Request) {
  const user = await getFirebaseRequestUser(request);
  if (!user) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  const payload: unknown = await request.json().catch(() => null);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return NextResponse.json({ error: 'Enter an email recipient, subject, and body.' }, { status: 400 });
  }
  const { to, subject, text } = payload as EmailRequest;
  if (typeof to !== 'string' || typeof subject !== 'string' || typeof text !== 'string') {
    return NextResponse.json({ error: 'Recipient, subject, and email body must be text.' }, { status: 400 });
  }
  const recipient = String(to || '').trim();
  const emailSubject = String(subject || '').trim();
  const emailText = String(text || '').trim();

  const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailPattern.test(recipient)) {
    return NextResponse.json({ error: 'Enter a valid recipient email.' }, { status: 400 });
  }

  if (!emailSubject || !emailText) {
    return NextResponse.json({ error: 'Subject and email body are required.' }, { status: 400 });
  }

  if (emailSubject.length > 200 || emailText.length > 20000) {
    return NextResponse.json({ error: 'Email is too large to send.' }, { status: 400 });
  }

  // Resend retains these keys for 24h. Scope by verified owner and exact content
  // so a timeout/reload/retry cannot send the same approved email twice.
  const idempotencyKey = createHash('sha256').update(JSON.stringify([
    user.uid, recipient.toLowerCase(), emailSubject, emailText,
  ])).digest('hex');
  const delivery = await deliverEmail({ to: recipient, subject: emailSubject, text: emailText, idempotencyKey });
  if (!delivery.ok) {
    return NextResponse.json({ error: delivery.error }, { status: delivery.status });
  }

  return NextResponse.json({ ok: true, id: delivery.id, provider: delivery.provider });
}
