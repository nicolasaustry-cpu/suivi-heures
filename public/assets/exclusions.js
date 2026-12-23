/* ═══════════════════════════════════════════════════════════════════════
   TEMPS EXCLUS DU CALCUL — règle UNIQUE, partagée par toutes les pages
   (tableau de bord, rapports, réalisé, graphiques, prévisionnel, planning)
   et par le serveur (server/routes/saisies.js, route /agrege).

   Un temps est exclu :
   1. si son créneau du planning est marqué « exclu » (exclu:true + motifExclu) ;
   2. sinon si le salarié a coché « Heures non vendues » sur le mobile
      (saisie.motifExclu : libellé du motif, ou « * » = le nom du chantier) ;
   3. sinon AUTOMATIQUEMENT si le nom du chantier est un motif, même non prévu au planning.
   Un créneau réintégré à la main (exclu:false) n'est jamais exclu.

   Motifs reconnus (point 3) : la liste « Motifs hors calcul » de la page Entreprise
   (entreprisedata.motifsExclus), et elle seule, dès qu'elle est enregistrée.
   Tant qu'elle ne l'est pas, elle est déduite : SAV, Fournisseur, RDV client et les motifs
   déjà utilisés (Atelier, Bureau…), sauf :
   · nom ayant des heures de devis au prévisionnel (lignes jaunes / bleues non comptées) ;
   · hors SAV / Fournisseur / RDV client : nom ayant une fiche de coordonnées (vrai client).

   Motifs comparés sans tenir compte des majuscules, des accents ni des espaces en trop.
   ═══════════════════════════════════════════════════════════════════════ */
(function (racine) {
  'use strict';
  var STANDARDS = ['SAV', 'Fournisseur', 'RDV client'];
  var TNA = 'TEMPS NON AFFECTE';

  var connues = new Map();                                 // noms déjà convertis : les mêmes reviennent des milliers de fois
  function cle(s) {
    var brut = String(s == null ? '' : s), c = connues.get(brut);
    if (c !== undefined) return c;
    if (connues.size > 20000) connues.clear();
    connues.set(brut, c = convertir(brut));
    return c;
  }
  function convertir(s) {
    var c = String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, ' ').toUpperCase();
    return c === 'VISITE CLIENT' ? 'RDV CLIENT' : c;       // ancien nom de « RDV client »
  }
  function nomU(s) { return String(s == null ? '' : s).trim().toUpperCase(); }

  /* src : { heures, previsionnel, coordonnees, motifs (liste enregistrée, facultative) } */
  function creer(src) {
    var heures = (src && src.heures) || {}, prev = (src && src.previsionnel) || {}, coords = (src && src.coordonnees) || {};
    var choix = Object.create(null), libelles = Object.create(null), devis = Object.create(null), fiches = Object.create(null);
    var explicites = Object.create(null), reintegres = Object.create(null), std = Object.create(null);

    // Libellé d'un motif : l'écriture « Atelier » si elle existe, puis « atelier », puis « ATELIER »
    Object.keys(heures).forEach(function (k) {
      var e = heures[k];
      if (!e || !e.exclu || !e.motifExclu) return;
      var t = String(e.motifExclu).trim().replace(/\s+/g, ' ');
      if (!t) return;
      var maj = t.charAt(0).toUpperCase() + t.slice(1);
      var rang = t === t.toUpperCase() ? 2 : (t === maj ? 0 : 1);
      var c = cle(t), av = choix[c];
      if (!av || rang < av.rang || (rang === av.rang && maj.localeCompare(av.texte, 'fr') > 0)) choix[c] = { rang: rang, texte: maj };
    });
    Object.keys(choix).forEach(function (c) { libelles[c] = choix[c].texte; });
    var utilises = Object.keys(libelles);
    STANDARDS.forEach(function (m) { std[cle(m)] = 1; libelles[cle(m)] = m; });
    var liste = src && Array.isArray(src.motifs) ? src.motifs : null, declares = Object.create(null);
    if (liste) liste.forEach(function (m) { var t = String(m || '').trim(); if (t) { declares[cle(t)] = 1; libelles[cle(t)] = t; } });

    Object.keys(prev).forEach(function (an) {
      Object.keys(prev[an] || {}).forEach(function (mi) {
        var l = prev[an][mi] && prev[an][mi].chantiers;
        if (Array.isArray(l)) l.forEach(function (c) {
          if (c && c.client && !c._depuisPlanning && !c._depuisMobile && parseFloat(c.hPrevues) > 0) devis[cle(c.client)] = 1;
        });
      });
    });
    Object.keys(coords).forEach(function (n) {
      var c = coords[n];
      if (c && Object.keys(c).some(function (x) { return String(c[x] == null ? '' : c[x]).trim(); })) fiches[cle(n)] = 1;
    });

    function libelle(m) {
      var t = String(m == null ? '' : m).trim();
      if (!t) return 'SAV';
      return libelles[cle(t)] || (libelles[cle(t)] = t);      // 1re écriture rencontrée gardée ensuite
    }
    var deduits = Object.create(null);
    utilises.concat(Object.keys(std)).forEach(function (c) { deduits[c] = 1; });
    /* Motif automatique d'un nom de chantier, ou null */
    function auto(nom) {
      var c = cle(nom);
      if (!c || c === TNA || c === 'ABSENCE') return null;
      return liste ? (declares[c] ? libelles[c] : null) : deduit(c);
    }
    function deduit(c) {
      if (!deduits[c] || devis[c]) return null;
      if (!std[c] && fiches[c]) return null;
      return libelles[c];
    }
    Object.keys(heures).forEach(function (k) {
      var e = heures[k];
      if (!e || !e.chantier || (!e.exclu && e.exclu !== false)) return;
      var m = k.match(/^(\d+)(\d{4})_(\d{2})_(\d{2})ch\d+$/);
      if (!m) return;
      var id = m[1] + '|' + m[2] + '-' + m[3] + '-' + m[4] + '|' + nomU(e.chantier);
      if (e.exclu) explicites[id] = libelle(e.motifExclu); else reintegres[id] = 1;
    });
    /* Temps saisi sur le mobile avec « Heures non vendues » : motif, ou null */
    function saisie(c, nom) {
      var m = c && String(c.motifExclu || '').trim();
      return m ? libelle(m === '*' ? nom : m) : null;
    }
    return {
      libelle: libelle,
      auto: auto,
      saisie: saisie,
      /* Nom à proposer comme motif : dans la liste, ou déjà utilisé comme motif */
      suggere: function (nom) { return auto(nom) || deduit(cle(nom)); },
      /* Liste des motifs hors calcul en vigueur, enregistrée ou déduite */
      motifs: function () {
        if (liste) return Object.keys(declares).map(function (c) { return libelles[c]; });
        var perso = utilises.filter(function (c) { return !std[c] && deduit(c); }).map(function (c) { return libelles[c]; })
          .sort(function (a, b) { return a.localeCompare(b, 'fr'); });
        return STANDARDS.concat(perso);
      },
      enregistree: !!liste,
      /* Créneau du planning : motif d'exclusion, ou null */
      creneau: function (e) {
        if (!e || !e.chantier || cle(e.chantier) === TNA) return null;
        if (e.exclu) return libelle(e.motifExclu);
        return e.exclu === false ? null : auto(e.chantier);
      },
      /* Temps réalisé (salarié, date aaaa-mm-jj, nom du chantier, chantier de la saisie) : motif, ou null */
      realise: function (salarieId, date, nom, c) {
        var id = salarieId + '|' + date + '|' + nomU(nom);
        return explicites[id] || (reintegres[id] ? null : (saisie(c, nom) || auto(nom)));
      }
    };
  }

  function lire(c) { try { return JSON.parse(localStorage.getItem(c) || '{}') || {}; } catch (e) { return {}; } }
  /* Règle appliquée aux données de l'entreprise ouverte dans le navigateur */
  function local(heures) {
    return creer({ heures: heures || lire('heuresdata'), previsionnel: lire('previsionnel_data'), coordonnees: lire('coordonneesChantiersdata'),
      motifs: lire('entreprisedata').motifsExclus });
  }
  racine.Exclusions = { creer: creer, local: local, cle: cle };
})(globalThis);
