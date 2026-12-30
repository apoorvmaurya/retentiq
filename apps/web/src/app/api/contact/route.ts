import { NextResponse } from 'next/server';
import nodemailer from 'nodemailer';
import { verifyBotRequest } from '@/lib/botid';

const MAX_BODY_BYTES = 16_384;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX_REQUESTS = 5;

// Best-effort per-instance rate limiter (serverless instances do not share memory)
const ipHits = new Map<string, number[]>();

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const windowStart = now - RATE_WINDOW_MS;
  const recent = (ipHits.get(ip) || []).filter((ts) => ts > windowStart);
  if (recent.length >= RATE_MAX_REQUESTS) {
    ipHits.set(ip, recent);
    return true;
  }
  recent.push(now);
  ipHits.set(ip, recent);
  if (ipHits.size > 500) {
    for (const [k, v] of ipHits.entries()) {
      const filtered = v.filter((ts) => ts > windowStart);
      if (filtered.length === 0) ipHits.delete(k);
      else ipHits.set(k, filtered);
    }
  }
  return false;
}

function escapeHtml(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function POST(request: Request) {
  const botCheck = await verifyBotRequest();
  if (botCheck.isBot) {
    return NextResponse.json({ error: 'Access denied' }, { status: 403 });
  }

  const clientIp =
    request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip')?.trim() ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    'unknown';

  if (isRateLimited(clientIp)) {
    return NextResponse.json(
      { error: 'Too many requests. Please wait a few minutes before submitting again.' },
      { status: 429 },
    );
  }

  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  if (rawText.length > MAX_BODY_BYTES) {
    return NextResponse.json({ error: 'Payload too large.' }, { status: 413 });
  }

  let body: { email?: unknown; message?: unknown; source?: unknown };
  try {
    body = JSON.parse(rawText);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload.' }, { status: 400 });
  }

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const message = typeof body.message === 'string' ? body.message.trim() : '';
  const source = typeof body.source === 'string' ? body.source.trim().slice(0, 40) : 'contact-page';

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return NextResponse.json({ error: 'Please provide a valid email address.' }, { status: 400 });
  }
  if (!message || message.length < 5 || message.length > 4000) {
    return NextResponse.json(
      { error: 'Please enter a message between 5 and 4000 characters.' },
      { status: 400 },
    );
  }

  const smtpHost = process.env.SMTP_HOST;
  const smtpUser = process.env.SMTP_USER;
  const smtpPass = process.env.SMTP_PASS;
  const smtpPort = parseInt(process.env.SMTP_PORT || '587', 10);
  const supportRecipient = process.env.CONTACT_EMAIL || process.env.SMTP_FROM || '';

  if (
    smtpHost &&
    supportRecipient &&
    smtpUser &&
    smtpPass &&
    !smtpUser.includes('your-smtp-') &&
    !smtpPass.includes('your-smtp-')
  ) {
    try {
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port: smtpPort,
        secure: smtpPort === 465,
        ...(smtpPort === 587 ? { requireTLS: true } : {}),
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        auth: { user: smtpUser, pass: smtpPass },
      });
      await transporter.sendMail({
        from: process.env.SMTP_FROM || supportRecipient,
        to: supportRecipient,
        replyTo: email,
        subject: `[RetentIQ Inquiry] (${source}) from ${email}`,
        text: `From: ${email}\nSource: ${source}\n\n${message}`,
        html: `<p><strong>From:</strong> ${escapeHtml(email)}</p><p><strong>Source:</strong> ${escapeHtml(source)}</p><pre style="white-space:pre-wrap;font-family:sans-serif">${escapeHtml(message)}</pre>`,
      });
      return NextResponse.json({ success: true, delivered: true });
    } catch (err) {
      console.error('[ContactAPI] SMTP delivery failed:', err);
      return NextResponse.json(
        { error: 'Unable to deliver your message right now. Please email us directly.' },
        { status: 503 },
      );
    }
  }

  // Honest fallback when SMTP is not configured in this environment
  console.warn('[ContactAPI] SMTP not configured; inquiry not emailed.', { source });
  return NextResponse.json(
    {
      error:
        'Automated contact delivery is not configured on this deployment yet. Please email support@retentiq.io directly.',
      code: 'CONTACT_UNCONFIGURED',
    },
    { status: 503 },
  );
}
