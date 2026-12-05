// services/lectureEtiquette.js
// Scan'Pièces : lecture par l'IA de vision Claude
//  - d'une étiquette de pièce (lireEtiquette)
//  - d'une plaque d'immatriculation, pour créer un chantier sans OR (lirePlaque)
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
  const img = preparerImage(image, mediaType);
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
            { type: 'image', source: { type: 'base64', media_type: img.type, data: img.data } },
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
  return (corps.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n');
}

function extraireJson(texte) {
  const debut = texte.indexOf('{');
  const fin = texte.lastIndexOf('}');
  if (debut < 0 || fin <= debut) throw erreur('Réponse illisible', 'REPONSE');
  try { return JSON.parse(texte.slice(debut, fin + 1)); }
  catch (e) { throw erreur('Réponse illisible', 'REPONSE'); }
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

export async function lireEtiquette(image, mediaType, options) {
  return analyserReponse(await appelerVision(image, mediaType, CONSIGNE, 400, options));
}

export async function lirePlaque(image, mediaType, options) {
  return analyserPlaque(await appelerVision(image, mediaType, CONSIGNE_PLAQUE, 150, options));
}

export const _interne = { preparerImage, analyserReponse, analyserPlaque, formaterPlaque };
