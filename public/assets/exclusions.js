/* ═══════════════════════════════════════════════════════════════════════
   TEMPS EXCLUS DU CALCUL — règle UNIQUE, partagée par toutes les pages
   (tableau de bord, rapports, réalisé, graphiques, prévisionnel, planning)
   et par le serveur (server/routes/saisies.js, route /agrege).

   Un temps est exclu :
   1. si son créneau du planning est marqué « exclu » (exclu:true + motifExclu) ;
   2. sinon AUTOMATIQUEMENT si le nom du chantier est un motif : SAV, Fournisseur,
      RDV client, ou un motif déjà utilisé pour exclure un temps (Atelier, Bureau…),
      même si le temps n'était pas prévu au planning (ajout mobile).
   Jamais automatiquement :
   · créneau réintégré à la main (exclu:false) ;
   · nom ayant des heures de devis au prévisionnel (lignes jaunes / bleues non comptées) ;
   · hors SAV / Fournisseur / RDV client : nom ayant une fiche de coordonnées (vrai client).

   Motifs comparés sans tenir compte des majuscules, des accents ni des espaces en trop.
   ═══════════════════════════════════════════════════════════════════════ */
(function (racine) {
  'use strict';
  var STANDARDS = ['SAV', 'Fournisseur', 'RDV client'];
  var TNA = 'TEMPS NON AFFECTE';

  function cle(s) {
    var c = String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, ' ').toUpperCase();
    return c === 'VISITE CLIENT' ? 'RDV CLIENT' : c;       // ancien nom de « RDV client »
  }
  function nomU(s) { return String(s == null ? '' : s).trim().toUpperCase(); }

  /* src : { heures, previsionnel, coordonnees } */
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
    STANDARDS.forEach(function (m) { std[cle(m)] = 1; libelles[cle(m)] = m; });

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
      return t ? (libelles[cle(t)] || t) : 'SAV';
    }
    /* Motif automatique d'un nom de chantier, ou null */
    function auto(nom) {
      var c = cle(nom);
      if (!c || c === TNA || c === 'ABSENCE' || !libelles[c] || devis[c]) return null;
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
    return {
      libelle: libelle,
      auto: auto,
      /* Créneau du planning : motif d'exclusion, ou null */
      creneau: function (e) {
        if (!e || !e.chantier || cle(e.chantier) === TNA) return null;
        if (e.exclu) return libelle(e.motifExclu);
        return e.exclu === false ? null : auto(e.chantier);
      },
      /* Temps réalisé (salarié, date aaaa-mm-jj, nom du chantier) : motif, ou null */
      realise: function (salarieId, date, nom) {
        var id = salarieId + '|' + date + '|' + nomU(nom);
        return explicites[id] || (reintegres[id] ? null : auto(nom));
      }
    };
  }

  function lire(c) { try { return JSON.parse(localStorage.getItem(c) || '{}') || {}; } catch (e) { return {}; } }
  /* Règle appliquée aux données de l'entreprise ouverte dans le navigateur */
  function local(heures) {
    return creer({ heures: heures || lire('heuresdata'), previsionnel: lire('previsionnel_data'), coordonnees: lire('coordonneesChantiersdata') });
  }
  racine.Exclusions = { creer: creer, local: local, cle: cle };
})(globalThis);
