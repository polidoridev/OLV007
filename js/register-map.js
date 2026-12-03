/* OLV007 register maps - one interactive map per city.
   Leaflet loads only when a map nears the viewport. Venues at the same
   address share a pin; area buttons jump between parts of each city. */
(function () {
  "use strict";

  var maps = document.querySelectorAll(".reg-map[data-city]");
  var data = window.OLV_VENUES;
  if (!maps.length || !data) return;

  var FR = (document.documentElement.lang || "").slice(0, 2) === "fr";
  var LEAFLET = "https://unpkg.com/leaflet@1.9.4/dist/";
  var LEAFLET_CSS_SRI = "sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=";
  var LEAFLET_JS_SRI = "sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=";
  var reduceMotion = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  var coarse = window.matchMedia && matchMedia("(pointer: coarse)").matches;

  var T = {
    directions: FR ? "Itinéraire" : "Directions",
    soon: FR ? "À venir" : "Coming soon",
    unavailable: FR ? "La carte n'a pas pu être chargée." : "The map could not be loaded.",
    areasLabel: FR ? "Zones de la carte" : "Map areas"
  };

  /* Areas per city: a label and a test on a venue. The first area is the opening view. */
  var AREAS = {
    mtl: {
      name: "Montréal",
      region: "QC",
      list: [
        { id: "centre", label: FR ? "Centre de Montréal" : "Central Montréal",
          test: function (v) { return !mtlLaval(v) && !mtlWest(v) && !mtlSouth(v); } },
        { id: "laval", label: FR ? "Laval et Rive-Nord" : "Laval & North Shore", test: mtlLaval },
        { id: "west", label: FR ? "Ouest-de-l'Île et Saint-Laurent" : "West Island & Saint-Laurent", test: mtlWest },
        { id: "south", label: FR ? "Rive-Sud" : "South Shore", test: mtlSouth }
      ]
    },
    tor: {
      name: "Toronto",
      region: "ON",
      list: [
        { id: "downtown", label: FR ? "Centre-ville" : "Downtown",
          test: function (v) { return v.lat > 43.6 && v.lat < 43.66 && v.lng > -79.45; } },
        { id: "midtown", label: "Yorkville & Summerhill", test: function (v) { return v.lat >= 43.66; } },
        { id: "west", label: "Etobicoke & Burlington", test: function (v) { return v.lng <= -79.45; } }
      ]
    }
  };
  function mtlSouth(v) { return v.lat < 45.42 || v.lng > -73.53; }
  function mtlLaval(v) { return !mtlSouth(v) && v.lat > 45.54; }
  function mtlWest(v) { return !mtlSouth(v) && !mtlLaval(v) && v.lng < -73.65; }

  /* Vector basemap: MapLibre draws OpenFreeMap's white "Positron" style, so the
     map stays sharp at every zoom and on high-density screens. */
  var MAPLIBRE = "https://unpkg.com/maplibre-gl@5.24.1/dist/";
  var MAPLIBRE_CSS_SRI = "sha384-uTttxo/aOKbdE5RlD/SPzSDoDmNvGlUYPjONi2MN/b7c9HPSvW07OIuyP7uL6jxK";
  var MAPLIBRE_JS_SRI = "sha384-nXMl9YiLoSG5KBPTFgvxVuIqQQcqIvo0bFrvoEaGJC6r7IibIzF1S36Zbf/sKBtL";
  var BRIDGE_JS = "https://unpkg.com/@maplibre/maplibre-gl-leaflet@0.1.4/leaflet-maplibre-gl.js";
  var BRIDGE_JS_SRI = "sha384-tXYNKOHx4T02jMP7YYCtBxPIv1B5gaA5mcVPBzqMp6d7VzWzxJgI2aWF/nJLrQdS";
  var STYLE_URL = "https://tiles.openfreemap.org/styles/positron";

  /* ---------- lazy-load Leaflet (+ MapLibre when WebGL is available) ---------- */
  function addCss(href, sri) {
    var css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = href;
    css.integrity = sri;
    css.crossOrigin = "";
    document.head.appendChild(css);
  }
  function addScript(src, sri) {
    return new Promise(function (resolve, reject) {
      var js = document.createElement("script");
      js.src = src;
      js.integrity = sri;
      js.crossOrigin = "";
      js.onload = resolve;
      js.onerror = reject;
      document.head.appendChild(js);
    });
  }
  function hasWebGL() {
    try {
      var c = document.createElement("canvas");
      return !!(window.WebGL2RenderingContext && c.getContext("webgl2"));
    } catch (e) { return false; }
  }
  var loading = null;
  function loadLeaflet() {
    if (loading) return loading;
    addCss(LEAFLET + "leaflet.css", LEAFLET_CSS_SRI);
    var leaflet = window.L ? Promise.resolve() : addScript(LEAFLET + "leaflet.js", LEAFLET_JS_SRI);
    var vector = Promise.resolve(false);
    if (hasWebGL()) {
      addCss(MAPLIBRE + "maplibre-gl.css", MAPLIBRE_CSS_SRI);
      vector = addScript(MAPLIBRE + "maplibre-gl.js", MAPLIBRE_JS_SRI).then(function () {
        return leaflet.then(function () { return addScript(BRIDGE_JS, BRIDGE_JS_SRI); });
      }).then(function () { return !!(window.L && L.maplibreGL); }, function () { return false; });
    }
    loading = leaflet.then(function () {
      return vector.then(function (ok) { return { L: window.L, vector: ok }; });
    });
    return loading;
  }

  /* ---------- helpers ---------- */
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function nameOf(v) { return (FR && v.name_fr) || v.name; }

  /* Venues closer than ~35 m share one pin. */
  function groupByPlace(venues) {
    var groups = [];
    venues.forEach(function (v) {
      var hit = null;
      for (var i = 0; i < groups.length && !hit; i++) {
        var g = groups[i];
        var dy = (g.lat - v.lat) * 111000;
        var dx = (g.lng - v.lng) * 111000 * Math.cos(v.lat * Math.PI / 180);
        if (dx * dx + dy * dy < 35 * 35) hit = g;
      }
      if (hit) hit.items.push(v);
      else groups.push({ lat: v.lat, lng: v.lng, items: [v] });
    });
    return groups;
  }

  function popupFor(group, region) {
    var box = el("div", "reg-pop__list");
    group.items.forEach(function (v) {
      var item = el("article", "reg-pop__item" + (v.star ? " is-star" : "") + (v.soon ? " is-soon" : ""));
      var head = el("p", "reg-pop__no", "N°" + pad(v.n) + (v.group ? " · " + v.group : ""));
      if (v.star) head.insertBefore(el("span", "reg-pop__star", "★"), head.firstChild);
      item.appendChild(head);
      if (v.logo) {
        var logo = el("img", "reg-pop__logo" + (v.invert ? " reg-pop__logo--invert" : ""));
        logo.src = "/assets/logos/" + v.logo;
        logo.alt = "";
        logo.decoding = "async";
        item.appendChild(logo);
      } else {
        item.appendChild(el("p", "reg-pop__wordmark", nameOf(v)));
      }
      item.appendChild(el("h4", "reg-pop__name", nameOf(v)));
      item.appendChild(el("p", "reg-pop__addr", v.addr));
      if (v.soon) {
        item.appendChild(el("p", "reg-pop__soon", T.soon));
      } else {
        var a = el("a", "reg-pop__dir", T.directions);
        a.href = "https://www.google.com/maps/search/?api=1&query=" +
          encodeURIComponent((v.group || v.name) + ", " + v.addr + ", " + region);
        a.target = "_blank";
        a.rel = "noopener";
        item.appendChild(a);
      }
      box.appendChild(item);
    });
    return box;
  }

  /* ---------- build one map ---------- */
  function build(L, holder, vector) {
    var city = holder.getAttribute("data-city");
    var venues = data[city] || [];
    var areas = AREAS[city];
    var canvas = holder.querySelector(".reg-map__canvas");
    var status = canvas.querySelector(".reg-map__status");
    if (status) canvas.removeChild(status);
    canvas.setAttribute("aria-label", (FR ? "Carte des établissements · " : "Map of venues · ") + areas.name);
    holder.classList.add("is-ready");

    var map = L.map(canvas, {
      scrollWheelZoom: false,
      dragging: !coarse,
      zoomSnap: 0.5,
      attributionControl: true
    });
    map.attributionControl.setPrefix(false);
    var osm = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';
    if (vector) {
      L.maplibreGL({
        style: STYLE_URL,
        attribution: '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> ' +
          '&copy; <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a> ' + osm
      }).addTo(map);
    } else {
      /* Fallback without WebGL: standard OSM raster tiles, greyed toward white in CSS. */
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        className: "reg-map__tiles",
        attribution: osm
      }).addTo(map);
    }

    /* The page keeps scrolling until someone engages with the map. */
    canvas.addEventListener("click", function () { map.scrollWheelZoom.enable(); });
    canvas.addEventListener("mouseleave", function () { map.scrollWheelZoom.disable(); });

    groupByPlace(venues).forEach(function (g) {
      var star = g.items.some(function (v) { return v.star; });
      var soon = g.items.every(function (v) { return v.soon; });
      var names = g.items.map(nameOf).join(" · ");
      var icon = L.divIcon({
        className: "reg-pin" + (star ? " reg-pin--star" : "") + (soon ? " reg-pin--soon" : ""),
        html: '<span class="reg-pin__dot">' +
          (g.items.length > 1 ? '<span class="reg-pin__count">' + g.items.length + "</span>" : "") + "</span>",
        iconSize: star || g.items.length > 1 ? [20, 20] : [16, 16]
      });
      /* Hover label: the venue name(s); clicking still opens the full card. */
      var tip = el("div", "reg-tip__list");
      g.items.forEach(function (v) {
        var row = el("p", "reg-tip__name" + (v.star ? " is-star" : ""), nameOf(v));
        if (v.soon) row.appendChild(el("span", "reg-tip__soon", T.soon));
        tip.appendChild(row);
      });
      var marker = L.marker([g.lat, g.lng], { icon: icon, alt: names, riseOnHover: true, zIndexOffset: star ? 500 : 0 })
        .bindPopup(popupFor(g, areas.region), { className: "reg-pop", maxWidth: 260, minWidth: 200, autoPanPadding: [24, 24] })
        .bindTooltip(tip, { className: "reg-tip", direction: "top", offset: [0, -12], opacity: 1 })
        .addTo(map);
      /* Leaflet also opens tooltips on click; keep the label away while the card is open. */
      marker.on("popupopen", function () { marker.closeTooltip(); });
      marker.on("tooltipopen", function () { if (marker.isPopupOpen()) marker.closeTooltip(); });
    });

    /* Area buttons. */
    var bar = holder.querySelector(".reg-map__areas");
    var buttons = [];
    function show(list, btn, animate) {
      var b = L.latLngBounds(list.map(function (v) { return [v.lat, v.lng]; }));
      map.fitBounds(b, { padding: [36, 36], maxZoom: 15, animate: animate && !reduceMotion });
      buttons.forEach(function (x) { x.setAttribute("aria-pressed", String(x === btn)); });
    }
    var options = areas.list.map(function (a) {
      return { label: a.label, venues: venues.filter(a.test) };
    }).filter(function (o) { return o.venues.length; });
    options.push({ label: FR ? "Toutes les zones" : "All areas", venues: venues });
    if (bar) {
      bar.setAttribute("aria-label", T.areasLabel);
      options.forEach(function (o) {
        var btn = el("button", "reg-map__area");
        btn.type = "button";
        btn.appendChild(document.createTextNode(o.label));
        btn.appendChild(el("span", "reg-map__area-count", String(o.venues.length)));
        btn.addEventListener("click", function () { show(o.venues, btn, true); });
        bar.appendChild(btn);
        buttons.push(btn);
      });
    }
    show(options[0].venues, buttons[0], false);
  }

  function start(holder) {
    loadLeaflet().then(function (lib) { build(lib.L, holder, lib.vector); }, function () {
      holder.classList.add("is-failed");
      var msg = holder.querySelector(".reg-map__status");
      if (msg) msg.textContent = T.unavailable;
    });
  }

  if ("IntersectionObserver" in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        io.unobserve(e.target);
        start(e.target);
      });
    }, { rootMargin: "600px 0px" });
    Array.prototype.forEach.call(maps, function (m) { io.observe(m); });
  } else {
    Array.prototype.forEach.call(maps, start);
  }
})();
