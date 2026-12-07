// services/lectureEtiquette.js
// Scan'Pièces : lecture par l'IA de vision Claude
//  - d'une étiquette de pièce (lireEtiquette)
//  - d'une plaque d'immatriculation, pour créer un chantier sans OR (lirePlaque)
//  - de la plaque signalétique d'un équipement (PAC, clim, chaudière…), 1 ou 2 photos
//    (lirePlaqueEquipement) — bons d'intervention, fiche installation sur mobile
// Module ES (import/export, comme le reste du serveur) ; aucune dépendance npm (fetch natif Node 18+).
// Variables Railway : ANTHROPIC_API_KEY (obligatoire), ANTHROPIC_MODEL (facultatif).

const API_URL = 'https://api.anthropic.com/v1/messages';
const MODELE_DEFAUT = 'claude-haiku-5-5';
const TYPES_ACCEPTES = ['image/jpeg', 'image/png', 'image/webp'];
const TAILLE_MAX = 5 * 1024 * 1024; // 5 Mo après décodage
const DELAI_MS = 30000;

const CONSIGNE = [
  "Tu lis la photo d'une boîte ou d'une étiquette de pièce automobile, prise dans un garage.",
  "Réponds UNIQUEMENT par un objet JSON, sans texte autour, avec exactement ces clés :",
  '{"marque": "", "reference": "", "designation": "", "ean": "", "quantiteParBoite": null, "incertains": [], "lisible": true}',
  "- marque : le fabricant de la pièce (pas le distributeur si les deux apparaissent).",
  "- reference : la référence fabricant, recopiée caractère par caractère, sans rien inventer.",
  "- designation : courte désignation en français (ex. « Plaquettes de frein avant »).",
  "- ean : le code EAN à 13 ou 8 chiffres s'il est écrit en clair, sinon chaîne vide.",
  "- quantiteParBoite : nombre de pièces dans la boîte si indiqué, sinon null.",
  "- incertains : liste des clés dont tu n'es pas sûr (caractère ambigu : 0/O, 1/I, 8/B, 5/S…).",
  "- lisible : false si la photo ne permet pas de lire l'étiquette (floue, coupée, trop sombre).",
  "Laisse vide tout champ que tu ne lis pas ; n'invente jamais une référence."
].join('\n');

const CONSIGNE_PLAQUE = [
  "Tu lis la photo d'une plaque d'immatriculation de véhicule, prise dans un garage.",
  "Réponds UNIQUEMENT par un objet JSON, sans texte autour :",
  '{"plaque": "", "incertain": false, "lisible": true}',
  "- plaque : les caractères de la plaque recopiés exactement, sans le F, le logo ni le numéro de département du bandeau bleu.",
  "- incertain : true si un caractère est ambigu (0/O, 1/I, 8/B, 5/S…).",
  "- lisible : false si la plaque n'est pas lisible ; n'invente jamais de caractère."
].join('\n');

const TYPES_EQUIPEMENT = ['Pompe à Chaleur Air Eau', 'Pompe à Chaleur Air Air', 'Climatisation', 'Chaudière gaz',
  'Chaudière fioul', 'Poêle à granulés', 'Ballon thermodynamique', 'Pompe à chaleur piscine', 'Froid commercial', 'VMC'];

const CONSIGNE_EQUIPEMENT = [
  "Tu lis la ou les photos de la plaque signalétique d'un équipement de chauffage, climatisation ou froid",
  "(pompe à chaleur, climatiseur, chaudière, ballon thermodynamique, groupe froid…), prises chez un client par un technicien.",
  "S'il y a deux photos, ce sont deux plaques du même équipement : souvent l'unité intérieure et l'unité extérieure.",
  "Réponds UNIQUEMENT par un objet JSON, sans texte autour, avec exactement ces clés :",
  '{"type": "", "marque": "", "modele": "", "numeroSerie": "", "fluide": "", "chargeKg": null, "incertains": [], "lisible": true}',
  "- type : un de ces libellés si l'un convient : " + TYPES_EQUIPEMENT.join(' ; ') + ". Sinon un libellé court en français, ou vide.",
  "- marque : le fabricant (ex. Daikin, Atlantic, Mitsubishi Electric), pas le distributeur.",
  "- modele : la référence du modèle (Model, Type, Modèle), recopiée caractère par caractère.",
  "- numeroSerie : le numéro de série (Serial No., S/N, N° de série, Fabr.-Nr), recopié caractère par caractère, sans le code-barres.",
  "  Si les deux photos montrent deux unités différentes, écris modele et numeroSerie sous la forme « Ui: … / Ue: … »",
  "  (Ui = unité intérieure / module hydraulique, Ue = unité extérieure).",
  "- fluide : le fluide frigorigène (ex. R32, R410A, R290), sans espace ni tiret ; vide s'il n'y en a pas.",
  "- chargeKg : la charge en fluide en kg (nombre, point décimal, ex. 1.4) ; convertis les grammes en kg ; null si absente.",
  "- incertains : liste des clés dont tu n'es pas sûr (caractère ambigu : 0/O, 1/I, 8/B, 5/S, Z/2…).",
  "- lisible : false si aucune plaque n'est lisible (floue, coupée, trop sombre, reflet).",
  "Laisse vide tout champ que tu ne lis pas ; n'invente jamais une référence ni un numéro de série."
].join('\n');

function erreur(message, code) {
  const e = new Error(message);
  e.code = code;
  return e;
}

// Accepte « data:image/jpeg;base64,xxxx » ou le base64 seul + mediaType.
function preparerImage(image, mediaType) {
  if (typeof image !== 'string' || !image) throw erreur('Photo manquante', 'PHOTO_MANQUANTE');
  let data = image;
  let type = mediaType || 'image/jpeg';
  const m = image.match(/^data:([^;]+);base64,(.*)$/s);
  if (m) { type = m[1]; data = m[2]; }
  data = data.replace(/\s/g, '');
  if (!TYPES_ACCEPTES.includes(type)) throw erreur('Format de photo non accepté : ' + type, 'FORMAT');
  const octets = Math.floor(data.length * 3 / 4);
  if (octets > TAILLE_MAX) throw erreur('Photo trop lourde (' + Math.round(octets / 1024) + ' Ko)', 'TROP_LOURDE');
  return { type, data };
}

function nettoyer(v, max) {
  return (typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim().slice(0, max);
}

// Extrait le premier objet JSON de la réponse et normalise les champs.
function analyserReponse(texte) {
  const brut = extraireJson(texte);

  const ean = nettoyer(brut.ean, 20).replace(/\D/g, '');
  const qte = Number(brut.quantiteParBoite);
  const cles = ['marque', 'reference', 'designation', 'ean', 'quantiteParBoite'];
  return {
    marque: nettoyer(brut.marque, 60),
    reference: nettoyer(brut.reference, 60),
    designation: nettoyer(brut.designation, 120),
    ean: (ean.length === 8 || ean.length === 13) ? ean : '',
    quantiteParBoite: Number.isInteger(qte) && qte > 0 && qte < 1000 ? qte : null,
    incertains: Array.isArray(brut.incertains) ? brut.incertains.filter(k => cles.includes(k)) : [],
    lisible: brut.lisible !== false
  };
}

// Appel commun à l'API : renvoie le texte de la réponse.
async function appelerVision(image, mediaType, consigne, maxTokens, options) {
  const opts = options || {};
  const cle = opts.apiKey || process.env.ANTHROPIC_API_KEY;
  if (!cle) throw erreur('Clé ANTHROPIC_API_KEY absente sur le serveur', 'CONFIG');
  const imgs = (Array.isArray(image) ? image : [image]).map(i => preparerImage(i, mediaType));
  const appel = opts.fetch || fetch;

  const ctrl = new AbortController();
  const minuteur = setTimeout(() => ctrl.abort(), opts.delaiMs || DELAI_MS);
  let rep;
  try {
    rep = await appel(API_URL, {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        'content-type': 'application/json',
        'x-api-key': cle,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: opts.modele || process.env.ANTHROPIC_MODEL || MODELE_DEFAUT,
        max_tokens: maxTokens,
        messages: [{
          role: 'user',
          content: [
            ...imgs.map(img => ({ type: 'image', source: { type: 'base64', media_type: img.type, data: img.data } })),
            { type: 'text', text: consigne }
          ]
        }]
      })
    });
  } catch (e) {
    throw erreur(e.name === 'AbortError' ? 'Délai dépassé pour la lecture de la photo' : 'Service de lecture injoignable', 'RESEAU');
  } finally {
    clearTimeout(minuteur);
  }

  if (!rep.ok) {
    let detail = '';
    try { detail = (await rep.json()).error.message || ''; } catch (e) { /* ignoré */ }
    throw erreur('Lecture refusée (' + rep.status + ') ' + detail, 'API');
  }
  const corps = await rep.json();
  const blocs = corps.content || [];
  const texte = blocs.filter(b => b.type === 'text').map(b => b.text).join('\n');
  // Pas d'objet JSON complet : on garde dans le journal la raison d'arrêt et le début
  // de la réponse, pour savoir ce que l'IA a réellement renvoyé.
  if (texte.indexOf('{') < 0 || texte.lastIndexOf('}') <= texte.indexOf('{')) {
    throw erreur('Réponse illisible (arrêt=' + (corps.stop_reason || '?') + ', modèle=' + (corps.model || '?') +
      ', blocs=' + (blocs.map(b => b.type).join('+') || 'aucun') + ') : ' +
      JSON.stringify(texte.slice(0, 300)), 'REPONSE');
  }
  return texte;
}

function extraireJson(texte) {
  const debut = texte.indexOf('{');
  const fin = texte.lastIndexOf('}');
  if (debut < 0 || fin <= debut) throw erreur('Réponse illisible', 'REPONSE');
  try { return JSON.parse(texte.slice(debut, fin + 1)); }
  catch (e) { throw erreur('Réponse illisible (JSON invalide) : ' + JSON.stringify(texte.slice(0, 300)), 'REPONSE'); }
}

// Met une plaque au format d'affichage français.
// SIV (depuis 2009) : AB-123-CD. Ancien FNI : 1234 AB 72 (départements 2A/2B et 971-976 acceptés).
// Autre (étrangère, W garage…) : caractères en majuscules, format 'AUTRE'.
function formaterPlaque(brute) {
  const c = (typeof brute === 'string' ? brute : '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  let m = c.match(/^([A-Z]{2})(\d{3})([A-Z]{2})$/);
  if (m) return { plaque: m[1] + '-' + m[2] + '-' + m[3], format: 'SIV', lettresInterdites: /[IOU]/.test(m[1] + m[3]) };
  m = c.match(/^(\d{1,4})([A-Z]{1,3})(97[1-6]|2A|2B|\d{2})$/);
  if (m) return { plaque: m[1] + ' ' + m[2] + ' ' + m[3], format: 'FNI', lettresInterdites: false };
  return { plaque: c.slice(0, 15), format: c ? 'AUTRE' : '', lettresInterdites: false };
}

function analyserPlaque(texte) {
  const brut = extraireJson(texte);
  const f = formaterPlaque(brut.plaque);
  return {
    plaque: f.plaque,
    format: f.format,
    // Les plaques SIV n'utilisent ni I, ni O, ni U : leur présence trahit une erreur de lecture.
    incertain: brut.incertain === true || f.lettresInterdites || f.format === 'AUTRE',
    lisible: brut.lisible !== false && f.plaque !== ''
  };
}

function analyserEquipement(texte) {
  const brut = extraireJson(texte);
  const cles = ['type', 'marque', 'modele', 'numeroSerie', 'fluide', 'chargeKg'];
  let fluide = nettoyer(brut.fluide, 20).toUpperCase().replace(/\s|-/g, '');
  if (/^\d/.test(fluide)) fluide = 'R' + fluide;
  if (fluide && !/^R\d/.test(fluide)) fluide = '';
  const charge = Number(String(brut.chargeKg == null ? '' : brut.chargeKg).replace(',', '.'));
  return {
    type: nettoyer(brut.type, 80),
    marque: nettoyer(brut.marque, 80),
    modele: nettoyer(brut.modele, 200),
    numeroSerie: nettoyer(brut.numeroSerie, 120),
    fluide,
    chargeKg: brut.chargeKg != null && brut.chargeKg !== '' && Number.isFinite(charge) && charge > 0 && charge < 1000 ? Math.round(charge * 1000) / 1000 : null,
    incertains: Array.isArray(brut.incertains) ? brut.incertains.filter(k => cles.includes(k)) : [],
    lisible: brut.lisible !== false
  };
}

/* Plaque(s) signalétique(s) d'un équipement : 1 ou 2 photos lues en un seul appel. */
export async function lirePlaqueEquipement(images, options) {
  const liste = (Array.isArray(images) ? images : [images]).filter(Boolean).slice(0, 2);
  if (!liste.length) throw erreur('Photo manquante', 'PHOTO_MANQUANTE');
  return analyserEquipement(await appelerVision(liste, null, CONSIGNE_EQUIPEMENT, 1500, options));
}

export async function lireEtiquette(image, mediaType, options) {
  return analyserReponse(await appelerVision(image, mediaType, CONSIGNE, 1500, options));
}

export async function lirePlaque(image, mediaType, options) {
  return analyserPlaque(await appelerVision(image, mediaType, CONSIGNE_PLAQUE, 600, options));
}

export const _interne = { preparerImage, analyserReponse, analyserPlaque, formaterPlaque, analyserEquipement };
