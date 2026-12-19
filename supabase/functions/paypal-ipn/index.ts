// Ondes · notification de paiement PayPal (IPN).
// PayPal envoie chaque événement de l'abonnement ici. Le message n'est pris en compte qu'après confirmation par PayPal
// (renvoi « cmd=_notify-validate ») et seulement s'il vise le compte PayPal d'Ondes (secret PAYPAL_RECEIVER), à 9,99 € par mois.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { decide, keyOf } from './logic.js';

const PAYPAL = 'https://ipnpb.paypal.com/cgi-bin/webscr';

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'content-type' };
const dbClient = () => createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
// compte PayPal de réception : secret PAYPAL_RECEIVER (saisi par le propriétaire dans Supabase), sinon réglage de la base
async function receiverOf(db: ReturnType<typeof dbClient>) {
  const env = (Deno.env.get('PAYPAL_RECEIVER') || '').trim();
  if (env) return env;
  const c = await db.rpc('public_config');
  return ((c.data && c.data.paypal_merchant_id) || '').trim();
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method === 'GET') {
    // le site lit ici le compte PayPal à mettre dans le bouton d'abonnement (il y est visible de toute façon)
    if (new URL(req.url).searchParams.has('config')) {
      const business = await receiverOf(dbClient());
      return new Response(JSON.stringify({ business }), { headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'max-age=300' } });
    }
    return new Response('Ondes · notification PayPal', { status: 200 });
  }
  if (req.method !== 'POST') return new Response('', { status: 405 });
  const raw = await req.text();
  let verified = false;
  try {
    const r = await fetch(PAYPAL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'Ondes-IPN' },
      body: 'cmd=_notify-validate&' + raw,
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) return new Response('retry', { status: 503 });
    const verdict = (await r.text()).trim();
    if (verdict !== 'VERIFIED' && verdict !== 'INVALID') return new Response('retry', { status: 503 });
    if (verdict === 'INVALID') return new Response('', { status: 200 });
    verified = true;
  } catch (_e) {
    return new Response('retry', { status: 500 }); // PayPal renverra le message plus tard
  }
  const p = new URLSearchParams(raw);
  const db = dbClient();
  const d = decide(p, verified, await receiverOf(db));
  const row = {
    txn_id: keyOf(p).slice(0, 200), txn_type: p.get('txn_type'), payment_status: p.get('payment_status'),
    amount: p.get('mc_gross') || p.get('mc_amount3'), currency: p.get('mc_currency'),
    receiver: p.get('receiver_id') || p.get('receiver_email') || p.get('business'), payer_email: p.get('payer_email'), subscr_id: p.get('subscr_id'),
    user_id: d.uid || null, verified, applied: d.action ? 'en cours' : 'ignoré : ' + d.reason, raw: Object.fromEntries(p),
  };
  let ins = await db.from('payments').upsert(row, { onConflict: 'txn_id', ignoreDuplicates: true }).select('txn_id');
  if (ins.error && String(ins.error.message).includes('foreign key')) {
    // compte Ondes inconnu : on garde la trace sans le lier, rien n'est activé
    await db.from('payments').upsert({ ...row, user_id: null, applied: 'ignoré : compte Ondes introuvable' }, { onConflict: 'txn_id', ignoreDuplicates: true });
    return new Response('', { status: 200 });
  }
  if (ins.error) return new Response('retry', { status: 500 });
  if (!ins.data || !ins.data.length) return new Response('', { status: 200 }); // déjà traité
  if (d.action) {
    const r = await db.rpc('ipn_apply', { uid: d.uid, action: d.action, subscr: d.subscr || null });
    await db.from('payments').update({ applied: r.error ? 'erreur : ' + r.error.message : d.action + ' · ' + d.reason }).eq('txn_id', row.txn_id);
    if (r.error) return new Response('retry', { status: 500 });
  }
  return new Response('', { status: 200 });
});
