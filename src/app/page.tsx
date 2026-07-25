export default function HomePage() {
  return (
    <main>
      <h1>Agentic Checkout Bot</h1>
      <p>
        Telegram webhook service for ordering from a WooCommerce store in chat. Companion demo for
        the blog post on agentic B2B checkout.
      </p>
      <h2>Endpoints</h2>
      <ul>
        <li>
          <code>POST /api/telegram/webhook</code> — Telegram updates
        </li>
        <li>
          <code>GET /api/telegram/setup?secret=…</code> — register webhook (one-time)
        </li>
        <li>
          <code>POST /api/stripe/webhook</code> — Stripe payment events
        </li>
      </ul>
      <p>
        Copy <code>.env.example</code> to <code>.env.local</code>, deploy, then run the setup URL.
      </p>
    </main>
  );
}
