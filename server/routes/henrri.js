import express from "express";
import { verifyToken } from "../middleware/authMiddleware.js";
import Henrri from "../models/henrri.js";
import Donnees from "../models/donnees.js";
import Equipement, { cleClient as cleEquipement } from "../models/equipement.js";
import DocumentChantier from "../models/documentchantier.js";

const router = express.Router();

/* ───────────────────────────────────────────────────────────────
   Intégration API Henrri (facturation), par entreprise cliente.
   - Objectif 1 : récupérer les devis validés Henrri → les affecter
     à un mois du Prévisionnel (chantiers.html).
   - Objectif 2 : récupérer la base clients Henrri → préremplir les
     coordonnées de chantier + nouvelle page clients.html.

   Authentification Henrri : schéma propre à Henrri (PAS un OAuth2
   client_credentials standard) : POST /v1/users/authenticate avec un
   corps JSON {clientId, clientSecret} (identifiants propres à chaque
   entreprise, saisis dans la page Entreprise). Le secret ne repart
   JAMAIS vers le navigateur une fois enregistré (la lecture de la
   config le masque).

   Contrat d'API confirmé via la documentation du SDK non officiel
   "henrri-connect" (sandbox https://api-sandbox.henrri.io) après
   échec du premier test réel (HTTP 404 sur l'ancien chemin
   /api/oauth/token, qui n'existe pas).

   ⚠ Environnement (sandbox / production) : Henrri utilise DEUX hôtes
   distincts, confirmés par le README du SDK "henrri-connect" —
   https://api-sandbox.henrri.io (bac à sable, données fictives, clé
   de test) et https://api.henrri.io (production, vraies données,
   nécessite une clé de production demandée via le formulaire Henrri
   dédié). Une même paire client_id/secret n'est valable que sur l'un
   des deux hôtes : le choix se fait par entreprise cliente, via le
   champ henrriEnvironnement enregistré dans la config Henrri.
   ─────────────────────────────────────────────────────────────── */

const HENRRI_URL_SANDBOX    = "https://api-sandbox.henrri.io";
const HENRRI_URL_PRODUCTION = "https://api.henrri.io";
const HENRRI_TOKEN_PATH = "/v1/users/authenticate";
const HENRRI_DOCS_PATH  = "/v1/documents";
const HENRRI_CUST_PATH  = "/v1/customers";

function _baseUrl(environnement) {
  return environnement === "production" ? HENRRI_URL_PRODUCTION : HENRRI_URL_SANDBOX;
}

// En-têtes obligatoires sur tous les appels Henrri (y compris l'authentification).
function _entetesHenrri(token) {
  const h = {
    "Content-Type": "application/json",
    "Accept": "application/json",
    "X-Version": "1.0"
  };
  if (token) h["Authorization"] = "Bearer " + token;
  return h;
}

// Cache mémoire des tokens en cours (évite une authentification à chaque appel).
// Clé = clientId Suiv'Heures + environnement (un token sandbox et un token
// production ne sont jamais interchangeables, même pour la même entreprise).
const _tokenCache = new Map();

async function obtenirToken(clientId, henrriClientId, henrriClientSecret, environnement) {
  const cle = clientId + ":" + (environnement || "sandbox");
  const cache = _tokenCache.get(cle);
  if (cache && cache.expire > Date.now() + 5000) return cache.token;

  const r = await fetch(_baseUrl(environnement) + HENRRI_TOKEN_PATH, {
    method: "POST",
    headers: _entetesHenrri(),
    body: JSON.stringify({
      clientId: henrriClientId,
      clientSecret: henrriClientSecret
    })
  });
  if (!r.ok) {
    const detail = await r.text().catch(() => "");
    throw new Error(`Authentification Henrri refusée (HTTP ${r.status}) ${detail.slice(0, 300)}`);
  }
  const d = await r.json();
  const token = d.access_token || d.token;
  if (!token) throw new Error("Réponse Henrri sans jeton d'accès");
  const dureeSec = Number(d.expires_in) || 3600;
  _tokenCache.set(cle, { token, expire: Date.now() + dureeSec * 1000 });
  return token;
}

async function appelHenrri(clientId, henrriClientId, henrriClientSecret, environnement, chemin, params) {
  const token = await obtenirToken(clientId, henrriClientId, henrriClientSecret, environnement);
  const url = new URL(_baseUrl(environnement) + chemin);
  Object.entries(params || {}).forEach(([k, v]) => { if (v != null && v !== "") url.searchParams.set(k, v); });
  const r = await fetch(url, { headers: _entetesHenrri(token) });
  if (!r.ok) {
    const detail = await r.text().catch(() => "");
    throw new Error(`Appel Henrri échoué (HTTP ${r.status}) ${detail.slice(0, 300)}`);
  }
  return r.json();
}

// La limite maximale acceptée par Henrri est 100 par page (confirmé par erreur
// 400 "limit must be between 1 and 100"). On parcourt donc les pages successives
// (page=1,2,…) jusqu'à obtenir moins de 100 éléments ou atteindre un plafond de
// sécurité, afin de ne pas manquer un document récent situé au-delà de la 1ère page.
const HENRRI_LIMITE_PAGE = 100;
const HENRRI_PAGES_MAX   = 10; // plafond de sécurité = 1000 éléments max

// Simplifie un numéro de devis Henrri : ne garde que les 3 derniers groupes
// séparés par "-", en partant de la droite (ex. "I-26-09-1" → "26-09-1").
function _simplifierReference(ref) {
  const parties = String(ref || "").split("-").filter(Boolean);
  return parties.slice(-3).join("-");
}

/* Fiche client Henrri (objet "customer" d'un devis OU élément de /v1/customers,
   même modèle camelCase : name, address{address,postCode,city}, contacts[])
   → format des coordonnées de chantier de Suiv'Heures. */
function _clientHenrriVersFiche(c) {
  const adr = (c && c.address) || {};
  const contacts = Array.isArray(c && c.contacts) ? c.contacts : [];
  const principal = contacts.find(ct => ct && (ct.primary || ct.isPrimary)) || contacts[0] || {};
  return {
    id: c && c.id != null ? String(c.id) : "",
    nom: (c && (c.name || c.tradeName || c.companyName)) || "",
    adresse: adr.address || "",
    ville: [adr.postCode, adr.city].filter(Boolean).join(" ").trim() || adr.city || "",
    codePostal: adr.postCode || "",
    telephone: principal.phone || principal.mobile || (c && c.phone) || "",
    email: principal.email || (c && c.email) || ""
  };
}
// Même répartition mobile / fixe que coordonnees.js (_henrriVersCoord)
function _ficheVersCoordonnees(f) {
  // Fiche issue de l'import du fichier clients : mobile et fixe déjà séparés
  if (f && (f.mobile || f.fixe)) {
    return {
      adresse: String(f.adresse || "").slice(0, 500), ville: String(f.ville || "").slice(0, 200),
      mobile: String(f.mobile || "").slice(0, 40), fixe: String(f.fixe || "").slice(0, 40),
      email: String(f.email || "").trim().slice(0, 120)
    };
  }
  const tel = String((f && f.telephone) || "");
  const estMobile = /^0[67]/.test(tel.replace(/[.\s-]/g, ""));
  return {
    adresse: String((f && f.adresse) || "").slice(0, 500),
    ville:   String((f && f.ville) || "").slice(0, 200),
    mobile:  (estMobile ? tel : "").slice(0, 40),
    fixe:    (estMobile ? "" : tel).slice(0, 40),
    email:   String((f && f.email) || "").trim().slice(0, 120)
  };
}
const _coordVide = c => !c || (!c.adresse && !c.ville && !c.mobile && !c.fixe && !c.email);

async function appelHenrriPagine(clientId, henrriClientId, henrriClientSecret, environnement, chemin, params) {
  let tous = [];
  for (let page = 1; page <= HENRRI_PAGES_MAX; page++) {
    const data = await appelHenrri(clientId, henrriClientId, henrriClientSecret, environnement, chemin, {
      ...params,
      limit: HENRRI_LIMITE_PAGE,
      page
    });
    const liste = Array.isArray(data.elements) ? data.elements
                : (Array.isArray(data.data) ? data.data : (Array.isArray(data) ? data : []));
    tous = tous.concat(liste);
    const aUneSuite = data.meta && typeof data.meta.hasNext === "boolean" ? data.meta.hasNext : liste.length >= HENRRI_LIMITE_PAGE;
    if (!aUneSuite) break; // dernière page atteinte
  }
  return tous;
}

async function _config(clientId) {
  let cfg = await Henrri.findOne({ clientId });
  if (!cfg) cfg = await Henrri.create({ clientId });
  return cfg;
}

/* ───────────────────────────────────────────────────────────────
   Henrri « version pilotage » : OUI / NON, puis mode de liaison
   - mode "api"    : connexion API (client_id/secret), fonctionnement historique ;
   - mode "import" : import d'un export Excel des devis validés (même démarche
                     que DuoPilot : dépôt → correspondance des colonnes →
                     rapport → application).
   Les champs pilotage / mode / devisFichier ne sont pas forcément déclarés dans
   le modèle Mongoose : ils sont LUS en .lean() (renvoie tout ce qui est en base)
   et ÉCRITS avec { strict: false }, ce qui évite toute modification du modèle.
   Compatibilité : une entreprise déjà connectée par API avant cette évolution
   (pas de champ pilotage) est lue comme pilotage = oui, mode = api.
   ─────────────────────────────────────────────────────────────── */
async function _etat(clientId) {
  let brut = await Henrri.findOne({ clientId }).lean();
  if (!brut) { await _config(clientId); brut = (await Henrri.findOne({ clientId }).lean()) || {}; } // crée le document au besoin
  return _etatDepuis(brut);
}
function _etatDepuis(brut) {
  const pilotage = typeof brut.pilotage === "boolean" ? brut.pilotage : !!brut.actif;
  const mode = brut.mode === "import" ? "import" : "api";
  const actifApi = !!brut.actif;
  // « Henrri actif » au sens de l'appli : bouton Devis Henrri, page Clients…
  const henrriActif = pilotage && (mode === "import" || actifApi);
  return {
    brut, pilotage, mode, actifApi, henrriActif,
    devisFichier: Array.isArray(brut.devisFichier) ? brut.devisFichier : [],
    devisImportes: Array.isArray(brut.devisImportes) ? brut.devisImportes.map(String) : [],
    devisIgnores:  Array.isArray(brut.devisIgnores)  ? brut.devisIgnores.map(String)  : []
  };
}

// Nombre lu dans un export : accepte 12,5 / "12,5 h" / 12.5 / vide → null
function _nombre(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return isFinite(v) ? v : null;
  const t = String(v).replace(/\u00a0/g, " ").replace(/\s+/g, "").replace(/h$/i, "").replace(",", ".");
  if (t === "") return null;
  const n = parseFloat(t);
  return isFinite(n) ? n : null;
}
const _txt = (v, max) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max || 200);

// Heures de référence : heures analysées si > 0, sinon nombre d'heures du devis
function _heuresReference(d) {
  const ha = Number(d && d.heuresAnalysees) || 0;
  if (ha > 0) return { valeur: ha, source: "analysees" };
  const h = Number(d && d.heures) || 0;
  return { valeur: h > 0 ? h : null, source: h > 0 ? "devis" : "" };
}

/* ── Statut du devis (colonne OBLIGATOIRE de l'export des devis validés) ──
   Seule valeur admise : « EtatAccepté » (accents, casse et espaces ignorés).
   Tout autre statut, ou une colonne absente, bloque l'import du fichier entier. */
const STATUT_VALIDE = "EtatAccepté";
const _statutOk = v => /^etat ?accepte$/.test(
  String(v == null ? "" : v).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim());
function _controleStatuts(lignes) {
  const liste = Array.isArray(lignes) ? lignes : [];
  if (!liste.length) return null;
  if (liste.some(l => !l || !Object.prototype.hasOwnProperty.call(l, "statut")))
    return "Import refusé : la colonne « Statut du devis » est obligatoire dans le fichier des devis validés.";
  const autres = new Map();
  liste.forEach(l => {
    if (_statutOk(l.statut)) return;
    const v = _txt(l.statut, 60) || "(vide)";
    autres.set(v, (autres.get(v) || 0) + 1);
  });
  if (!autres.size) return null;
  const n = Array.from(autres.values()).reduce((a, b) => a + b, 0);
  return "Import refusé : " + n + " devis n'ont pas le statut « " + STATUT_VALIDE + " » ("
    + Array.from(autres.entries()).slice(0, 5).map(([v, k]) => "« " + v + " » : " + k).join(", ")
    + "). Le fichier ne doit contenir que des devis à l'état « " + STATUT_VALIDE + " ».";
}

/* Ligne envoyée par import-henrri.html → devis normalisé (ou { rejet }) */
function _normaliserLigne(l) {
  const numero = _txt(l && l.numero, 60);
  const nom = _txt([l && l.nom, l && l.prenom].filter(x => _txt(x)).join(" "), 200);
  if (!numero) return { rejet: "N° de devis manquant", nom };
  if (!nom) return { rejet: "Nom manquant", numero };
  if (!_statutOk(l.statut)) return { rejet: "Statut différent de « " + STATUT_VALIDE + " »", numero, nom };
  return {
    id: "imp:" + numero.toUpperCase(),
    numero,
    reference: _simplifierReference(numero) || numero,
    client: nom,
    codeClient: _txt(l.codeClient, 60),
    objet: _txt(l.objet, 200),
    heures: _nombre(l.heures),
    heuresAnalysees: _nombre(l.heuresAnalysees)
  };
}

// Téléphone : Excel perd souvent le 0 initial (612345678 → 0612345678)
function _tel(v) {
  let t = String(v == null ? "" : v).trim();
  if (/^\d{9}$/.test(t)) t = "0" + t;
  // Format international Henrri (+33298980020) → format français (0298980020)
  if (/^\+33\s?[1-9]/.test(t)) t = "0" + t.replace(/^\+33\s?/, "");
  return t.slice(0, 40);
}
const _estMobile = t => /^(\+33\s?|0)[67]/.test(String(t || "").replace(/[.\s-]/g, ""));

/* Ligne du fichier « liste des clients Henrri » → fiche de la base clients
   (même format que clientsCache, + mobile/fixe séparés). */
function _normaliserClient(l) {
  const nom = _txt([l && l.nom, l && l.prenom].filter(x => _txt(x)).join(" "), 200);
  if (!nom) return null;
  const code = _txt(l.codeClient, 60);
  let mobile = _tel(l.mobile), fixe = "";
  const tel = _tel(l.telephone);
  if (tel) {
    if (!mobile && _estMobile(tel)) mobile = tel;
    else if (tel !== mobile) fixe = tel;
  }
  const cp = _txt(l.codePostal, 20), ville = _txt(l.ville, 200);
  const fiche = {
    code,
    nom,
    adresse: _txt([l.adresse, l.adresse2].filter(x => _txt(x)).join(", "), 500),
    codePostal: cp,
    ville: [cp, ville].filter(Boolean).join(" ").trim(),
    telephone: mobile || fixe,
    mobile, fixe,
    email: _txt(l.email, 120)
  };
  return { id: "imp:" + _cleFicheClient(fiche), ...fiche };
}
/* Clé d'une fiche de la base clients : code client s'il existe ; sinon NOM + ADRESSE +
   CODE POSTAL. L'export Henrri n'a souvent ni code ni prénom : avec le nom seul,
   tous les homonymes (4 « MEUNIER » à des adresses différentes…) étaient fusionnés
   en UNE fiche aux coordonnées mélangées. Accents et casse ignorés : une même fiche
   en double dans Henrri (« L'ÉPI FLEURI » / « L'EPI FLEURI ») reste fusionnée. */
const _normAdr = v => String(v == null ? "" : v).normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
function _cleAdresse(f) {
  const cp = (f && f.codePostal) || ((String((f && f.ville) || "").match(/\b\d{5}\b/) || [""])[0]);
  return _normAdr(f && f.adresse) + "|" + _normAdr(cp);
}
const _cleFicheClient = f => (f.code ? "#" + String(f.code).toUpperCase() : _cleClient(f.nom) + "|" + _cleAdresse(f));
/* Fiche importée avec l'ANCIEN format de clé (nom seul) : à remplacer au prochain import */
const _ficheAncienFormat = c => !!(c && !c.code && typeof c.id === "string" && c.id.startsWith("imp:") && c.id.indexOf("|") === -1);

/* ── Recherche du client d'un devis importé dans la base clients ──
   L'export Henrri ne contient pas les coordonnées : on les cherche dans ce que
   Suiv'Heures connaît déjà, pour PROPOSER de les reporter sur la fiche du
   chantier créé à l'affectation :
   1. les fiches coordonnées de chantier (planning, prévisionnel, page Clients),
      dont le nom correspond au client (n° de devis final « 26-09-1 » ignoré) ;
   2. à défaut, la base clients Henrri en cache (connexion API antérieure).
   Comparaison sans accents ni casse, ordre des mots indifférent
   (« DUPONT Jean » = « Jean Dupont »). Plusieurs fiches pour un même client :
   on garde la plus complète. */
const _RE_REF_DEVIS = /\s+\d{2}-\d{2}-\d+\s*$/;
function _cleClient(nom) {
  return String(nom || "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toUpperCase().replace(_RE_REF_DEVIS, "")
    .replace(/[^A-Z0-9]+/g, " ").trim()
    .split(" ").filter(Boolean).sort().join(" ");
}
const _nbChamps = c => ["adresse", "ville", "mobile", "fixe", "email"].filter(k => c && String(c[k] || "").trim()).length;

function _indexBaseClients(coordonneesChantiers, clientsCache) {
  const index = new Map();
  // Liste complète pour la recherche approchée et la liste de choix (voir _coordPourDevis)
  index._candidats = [];
  // Clients Henrri par nom : plusieurs fiches = homonymes (le nom seul ne suffit pas)
  index._henrriParNom = new Map();
  const candidat = (cle, coord, source, nomTrouve) =>
    index._candidats.push({ mots: cle.split(" "), coord, source, nomTrouve, email: String(coord.email || "").toLowerCase() });
  const proposer = (cle, coord, source, nomTrouve) => {
    if (!cle || _coordVide(coord)) return;
    if (cle.charAt(0) !== "#") candidat(cle, coord, source, nomTrouve);
    const actuel = index.get(cle);
    if (!actuel || (actuel.source === source && _nbChamps(coord) > _nbChamps(actuel.coord)))
      index.set(cle, { coord, source, nomTrouve });
  };
  // 1. Fiches coordonnées (prioritaires : saisies ou corrigées dans Suiv'Heures)
  Object.entries(coordonneesChantiers || {}).forEach(([nom, c]) => {
    if (!c || typeof c !== "object") return;
    const coord = {
      adresse: String(c.adresse || "").slice(0, 500), ville: String(c.ville || "").slice(0, 200),
      mobile: String(c.mobile || "").slice(0, 40), fixe: String(c.fixe || "").slice(0, 40),
      email: String(c.email || "").trim().slice(0, 120)
    };
    proposer(_cleClient(nom), coord, "fiche", nom);
  });
  // 2. Base clients Henrri (fichier importé ou API), pour les clients absents des
  //    fiches ; indexée aussi par code client quand il existe (« #C0012 »)
  (Array.isArray(clientsCache) ? clientsCache : []).forEach(f => {
    if (!f) return;
    const coord = _ficheVersCoordonnees(f);
    // Nom corrigé avec ✏️ (page Clients) : l'ancien nom Henrri, encore porté par les devis, reste reconnu
    if (!_coordVide(coord)) new Set([_cleClient(f.nom), _cleClient(f.nomHenrri)]).forEach(cle => {
      if (!cle) return;
      candidat(cle, coord, "henrri", f.nom);
      const l = index._henrriParNom.get(cle) || [];
      l.push(coord); index._henrriParNom.set(cle, l);
      if (!index.has(cle)) index.set(cle, { coord, source: "henrri", nomTrouve: f.nom });   // fiche Suiv'Heures prioritaire
    });
    if (f.code) proposer("#" + String(f.code).toUpperCase(), coord, "henrri", f.nom);
  });
  return index;
}

/* Signature d'une adresse : deux propositions identiques n'apparaissent qu'une fois */
const _sigCoord = c => [c.adresse, c.ville, c.email].map(_normAdr).join("|");
function _nbDistinctes(coords) { return new Set((coords || []).map(_sigCoord)).size; }

/* Clients dont TOUS les mots du nom figurent dans le nom du devis (« MEUNIER » pour
   « MEUNIER SUZANNE »), du plus précis au moins précis, fiches Suiv'Heures d'abord. */
function _candidatsPour(d, index) {
  const ens = new Set(_cleClient(d && d.client).split(" ").filter(Boolean));
  if (!ens.size || !Array.isArray(index._candidats)) return [];
  const vus = new Set();
  return index._candidats
    .filter(c => c.mots.length && c.mots.every(m => ens.has(m)))
    .sort((a, b) => (b.mots.length - a.mots.length) || ((a.source === "fiche" ? 0 : 1) - (b.source === "fiche" ? 0 : 1)))
    .filter(c => { const k = _sigCoord(c.coord); if (vus.has(k)) return false; vus.add(k); return true; })
    .slice(0, 12)
    .map(c => ({ coord: c.coord, source: c.source, nomTrouve: c.nomTrouve }));
}

/* Coordonnées d'un devis :
   0. choix déjà fait dans la modale pour ce nom de client (choixClients) ;
   1. fiche Suiv'Heures du même nom ;
   2. base clients Henrri par code client, puis par nom — sauf homonymes
      (plusieurs fiches au même nom, adresses différentes) : liste de choix ;
   3. recherche approchée : liste de choix, rien n'est pré-sélectionné.
   Une proposition « approx » ne porte PAS de coordonnées : l'utilisateur choisit. */
function _coordPourDevis(d, index, choix) {
  const cle = _cleClient(d && d.client);
  const memo = cle && choix ? choix[cle] : null;
  if (memo) {
    const candidats = _candidatsPour(d, index);
    return memo.aucun
      ? { coord: null, aucun: true, choisi: true, candidats }
      : { coord: memo.coord, source: memo.source || "choix", nomTrouve: memo.nomTrouve || "", choisi: true, candidats };
  }
  const parNom = index.get(cle);
  if (parNom && parNom.source === "fiche") return parNom;
  const parCode = d && d.codeClient ? index.get("#" + String(d.codeClient).toUpperCase()) : null;
  if (parCode) return parCode;
  if (parNom && _nbDistinctes(index._henrriParNom && index._henrriParNom.get(cle)) > 1)
    return { coord: null, approx: true, ambigu: true, candidats: _candidatsPour(d, index), suggere: -1 };
  return parNom || _coordApprochee(d, index) || null;
}

/* Recherche approchée : la liste clients Henrri ne contient souvent que le NOM
   de famille (« PITET ») alors que le devis porte « PITET Virginie ». On retient
   une fiche dont TOUS les mots figurent dans le nom du devis, si elle est seule
   dans ce cas ; s'il y en a plusieurs (homonymes), celle dont l'e-mail contient
   un autre mot du devis (le prénom) ; sinon rien (pas de devinette).
   Fiches Suiv'Heures prioritaires sur la base Henrri. Signalée « approx ». */
function _coordApprochee(d, index) {
  const candidats = _candidatsPour(d, index);
  if (!candidats.length) return null;
  // Indice : un seul candidat dont l'e-mail contient un autre mot du devis (le prénom)
  const motsDevis = _cleClient(d && d.client).split(" ").filter(Boolean);
  const suggestions = candidats.map((c, i) => {
    const mots = _cleClient(c.nomTrouve).split(" ");
    const autres = motsDevis.filter(m => !mots.includes(m) && m.length > 2).map(m => m.toLowerCase());
    const mail = String(c.coord.email || "").toLowerCase();
    return mail && autres.some(m => mail.includes(m)) ? i : -1;
  }).filter(i => i >= 0);
  return { coord: null, approx: true, candidats, suggere: suggestions.length === 1 ? suggestions[0] : -1 };
}

/* ── Devis réellement présents dans le Prévisionnel ──
   « Affecté » ne se fie plus seulement à la liste devisImportes : si la ligne créée
   à l'affectation a été supprimée (ou renommée sans son n°), le devis redevient
   « à affecter » et il est reproposé. Une ligne porte le n° simplifié en dernier
   mot (« MENAGER Philippe 26-06-99 ») : on relève ce dernier mot sur toutes les
   lignes de toutes les années / tous les mois. */
async function _refsAuPrevisionnel(clientId) {
  const refs = new Set();
  const doc = await Donnees.findOne({ clientId }, "previsionnel").lean();
  const prev = (doc && doc.previsionnel) || {};
  Object.values(prev).forEach(an => {
    if (!an || typeof an !== "object") return;
    Object.values(an).forEach(m => {
      (m && Array.isArray(m.chantiers) ? m.chantiers : []).forEach(ch => {
        const mots = String((ch && ch.client) || "").trim().toUpperCase().split(/\s+/);
        const der = mots[mots.length - 1];
        if (der && der.indexOf("-") > 0) refs.add(der);
      });
    });
  });
  return refs;
}
const _refDevis = d => String((d && (d.reference || _simplifierReference(d.numero))) || "").trim().toUpperCase();
/* Statut d'un devis : "affecte" seulement si sa ligne existe encore au Prévisionnel */
function _fabriqueStatut(etat, refs) {
  const affectes = new Set(etat.devisImportes);
  const ecartes = new Set(etat.devisIgnores);
  return (id, d) => {
    if (affectes.has(id) && (!refs || refs.has(_refDevis(d)))) return "affecte";
    if (ecartes.has(id)) return "ecarte";
    return "attente";
  };
}

const CHAMPS_COMPARES = [
  ["client", "Nom"], ["codeClient", "Code client"], ["objet", "Objet"], ["heures", "Nombre d'heures"], ["heuresAnalysees", "Heures analysées"]
];

/* Analyse (sans écriture) d'un lot de lignes au regard de ce qui est déjà en base */
function _analyserImport(lignes, etat, refs) {
  const existants = new Map(etat.devisFichier.map(d => [String(d.id), d]));
  const statutDe = _fabriqueStatut(etat, refs);
  const statut = (id, d) => statutDe(id, d || existants.get(id));

  const vus = new Set();
  const r = { nouveaux: [], misAJour: [], inchanges: [], absents: [], doublons: [], rejets: [], valides: [] };
  (Array.isArray(lignes) ? lignes : []).slice(0, 5000).forEach(l => {
    const d = _normaliserLigne(l || {});
    if (d.rejet) { r.rejets.push({ raison: d.rejet, numero: d.numero || "", client: d.nom || "" }); return; }
    if (vus.has(d.id)) { r.doublons.push({ numero: d.numero, client: d.client }); return; }
    vus.add(d.id);
    r.valides.push(d);
    const ref = _heuresReference(d);
    const resume = { numero: d.numero, client: d.client, heures: d.heures, heuresAnalysees: d.heuresAnalysees,
                     heuresRef: ref.valeur, heuresRefSource: ref.source, statut: statut(d.id, d) };
    const ancien = existants.get(d.id);
    if (!ancien) { r.nouveaux.push(resume); return; }
    const changements = [];
    CHAMPS_COMPARES.forEach(([cle, libelle]) => {
      const a = ancien[cle] == null ? "" : ancien[cle];
      const b = d[cle] == null ? "" : d[cle];
      if (String(a) !== String(b)) changements.push({ champ: libelle, avant: a, apres: b });
    });
    if (changements.length) r.misAJour.push({ ...resume, changements });
    else r.inchanges.push(resume);
  });
  etat.devisFichier.forEach(d => {
    if (!vus.has(String(d.id)) && statut(String(d.id), d) === "attente")
      r.absents.push({ numero: d.numero, client: d.client });
  });
  r.totaux = {
    lignes: Array.isArray(lignes) ? lignes.length : 0,
    nouveaux: r.nouveaux.length, misAJour: r.misAJour.length, inchanges: r.inchanges.length,
    absents: r.absents.length, doublons: r.doublons.length, rejets: r.rejets.length
  };
  return r;
}

// ── Lire l'état de la connexion (jamais le secret en clair) ──
router.get("/config", verifyToken, async (req, res) => {
  try {
    const clientId = (req.user.clientId || "").toUpperCase();
    /* Lecture LÉGÈRE : ce point est appelé à chaque affichage du Prévisionnel
       (bouton « Devis Henrri ») ; on ne charge ni la base clients, ni les devis
       importés, ni la copie d'annulation — seulement leur nombre. */
    const lire = () => Henrri.aggregate([
      { $match: { clientId } },
      { $project: {
          actif: 1, pilotage: 1, mode: 1, devisFichierLe: 1,
          henrriClientId: 1, henrriClientSecret: 1, henrriEnvironnement: 1,
          nbDevisFichier: { $size: { $ifNull: ["$devisFichier", []] } }
      } }
    ]);
    let [brut] = await lire();
    if (!brut) { await _config(clientId); [brut] = await lire(); }
    brut = brut || {};
    const etat = _etatDepuis(brut);
    const cfg = brut;
    res.json({
      ok: true,
      actif: cfg.actif,                     // connexion API active (historique)
      pilotage: etat.pilotage,              // Henrri version pilotage : oui / non
      mode: etat.mode,                      // "api" | "import"
      henrriActif: etat.henrriActif,        // fonctions Henrri visibles dans l'appli
      nbDevisFichier: brut.nbDevisFichier || 0,
      devisFichierLe: etat.brut.devisFichierLe || null,
      henrriClientId: cfg.henrriClientId || "",
      henrriClientSecretDefini: !!cfg.henrriClientSecret,
      henrriEnvironnement: cfg.henrriEnvironnement || "sandbox"
    });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

// ── Enregistrer / mettre à jour les identifiants API Henrri ──
router.post("/config", verifyToken, async (req, res) => {
  try {
    const clientId = (req.user.clientId || "").toUpperCase();
    const henrriClientId     = String(req.body.henrriClientId || "").trim();
    const henrriClientSecret = String(req.body.henrriClientSecret || "").trim();
    // Nouvelle page Entreprise : pilotage (oui/non) + mode (api/import).
    // Ancienne page (pas de champ pilotage) : comportement historique.
    const avecPilotage = typeof req.body.pilotage === "boolean";
    const pilotage = avecPilotage ? req.body.pilotage : !!req.body.actif;
    const mode = avecPilotage ? (req.body.mode === "import" ? "import" : "api") : "api";
    // La connexion API n'est active que si pilotage = oui ET mode = api
    const actif = pilotage && mode === "api";
    const environnement = req.body.henrriEnvironnement === "production" ? "production" : "sandbox";

    if (actif && !henrriClientId) {
      return res.status(400).json({ ok: false, message: "Client ID Henrri requis pour activer la connexion." });
    }

    const cfg = await _config(clientId);
    // On ne garde le secret précédent que si un nouveau n'est pas fourni (permet de
    // modifier le seul Client ID sans ressaisir le secret déjà enregistré).
    const secretAEnregistrer = henrriClientSecret || cfg.henrriClientSecret;

    if (actif) {
      if (!secretAEnregistrer) {
        return res.status(400).json({ ok: false, message: "Client Secret Henrri requis pour activer la connexion." });
      }
      // Valide les identifiants tout de suite (retour d'erreur clair si invalides),
      // sur l'hôte correspondant à l'environnement choisi (sandbox ou production).
      try {
        _tokenCache.delete(clientId + ":" + environnement);
        await obtenirToken(clientId, henrriClientId || cfg.henrriClientId, secretAEnregistrer, environnement);
      } catch (e) {
        return res.status(400).json({ ok: false, message: "Connexion à Henrri impossible : " + e.message });
      }
    }

    cfg.henrriClientId      = henrriClientId || cfg.henrriClientId;
    cfg.henrriClientSecret  = secretAEnregistrer;
    cfg.henrriEnvironnement = environnement;
    cfg.actif               = actif;
    cfg.updatedAt           = new Date();
    await cfg.save();
    await Henrri.updateOne({ clientId }, { $set: { pilotage, mode } }, { strict: false });
    _tokenCache.delete(clientId + ":sandbox");
    _tokenCache.delete(clientId + ":production");

    res.json({ ok: true, actif: cfg.actif, pilotage, mode });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

// ── Désactiver / effacer la connexion Henrri ──
router.delete("/config", verifyToken, async (req, res) => {
  try {
    const clientId = (req.user.clientId || "").toUpperCase();
    await Henrri.findOneAndUpdate(
      { clientId },
      { $set: { actif: false, henrriClientId: "", henrriClientSecret: "", updatedAt: new Date() } },
      { upsert: true }
    );
    _tokenCache.delete(clientId + ":sandbox");
    _tokenCache.delete(clientId + ":production");
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

// ── Devis validés Henrri non encore affectés au Prévisionnel ──
router.get("/devis", verifyToken, async (req, res) => {
  try {
    const clientId = (req.user.clientId || "").toUpperCase();
    const cfg = await _config(clientId);
    const etat = await _etat(clientId);
    if (!etat.pilotage) return res.status(400).json({ ok: false, message: "Henrri n'est pas activé (page Entreprise)." });

    // ── Mode « import de devis validés » : liste issue du dernier import Excel ──
    if (etat.mode === "import") {
      let indexBase = new Map();
      try {
        const doc = await Donnees.findOne({ clientId }, "coordonneesChantiers").lean();
        indexBase = _indexBaseClients(doc && doc.coordonneesChantiers, cfg.clientsCache);
      } catch (e) {
        console.warn("[HENRRI] base clients illisible :", e.message);
      }
      const refs = await _refsAuPrevisionnel(clientId);
      const statutDe = _fabriqueStatut(etat, refs);
      const affectes = new Set(etat.devisImportes);
      const ecartesListe = etat.devisFichier
        .filter(d => d && statutDe(String(d.id), d) === "ecarte")
        .map(d => ({ id: String(d.id), client: d.client || "", reference: d.reference || d.numero || "", numero: d.numero || "" }));
      const devis = etat.devisFichier
        .filter(d => d && statutDe(String(d.id), d) === "attente")
        .map(d => {
          const ref = _heuresReference(d);
          return {
            id: String(d.id),
            client: d.client || "",
            reference: d.reference || d.numero || "",
            numero: d.numero || "",
            objet: d.objet || "",
            montant: null,
            date: null,
            signe: false,
            heures: d.heures,
            heuresAnalysees: d.heuresAnalysees,
            heuresRef: ref.valeur,
            heuresRefSource: ref.source,
            // Pas de coordonnées dans l'export : coordonnées trouvées dans la base
            // clients, à PROPOSER (case cochée par défaut dans la modale)
            coordonnees: null,
            coordBase: _coordPourDevis(d, indexBase, etat.brut.choixClients || {}),
            customerId: "",
            // Déjà affecté, mais sa ligne n'existe plus au Prévisionnel : reproposé
            orphelin: affectes.has(String(d.id))
          };
        });
      return res.json({ ok: true, mode: "import", devis, ecartes: ecartesListe, importeLe: etat.brut.devisFichierLe || null,
        annulable: !!etat.brut.importAvant });
    }

    if (!cfg.actif) return res.status(400).json({ ok: false, message: "Connexion Henrri non activée." });

    // Filtre côté Henrri sur le type de document (devis = "Quotation") ;
    // le statut "devis validé/émis" (par opposition à un brouillon) correspond
    // au champ booléen "finalized" — confirmé par test réel : le champ "validated"
    // reste à false même sur un devis que l'utilisateur vient de valider dans
    // Henrri (il correspond probablement à une validation comptable distincte).
    // La limite Henrri est plafonnée à 100/page : appelHenrriPagine() parcourt
    // les pages suivantes au besoin pour ne pas manquer un devis récent.
    const liste = await appelHenrriPagine(clientId, cfg.henrriClientId, cfg.henrriClientSecret, cfg.henrriEnvironnement, HENRRI_DOCS_PATH, {
      documentTypes: "quotation",
      finalized: true,
      sortBy: "date",
      sortOrder: "descending"
    });
    const dejaImportes = new Set((cfg.devisImportes || []).map(String));
    const dejaIgnores  = new Set((cfg.devisIgnores  || []).map(String));
    const refsPrev = await _refsAuPrevisionnel(clientId);
    const refApi = d => _simplifierReference(d.identity || d.reference || d.number || "").toUpperCase();
    // Affecté = dans devisImportes ET ligne encore présente au Prévisionnel
    const estAffecte = d => dejaImportes.has(String(d.id)) && refsPrev.has(refApi(d));
    const validesUniquement = liste.filter(d => d && d.finalized === true);
    const ecartesApi = validesUniquement
      .filter(d => !estAffecte(d) && dejaIgnores.has(String(d.id)))
      .map(d => ({ id: String(d.id), client: (d.customer && d.customer.name) || "",
                   reference: _simplifierReference(d.identity || d.reference || d.number || ""), numero: d.identity || "" }));
    const resultat = validesUniquement
      .filter(d => !estAffecte(d) && !dejaIgnores.has(String(d.id)))
      .map(d => ({
        orphelin: dejaImportes.has(String(d.id)),
        id: String(d.id),
        // Champs Henrri en camelCase (confirmé sur un vrai devis sandbox) :
        // customer.name, priceAfterTax, date, identity (= n° de pièce, ex. "I-26-09-1").
        client: (d.customer && d.customer.name) || "",
        montant: d.priceAfterTax ?? d.priceBeforeTax ?? null,
        date: d.date || null,
        reference: _simplifierReference(d.identity || d.reference || d.number || ""),
        // "validated" = validation électronique (acceptation en ligne par le client,
        // avec identité du signataire). Le statut manuel « Validé par le client »
        // de l'interface Henrri n'est PAS exposé par l'API : on ne s'en sert qu'en
        // information (badge « signé »), jamais comme filtre.
        signe: d.validated === true,
        // Coordonnées du client portées par le devis : renvoyées à l'affectation
        // pour remplir la fiche du chantier créé (adresse visible au planning).
        coordonnees: _ficheVersCoordonnees(_clientHenrriVersFiche(d.customer || {})),
        customerId: d.customer && d.customer.id != null ? String(d.customer.id) : ""
      }));
    res.json({ ok: true, mode: "api", devis: resultat, ecartes: ecartesApi });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

// ── Affecter un devis validé à un mois du Prévisionnel ──
// Structure réelle du Prévisionnel (voir chantiers.html) : previsionnel[annee][mois]
// où annee est une clé texte à 4 chiffres et mois un index 0-11 (pas "AAAA-MM").
router.post("/devis/:id/affecter", verifyToken, async (req, res) => {
  try {
    const clientId  = (req.user.clientId || "").toUpperCase();
    const devisId   = String(req.params.id);
    const anneeNum  = parseInt(req.body.annee, 10);
    const moisNum   = parseInt(req.body.mois, 10);
    const nomClient = String(req.body.client || "").trim();
    const reference = String(req.body.reference || "").trim();
    // Heures prévues proposées (mode import : heures analysées, sinon heures du devis).
    // Vide si non fourni (mode API) : saisie manuelle comme avant.
    const hNum = _nombre(req.body.hPrevues);
    const hPrevues = hNum != null && hNum > 0 ? hNum : "";
    if (!Number.isInteger(anneeNum) || anneeNum < 2000 || anneeNum > 2100)
      return res.status(400).json({ ok: false, message: "Année invalide." });
    if (!Number.isInteger(moisNum) || moisNum < 0 || moisNum > 11)
      return res.status(400).json({ ok: false, message: "Mois invalide (attendu 0-11)." });
    if (!nomClient) return res.status(400).json({ ok: false, message: "Nom du client manquant." });

    const annee = String(anneeNum);
    const mois  = String(moisNum);
    // Ligne nommée "<nom du client Henrri> <n° devis>" (ex. "Jean-paul CHAUVET
    // I-26-09-1"), pour distinguer plusieurs devis affectés au même client.
    const nomChantier = reference ? (nomClient + " " + reference) : nomClient;

    let doc = await Donnees.findOne({ clientId });
    if (!doc) return res.status(404).json({ ok: false, message: "Données introuvables." });

    const prev = doc.previsionnel || {};
    if (!prev[annee]) prev[annee] = {};
    if (!prev[annee][mois]) prev[annee][mois] = { hVendables: "", caObjectif: "", chantiers: [] };
    if (!Array.isArray(prev[annee][mois].chantiers)) prev[annee][mois].chantiers = [];
    prev[annee][mois].chantiers.push({ client: nomChantier, hPrevues });
    doc.previsionnel = prev;
    doc.markModified("previsionnel");

    // Coordonnées du chantier créé : sans elles, le planning (qui cherche l'adresse
    // sous le nom EXACT du chantier, « NOM 26-09-1 ») n'affiche rien, alors que la
    // base clients, elle, connaît l'adresse sous « NOM ». Source : coordonnées
    // portées par le devis (envoyées par chantiers.html), à défaut la base clients
    // Henrri en cache (par id client, puis par nom). Une fiche déjà remplie n'est
    // JAMAIS écrasée.
    let coordAjoutees = false;
    try {
      const cleCh = nomChantier.trim().toUpperCase();
      const coords = doc.coordonneesChantiers || {};
      if (_coordVide(coords[cleCh])) {
        let coord = null;
        const recu = req.body.coordonnees;
        if (recu && typeof recu === "object") {
          const c = {
            adresse: String(recu.adresse || "").slice(0, 500), ville: String(recu.ville || "").slice(0, 200),
            mobile: String(recu.mobile || "").slice(0, 40),    fixe: String(recu.fixe || "").slice(0, 40),
            email: String(recu.email || "").trim().slice(0, 120)
          };
          if (!_coordVide(c)) coord = c;
        }
        // Proposition refusée dans la modale (mode import) : aucune coordonnée reportée
        if (!coord && !req.body.sansCoordonnees) {
          const cfgC = await Henrri.findOne({ clientId }, "clientsCache");
          const cache = (cfgC && Array.isArray(cfgC.clientsCache)) ? cfgC.clientsCache : [];
          const custId = String(req.body.customerId || "");
          const nomU = nomClient.toUpperCase();
          const f = (custId && cache.find(x => x && String(x.id) === custId))
                 || cache.find(x => x && String(x.nom || "").trim().toUpperCase() === nomU);
          if (f) { const c = _ficheVersCoordonnees(f); if (!_coordVide(c)) coord = c; }
        }
        if (coord) {
          coords[cleCh] = coord;
          doc.coordonneesChantiers = coords;
          doc.markModified("coordonneesChantiers");
          coordAjoutees = true;
        }
      }
    } catch (e) {
      console.warn("[HENRRI] coordonnées non reportées sur le chantier :", e.message);
    }
    doc.updatedAt = new Date();
    await doc.save();

    await Henrri.updateOne(
      { clientId },
      { $addToSet: { devisImportes: devisId }, $set: { updatedAt: new Date() } },
      { upsert: true }
    );

    res.json({ ok: true, chantier: nomChantier, coordonnees: coordAjoutees });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

// ── Mémoriser le client choisi pour un nom de devis (homonymes / rapprochement approché) ──
// Corps : { client, coord, source, nomTrouve } | { client, aucun: true } | { client, reinitialiser: true }
router.post("/clients/choix", verifyToken, async (req, res) => {
  try {
    const clientId = (req.user.clientId || "").toUpperCase();
    const cle = _cleClient(req.body && req.body.client);
    if (!cle) return res.status(400).json({ ok: false, message: "Nom du client manquant." });
    const champ = "choixClients." + cle;   // clé : lettres, chiffres et espaces uniquement
    if (req.body.reinitialiser) {
      await Henrri.updateOne({ clientId }, { $unset: { [champ]: "" } }, { strict: false });
      return res.json({ ok: true });
    }
    let val;
    if (req.body.aucun) val = { aucun: true, le: new Date() };
    else {
      const c = req.body.coord || {};
      const coord = {
        adresse: _txt(c.adresse, 500), ville: _txt(c.ville, 200),
        mobile: _txt(c.mobile, 40), fixe: _txt(c.fixe, 40), email: _txt(c.email, 120)
      };
      if (_coordVide(coord)) return res.status(400).json({ ok: false, message: "Coordonnées vides." });
      val = { coord, source: _txt(req.body.source, 20), nomTrouve: _txt(req.body.nomTrouve, 200), le: new Date() };
    }
    await Henrri.updateOne({ clientId }, { $set: { [champ]: val, updatedAt: new Date() } }, { strict: false, upsert: true });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

// ── Écarter un devis proposé sans l'affecter (ne plus le reproposer) ──
router.post("/devis/:id/ignorer", verifyToken, async (req, res) => {
  try {
    const clientId = (req.user.clientId || "").toUpperCase();
    const devisId  = String(req.params.id);
    await Henrri.updateOne(
      { clientId },
      { $addToSet: { devisIgnores: devisId }, $set: { updatedAt: new Date() } },
      { upsert: true }
    );
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

// ── Objet des devis importés, par n° simplifié (« 26-06-99 » → « TRAVAUX DE CLIMATISATION ») ──
// Utilisé par l'info-bulle des chantiers (planning) : la ligne du Prévisionnel porte le
// n° en dernier mot, l'objet est retrouvé ici — y compris pour les devis affectés avant
// l'ajout de la colonne « Nom de l'objet » (il suffit de réimporter l'export Henrri).
router.get("/objets", verifyToken, async (req, res) => {
  try {
    const clientId = (req.user.clientId || "").toUpperCase();
    const brut = (await Henrri.findOne({ clientId }, "devisFichier").lean()) || {};
    const objets = {};
    (Array.isArray(brut.devisFichier) ? brut.devisFichier : []).forEach(d => {
      const ref = _refDevis(d);
      if (ref && d && d.objet) objets[ref] = String(d.objet);
    });
    res.json({ ok: true, objets });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

// ── Réintégrer un devis écarté (il redevient proposé dans « Devis Henrri ») ──
router.post("/devis/:id/reintegrer", verifyToken, async (req, res) => {
  try {
    const clientId = (req.user.clientId || "").toUpperCase();
    const devisId  = String(req.params.id);
    await Henrri.updateOne(
      { clientId },
      { $pull: { devisIgnores: devisId }, $set: { updatedAt: new Date() } },
      { strict: false }
    );
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Base clients Henrri ──
   Lecture RAPIDE : renvoie le cache déjà stocké côté serveur (clientsCache),
   sans appeler Henrri à chaque fois — utilisé par clients.html au chargement
   ET par le préremplissage des coordonnées de chantier.
   Le rafraîchissement (appel réel à Henrri) est déclenché manuellement via
   POST /clients/sync (bouton dédié dans clients.html). */
router.get("/clients", verifyToken, async (req, res) => {
  try {
    const clientId = (req.user.clientId || "").toUpperCase();
    const etat = await _etat(clientId), cfg = etat.brut;      // une seule lecture (la base clients peut être lourde)
    res.json({
      ok: true,
      actif: etat.henrriActif,
      mode: etat.mode,
      clients: etat.henrriActif ? (cfg.clientsCache || []) : [],
      actualiseLe: cfg.clientsCacheLe || null
    });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ── Nom de client corrigé dans Suiv'Heures (✏️ de la page Clients) ──
   La fiche garde nom = nom corrigé et nomHenrri = nom d'origine. À l'actualisation ou au
   réimport, le nom corrigé est conservé tant que Henrri renvoie le même nom d'origine ;
   si le nom a changé côté Henrri, c'est Henrri qui fait de nouveau foi. */
const _memeNom = (a, b) => _normAdr(a) === _normAdr(b);
function _garderNomCorrige(fiche, ancienne) {
  if (!fiche || !ancienne || !ancienne.nomHenrri || !_memeNom(fiche.nom, ancienne.nomHenrri)) return fiche;
  return { ...fiche, nom: ancienne.nom, nomHenrri: ancienne.nomHenrri };
}

/* ── Renommer un client (✏️ de la page Clients) ──
   Les chantiers (planning, réalisé, prévisionnel, notes, coordonnées) sont renommés juste
   avant par /api/data/renommer-chantier. Ici, ce que cette route ne traite pas :
   la fiche de la liste Henrri (par id), le parc d'équipements et les PDF joints.
   Corps : { id, ancien, nouveau, equipements: bool, chantiers: [{ ancien, nouveau }] } */
router.post("/clients/renommer", verifyToken, async (req, res) => {
  try {
    const clientId = (req.user.clientId || "").toUpperCase();
    const ancien  = _txt(req.body && req.body.ancien, 200);
    const nouveau = _txt(req.body && req.body.nouveau, 200).toUpperCase();
    const id = _txt(req.body && req.body.id, 800);
    if (!ancien || !nouveau || !_cleClient(nouveau)) return res.status(400).json({ ok: false, message: "Ancien et nouveau nom requis." });

    if (id) {
      const brut = (await Henrri.findOne({ clientId }, "clientsCache").lean()) || {};
      const f = (brut.clientsCache || []).find(c => c && String(c.id) === id);
      if (!f) return res.status(404).json({ ok: false, message: "Client introuvable dans la liste Henrri." });
      const origine = f.nomHenrri || f.nom;
      const maj = { $set: { "clientsCache.$.nom": nouveau, updatedAt: new Date() } };
      if (_memeNom(origine, nouveau)) maj.$unset = { "clientsCache.$.nomHenrri": "" };   // retour au nom Henrri
      else maj.$set["clientsCache.$.nomHenrri"] = origine;
      await Henrri.updateOne({ clientId, "clientsCache.id": f.id }, maj, { strict: false });
    }
    if (req.body.equipements)
      await Equipement.updateMany({ clientId, clientCle: cleEquipement(ancien) },
        { $set: { clientCle: cleEquipement(nouveau), clientNom: nouveau } });
    const U = v => _txt(v, 300).toUpperCase();
    for (const c of (Array.isArray(req.body.chantiers) ? req.body.chantiers : []).slice(0, 500)) {
      const a = U(c && c.ancien), n = U(c && c.nouveau);
      if (a && n && a !== n) await DocumentChantier.updateMany({ clientId, chantier: a }, { $set: { chantier: n } });
    }
    res.json({ ok: true, nouveau });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

// ── Rafraîchir la base clients depuis Henrri (appel API réel, manuel) ──
router.post("/clients/sync", verifyToken, async (req, res) => {
  try {
    const clientId = (req.user.clientId || "").toUpperCase();
    const cfg = await _config(clientId);
    if (!cfg.actif) return res.status(400).json({ ok: false, message: "Connexion Henrri non activée." });

    // Le paramètre "search" est confirmé optionnel par la spécification officielle
    // Henrri (aucun flag "required") : un simple appel sans filtre suffit.
    // Limite Henrri plafonnée à 100/page : appelHenrriPagine() parcourt les
    // pages suivantes au besoin pour récupérer la base clients complète.
    const liste = await appelHenrriPagine(clientId, cfg.henrriClientId, cfg.henrriClientSecret, cfg.henrriEnvironnement, HENRRI_CUST_PATH, {});
    // Champs Henrri en camelCase (confirmé sur le modèle Document.customer d'un
    // vrai devis sandbox : name, tradeName, address, contacts) — corrigé du
    // snake_case initialement supposé (post_code, is_primary…).
    // Un nom corrigé avec ✏️ est conservé tant qu'Henrri renvoie l'ancien nom.
    const corriges = new Map((cfg.clientsCache || []).filter(c => c && c.nomHenrri && c.id).map(c => [String(c.id), c]));
    const resultat = liste.map(c => _garderNomCorrige(_clientHenrriVersFiche(c), corriges.get(String(c && c.id))));

    cfg.clientsCache = resultat;
    cfg.clientsCacheLe = new Date();
    cfg.updatedAt = new Date();
    await cfg.save();

    res.json({ ok: true, clients: resultat, actualiseLe: cfg.clientsCacheLe });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* ───────────────────────────────────────────────────────────────
   IMPORT DES DEVIS VALIDÉS (mode « import ») — même démarche que DuoPilot
   1. import-henrri.html lit le fichier Excel et fait la correspondance
      des colonnes, puis envoie les lignes déjà mappées ;
   2. /import/apercu  : rapport de fusion, AUCUNE écriture ;
   3. /import/confirmer : enregistrement.
   Règles : un import ne supprime jamais rien ; un devis affecté dont la ligne
   existe encore au Prévisionnel n'est pas reproposé (ligne jamais modifiée) ;
   si la ligne a été supprimée, le devis redevient « à affecter ». Un devis
   écarté reste visible dans « Devis écartés » et peut être réintégré.
   L'export ne contient pas les coordonnées : elles sont proposées à
   l'affectation depuis la base clients (voir _indexBaseClients).
   ─────────────────────────────────────────────────────────────── */
/* Fichier 1 — liste des clients Henrri, envoyée par lots (taille des requêtes).
   Aperçu : compte nouveaux / mis à jour / inchangés, sans rien écrire. */
const _CHAMPS_FICHE = ["nom", "adresse", "codePostal", "ville", "mobile", "fixe", "email"];
function _fusionClients(cache, lignes) {
  const liste = cache.map(c => ({ ...(c && c.toObject ? c.toObject() : c) }));
  const index = new Map();
  // Fiches à l'ancien format (fusionnées par nom seul) : écartées de la correspondance et
  // REMPLACÉES par les lignes du fichier portant ce nom (une fiche par adresse).
  const anciennes = new Map();   // nom → index dans liste
  liste.forEach((c, i) => {
    if (!c) return;
    // Nom corrigé (✏️) : la fiche se retrouve aussi par son nom d'origine dans Henrri
    if (_ficheAncienFormat(c)) { [c.nom, c.nomHenrri].forEach(n => { if (n) anciennes.set(_cleClient(n), i); }); return; }
    index.set(_cleFicheClient(c), i);
    if (c.nomHenrri) index.set(_cleFicheClient({ ...c, nom: c.nomHenrri }), i);
  });
  const aRetirer = new Set();
  const r = { nouveaux: 0, misAJour: 0, inchanges: 0, rejets: 0 };
  (Array.isArray(lignes) ? lignes : []).slice(0, 2000).forEach(l => {
    const f = _normaliserClient(l || {});
    if (!f) { r.rejets++; return; }
    const i = index.get(_cleFicheClient(f));
    if (i === undefined) {
      const ancienne = anciennes.get(_cleClient(f.nom));
      if (ancienne !== undefined && !aRetirer.has(ancienne)) { aRetirer.add(ancienne); r.misAJour++; }
      else r.nouveaux++;
      index.set(_cleFicheClient(f), liste.length);
      liste.push(_garderNomCorrige(f, ancienne !== undefined ? liste[ancienne] : null)); return;
    }
    // Mise à jour : seuls les champs NON VIDES du fichier remplacent l'existant
    const c = liste[i];
    let change = false;
    if (c.nomHenrri) {
      if (_memeNom(f.nom, c.nomHenrri)) f.nom = c.nom;   // Henrri n'a pas changé : nom corrigé conservé
      else delete c.nomHenrri;                           // corrigé aussi dans Henrri : Henrri fait foi
    }
    _CHAMPS_FICHE.concat(["code"]).forEach(k => { if (f[k] && String(c[k] || "") !== String(f[k])) { c[k] = f[k]; change = true; } });
    if (change) { c.telephone = c.mobile || c.fixe || c.telephone || ""; r.misAJour++; } else r.inchanges++;
  });
  return { liste: liste.filter((c, i) => !aRetirer.has(i)), r };
}

/* ── Annulation du dernier import ──
   Au premier envoi d'un import (corps.debut = true), on photographie la base
   clients et la liste des devis importés AVANT écriture (champ importAvant,
   écrit en strict:false). Une correction de colonnes (corps.correction = true)
   garde la photo existante : l'annulation revient alors à l'état d'avant
   l'import d'origine. Un seul niveau d'annulation. */
async function _photoAvantImport(clientId, corps) {
  if (!corps || !corps.debut) return;
  const brut = (await Henrri.findOne({ clientId }, "clientsCache clientsCacheLe devisFichier devisFichierLe importAvant").lean()) || {};
  if (corps.correction && brut.importAvant) return;
  await Henrri.updateOne(
    { clientId },
    { $set: { importAvant: {
        le: new Date(),
        clientsCache: Array.isArray(brut.clientsCache) ? brut.clientsCache : [],
        clientsCacheLe: brut.clientsCacheLe || null,
        devisFichier: Array.isArray(brut.devisFichier) ? brut.devisFichier : [],
        devisFichierLe: brut.devisFichierLe || null
    } } },
    { strict: false, upsert: true }
  );
}

router.post("/import/annuler", verifyToken, async (req, res) => {
  try {
    const clientId = (req.user.clientId || "").toUpperCase();
    const etat = await _etat(clientId);
    const av = etat.brut.importAvant;
    if (!av) return res.status(400).json({ ok: false, message: "Aucun import à annuler." });
    // Devis apportés par l'import annulé et déjà affectés au Prévisionnel :
    // leur ligne du Prévisionnel n'est pas touchée (on le signale)
    const avant = new Set((av.devisFichier || []).map(d => String(d.id)));
    const affectes = new Set(etat.devisImportes);
    const dejaAffectes = etat.devisFichier
      .filter(d => d && !avant.has(String(d.id)) && affectes.has(String(d.id)))
      .map(d => d.numero || d.reference || String(d.id));
    await Henrri.updateOne(
      { clientId },
      { $set: {
          clientsCache: av.clientsCache || [], clientsCacheLe: av.clientsCacheLe || null,
          devisFichier: av.devisFichier || [], devisFichierLe: av.devisFichierLe || null,
          updatedAt: new Date()
        },
        $unset: { importAvant: "" } },
      { strict: false }
    );
    res.json({ ok: true, dejaAffectes, devisRestants: (av.devisFichier || []).length, clientsRestants: (av.clientsCache || []).length });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

router.post("/import/clients/apercu", verifyToken, async (req, res) => {
  try {
    const clientId = (req.user.clientId || "").toUpperCase();
    const cfg = await _config(clientId);
    const { r } = _fusionClients(Array.isArray(cfg.clientsCache) ? cfg.clientsCache : [], req.body && req.body.clients);
    res.json({ ok: true, rapport: r });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

router.post("/import/clients/confirmer", verifyToken, async (req, res) => {
  try {
    const clientId = (req.user.clientId || "").toUpperCase();
    await _photoAvantImport(clientId, req.body);
    const brut = (await Henrri.findOne({ clientId }, "clientsCache").lean()) || {};
    const { liste, r } = _fusionClients(Array.isArray(brut.clientsCache) ? brut.clientsCache : [], req.body && req.body.clients);
    const maintenant = new Date();
    await Henrri.updateOne(
      { clientId },
      { $set: { clientsCache: liste, clientsCacheLe: maintenant, updatedAt: maintenant } },
      { strict: false, upsert: true }
    );
    res.json({ ok: true, rapport: r, total: liste.length });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

/* Fichier 2 — devis validés. L'aperçu indique aussi, pour chaque devis, si des
   coordonnées seront trouvées : fiches déjà présentes, base clients en place,
   ou clients du fichier 1 en cours d'import (clesClients : codes/noms). */
router.post("/import/apercu", verifyToken, async (req, res) => {
  try {
    const refus = _controleStatuts(req.body && req.body.lignes);
    if (refus) return res.status(400).json({ ok: false, message: refus });
    const clientId = (req.user.clientId || "").toUpperCase();
    const etat = await _etat(clientId);
    const r = _analyserImport(req.body && req.body.lignes, etat, await _refsAuPrevisionnel(clientId));
    try {
      const cfg = await _config(clientId);
      const doc = await Donnees.findOne({ clientId }, "coordonneesChantiers").lean();
      // Clients du fichier ① en cours d'import : ajoutés comme fiches « témoin »
      // (pas encore enregistrés) pour savoir si chaque devis trouvera ses coordonnées
      const nouv = req.body && req.body.clesClients ? req.body.clesClients : {};
      const TEMOIN = "\u0000liste importée";
      const noms = Array.isArray(nouv.noms) ? nouv.noms : [];
      const codes = Array.isArray(nouv.codes) ? nouv.codes : [];
      const temoins = noms.map((n, i) => ({ nom: n, code: codes[i] || "", adresse: TEMOIN }));
      const base = (Array.isArray(cfg.clientsCache) ? cfg.clientsCache : []).map(c => (c && c.toObject ? c.toObject() : c));
      const index = _indexBaseClients(doc && doc.coordonneesChantiers, base.concat(temoins));
      const parId = new Map(r.valides.map(d => [d.id, d]));
      let avec = 0, sans = 0;
      [r.nouveaux, r.misAJour, r.inchanges].forEach(liste => liste.forEach(x => {
        const d = parId.get("imp:" + String(x.numero).toUpperCase()) || {};
        const trouve = _coordPourDevis(d, index, etat.brut.choixClients || {});
        const ref = trouve && (trouve.coord || (trouve.candidats && trouve.candidats[0] && trouve.candidats[0].coord));
        const src = trouve && (trouve.coord ? trouve.source : (trouve.candidats && trouve.candidats[0] && trouve.candidats[0].source));
        x.coord = !ref ? "" : (ref.adresse === TEMOIN ? "fichier" : src);
        x.coordApprox = !!(trouve && trouve.approx);
        if (x.statut === "attente") { if (x.coord) avec++; else sans++; }
      }));
      r.totaux.coordTrouvees = avec;
      r.totaux.coordManquantes = sans;
    } catch (e) {
      console.warn("[HENRRI] correspondance clients non calculée :", e.message);
    }
    delete r.valides;
    res.json({ ok: true, rapport: r });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

router.post("/import/confirmer", verifyToken, async (req, res) => {
  try {
    const refus = _controleStatuts(req.body && req.body.lignes);
    if (refus) return res.status(400).json({ ok: false, message: refus });
    const clientId = (req.user.clientId || "").toUpperCase();
    await _photoAvantImport(clientId, req.body);
    const etat = await _etat(clientId);
    const refs = await _refsAuPrevisionnel(clientId);
    const r = _analyserImport(req.body && req.body.lignes, etat, refs);
    const maintenant = new Date();

    // Devis : mise à jour / ajout par n° de devis, rien n'est supprimé
    const parId = new Map(etat.devisFichier.map(d => [String(d.id), d]));
    r.valides.forEach(d => {
      const ancien = parId.get(d.id);
      parId.set(d.id, { ...(ancien || {}), ...d, importeLe: (ancien && ancien.importeLe) || maintenant, majLe: maintenant });
    });
    const devisFichier = Array.from(parId.values());

    await Henrri.updateOne(
      { clientId },
      { $set: { devisFichier, devisFichierLe: maintenant, updatedAt: maintenant } },
      { strict: false }
    );

    delete r.valides;
    res.json({ ok: true, rapport: r, enAttente: (() => { const st = _fabriqueStatut(etat, refs); return devisFichier.filter(d => st(String(d.id), d) === "attente").length; })() });
  } catch (err) {
    res.status(500).json({ ok: false, message: err.message });
  }
});

export default router;
