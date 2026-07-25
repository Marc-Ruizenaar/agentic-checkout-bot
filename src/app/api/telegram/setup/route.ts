import { NextRequest, NextResponse } from 'next/server';
import { deleteWebhook, setWebhook } from '@/lib/telegram/client';

function getPublicOrigin(request: NextRequest): string {
  const forwardedHost = request.headers.get('x-forwarded-host');
  const forwardedProto = request.headers.get('x-forwarded-proto') ?? 'https';

  if (forwardedHost) {
    return `${forwardedProto}://${forwardedHost.split(',')[0].trim()}`;
  }

  return request.nextUrl.origin;
}

export async function GET(request: NextRequest) {
  const setupSecret = process.env.TELEGRAM_SETUP_SECRET;
  const provided = request.nextUrl.searchParams.get('secret');
  const action = request.nextUrl.searchParams.get('action') ?? 'set';

  if (!setupSecret || provided !== setupSecret) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const origin = getPublicOrigin(request);
  const webhookUrl = `${origin}/api/telegram/webhook`;

  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
    return NextResponse.json(
      {
        error:
          'Telegram webhooks require HTTPS on port 443. Open this setup URL via your ngrok/public domain, not localhost.',
        hint: 'Run `ngrok http 3000`, then open https://YOUR-NGROK-URL/api/telegram/setup?secret=…',
      },
      { status: 400 },
    );
  }

  if (action === 'delete') {
    await deleteWebhook();
    return NextResponse.json({ ok: true, action: 'delete' });
  }

  await setWebhook(webhookUrl, process.env.TELEGRAM_WEBHOOK_SECRET);

  return NextResponse.json({
    ok: true,
    action: 'set',
    webhookUrl,
  });
}
