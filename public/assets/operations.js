/* ═══════════════════════════════════════════════════════════════════════
   operations.js — Types d'opération et temps de référence (option « Client garagiste »)

   Option administrateur « garage » (licence.options.garage, lue via SYNC.optionActive).
   Données, toutes dans entreprisedata (synchronisé comme le reste de la page Entreprise) :
     • typesOperation : ['Entretien', 'Vidange', …]            (liste, page Entreprise)
     • tempsReference : { 'Vidange': {
           constructeur : 1,      // temps constructeur en heures (saisi)
           taux         : 'T2',   // taux de main-d'œuvre choisi (T1 à T4) ; absent → niveau proposé
           constate     : 1.2,    // temps moyen constaté (calculé, page Temps de référence)
           nb           : 5,      // nombre d'interventions ayant servi au calcul
           majConstate  : '2026-12-04' } }
   Le temps constaté est calculé à partir des heures saisies :
     • réalisé mobile (durée travaillée, hors déplacement) quand il existe ;
     • sinon heures du planning prévu sur les jours passés (licence Standard).
   Une « intervention » = un type × un chantier × un mois.
   Le type d'un créneau vient du planning (heures[k].operation), à défaut de la ligne
   du prévisionnel du même chantier sur le même mois (previsionnel_data … .operation).
     • tauxMO : { T1: { libelle: 'Mécanique courante', prix: 62 }, … T4 }   (€ HT de l'heure)
   Utilisé par : chantiers.html (prévisionnel), temps-reference.html, rapports.html.
   ═══════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  const DEFAUT = ['Entretien', 'Vidange', 'Amortisseurs', 'Freinage', 'Pneumatiques',
    'Distribution', 'Embrayage', 'Climatisation', 'Diagnostic', 'Carrosserie'];
  const TNA = 'TEMPS NON AFFECTÉ';

  function _lire(cle, defaut) {
    try { const v = JSON.parse(localStorage.getItem(cle) || 'null'); return v == null ? defaut : v; }
    catch (_) { return defaut; }
  }
  function _ent() { const e = _lire('entreprisedata', {}); return (e && typeof e === 'object') ? e : {}; }
  function _sauverEnt(ent) {
    localStorage.setItem('entreprisedata', JSON.stringify(ent));
    if (window.SYNC && typeof SYNC.declencherSauvegarde === 'function') SYNC.declencherSauvegarde();
  }
  function _norm(s) { return String(s || '').trim().replace(/\s+/g, ' '); }
  function _num(v) { const n = parseFloat(String(v == null ? '' : v).replace(',', '.')); return isFinite(n) && n > 0 ? n : 0; }
  function _pad(n) { return String(n).padStart(2, '0'); }

  function actif() {
    try {
      return (window.SYNC && typeof SYNC.optionActive === 'function')
        ? SYNC.optionActive('garage')
        : !!(_lire('syncOptions', {}) || {}).garage;
    } catch (_) { return false; }
  }

  function types() {
    const l = _ent().typesOperation;
    return Array.isArray(l) ? l.map(_norm).filter(Boolean) : DEFAUT.slice();
  }

  function refs() { const r = _ent().tempsReference; return (r && typeof r === 'object') ? r : {}; }
  function ref(type) { return refs()[_norm(type)] || {}; }

  /* Temps proposé pour un type : constructeur, à défaut le constaté */
  function tempsPropose(type) {
    const r = ref(type);
    return _num(r.constructeur) || _num(r.constate) || 0;
  }

  function fmtH(h) {
    const n = _num(h);
    if (!n) return '—';
    return (Math.round(n * 100) / 100).toLocaleString('fr-FR') + ' h';
  }

  /* Crée un type (s'il n'existe pas) et enregistre son temps constructeur.
     Renvoie le libellé retenu (celui de la liste si le type existait déjà, casse comprise). */
  function ajouterType(nom, constructeur) {
    const v = _norm(nom);
    if (!v) return '';
    const ent = _ent();
    const liste = Array.isArray(ent.typesOperation) ? ent.typesOperation.map(_norm).filter(Boolean) : DEFAUT.slice();
    const existant = liste.find(t => t.toLowerCase() === v.toLowerCase());
    const libelle = existant || v;
    if (!existant) liste.push(libelle);
    ent.typesOperation = liste;
    const h = _num(constructeur);
    if (h) {
      ent.tempsReference = (ent.tempsReference && typeof ent.tempsReference === 'object') ? ent.tempsReference : {};
      ent.tempsReference[libelle] = Object.assign({}, ent.tempsReference[libelle], { constructeur: h });
    }
    _sauverEnt(ent);
    return libelle;
  }

  function setConstructeur(type, h) {
    const t = _norm(type);
    if (!t) return;
    const ent = _ent();
    ent.tempsReference = (ent.tempsReference && typeof ent.tempsReference === 'object') ? ent.tempsReference : {};
    const r = Object.assign({}, ent.tempsReference[t]);
    const n = _num(h);
    if (n) r.constructeur = n; else delete r.constructeur;
    ent.tempsReference[t] = r;
    _sauverEnt(ent);
  }

  /* Supprime un type : retiré de la liste et de ses temps de référence.
     Les créneaux / lignes déjà classés gardent leur libellé (historique conservé). */
  function supprimerType(type) {
    const t = _norm(type);
    if (!t) return;
    const ent = _ent();
    const liste = Array.isArray(ent.typesOperation) ? ent.typesOperation.map(_norm).filter(Boolean) : DEFAULT_LISTE();
    ent.typesOperation = liste.filter(x => x.toLowerCase() !== t.toLowerCase());
    if (ent.tempsReference && typeof ent.tempsReference === 'object') {
      Object.keys(ent.tempsReference).forEach(k => { if (k.toLowerCase() === t.toLowerCase()) delete ent.tempsReference[k]; });
    }
    _sauverEnt(ent);
  }
  function DEFAULT_LISTE() { return DEFAUT.slice(); }

  /* ── Taux de main-d'œuvre T1 à T4 ──
     Quatre prix horaires (€ HT) par entreprise ; chaque type d'opération est rattaché à
     un niveau (proposé selon le type, voir NIVEAU_PROPOSE). Sert au CA main-d'œuvre des rapports. */
  const NIVEAUX = ['T1', 'T2', 'T3', 'T4'];
  const LIB_NIVEAU = { T1: 'Mécanique courante', T2: 'Mécanique spécialisée', T3: 'Électricité / diagnostic', T4: 'Haute technicité' };

  function tauxMO() {
    const t = _ent().tauxMO;
    const res = {};
    NIVEAUX.forEach(n => {
      const x = (t && typeof t === 'object' && t[n]) || {};
      res[n] = { libelle: _norm(x.libelle) || LIB_NIVEAU[n], prix: _num(x.prix) };
    });
    return res;
  }
  function setTauxMO(niveau, champs) {
    if (!NIVEAUX.includes(niveau)) return;
    const ent = _ent();
    const t = (ent.tauxMO && typeof ent.tauxMO === 'object') ? ent.tauxMO : {};
    const x = Object.assign({}, t[niveau]);
    if (champs && 'libelle' in champs) { const l = _norm(champs.libelle); if (l) x.libelle = l; else delete x.libelle; }
    if (champs && 'prix' in champs) { const p = _num(champs.prix); if (p) x.prix = Math.round(p * 100) / 100; else delete x.prix; }
    t[niveau] = x;
    ent.tauxMO = t;
    _sauverEnt(ent);
  }
  /* Niveau proposé tant que le client n'a rien choisi : grille classique d'un atelier.
     Rapprochement par mot-clé, sans accents ni casse (« Vidange + filtres » → T1). */
  const NIVEAU_PROPOSE = [
    [/HYBRID|ELECTRI.*(VEHICULE|BATTERIE)|HAUTE TENSION|BATTERIE HT|ADAS|CALIBRAG/, 'T4'],
    [/DIAGNOSTIC|CLIM|ELECTRI|INJECTION|CALCULATEUR|VALISE/, 'T3'],
    [/DISTRIBUTION|EMBRAYAGE|AMORTISSEUR|SUSPENSION|BOITE|MOTEUR|TRAIN|DIRECTION|ECHAPPEMENT|CARROSSERIE|TOLERIE|PEINTURE/, 'T2'],
    [/ENTRETIEN|VIDANGE|REVISION|PNEU|FREIN|PLAQUETTE|FILTRE|BALAI|AMPOULE|BATTERIE|GEOMETRIE|PARALLELISME|CONTROLE/, 'T1']
  ];
  function niveauPropose(type) {
    const t = _norm(type).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
    const r = NIVEAU_PROPOSE.find(([re]) => re.test(t));
    return r ? r[1] : 'T1';
  }
  function niveauType(type) {
    const n = ref(type).taux;
    return NIVEAUX.includes(n) ? n : niveauPropose(type);
  }
  function setNiveauType(type, niveau) {
    const t = _norm(type);
    if (!t || !NIVEAUX.includes(niveau)) return;
    const ent = _ent();
    ent.tempsReference = (ent.tempsReference && typeof ent.tempsReference === 'object') ? ent.tempsReference : {};
    const r = Object.assign({}, ent.tempsReference[t]);
    r.taux = niveau;   // choix du client, toujours conservé (même s'il rejoint la proposition)
    if (Object.keys(r).length) ent.tempsReference[t] = r; else delete ent.tempsReference[t];
    _sauverEnt(ent);
  }
  /* Prix horaire (€ HT) d'un type d'opération ; sans type : taux T1 */
  function prixType(type) {
    const taux = tauxMO();
    return (taux[type ? niveauType(type) : 'T1'] || {}).prix || 0;
  }
  function fmtEuros(v) {
    const n = parseFloat(v) || 0;
    return n.toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 0 }) + ' €';
  }

  /* Prévisionnel relu seulement s'il a changé (appelé pour chaque ligne des rapports) */
  let _prevBrut = null, _prevObj = {};
  function _prevCache() {
    const brut = localStorage.getItem('previsionnel_data') || '{}';
    if (brut !== _prevBrut) {
      _prevBrut = brut;
      try { _prevObj = JSON.parse(brut) || {}; } catch (_) { _prevObj = {}; }
    }
    return _prevObj;
  }

  /* Type d'opération porté par la ligne du prévisionnel (même chantier, même mois) */
  function opPrevisionnel(nomChantier, annee, mi, prev) {
    const n = _norm(nomChantier).toUpperCase();
    if (!n) return '';
    const p = prev || _prevCache();
    const dm = p && p[annee] && p[annee][mi];
    const ch = dm && Array.isArray(dm.chantiers)
      ? dm.chantiers.find(c => c && c.operation && _norm(c.client).toUpperCase() === n) : null;
    return ch ? _norm(ch.operation) : '';
  }

  /* Calcul des temps constatés sur une période.
     periode = { debut:'AAAA-MM-JJ', fin:'AAAA-MM-JJ' } (bornes comprises),
     ou un nombre de mois glissants (mois en cours compris, 12 par défaut).
     Renvoie { type: { moy, nb, total, interventions:[{chantier, mois, h, source}] } } */
  async function calculerConstates(periode) {
    const heures = _lire('heuresdata', {}) || {};
    const prev = _lire('previsionnel_data', {}) || {};
    const auj = new Date(); auj.setHours(0, 0, 0, 0);
    const _iso = d => d.getFullYear() + '-' + _pad(d.getMonth() + 1) + '-' + _pad(d.getDate());
    let debut, fin;
    if (periode && typeof periode === 'object' && periode.debut && periode.fin) {
      debut = new Date(periode.debut + 'T00:00:00');
      fin = new Date(periode.fin + 'T00:00:00');
      if (fin < debut) { const x = debut; debut = fin; fin = x; }
    } else {
      const nbMois = parseInt(periode) || 12;
      debut = new Date(auj.getFullYear(), auj.getMonth() - (nbMois - 1), 1);
      fin = new Date(auj);
    }
    const debIso = _iso(debut), finIso = _iso(fin);
    const moisListe = [];
    for (let d = new Date(debut.getFullYear(), debut.getMonth(), 1); d <= fin && moisListe.length < 240; d.setMonth(d.getMonth() + 1)) {
      moisListe.push(d.getFullYear() + '-' + _pad(d.getMonth() + 1));
    }

    const jobs = {};   // "type|NOM|YYYY-MM" -> { type, chantier, mois, plan, real }
    function job(type, nom, mois) {
      const k = type + '|' + nom + '|' + mois;
      if (!jobs[k]) jobs[k] = { type, chantier: nom, mois, plan: 0, real: 0 };
      return jobs[k];
    }
    const opCreneau = new Map();   // "salId|YYYY-MM-DD|NOM" -> type

    Object.keys(heures).forEach(k => {
      const e = heures[k];
      const m = k.match(/^(\d+)(\d{4})_(\d{2})_(\d{2})ch\d+$/);
      if (!m || !e || !e.chantier) return;
      const nom = _norm(e.chantier).toUpperCase();
      if (!nom || nom === TNA || e.exclu) return;
      const annee = +m[2], mi = +m[3] - 1;
      const type = _norm(e.operation) || opPrevisionnel(nom, annee, mi, prev);
      if (!type) return;
      opCreneau.set(m[1] + '|' + m[2] + '-' + m[3] + '-' + m[4] + '|' + nom, type);
      const d = new Date(annee, mi, +m[4]);
      const mois = m[2] + '-' + m[3];
      if (d < auj && d >= debut && d <= fin) job(type, nom, mois).plan += parseFloat(e.heures) || 0;
    });

    const token = localStorage.getItem('syncToken');
    if (token) {
      for (const mois of moisListe) {
        try {
          const r = await fetch('/api/saisies/' + mois, { headers: { 'Authorization': 'Bearer ' + token } });
          const d = await r.json();
          if (!d || !d.ok || !Array.isArray(d.saisies)) continue;
          d.saisies.forEach(s => {
            const ds = String(s.date || '').slice(0, 10);
            if (ds < debIso || ds > finIso) return;   // hors période
            (s.chantiers || []).forEach(c => {
              const min = parseFloat(c.dureeMin) || 0;   // temps travaillé, hors déplacement
              if (!min) return;
              const nom = _norm(c.nom).toUpperCase();
              if (!nom) return;
              const [a, mo] = String(s.date || '').split('-');
              const type = opCreneau.get(String(s.salarieId) + '|' + s.date + '|' + nom)
                        || opPrevisionnel(nom, +a, +mo - 1, prev);
              if (!type) return;
              job(type, nom, mois).real += min / 60;
            });
          });
        } catch (_) { /* mois ignoré (hors ligne, licence sans saisie mobile…) */ }
      }
    }

    const res = {};
    Object.values(jobs).forEach(j => {
      const h = j.real > 0 ? j.real : j.plan;
      if (!(h > 0)) return;
      const r = res[j.type] || (res[j.type] = { moy: 0, nb: 0, total: 0, interventions: [] });
      r.nb++; r.total += h;
      r.interventions.push({ chantier: j.chantier, mois: j.mois, h: Math.round(h * 100) / 100, source: j.real > 0 ? 'réalisé' : 'planning' });
    });
    Object.values(res).forEach(r => {
      r.moy = Math.round((r.total / r.nb) * 100) / 100;
      r.interventions.sort((a, b) => b.mois.localeCompare(a.mois) || a.chantier.localeCompare(b.chantier));
    });
    return res;
  }

  /* Mémorise les moyennes constatées dans entreprisedata.tempsReference
     (lues ensuite par le prévisionnel sans tout recalculer). N'écrit que si ça change. */
  function enregistrerConstates(res) {
    const ent = _ent();
    const tr = (ent.tempsReference && typeof ent.tempsReference === 'object') ? ent.tempsReference : {};
    let change = false;
    const jour = new Date().toISOString().slice(0, 10);
    const tous = new Set([...Object.keys(tr), ...Object.keys(res || {})]);
    tous.forEach(t => {
      const r = Object.assign({}, tr[t]);
      const c = res && res[t];
      const moy = c ? c.moy : 0, nb = c ? c.nb : 0;
      if ((r.constate || 0) !== moy || (r.nb || 0) !== nb) {
        if (moy) { r.constate = moy; r.nb = nb; r.majConstate = jour; }
        else { delete r.constate; delete r.nb; delete r.majConstate; }
        change = true;
      }
      if (Object.keys(r).length) tr[t] = r; else delete tr[t];
    });
    if (change) { ent.tempsReference = tr; _sauverEnt(ent); }
    return change;
  }

  window.OpsGarage = {
    DEFAUT, actif, types, refs, ref, tempsPropose, fmtH, ajouterType, setConstructeur, supprimerType,
    opPrevisionnel, calculerConstates, enregistrerConstates,
    NIVEAUX, tauxMO, setTauxMO, niveauType, niveauPropose, setNiveauType, prixType, fmtEuros
  };
})();
