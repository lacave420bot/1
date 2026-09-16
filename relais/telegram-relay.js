/*
 * Relais Telegram pour La Cave ✨️ — Cloudflare Worker
 * ---------------------------------------------------
 * Problème résolu : l'application est un fichier HTML unique, servi tel quel au
 * navigateur. Tout ce qu'il contient est lisible par n'importe quel visiteur —
 * y compris le token du bot. Ce relais garde le token côté serveur : l'appli
 * n'envoie plus que le texte à publier, le relais y ajoute le token.
 *
 * ── Déploiement ────────────────────────────────────────────────────────────
 * 1. dash.cloudflare.com → Workers & Pages → Create → Worker → coller ce fichier
 * 2. Settings → Variables and Secrets, ajouter en type « Secret » :
 *      BOT_TOKEN    le token @BotFather (le seul endroit où il doit vivre)
 *      RELAY_KEY    une phrase au hasard, à recopier dans l'admin de l'appli
 *      CHAT_SELLER  ton chat ID (celui des commandes)
 *    Facultatif :
 *      CHAT_STOCK   chat/canal des alertes stock (défaut : CHAT_SELLER)
 *      SITE_PREFIX  ex. https://lacave420bot.github.io — n'autorise que les
 *                   boutons pointant vers ton site (voir plus bas)
 * 3. Déployer, copier l'URL (https://xxx.workers.dev), la coller dans
 *    Admin → Notifications Telegram → « URL du relais », avec la même RELAY_KEY.
 * 4. Vider le champ Token dans l'admin, exporter, redéployer. Le fichier publié
 *    ne contient alors plus aucun secret irremplaçable.
 * 5. /start automatique (facultatif) : ouvrir UNE fois dans un navigateur
 *      https://xxx.workers.dev/webhook/installer?key=RELAY_KEY
 *    Le bot efface alors chaque « /start » d'un client et répond « ☞ ⊙ »,
 *    un lien qui ouvre directement l'appli. Lien utilisé : variable APP_LINK
 *    si elle existe (ex. https://t.me/MonBot/boutique), sinon
 *    https://t.me/<nom du bot>?startapp — qui suppose l'appli déclarée comme
 *    « Main Mini App » dans @BotFather (Bot Settings › Configure Mini App).
 *    État du webhook : https://xxx.workers.dev/webhook/etat?key=RELAY_KEY
 *    Le même webhook fait marcher les boutons « 🕐 Une autre heure » et
 *    « ✅ Valider cette heure » de la proposition d'heure SANS ouvrir l'appli
 *    chez le client : le bot prévient le vendeur et répond « ✅️ » au client.
 *    Après une mise à jour de ce fichier, rouvrir l'adresse ci-dessus une fois
 *    (le webhook doit aussi recevoir les « callback_query »). Tant que ce n'est
 *    pas fait, l'appli garde les anciens boutons, qui ouvrent l'appli.
 *
 * ── Pièces jointes ─────────────────────────────────────────────────────────
 * Les messages aux clients peuvent porter des photos, vidéos et fichiers
 * (adresse /document). Ce fichier les envoie en photo / vidéo affichées en
 * grand ; une version plus ancienne du relais les envoie toutes en fichier.
 * Le texte du message part en légende de la photo (même message), mise en
 * forme comprise (gras, italique, souligné) : l'appli le sait grâce au repère
 * « relais_legende » de la réponse ; avec un relais d'avant, un texte mis en
 * forme repart en message à part, sous la photo.
 *
 * ── Ce que le relais protège, et ce qu'il ne protège pas ───────────────────
 * Protégé : le token. Il ne quitte jamais Cloudflare, personne ne peut prendre
 * le contrôle du bot ni lire les conversations.
 * Non protégé : RELAY_KEY est dans le fichier publié, donc lisible. Quelqu'un
 * qui la récupère peut faire envoyer des messages PAR ton bot — mais seulement
 * vers tes chats ou vers des clients ayant déjà démarré le bot, et seulement
 * sous les formes prévues ici. Aucun risque pour le bot lui-même : il suffit de
 * changer RELAY_KEY des deux côtés pour couper l'accès, sans toucher au token.
 * C'est tout l'intérêt : une clé jetable au lieu d'un secret irremplaçable.
 */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400'
};

const json = (obj, status) =>
  new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { 'Content-Type': 'application/json', ...CORS }
  });

/* Destination : « seller » et « stock » sont résolus ici, jamais fournis par le
   client. Un identifiant numérique reste accepté — l'appli prévient aussi les
   clients sur leur propre chat — mais il doit être purement numérique. */
function resolveChat(to, env) {
  const v = String(to == null ? '' : to).trim();
  if (v === '' || v === 'seller') return String(env.CHAT_SELLER || '');
  if (v === 'stock') return String(env.CHAT_STOCK || env.CHAT_SELLER || '');
  return /^-?\d{1,20}$/.test(v) ? v : null;
}

/* Les boutons peuvent porter une URL. Sans garde-fou, quelqu'un qui aurait la
   clé pourrait faire envoyer un lien de hameçonnage par ton bot. Si SITE_PREFIX
   est défini, seuls les liens vers ton propre site passent. */
/* Seuls boutons « sans lien » acceptés : ceux de la proposition d'heure,
   traités ici même par handleUpdate (sr1 = valider, sr0 = autre heure). */
const CALLBACK_HEURE = /^sr[01]\|/;
const octets = x => new TextEncoder().encode(x).length;
function hasCallbackButtons(markup) {
  return !!(markup && Array.isArray(markup.inline_keyboard) && markup.inline_keyboard.some(row => Array.isArray(row) && row.some(b => b && b.callback_data !== undefined)));
}
function buttonsAllowed(markup, env) {
  const prefix = String(env.SITE_PREFIX || '').trim();
  if (!markup) return true;
  const rows = markup.inline_keyboard;
  if (!Array.isArray(rows)) return false;
  let n = 0;
  for (const row of rows) {
    if (!Array.isArray(row)) return false;
    for (const b of row) {
      if (++n > 8 || !b || typeof b.text !== 'string' || b.text.length > 120) return false;
      if (b.callback_data !== undefined) {
        if (typeof b.callback_data !== 'string' || !CALLBACK_HEURE.test(b.callback_data) || octets(b.callback_data) > 64) return false;
        if (b.url !== undefined || b.web_app !== undefined) return false;
        continue;
      }
      const url = b.url || (b.web_app && b.web_app.url);
      if (url === undefined) return false;
      if (typeof url !== 'string' || url.length > 2000) return false;
      if (!/^https:\/\//.test(url)) return false;
      if (prefix && url.indexOf(prefix) !== 0) return false;
    }
  }
  return true;
}

/* Appel direct à l'API du bot, réponse JSON (ou null si injoignable). */
function tg(env, method, payload) {
  return fetch('https://api.telegram.org/bot' + env.BOT_TOKEN + '/' + method, {
    method: 'POST', body: JSON.stringify(payload || {}), headers: { 'Content-Type': 'application/json' }
  }).then(r => r.json()).catch(() => null);
}

/* Jeton que Telegram renvoie avec chaque mise à jour du webhook : seul
   Telegram le connaît, donc personne d'autre ne peut se faire passer pour lui
   en appelant /telegram. Dérivé du token et de la clé, rien à configurer. */
async function webhookSecret(env) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(env.BOT_TOKEN + '|' + (env.RELAY_KEY || '')));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 48);
}

/* Lien qui ouvre l'appli directement depuis le chat du bot. */
let _lienApp = null;
async function appLink(env) {
  if (env.APP_LINK) return String(env.APP_LINK).trim();
  if (_lienApp) return _lienApp;
  const me = await tg(env, 'getMe');
  if (me && me.ok && me.result && me.result.username) _lienApp = 'https://t.me/' + me.result.username + '?startapp';
  return _lienApp;
}

/* Mises à jour envoyées par Telegram (webhook). Seul « /start » en privé
   déclenche quelque chose : le message du client est effacé et le bot répond
   « ☞ ⊙ », tout entier cliquable vers l'appli. Tout le reste est ignoré. On
   répond toujours 200 : sinon Telegram renvoie la même mise à jour en boucle. */
async function handleUpdate(request, env) {
  if (request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== await webhookSecret(env)) return new Response('', { status: 403 });
  const u = await request.json().catch(() => null);
  if (u && u.callback_query) { await handleCallback(u.callback_query, env); return new Response('ok'); }
  const m = u && u.message;
  if (m && m.chat && m.chat.type === 'private' && typeof m.text === 'string' && /^\/start(\s|@|$)/.test(m.text)) {
    const lien = await appLink(env);
    const attr = String(lien || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    await Promise.all([
      tg(env, 'deleteMessage', { chat_id: m.chat.id, message_id: m.message_id }),
      lien ? tg(env, 'sendMessage', { chat_id: m.chat.id, text: '<a href="' + attr + '">☞ ⊙</a>', parse_mode: 'HTML', link_preview_options: { is_disabled: true } }) : null
    ]);
  }
  return new Response('ok');
}

/* Le webhook reçoit-il les boutons sans lien ? Sinon l'appli doit garder ses
   anciens boutons : on refuse alors les callback_data (400), elle se replie.
   Réponse gardée 10 min (1 min si non) pour ne pas interroger Telegram à
   chaque message. */
let _rappels = { t: 0, ok: false };
async function callbacksReady(origin, env) {
  const now = Date.now();
  if (now - _rappels.t < (_rappels.ok ? 600000 : 60000)) return _rappels.ok;
  const info = await tg(env, 'getWebhookInfo');
  const r = info && info.ok && info.result;
  const au = r && r.allowed_updates;
  const ok = !!(r && r.url === origin + '/telegram' && (!Array.isArray(au) || au.includes('callback_query')));
  _rappels = { t: now, ok };
  return ok;
}

/* Toucher d'un bouton de la proposition d'heure, dans le chat du client.
   Le relais ne garde rien : la commande et l'heure se lisent dans le texte du
   message (« #ABC123 : <heure> »), le pseudo dans le bouton, et le lien
   « Proposer une autre heure » du vendeur dans un lien invisible du message. */
const _vus = new Map();
async function handleCallback(cq, env) {
  const repondre = (text, alerte) => tg(env, 'answerCallbackQuery', { callback_query_id: cq.id, text, show_alert: !!alerte });
  const d = typeof cq.data === 'string' ? cq.data.match(/^sr([01])\|([\s\S]*)$/) : null;
  if (!d) return repondre();
  const msg = cq.message;
  const texte = msg && typeof msg.text === 'string' ? msg.text : '';
  const t = texte.match(/#([^\s:]{1,20})\s*:\s*([^\n]+)/);
  if (!t) return repondre('Message trop ancien : ouvre l\'appli pour répondre.', true);
  const ok = d[1] === '1';
  // Double toucher rapide : un seul message au vendeur.
  const cle = msg.chat.id + ':' + msg.message_id + ':' + d[1];
  const now = Date.now();
  for (const [k, v] of _vus) if (now - v > 30000) _vus.delete(k);
  if (_vus.has(cle)) return repondre(ok ? 'Heure validée ✓ — le vendeur est prévenu' : 'Demande envoyée au vendeur 🕐');
  _vus.set(cle, now);

  const ref = '#' + t[1];
  const when = t[2].trim();
  const f = cq.from || {};
  const who = d[2].trim() || (f.username ? '@' + f.username : [f.first_name, f.last_name].filter(Boolean).join(' ')) || 'Le client';
  const texteVendeur = ok
    ? '✅ ' + who + ' a validé l\'heure : ' + when + ' — commande ' + ref
    : '🕐 ' + who + ' demande une AUTRE heure pour la commande ' + ref + ' (proposée : ' + when + ')';
  const vendeur = String(env.CHAT_SELLER || '');
  let envoye = false;
  if (vendeur) {
    let lien = null;
    if (!ok) {
      const prefix = String(env.SITE_PREFIX || '').trim();
      for (const e of (msg.entities || [])) {
        const l = e && e.type === 'text_link' ? String(e.url || '') : '';
        if (/^https:\/\//.test(l) && /[?&#]reslot=/.test(l) && l.length < 2000 && (!prefix || l.indexOf(prefix) === 0)) { lien = l; break; }
      }
    }
    const essais = lien
      ? [{ inline_keyboard: [[{ text: '🕐 Proposer une autre heure', web_app: { url: lien } }]] }, { inline_keyboard: [[{ text: '🕐 Proposer une autre heure', url: lien }]] }, null]
      : [null];
    for (const rm of essais) {
      const r = await tg(env, 'sendMessage', rm ? { chat_id: vendeur, text: texteVendeur, reply_markup: rm } : { chat_id: vendeur, text: texteVendeur });
      if (r && r.ok) { envoye = true; break; }
    }
  }
  if (!envoye) {
    _vus.delete(cle);
    return repondre('Oups, le vendeur n\'a pas pu être prévenu. Réessaie dans un instant.', true);
  }
  await Promise.all([
    repondre(ok ? 'Heure validée ✓ — le vendeur est prévenu' : 'Demande envoyée au vendeur 🕐'),
    tg(env, 'sendMessage', { chat_id: msg.chat.id, text: '✅️' })
  ]);
}

/* Branchement du webhook, à ouvrir une fois dans un navigateur. Ne remplace
   jamais en silence un webhook posé par un autre outil : il faut alors
   ajouter &remplacer=1 à l'adresse. */
async function handleWebhookAdmin(url, path, env) {
  if (!env.RELAY_KEY || url.searchParams.get('key') !== env.RELAY_KEY) return json({ ok: false, description: 'clé refusée' }, 403);
  if (path === '/webhook/etat') return json(await tg(env, 'getWebhookInfo') || { ok: false, description: 'Telegram injoignable' });
  const cible = url.origin + '/telegram';
  const info = await tg(env, 'getWebhookInfo');
  const actuel = info && info.ok && info.result ? info.result.url : '';
  if (actuel && actuel !== cible && url.searchParams.get('remplacer') !== '1') {
    return json({ ok: false, description: 'Le bot a déjà un webhook (' + actuel + '). Ajoute &remplacer=1 à l\'adresse pour le remplacer.' }, 409);
  }
  const r = await tg(env, 'setWebhook', { url: cible, secret_token: await webhookSecret(env), allowed_updates: ['message', 'callback_query'], drop_pending_updates: true });
  _rappels = { t: 0, ok: false };
  return json({ ...(r || { ok: false, description: 'Telegram injoignable' }), webhook: cible, lien_appli: await appLink(env) });
}

async function toTelegram(env, method, body, headers, extra) {
  const r = await fetch('https://api.telegram.org/bot' + env.BOT_TOKEN + '/' + method, {
    method: 'POST', body, headers
  });
  let data = await r.json().catch(() => null);
  if (data && extra) data = Object.assign(data, extra);
  // On rend la réponse ET le code de Telegram tels quels. L'appli distingue les
  // échecs définitifs (401 token révoqué, 400 chat invalide) des pannes
  // passagères (5xx) pour ne réessayer que dans le second cas : masquer le code
  // derrière un 502 générique lui ferait réessayer un token mort trois fois.
  return json(data || { ok: false, description: 'réponse illisible (HTTP ' + r.status + ')' }, r.status);
}

async function handleMessage(request, env, url) {
  let p;
  try { p = await request.json(); } catch (e) { return json({ ok: false, description: 'JSON invalide' }, 400); }

  if (!env.RELAY_KEY || p.key !== env.RELAY_KEY) return json({ ok: false, description: 'clé refusée' }, 403);

  const text = typeof p.text === 'string' ? p.text : '';
  if (!text.trim()) return json({ ok: false, description: 'texte vide' }, 400);
  if (text.length > 4096) return json({ ok: false, description: 'texte trop long' }, 400);

  const chat = resolveChat(p.to, env);
  if (!chat) return json({ ok: false, description: 'destinataire invalide' }, 400);

  if (!buttonsAllowed(p.reply_markup, env)) return json({ ok: false, description: 'boutons refusés' }, 400);
  if (hasCallbackButtons(p.reply_markup) && !await callbacksReady(url.origin, env)) {
    return json({ ok: false, description: 'boutons du bot pas encore branchés (rouvrir /webhook/installer)' }, 400);
  }

  const body = { chat_id: chat, text };
  if (p.reply_markup) body.reply_markup = p.reply_markup;
  if (p.parse_mode === 'HTML' || p.parse_mode === 'Markdown') body.parse_mode = p.parse_mode;
  if (p.disable_web_page_preview === true) body.disable_web_page_preview = true;

  return toTelegram(env, 'sendMessage', JSON.stringify(body), { 'Content-Type': 'application/json' });
}

/* Envoi d'un fichier : le fichier du site (export admin) ou une pièce jointe
   d'un message aux clients. On ne garde du formulaire que le fichier et sa
   légende ; le destinataire est résolu ici. « kind » choisit l'affichage dans
   Telegram : photo, vidéo, ou fichier (défaut). « file_id » renvoie un fichier
   déjà envoyé (message à tous) sans le téléverser de nouveau. */
const ENVOI_FICHIER = {
  photo: ['sendPhoto', 'photo'],
  video: ['sendVideo', 'video'],
  document: ['sendDocument', 'document']
};
async function handleDocument(request, env) {
  const form = await request.formData().catch(() => null);
  if (!form) return json({ ok: false, description: 'formulaire invalide' }, 400);

  if (!env.RELAY_KEY || form.get('key') !== env.RELAY_KEY) return json({ ok: false, description: 'clé refusée' }, 403);

  const chat = resolveChat(form.get('to'), env);
  if (!chat) return json({ ok: false, description: 'destinataire invalide' }, 400);

  const [methode, champ] = ENVOI_FICHIER[String(form.get('kind') || 'document')] || ENVOI_FICHIER.document;
  const file = form.get('document');
  const estFichier = !!file && typeof file !== 'string';
  const fileId = String(form.get('file_id') || '');
  if (!estFichier && !/^[\w-]{10,200}$/.test(fileId)) return json({ ok: false, description: 'document manquant' }, 400);

  const out = new FormData();
  out.append('chat_id', chat);
  if (estFichier) out.append(champ, file, form.get('filename') || 'index.html');
  else out.append(champ, fileId);
  const caption = form.get('caption');
  if (caption) out.append('caption', String(caption).slice(0, 1024));
  // Légende mise en forme (gras, italique, souligné) : seul le HTML est admis.
  if (caption && form.get('parse_mode') === 'HTML') out.append('parse_mode', 'HTML');
  if (champ === 'video') out.append('supports_streaming', 'true');

  // « relais_legende » : ce relais sait mettre le texte en légende mise en forme.
  return toTelegram(env, methode, out, undefined, { relais_legende: 1 });
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '');
    if (!env.BOT_TOKEN) return json({ ok: false, description: 'BOT_TOKEN absent du Worker' }, 500);
    if (path === '/webhook/installer' || path === '/webhook/etat') return handleWebhookAdmin(url, path, env);
    if (request.method !== 'POST') return json({ ok: false, description: 'POST attendu' }, 405);

    if (path === '/telegram') return handleUpdate(request, env);
    if (path === '/document') return handleDocument(request, env);
    return handleMessage(request, env, url);
  }
};
