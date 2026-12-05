/* ═══════════════════════════════════════════════════════════════════════
   or-garage.js — Ordres de réparation (OR) — option « Client garagiste »
   Code partagé par planning.html (bouton 🖨 du pavé, fenêtre 🗒) et or.html
   (page « Édition des OR »). Déplacé tel quel depuis planning.html.
   Données : par défaut lues dans localStorage (heuresdata, salariesdata,
   notesChantiersdata) ; planning.html fournit ses données en mémoire via
   ORGarage.contexte = () => ({ heures, salaries, lignesNote }).
   ORGarage.imprimer(k, 'client' | 'atelier', realise) : realise = lignes du verso
   déjà remplies ([{ nom, date, debut, fin, total, h }]), pour l'OR atelier complété.
   ═══════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  const TNA = 'TEMPS NON AFFECTE';
  let heures = {}, salaries = [];
  let _lignesNoteChantier = () => [];

  function _lire(cle, def) { try { const v = JSON.parse(localStorage.getItem(cle) || 'null'); return v == null ? def : v; } catch (_) { return def; } }
  function _charger() {
    const c = (typeof window.ORGarage.contexte === 'function') ? window.ORGarage.contexte() : null;
    if (c) {
      heures = c.heures || {};
      salaries = c.salaries || [];
      _lignesNoteChantier = typeof c.lignesNote === 'function' ? c.lignesNote : () => [];
      return;
    }
    heures = _lire('heuresdata', {}) || {};
    salaries = _lire('salariesdata', []) || [];
    const notes = _lire('notesChantiersdata', {}) || {};
    _lignesNoteChantier = nom => String((nom && notes[nom]) || '').split('\n').filter(l => l.trim());
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' })[c]);
  }
  function _libDuree(h) { return String(parseFloat((+h || 0).toFixed(2))).replace('.', ',') + ' h'; }

  function _paveDateObj(cle) {
    const m = String(cle).match(/(\d{4})_(\d{2})_(\d{2})ch\d+$/);
    return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
  }
  function _pavesIntervention(k) {
    const e0 = heures[k] || {};
    const nom = String(e0.chantier || '').trim().toUpperCase();
    const op = String(e0.operation || '').trim();
    const d0 = _paveDateObj(k);
    if (!nom || !d0) return [k];
    const res = [];
    Object.keys(heures).forEach(cle => {
      const e = heures[cle];
      if (!e || !/ch\d+$/.test(cle) || String(e.chantier || '').trim().toUpperCase() !== nom) return;
      if (e0.orNum && e.orNum && e.orNum !== e0.orNum) return;            // autre OR du même véhicule
      if (op && e.operation && String(e.operation).trim() !== op) return;  // autre opération
      const d = _paveDateObj(cle);
      if (!d || Math.abs(d - d0) > 30 * 86400000) return;
      res.push(cle);
    });
    if (!res.includes(k)) res.push(k);
    return res.sort((a, b) => _paveDateObj(a) - _paveDateObj(b));
  }
  function _numeroOR(paves) {
    const existant = paves.map(c => heures[c] && heures[c].orNum).find(Boolean);
    if (existant) { paves.forEach(c => { if (heures[c]) heures[c].orNum = existant; }); return existant; }
    let ent = {};
    try { ent = JSON.parse(localStorage.getItem('entreprisedata') || '{}') || {}; } catch (e) {}
    const an = new Date().getFullYear();
    const cpt = (ent.orCompteur && ent.orCompteur.annee === an) ? ent.orCompteur : { annee: an, n: 0 };
    cpt.n = (parseInt(cpt.n) || 0) + 1;
    ent.orCompteur = cpt;
    localStorage.setItem('entreprisedata', JSON.stringify(ent));
    const num = 'OR-' + an + '-' + String(cpt.n).padStart(4, '0');
    paves.forEach(c => { if (heures[c]) heures[c].orNum = num; });
    localStorage.setItem('heuresdata', JSON.stringify(heures));
    if (window.SYNC && typeof SYNC.declencherSauvegarde === 'function') SYNC.declencherSauvegarde();
    return num;
  }

  /* Silhouettes génériques (dessin propre, sans marque) pour repérer l'état du véhicule sur l'OR */
  const _OR_S = 'fill="none" stroke="#1f2937" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"';
  const _OR_W = 'fill="#fff" stroke="#1f2937" stroke-width="1.6"';
  function _orSvgCote(miroir) {
    return `<svg viewBox="0 0 240 92" class="sil-cote"${miroir ? ' style="transform:scaleX(-1)"' : ''}><g ${_OR_S}>
   <path d="M8,64 L8,50 Q9,42 26,39 L64,34 Q80,16 104,13 L150,13 Q170,14 186,33 L216,38 Q232,41 233,52 L233,64 Z"/>
   <path d="M72,34 Q86,20 104,18 L124,18 L124,34 Z"/><path d="M130,18 L150,18 Q166,19 178,34 L130,34 Z"/>
   <path d="M124,34 L124,62"/><path d="M70,36 L70,62"/><path d="M180,36 L180,62"/>
   <path d="M96,44 L106,44"/><path d="M150,44 L160,44"/></g>
   <circle cx="56" cy="64" r="15" ${_OR_W}/><circle cx="56" cy="64" r="6" ${_OR_S}/>
   <circle cx="192" cy="64" r="15" ${_OR_W}/><circle cx="192" cy="64" r="6" ${_OR_S}/></svg>`;
  }
  function _orSvgDessus() {
    return `<svg viewBox="0 0 110 236" class="sil-dessus"><g ${_OR_S}>
   <path d="M30,8 Q55,2 80,8 Q96,12 98,34 L100,200 Q100,226 80,230 Q55,234 30,230 Q10,226 10,200 L12,34 Q14,12 30,8 Z"/>
   <path d="M22,70 Q55,56 88,70 L84,96 Q55,88 26,96 Z"/><path d="M26,96 L26,170 M84,96 L84,170"/>
   <path d="M26,170 Q55,178 84,170 L88,192 Q55,202 22,192 Z"/><path d="M18,40 Q55,30 92,40"/>
   <path d="M12,82 L3,78 L3,88 L12,90 M98,82 L107,78 L107,88 L98,90"/></g></svg>`;
  }
  function _orSvgFace(arriere) {
    const vitre = arriere ? 'L112,38 L38,38 Z' : 'L114,40 L36,40 Z';
    const feux = arriere
      ? '<rect x="18" y="48" width="26" height="11" rx="3"/><rect x="106" y="48" width="26" height="11" rx="3"/><rect x="58" y="56" width="34" height="10" rx="1.5"/>'
      : '<rect x="20" y="50" width="22" height="9" rx="3"/><rect x="108" y="50" width="22" height="9" rx="3"/><rect x="52" y="52" width="46" height="14" rx="3"/><path d="M60,59 L90,59"/>';
    return `<svg viewBox="0 0 150 104" class="sil-face"><g ${_OR_S}>
   <path d="M14,80 L14,58 Q16,46 30,42 L40,18 Q46,10 58,10 L92,10 Q104,10 110,18 L120,42 Q134,46 136,58 L136,80 Z"/>
   <path d="M44,20 Q48,14 58,14 L92,14 Q102,14 106,20 ${vitre}"/>${feux}<path d="M14,70 L136,70"/></g>
   <rect x="20" y="80" width="18" height="14" rx="3" ${_OR_W}/><rect x="112" y="80" width="18" height="14" rx="3" ${_OR_W}/></svg>`;
  }
  function imprimerOR(k, exemplaire, realise) {   // realise : lignes du verso déjà remplies (or.html)
    const atelier = exemplaire !== 'client';   // 'client' : sans temps ni planning, recto seul
    if (!k || !heures[k]) { alert('Enregistrez d’abord le véhicule dans le planning.'); return; }
    const e0 = heures[k];
    const immat = String(e0.chantier || '').trim().toUpperCase();
    if (!immat || immat === TNA) return;
    const paves = _pavesIntervention(k);
    const num = _numeroOR(paves);
    const esc = escapeHtml;
    let ent = {};
    try { ent = JSON.parse(localStorage.getItem('entreprisedata') || '{}') || {}; } catch (e) {}
    const client = paves.map(c => heures[c].clientNom).find(Boolean) || '';
    const op = paves.map(c => heures[c].operation).find(Boolean) || '';
    const vehMarque = paves.map(c => heures[c].vehMarque).find(Boolean) || '';
    const vehKm = paves.map(c => heures[c].vehKm).find(Boolean) || '';
    const vehVin = paves.map(c => heures[c].vehVin).find(Boolean) || '';
    const coord = (window.Coord && Coord.get) ? (Coord.get(immat) || {}) : {};
    const nomSal = id => { const x = salaries.find(s => String(s.id) === String(id)); return x ? ((x.prenom || '') + ' ' + (x.nom || '')).trim() : ''; };
    const fmtD = d => d ? d.toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
    let totalH = 0;
    // Petits travaux ajoutés depuis le mobile (case ajoutMobile) : leur « prévu » n'est que la copie du
    // temps réalisé. Sur l'OR, ce temps figure seulement dans « Heures des techniciens » (verso) ;
    // le planning prévu, lui, garde la case telle quelle.
    const pavesPlan = paves.filter(c => !heures[c].ajoutMobile);
    const lignesPlan = pavesPlan.map(c => {
      const e = heures[c];
      const m = c.match(/^(\d+?)\d{4}_\d{2}_\d{2}ch\d+$/);
      const h = parseFloat(e.heures) || 0; totalH += h;
      return `<tr><td>${esc(fmtD(_paveDateObj(c)))}</td><td>${esc(m ? nomSal(m[1]) : '')}</td><td>${esc(e.rdv || '')}</td><td class="n">${h ? esc(_libDuree(h)) : ''}</td></tr>`;
    }).join('');
    // Notes du jour, sans les mentions automatiques de report (« Suite du … », « Report de … du … ») :
    // les dates et les temps figurent déjà dans « Interventions planifiées »
    const notesJour = paves.map(c => {
      const t = String(heures[c].note || '').trim();
      return (t && !/^(Suite du \d|Report de .* du \d)/.test(t)) ? `<li><strong>${esc(fmtD(_paveDateObj(c)))} :</strong> ${esc(t)}</li>` : '';
    }).join('');
    // Notes de chantier (fenêtre 🗒, « Ajouter une ligne ») : lignes « [JJ/MM/AAAA HH:MM – auteur] texte »
    const notesGen = _lignesNoteChantier(immat).map(l => {
      const m = l.match(/^\[([^\]]*)\]\s*(\[I:[^\]]*\]\s*)?(.*)$/);
      return m ? { date: (m[1].match(/\d{2}\/\d{2}\/\d{4}/) || [''])[0], entretien: !!m[2], texte: m[3].trim() } : { date: '', entretien: false, texte: l.trim() };
    }).filter(n => n.texte);
    // Exemplaire client : demandes du client seulement (pas les lignes d'entretien ni « Suite du … » automatiques)
    const notesClient = notesGen.filter(n => !n.entretien).map(n => n.texte)
      .concat(paves.map(c => String(heures[c].note || '').trim()).filter(t => t && !/^(Suite du \d|Report de .* du \d)/.test(t)));
    const notesClientHTML = notesClient.length ? `<ul>${notesClient.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : '';
    const notesGenHTML = notesGen.length ? `<ul>${notesGen.map(n => `<li>${n.date ? `<strong>${esc(n.date)} :</strong> ` : ''}${esc(n.texte)}</li>`).join('')}</ul>` : '';
    // Temps passés : fournis par la page (or.html), sinon ceux saisis sur le mobile et recopiés sur les pavés
    const lignesReal = (Array.isArray(realise) && realise.length) ? realise : [];
    if (!lignesReal.length) paves.forEach(c => {
      const m = c.match(/^(\d+?)(\d{4})_(\d{2})_(\d{2})ch\d+$/);
      (Array.isArray(heures[c].realise) ? heures[c].realise : []).forEach(r => {
        const h = (parseFloat(r && r.min) || 0) / 60;
        lignesReal.push({ nom: m ? nomSal(m[1]) : '', date: m ? m[4] + '/' + m[3] + '/' + m[2] : '',
          debut: r.debut || '', fin: r.fin || '', total: r.fin ? _libDuree(h) : 'en cours', h });
      });
    });
    // Pièces prises en stock, saisies sur le mobile (Scan'Pièces) : regroupées sur tous les pavés de l'OR
    const fournitures = [];
    paves.forEach(c => (Array.isArray(heures[c].pieces) ? heures[c].pieces : []).forEach(p => {
      if (!p || !(p.designation || p.reference)) return;
      const cle = (String(p.reference || '').trim() || String(p.designation || '').trim()).toUpperCase();
      const ex = fournitures.find(f => f.cle === cle);
      const q = parseInt(p.qte, 10) || 1;
      if (ex) ex.qte += q;
      else fournitures.push({ cle, designation: String(p.designation || '').trim(), marque: String(p.marque || '').trim(), reference: String(p.reference || '').trim(), qte: q });
    }));
    const vide = (n, cols) => Array.from({ length: n }, () => '<tr>' + '<td>&nbsp;</td>'.repeat(cols) + '</tr>').join('');
    const adrGarage = [ent.adresse, [ent.codePostal, ent.ville].filter(Boolean).join(' ')].filter(Boolean).map(esc).join('<br>');
    // Exemplaire atelier : QR de pointage → saisie mobile, début puis fin d'intervention sur ce véhicule
    let qrPointage = '';
    if (atelier && typeof qrcode !== 'undefined') {
      try {
        const qr = qrcode(0, 'M');
        // Code d'accès mobile de l'entreprise inclus : un téléphone qui scanne pour la 1re fois
        // est directement rattaché au garage (il ne reste que le nom + PIN à choisir).
        const codeMob = String(ent.codeEmploye || '').trim();
        qr.addData(location.origin + '/saisie.html?' + (codeMob ? 'code=' + encodeURIComponent(codeMob) + '&' : '') + 'or=' + encodeURIComponent(immat));
        qr.make();
        qrPointage = `<div class="qr-pointage">${qr.createSvgTag(3, 0)}<div>Scanner pour<br>pointer début / fin</div></div>`;
      } catch (e) { qrPointage = ''; }
    }
    const contactsGarage = [ent.telephone ? 'Tél. ' + esc(ent.telephone) : '', ent.email ? esc(ent.email) : '', ent.siret ? 'SIRET ' + esc(ent.siret) : ''].filter(Boolean).join(' · ');
    const telsClient = [coord.mobile, coord.fixe].filter(Boolean).map(esc).join(' · ');
    const adrClient = [coord.adresse, coord.ville].filter(Boolean).map(x => esc(x).replace(/\n/g, '<br>')).join('<br>');
    const entete = (titreVerso) => `
      <div class="tete">
        <div class="garage">${ent.logo ? `<img src="${esc(ent.logo)}" alt="">` : ''}
          <div><div class="gnom">${esc(ent.nom || '')}</div><div class="gadr">${adrGarage}</div><div class="gadr">${contactsGarage}</div></div>
        </div>
        ${qrPointage}
        <div class="ortitre"><div class="t">ORDRE DE RÉPARATION</div><div class="num">N° ${esc(num)}</div>
          <div class="ex">${atelier ? 'Exemplaire atelier' : 'Exemplaire client'}</div>
          <div class="sous">${titreVerso ? esc(titreVerso) : 'Édité le ' + esc(new Date().toLocaleDateString('fr-FR'))}</div></div>
      </div>`;
    const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8"><title>${esc(num)} — ${esc(immat)} — ${atelier ? 'atelier' : 'client'}</title>
  <style>
    @page { size: A4; margin: 10mm; }
    * { box-sizing: border-box; }
    body { font-family: Arial, Helvetica, sans-serif; font-size: 10.5pt; color: #111; margin: 0; }
    .page { width: 190mm; margin: 0 auto; }
    /* Recto : la page occupe toute la hauteur A4 ; « Travaux demandés » s'étire, signatures en bas */
    .page.recto { min-height: 275mm; display: flex; flex-direction: column; }
    .page.recto .travaux { flex: 1 1 0; display: flex; flex-direction: column; }
    /* Lignes d'écriture : autant qu'il en tient dans l'espace restant (bordures, imprimées même sans « graphiques d'arrière-plan ») */
    .page.recto .travaux { min-height: 0; }
    .page.recto .lignes-vides { flex: 1 1 0; min-height: 16mm; overflow: hidden; }
    .page.recto .lignes-vides div { height: 8mm; border-bottom: 1px dotted #6b7280; }
    .page.recto .accord { margin-top: 10px; }
    /* Verso atelier : remarques étirées, consigne en bas de page */
    .page.verso { min-height: 275mm; display: flex; flex-direction: column; }
    .page.verso .remarques { flex: 1 1 auto; min-height: 38mm; }
    .pied-verso { margin-top: 6px; text-align: center; font-size: 9.5pt; font-weight: 700; color: #0f3a8a; border-top: 1px solid #94a3b8; padding-top: 5px; }
    .consigne-rv { display: none; }
    @media screen { .consigne-rv { display: block; position: fixed; top: 0; left: 0; right: 0; z-index: 10; background: #fef3c7; color: #92400e;
      border-bottom: 2px solid #f59e0b; padding: 9px 14px; font-size: 13px; text-align: center; font-family: Arial, sans-serif; } }
    .page + .page { page-break-before: always; break-before: page; }
    .tete { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2.5px solid #0f3a8a; padding-bottom: 8px; margin-bottom: 10px; }
    .garage { display: flex; gap: 10px; align-items: flex-start; }
    .garage img { max-height: 18mm; max-width: 40mm; object-fit: contain; }
    .gnom { font-weight: 700; font-size: 13pt; color: #0f3a8a; }
    .qr-pointage { margin-left: auto; margin-right: 10px; text-align: center; font-size: 7.5pt; font-weight: 700; color: #0f3a8a; line-height: 1.15; }
    .qr-pointage svg { width: 24mm; height: 24mm; display: block; margin: 0 auto 2px; }
    .gadr { font-size: 9pt; color: #333; }
    .ortitre { text-align: right; }
    .ortitre .t { font-weight: 800; font-size: 15pt; color: #0f3a8a; letter-spacing: .5px; }
    .ortitre .num { font-weight: 700; font-size: 12pt; margin-top: 2px; }
    .ortitre .sous { font-size: 9pt; color: #555; }
    .ortitre .ex { display: inline-block; margin-top: 3px; font-size: 8.5pt; font-weight: 700; text-transform: uppercase; letter-spacing: .4px; border: 1px solid #0f3a8a; color: #0f3a8a; border-radius: 3px; padding: 1px 6px; }
    .lignes-vides div { border-bottom: 1px dotted #555; height: 7mm; }
    .blocs { display: flex; gap: 8px; margin-bottom: 8px; }
    .bloc { flex: 1; border: 1px solid #94a3b8; border-radius: 4px; padding: 6px 8px; }
    .bloc h3, h2 { margin: 0 0 5px; font-size: 9.5pt; text-transform: uppercase; color: #0f3a8a; letter-spacing: .4px; }
    h2 { margin: 10px 0 4px; }
    .immat { display: inline-block; font-size: 15pt; font-weight: 800; letter-spacing: 1px; border: 2px solid #111; border-radius: 4px; padding: 1px 8px; margin-bottom: 4px; }
    .champ { display: flex; gap: 6px; margin-top: 5px; font-size: 9.5pt; }
    .champ span { white-space: nowrap; }
    .champ i { flex: 1; border-bottom: 1px dotted #555; }
    .champ b { flex: 1; font-weight: 700; }
    table { width: 100%; border-collapse: collapse; }
    th, td { border: 1px solid #64748b; padding: 3px 6px; text-align: left; font-size: 9.5pt; }
    th { background: #e2e8f0; font-size: 8.5pt; text-transform: uppercase; }
    td.n, th.n { text-align: right; }
    .grille td { height: 7.6mm; }
    .travaux { border: 1px solid #94a3b8; border-radius: 4px; padding: 6px 8px; min-height: 22mm; }
    .travaux .op { font-weight: 700; font-size: 11pt; }
    .travaux ul { margin: 4px 0 0 16px; padding: 0; font-size: 9.5pt; }
    .notegen { white-space: pre-wrap; font-size: 9pt; color: #333; margin-top: 4px; }
    .accord { display: flex; gap: 8px; margin-top: 10px; }
    .accord > div { flex: 1; border: 1px solid #94a3b8; border-radius: 4px; padding: 6px 8px; height: 30mm; font-size: 9pt; }
    .remarques { border: 1px solid #64748b; height: 38mm; }
    .etat { border: 1px solid #94a3b8; border-radius: 4px; padding: 6px 8px; }
    .etat-grille { display: grid; grid-template-columns: 1fr 24mm 1fr; gap: 4px 10px; align-items: center; }
    .etat-grille figure { margin: 0; text-align: center; }
    .etat-grille figcaption { font-size: 7.5pt; color: #475569; text-transform: uppercase; letter-spacing: .3px; }
    .sil-cote { width: 100%; max-height: 24mm; }
    .sil-dessus { height: 50mm; width: 24mm; grid-row: span 2; }
    .sil-face { height: 22mm; }
    .etat-faces { display: flex; justify-content: space-around; }
    .etat-pied { display: flex; justify-content: space-between; gap: 10px; margin-top: 5px; font-size: 8.5pt; color: #333; flex-wrap: wrap; }
    .etat-pied .cases span { display: inline-block; margin-left: 8px; }
    .etat-pied .cases span::before { content: ''; display: inline-block; width: 9px; height: 9px; border: 1px solid #333; margin-right: 3px; vertical-align: -1px; }
    .total { text-align: right; font-weight: 700; margin-top: 3px; font-size: 10pt; }
    @media screen { body { background: #e5e7eb; padding: 16mm 0 10mm; } .page.verso { min-height: 297mm; box-sizing: border-box; } .page { background: #fff; padding: 10mm; box-shadow: 0 2px 10px rgba(0,0,0,.15); margin-bottom: 10mm; } .page.recto { min-height: 297mm; box-sizing: border-box; } }
  </style></head><body>
  <div class="page recto">
    ${entete('')}
    <div class="blocs">
      <div class="bloc"><h3>Client</h3>
        <div style="font-weight:700;font-size:11pt;">${esc(client) || '&nbsp;'}</div>
        ${adrClient ? `<div style="font-size:9.5pt;">${adrClient}</div>` : ''}
        ${telsClient ? `<div style="font-size:9.5pt;">Tél. ${telsClient}</div>` : ''}
        ${coord.email ? `<div style="font-size:9.5pt;">${esc(coord.email)}</div>` : ''}
      </div>
      <div class="bloc"><h3>Véhicule</h3>
        <div class="immat">${esc(immat)}</div>
        <div class="champ"><span>Marque / modèle :</span>${vehMarque ? `<b>${esc(vehMarque)}</b>` : '<i></i>'}</div>
        <div class="champ"><span>Kilométrage :</span>${vehKm ? `<b>${esc(Number(vehKm).toLocaleString('fr-FR'))} km</b>` : '<i></i>'}</div>
        <div class="champ"><span>N° VIN :</span>${vehVin ? `<b style="letter-spacing:.5px;">${esc(vehVin)}</b>` : '<i></i>'}</div>
      </div>
    </div>
    <h2>État du véhicule à la réception</h2>
    <div class="etat">
      <div class="etat-grille">
        <figure>${_orSvgCote(false)}<figcaption>Côté gauche</figcaption></figure>
        <figure style="grid-row:span 2;">${_orSvgDessus()}<figcaption>Dessus</figcaption></figure>
        <figure>${_orSvgCote(true)}<figcaption>Côté droit</figcaption></figure>
        <figure class="etat-faces"><div>${_orSvgFace(false)}<figcaption>Avant</figcaption></div></figure>
        <figure class="etat-faces"><div>${_orSvgFace(true)}<figcaption>Arrière</figcaption></div></figure>
      </div>
      <div class="etat-pied">
        <div>Repérer les dommages sur les silhouettes : <strong>R</strong> rayure · <strong>B</strong> bosse · <strong>É</strong> éclat · <strong>C</strong> cassé</div>
        <div class="cases">Carburant :<span>Réserve</span><span>¼</span><span>½</span><span>¾</span><span>Plein</span></div>
      </div>
    </div>
    <h2>Travaux demandés</h2>
    <div class="travaux">
      <div class="op">${op ? '🔧 ' + esc(op) : '&nbsp;'}</div>
      ${atelier ? `
      ${notesGenHTML}
      ${notesJour ? `<ul>${notesJour}</ul>` : ''}
      <div class="lignes-vides">${'<div></div>'.repeat(30)}</div>`
      : `${notesClientHTML}<div class="lignes-vides">${'<div></div>'.repeat(30)}</div>`}
    </div>
    ${atelier && pavesPlan.length ? `<h2>Interventions planifiées</h2>
    <table><thead><tr><th>Date</th><th>Technicien</th><th>RDV</th><th class="n">Heures prévues</th></tr></thead>
      <tbody>${lignesPlan}</tbody></table>
    <div class="total">Total prévu : ${esc(_libDuree(totalH))}</div>` : ''}
    ${atelier ? '' : `<div class="accord">
      <div><strong>Bon pour accord du client</strong><br>Date et signature :</div>
      <div><strong>Réception / restitution du véhicule</strong><br>Date, heure et visa :</div>
    </div>`}
  </div>
  ${atelier ? `<div class="page verso">
    ${entete('Véhicule ' + immat + (client ? ' — ' + client : '') + ' · à compléter par les techniciens')}
    <h2>Heures des techniciens${lignesReal.length ? ' <span style="text-transform:none;font-weight:400;color:#475569;">— saisies Suiv\'Heures au ' + esc(new Date().toLocaleDateString('fr-FR')) + '</span>' : ''}</h2>
    <table class="grille"><thead><tr><th style="width:32%">Nom</th><th style="width:17%">Date</th><th style="width:17%">Heure début</th><th style="width:17%">Heure fin</th><th style="width:17%">Total</th></tr></thead>
      <tbody>${lignesReal.map(r => `<tr><td>${esc(r.nom)}</td><td>${esc(r.date)}</td><td>${esc(r.debut || '')}</td><td>${esc(r.fin || '')}</td><td class="n">${esc(r.total)}</td></tr>`).join('')}${vide(Math.max(3, 10 - lignesReal.length), 5)}</tbody></table>
    ${lignesReal.length ? `<div class="total">Total réalisé : ${esc(_libDuree(lignesReal.reduce((t, r) => t + (r.h || 0), 0)))}${pavesPlan.length ? ` · prévu : ${esc(_libDuree(totalH))}` : ''}</div>` : ''}
    <h2>Fournitures utilisées${fournitures.length ? ' <span style="text-transform:none;font-weight:400;color:#475569;">— pièces prises en stock saisies sur mobile</span>' : ''}</h2>
    <table class="grille"><thead><tr><th style="width:56%">Nom / désignation</th><th style="width:30%">Référence</th><th style="width:14%" class="n">Qté</th></tr></thead>
      <tbody>${fournitures.map(f => `<tr><td>${esc(f.designation || f.reference)}${f.marque ? ` <span style="color:#475569;">(${esc(f.marque)})</span>` : ''}</td><td>${esc(f.reference)}</td><td class="n">${esc(f.qte)}</td></tr>`).join('')}${vide(Math.max(3, 12 - fournitures.length), 3)}</tbody></table>
    <h2>Remarques</h2>
    <div class="remarques"></div>
    <div class="pied-verso">Si vous manquez de lignes, demandez une nouvelle feuille à l'accueil.</div>
  </div>` : ''}
  ${atelier ? `<div class="consigne-rv">🖨 À imprimer en <strong>recto-verso</strong> : dans la fenêtre d'impression, choisissez « Recto verso » (ou « Imprimer des deux côtés », bord long).</div>` : ''}
  <script>window.addEventListener('load', function () { setTimeout(function () { window.print(); }, 300); });<\/script>
  </body></html>`;
    const w = window.open('', '_blank');
    if (!w) { alert('Le navigateur a bloqué l’ouverture de l’OR : autorisez les fenêtres pop-up pour ce site.'); return; }
    w.document.open(); w.document.write(html); w.document.close();
  }

  window.ORGarage = {
    contexte: (window.ORGarage && window.ORGarage.contexte) || null,
    paveDateObj: _paveDateObj,
    pavesIntervention(k) { _charger(); return _pavesIntervention(k); },
    numeroOR(paves) { _charger(); return _numeroOR(paves); },
    imprimer(k, exemplaire, realise) { _charger(); return imprimerOR(k, exemplaire, realise); },
    libDuree: _libDuree
  };
})();
