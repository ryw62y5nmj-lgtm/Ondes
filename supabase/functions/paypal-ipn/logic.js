// Règles de la notification PayPal (IPN) pour l'abonnement Ondes : séparées du serveur pour être testées.
// receiver : identifiant marchand PayPal d'Ondes (réglage de la base, ou secret PAYPAL_RECEIVER s'il existe).
export const PRICE = 9.99, CURRENCY = 'EUR';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const same = (x) => Math.abs(Number(x) - PRICE) < 0.005;
const norm = (s) => String(s || '').trim().toLowerCase();

// Clé d'unicité : un paiement a un txn_id ; inscription et résiliation n'en ont pas.
export function keyOf(p) {
  return p.get('txn_id') || [p.get('txn_type') || 'ipn', p.get('subscr_id') || '', p.get('ipn_track_id') || p.get('verify_sign') || ''].join(':');
}

// Décide quoi faire d'une notification. verified : réponse « VERIFIED » de PayPal au renvoi du message.
export function decide(p, verified, receiver) {
  if (!norm(receiver)) return { action: null, reason: 'identifiant marchand PayPal non configuré' };
  if (!verified) return { action: null, reason: 'message non confirmé par PayPal' };
  const got = [p.get('receiver_id'), p.get('receiver_email'), p.get('business')].map(norm).filter(Boolean);
  if (!got.includes(norm(receiver))) return { action: null, reason: 'destinataire inattendu' };
  const uid = (p.get('custom') || '').trim();
  if (!UUID.test(uid)) return { action: null, reason: 'compte Ondes absent du paiement' };
  const type = p.get('txn_type') || '', status = p.get('payment_status') || '', subscr = p.get('subscr_id') || null;
  if (status === 'Refunded' || status === 'Reversed') return { action: 'revoke', uid, subscr, reason: 'paiement remboursé ou annulé' };
  if (type === 'subscr_payment') {
    if (status !== 'Completed') return { action: null, uid, reason: 'paiement ' + (status || 'sans statut') };
    if (!same(p.get('mc_gross')) || p.get('mc_currency') !== CURRENCY) return { action: null, uid, reason: 'montant ou devise inattendus' };
    return { action: 'extend', uid, subscr, reason: 'mensualité reçue' };
  }
  if (type === 'subscr_signup') {
    if (!same(p.get('mc_amount3')) || p.get('mc_currency') !== CURRENCY || (p.get('period3') || '').replace(/\s+/g, ' ') !== '1 M')
      return { action: null, uid, reason: 'conditions d\'abonnement inattendues' };
    return { action: 'signup', uid, subscr, reason: 'abonnement créé' };
  }
  if (type === 'subscr_cancel') return { action: 'cancel', uid, subscr, reason: 'abonnement résilié (accès jusqu\'à la fin du mois payé)' };
  return { action: null, uid, reason: 'événement ignoré : ' + (type || status || 'inconnu') };
}
