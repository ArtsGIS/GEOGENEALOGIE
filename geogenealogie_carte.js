/* Carte Leaflet ARTSGIS · geogenealogie. Fonds libres, sans clé.
   Aucune donnée nominative n'est embarquée : couleurs et libellés viennent des données. */

(function () {
  "use strict";

  const FONDS = {
    osm: {
      label: "OpenStreetMap",
      url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
      options: {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
      }
    },
    plan: {
      label: "Plan IGN",
      url: "https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&FORMAT=image/png&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}",
      options: {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.ign.fr/">IGN</a>'
      }
    },
    ortho: {
      label: "Orthophoto IGN",
      url: "https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&FORMAT=image/jpeg&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}",
      options: {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.ign.fr/">IGN</a>'
      }
    }
  };

  let carte = null;
  let fondActif = null;
  let groupes = null;
  let typesVisibles = { naissance: true, residence: true, deces: true, mariage: true };
  let points = [];
  let lignes = [];
  let filtreIds = null;
  let surClicPoint = null;
  let bornesInitiales = null;
  let etiquettesVisibles = true;

  const LIBELLES_TYPE = { naissance: "Naissance", residence: "Résidence", deces: "Décès", mariage: "Mariage" };

  function echapper(t) {
    return String(t == null ? "" : t)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function contenuEtiquette(p) {
    const nom = String(p.etiquette || "").trim();
    if (!nom) return "";
    const type = LIBELLES_TYPE[String(p.type_evt || "").toLowerCase()] || "";
    const annee = p.annee == null || p.annee === "" ? "" : String(p.annee);
    const detail = [type, annee].filter(Boolean).join(" ");
    return '<span class="geo-etiquette-nom">' + echapper(nom) + "</span>" +
      (detail ? ' <span class="geo-etiquette-detail">' + echapper(detail) + "</span>" : "") +
      (p.propose ? ' <span class="geo-etiquette-propose">proposé</span>' : "");
  }

  function couleurSure(valeur) {
    const c = String(valeur || "").trim();
    if (/^#[0-9a-fA-F]{3,8}$/.test(c)) return c;
    return "#1E6FB8";
  }

  function forme(type) {
    const t = String(type || "").toLowerCase();
    if (t === "deces") return '<polygon points="11,1.5 20.5,11 11,20.5 1.5,11" />';
    if (t === "residence") return '<rect x="3" y="3" width="16" height="16" />';
    if (t === "mariage") return '<polygon points="11,2 20.5,19.5 1.5,19.5" />';
    return '<circle cx="11" cy="11" r="8.5" />';
  }

  function iconePhoto(url, actif, propose) {
    const border = propose ? "2px dashed #E0662A" : (actif ? "2px solid #E0662A" : "2px solid #ffffff");
    const html = '<img alt="" src="' + String(url).replace(/"/g, "") + '" style="width:34px;height:34px;border-radius:50%;object-fit:cover;border:' + border + ';background:#fff" />';
    return L.divIcon({ className: "geo-symbole", html, iconSize: [34, 34], iconAnchor: [17, 17] });
  }

  function icone(type, couleur, actif, propose) {
    const stroke = (actif || propose) ? "#E0662A" : "#ffffff";
    const sw = actif ? 2.4 : 1.2;
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 22 22">' +
      '<g fill="' + couleurSure(couleur) + '" stroke="' + stroke + '" stroke-width="' + sw + '"' + (propose ? ' stroke-dasharray="3 2"' : "") + ">" +
      forme(type) +
      "</g></svg>";
    return L.divIcon({
      className: "geo-symbole",
      html: svg,
      iconSize: [22, 22],
      iconAnchor: [11, 11]
    });
  }

  let replaceTimer = null;
  function replanifierEtiquettes() {
    if (!etiquettesVisibles || !groupes) return;
    clearTimeout(replaceTimer);
    replaceTimer = setTimeout(() => redessiner(), 60);
  }

  function assurerCarte() {
    if (carte) return carte;
    if (typeof L === "undefined") throw new Error("Carte indisponible");
    carte = L.map("carte", { zoomControl: true }).setView([49.45, 0.3], 8);
    groupes = {
      evenements: L.layerGroup().addTo(carte),
      filiation: L.layerGroup().addTo(carte),
      conjoint: L.layerGroup().addTo(carte),
      vie: L.layerGroup().addTo(carte)
    };
    choisirFond("plan");
    brancherControles();
    carte.on("zoomend", replanifierEtiquettes);
    return carte;
  }

  function choisirFond(cle) {
    const def = FONDS[cle] || FONDS.plan;
    if (fondActif) carte.removeLayer(fondActif);
    fondActif = L.tileLayer(def.url, def.options).addTo(carte);
    fondActif.bringToBack();
  }

  function brancherControles() {
    const sel = document.getElementById("choix-fond");
    if (sel && !sel.dataset.branche) {
      sel.dataset.branche = "1";
      sel.addEventListener("change", () => choisirFond(sel.value));
    }
    document.querySelectorAll("[data-type]").forEach((input) => {
      if (input.dataset.branche) return;
      input.dataset.branche = "1";
      input.addEventListener("change", () => {
        typesVisibles[input.dataset.type] = input.checked;
        redessiner();
      });
    });
    document.querySelectorAll("[data-etiquettes]").forEach((input) => {
      if (input.dataset.branche) return;
      input.dataset.branche = "1";
      etiquettesVisibles = input.checked;
      input.addEventListener("change", () => {
        etiquettesVisibles = input.checked;
        redessiner();
      });
    });
    document.querySelectorAll("[data-couche]").forEach((input) => {
      if (input.dataset.branche) return;
      input.dataset.branche = "1";
      input.addEventListener("change", () => {
        const g = groupes[input.dataset.couche];
        if (!g) return;
        if (input.checked) g.addTo(carte);
        else carte.removeLayer(g);
      });
    });
  }

  function visibleSelonFiltre(idsPersonnes) {
    if (!filtreIds) return true;
    return idsPersonnes.every((id) => id == null || id === "" || filtreIds.has(String(id)));
  }

  const DIRECTIONS = ["right", "left", "top", "bottom"];

  function boiteEtiquette(pt, dir, w, h, rayon) {
    const g = rayon + 3;
    if (dir === "right") return [pt.x + g, pt.y - h / 2, pt.x + g + w, pt.y + h / 2];
    if (dir === "left") return [pt.x - g - w, pt.y - h / 2, pt.x - g, pt.y + h / 2];
    if (dir === "top") return [pt.x - w / 2, pt.y - g - h, pt.x + w / 2, pt.y - g];
    return [pt.x - w / 2, pt.y + g, pt.x + w / 2, pt.y + g + h];
  }

  function chevauche(a, b) {
    return a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
  }

  /* Place chaque étiquette du côté où elle recouvre le moins d'autres étiquettes et de points. */
  function placerEtiquettes(liste) {
    const pts = liste.map((x) => carte.latLngToLayerPoint(x.marker.getLatLng()));
    const obstacles = pts.map((pt, i) => {
      const r = liste[i].rayon;
      return [pt.x - r, pt.y - r, pt.x + r, pt.y + r];
    });
    const placees = [];
    liste.forEach((x, i) => {
      const el = x.marker.getTooltip() && x.marker.getTooltip().getElement();
      const w = el ? el.offsetWidth : 90;
      const h = el ? el.offsetHeight : 16;
      let meilleur = "right";
      let meilleurScore = Infinity;
      for (const dir of DIRECTIONS) {
        const b = boiteEtiquette(pts[i], dir, w, h, x.rayon);
        let score = 0;
        placees.forEach((q) => { if (chevauche(b, q)) score += 3; });
        obstacles.forEach((q, j) => { if (j !== i && chevauche(b, q)) score += 2; });
        if (score < meilleurScore) { meilleurScore = score; meilleur = dir; }
        if (score === 0) break;
      }
      placees.push(boiteEtiquette(pts[i], meilleur, w, h, x.rayon));
      if (meilleur !== "right") {
        const g = x.rayon + 3;
        const off = meilleur === "left" ? [-g, 0] : meilleur === "top" ? [0, -g] : [0, g];
        const tt = x.marker.getTooltip();
        tt.options.direction = meilleur;
        tt.options.offset = L.point(off[0], off[1]);
        tt.update();
      }
    });
  }

  function redessiner() {
    if (!groupes) return;
    groupes.evenements.clearLayers();
    groupes.filiation.clearLayers();
    groupes.conjoint.clearLayers();
    groupes.vie.clearLayers();

    for (const l of lignes) {
      if (!visibleSelonFiltre([l.id_a, l.id_b])) continue;
      const trait = L.polyline(
        [[l.a.lat, l.a.lon], [l.b.lat, l.b.lon]],
        {
          color: couleurSure(l.couleur),
          weight: 2,
          opacity: 0.85,
          dashArray: l.propose ? "4 4" : (l.style === "dot" ? "1 6" : l.style === "dash" ? "7 6" : null)
        }
      );
      const cible = l.kind === "vie" ? groupes.vie : l.kind === "conjoint" ? groupes.conjoint : groupes.filiation;
      trait.addTo(cible);
    }

    const etiquettes = [];
    for (const p of points) {
      if (!visibleSelonFiltre([p.id_personne])) continue;
      const type = String(p.type_evt || "").toLowerCase();
      if (typesVisibles[type] === false) continue;
      const actif = filtreIds && String(p.id_personne) === String(window.geogenealogieSelectionCible || "");
      const marker = L.marker([p.lat, p.lon], {
        icon: p.medaillon_url ? iconePhoto(p.medaillon_url, !!actif, !!p.propose) : icone(p.type_evt, p.couleur, !!actif, !!p.propose),
        keyboard: true,
        title: p.titre || ""
      });
      marker.on("click", () => {
        if (typeof surClicPoint === "function") surClicPoint(p);
      });
      marker.addTo(groupes.evenements);
      if (etiquettesVisibles) {
        const html = contenuEtiquette(p);
        if (html) {
          const grand = !!p.medaillon_url;
          marker.bindTooltip(html, {
            permanent: true,
            direction: "right",
            offset: [grand ? 20 : 14, 0],
            className: "geo-etiquette" + (p.propose ? " geo-etiquette-attente" : ""),
            interactive: false,
            opacity: 1
          });
          etiquettes.push({ marker, rayon: grand ? 17 : 11 });
        }
      }
    }
    if (etiquettes.length) placerEtiquettes(etiquettes);
  }

  function bornesDe(liste) {
    const pts = liste.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon));
    if (!pts.length) return null;
    return L.latLngBounds(pts.map((p) => [p.lat, p.lon]));
  }

  function zoomer(ids) {
    if (!carte) return;
    if (!ids || !ids.length) {
      if (bornesInitiales) carte.fitBounds(bornesInitiales.pad(0.15));
      return;
    }
    const set = new Set(ids.map(String));
    const b = bornesDe(points.filter((p) => set.has(String(p.id_personne))));
    if (!b) return;
    if (b.getNorthEast().equals(b.getSouthWest())) carte.setView(b.getCenter(), Math.max(carte.getZoom(), 13));
    else carte.fitBounds(b.pad(0.25));
  }

  function definirDonnees(payload, options) {
    assurerCarte();
    surClicPoint = options && options.onPoint ? options.onPoint : null;
    points = (payload.evenements || [])
      .filter((e) => e.latitude != null && e.longitude != null && e.latitude !== "" && e.longitude !== "")
      .map((e) => ({
        id_evt: e.id_evt,
        id_personne: e.id_personne,
        type_evt: e.type_evt,
        lat: Number(e.latitude),
        lon: Number(e.longitude),
        couleur: e.couleur,
        titre: e.titre || "",
        etiquette: e.etiquette || e.libelle || [e.prenoms, e.nom].filter(Boolean).join(" ") || "",
        annee: e.annee,
        medaillon_url: e.medaillon_url || "",
        propose: !!e.propose,
        loc_type: e.loc_type || ""
      }));
    const parEvt = new Map();
    for (const e of payload.evenements || []) {
      if (e.latitude == null || e.longitude == null) continue;
      parEvt.set(String(e.id_evt), {
        lat: Number(e.latitude),
        lon: Number(e.longitude),
        id_personne: e.id_personne,
        couleur: e.couleur
      });
    }
    lignes = [];
    for (const l of payload.filiation || []) {
      const a = parEvt.get(String(l.id_evt_parent));
      const b = parEvt.get(String(l.id_evt_enfant));
      if (!a || !b) continue;
      lignes.push({
        kind: "filiation",
        a, b,
        id_a: l.id_parent != null ? l.id_parent : a.id_personne,
        id_b: l.id_enfant != null ? l.id_enfant : b.id_personne,
        couleur: b.couleur || a.couleur,
        style: "solid"
      });
    }
    for (const l of payload.conjoint || []) {
      const a = parEvt.get(String(l.id_evt_1));
      const b = parEvt.get(String(l.id_evt_2));
      if (!a || !b) continue;
      lignes.push({
        kind: "conjoint",
        a, b,
        id_a: l.id_personne_1 != null ? l.id_personne_1 : a.id_personne,
        id_b: l.id_personne_2 != null ? l.id_personne_2 : b.id_personne,
        couleur: "#7A2A8C",
        style: "dot"
      });
    }
    for (const l of payload.vie || []) {
      const a = parEvt.get(String(l.id_evt_depart));
      const b = parEvt.get(String(l.id_evt_arrivee));
      if (!a || !b) continue;
      lignes.push({
        kind: "vie",
        a, b,
        id_a: l.id_personne != null ? l.id_personne : a.id_personne,
        id_b: l.id_personne != null ? l.id_personne : b.id_personne,
        couleur: a.couleur || b.couleur,
        style: "dash"
      });
    }
    filtreIds = null;
    bornesInitiales = bornesDe(points);
    redessiner();
    zoomer(null);
    setTimeout(() => carte.invalidateSize(), 50);
  }

  function filtrer(ids) {
    filtreIds = ids && ids.length ? new Set(ids.map(String)) : null;
    redessiner();
    zoomer(ids);
  }

  function invaliderTaille() {
    if (!carte) return;
    carte.invalidateSize();
    setTimeout(() => carte && carte.invalidateSize(), 80);
  }

  window.geogenealogieCarte = {
    assurerCarte,
    definirDonnees,
    filtrer,
    etiquettes: () => etiquettesVisibles,
    invaliderTaille
  };
})();
