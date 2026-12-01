(() => {
  "use strict";

  const LANGS = window.CC_LANGS;
  const STRINGS = window.CC_STRINGS;
  const CODES = LANGS.map((l) => l.code);
  const PAGES = 8;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];

  /* ---------------- Language ---------------- */

  const params = new URLSearchParams(location.search);
  let siteLang = [params.get("lang"), localStorage.getItem("cc-lang")].find((c) => CODES.includes(c)) || "en";
  let manualLang = siteLang;

  const t = (key, vars = {}) => {
    const s = (STRINGS[siteLang] && STRINGS[siteLang][key]) || STRINGS.en[key] || "";
    return s.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "");
  };

  function fillSelect(select, value) {
    select.innerHTML = LANGS.map((l) => `<option value="${l.code}" lang="${l.code}">${l.name}</option>`).join("");
    select.value = value;
  }

  function applySiteLang() {
    document.documentElement.lang = siteLang === "pt" ? "pt-BR" : siteLang === "zh" ? "zh-Hans" : siteLang;
    $$("[data-i18n]").forEach((el) => { el.textContent = t(el.dataset.i18n); });
    $$("[data-i18n-attr]").forEach((el) => {
      const [attr, key] = el.dataset.i18nAttr.split(":");
      el.setAttribute(attr, t(key));
    });
    $("#site-lang").value = siteLang;
    $("#role-page").src = `manual/${siteLang}/4.webp`;
    renderViewer(false);
  }

  function setSiteLang(code) {
    siteLang = code;
    manualLang = code; // the manual follows the site language; it can still be changed on its own
    $("#manual-lang").value = code;
    localStorage.setItem("cc-lang", code);
    const url = new URL(location.href);
    if (code === "en") url.searchParams.delete("lang"); else url.searchParams.set("lang", code);
    history.replaceState(null, "", url);
    applySiteLang();
  }

  /* ---------------- Manual viewer ---------------- */

  const stage = $("#viewer-stage");
  const viewer = $("#viewer");
  const prevBtn = $("#viewer-prev");
  const nextBtn = $("#viewer-next");
  const count = $("#viewer-count");
  const download = $("#manual-download");
  const zoom = $("#zoom");
  const zoomImg = $("#zoom-img");
  const wide = window.matchMedia("(min-width: 60rem)");
  let page = 1; // first page currently shown

  const pageSrc = (n, lang = manualLang) => `manual/${lang}/${n}.webp`;

  // Two-page spreads on wide screens, like an open booklet: cover alone, then pairs, back cover alone.
  function spreadOf(n) {
    if (!wide.matches) return [n];
    if (n <= 1) return [1];
    if (n >= PAGES) return [PAGES];
    const left = n % 2 === 0 ? n : n - 1;
    return left + 1 <= PAGES - 1 ? [left, left + 1] : [left];
  }

  function renderViewer(animate, dir = 0) {
    const spread = spreadOf(page);
    page = spread[0];
    const draw = () => {
      stage.classList.toggle("is-single", spread.length === 1 && !wide.matches);
      stage.innerHTML = spread.map((n, i) => {
        const side = spread.length === 2 ? (i === 0 ? " page--left" : " page--right") : "";
        return `<button class="page${side}" type="button" data-page="${n}" aria-label="${t("manual.open", { n })}">
          <img src="${pageSrc(n)}" alt="${t("manual.alt", { n })}" width="1240" height="1755" decoding="async">
        </button>`;
      }).join("");
      const last = spread[spread.length - 1];
      count.textContent = spread.length === 2
        ? t("manual.counter", { n: `${spread[0]}–${last}`, total: PAGES })
        : t("manual.counter", { n: spread[0], total: PAGES });
      prevBtn.disabled = spread[0] <= 1;
      nextBtn.disabled = last >= PAGES;
      download.href = `manual/CrosscheckManual_${manualLang}.pdf`;
      download.setAttribute("download", `CrosscheckManual_${manualLang}.pdf`);
      // warm the cache for the neighbouring spreads
      [spread[0] - 2, spread[0] - 1, last + 1, last + 2].forEach((n) => {
        if (n >= 1 && n <= PAGES) new Image().src = pageSrc(n);
      });
    };
    if (!animate || reduceMotion) { draw(); return; }
    stage.style.setProperty("--turn", `${dir * -24}px`);
    stage.classList.add("is-turning");
    setTimeout(() => {
      draw();
      stage.style.setProperty("--turn", `${dir * 24}px`);
      requestAnimationFrame(() => requestAnimationFrame(() => stage.classList.remove("is-turning")));
    }, 200);
  }

  function turn(dir) {
    const spread = spreadOf(page);
    const target = dir > 0 ? spread[spread.length - 1] + 1 : spread[0] - 1;
    if (target < 1 || target > PAGES) return;
    page = target;
    renderViewer(true, dir);
  }

  prevBtn.addEventListener("click", () => turn(-1));
  nextBtn.addEventListener("click", () => turn(1));
  viewer.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft") { e.preventDefault(); turn(-1); }
    if (e.key === "ArrowRight") { e.preventDefault(); turn(1); }
  });
  wide.addEventListener("change", () => renderViewer(false));

  // swipe on touch screens
  let swipeX = null;
  stage.addEventListener("pointerdown", (e) => { if (e.pointerType !== "mouse") swipeX = e.clientX; });
  stage.addEventListener("pointerup", (e) => {
    if (swipeX === null) return;
    const dx = e.clientX - swipeX;
    swipeX = null;
    if (Math.abs(dx) > 45) { stage.dataset.swiped = "1"; turn(dx < 0 ? 1 : -1); }
  });

  // open a page full size
  stage.addEventListener("click", (e) => {
    const btn = e.target.closest(".page");
    if (!btn) return;
    if (stage.dataset.swiped) { delete stage.dataset.swiped; return; }
    const n = Number(btn.dataset.page);
    zoomImg.src = pageSrc(n);
    zoomImg.alt = t("manual.alt", { n });
    zoom.showModal();
  });
  zoom.addEventListener("click", (e) => { if (e.target === zoom) zoom.close(); });

  /* ---------------- YouTube trailer ---------------- */

  // Swap the poster for the real player only when asked, so YouTube loads nothing until then.
  // YouTube blocks embeds on pages opened straight from disk (file://, "Error 153"),
  // so in that case the poster just opens the video on YouTube in a new tab.
  const canEmbed = location.protocol === "http:" || location.protocol === "https:";
  $$(".yt").forEach((link) => {
    if (!canEmbed) { link.target = "_blank"; link.rel = "noopener"; return; }
    link.addEventListener("click", (e) => {
      e.preventDefault();
      const iframe = document.createElement("iframe");
      iframe.src = `https://www.youtube-nocookie.com/embed/${link.dataset.yt}?autoplay=1&rel=0&hl=${siteLang}`;
      iframe.title = t("trailer.play");
      iframe.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
      iframe.allowFullscreen = true;
      iframe.referrerPolicy = "strict-origin-when-cross-origin"; // YouTube refuses embeds that send no referrer
      link.replaceWith(iframe);
      iframe.focus();
    });
  });

  /* ---------------- Operator / Specialist tabs ---------------- */

  const station = $(".station");
  const tabs = $$('.tabs [role="tab"]');

  function setSeat(seat, focus = false) {
    tabs.forEach((tab) => {
      const on = tab.dataset.seat === seat;
      tab.setAttribute("aria-selected", on);
      tab.tabIndex = on ? 0 : -1;
      if (on && focus) tab.focus();
    });
    $("#seat-view").setAttribute("aria-labelledby", `tab-${seat}`);
    station.dataset.view = seat;
  }

  tabs.forEach((tab) => tab.addEventListener("click", () => setSeat(tab.dataset.seat)));
  $(".tabs").addEventListener("keydown", (e) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const seat = e.key === "Home" ? "operator" : e.key === "End" ? "specialist"
      : station.dataset.view === "operator" ? "specialist" : "operator";
    setSeat(seat, true);
  });

  /* ---------------- Parallax scene ---------------- */

  const FRAME_W = 1438, FRAME_H = 810, PAD = 90;
  const hero = $(".hero");
  const scene = $(".scene");
  const content = $(".hero__content");
  // lag: how much of the scroll a layer holds back. Far layers lag most, so they seem to move slowest.
  const layers = $$(".layer", scene).map((el) => ({ el, lag: Number(el.dataset.lag) }));
  const topbar = $(".topbar");

  let vw = 0, vh = 0, s = 1;
  let mouseX = 0, mouseY = 0, mx = 0, my = 0;
  let ticking = false;

  function measure() {
    vw = hero.clientWidth;
    vh = hero.clientHeight;
    s = Math.max(vw / FRAME_W, vh / FRAME_H);
    scene.style.setProperty("--s", s);
    sizeDust();
    update();
  }

  function update() {
    ticking = false;
    const y = window.scrollY;
    topbar.classList.toggle("is-solid", y > vh * 0.8);
    if (y > vh) return; // hero is off screen: nothing to move

    // ease the mouse offset so the room drifts rather than snaps
    mx += (mouseX - mx) * 0.08;
    my += (mouseY - my) * 0.08;
    const sy = reduceMotion ? 0 : y;

    for (const { el, lag } of layers) {
      const near = 1 - lag; // near layers answer the mouse more
      el.style.setProperty("--y", `${(sy * lag - my * 6 * near).toFixed(2)}px`);
      el.style.setProperty("--x", `${(-mx * 10 * near).toFixed(2)}px`);
    }
    content.style.setProperty("--content-y", `${(sy * 0.3).toFixed(1)}px`);
    content.style.setProperty("--content-o", Math.max(0, 1 - y / (vh * 0.7)).toFixed(3));

    if (Math.abs(mouseX - mx) > 0.002 || Math.abs(mouseY - my) > 0.002) schedule();
  }

  function schedule() {
    if (!ticking) { ticking = true; requestAnimationFrame(update); }
  }

  window.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", measure);
  if (!reduceMotion && window.matchMedia("(pointer: fine)").matches) {
    hero.addEventListener("pointermove", (e) => {
      mouseX = (e.clientX / vw) * 2 - 1;
      mouseY = (e.clientY / vh) * 2 - 1;
      schedule();
    }, { passive: true });
  }

  /* ---------------- Dust in the reactor hall ---------------- */

  const dust = $(".dust");
  const ctx = dust.getContext("2d");
  let motes = [];
  let dustOn = false;

  function sizeDust() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    dust.width = Math.round((FRAME_W + PAD * 2) * s * dpr);
    dust.height = Math.round((FRAME_H + PAD * 2) * s * dpr);
    if (!motes.length) {
      motes = Array.from({ length: 55 }, () => ({
        x: 600 + Math.random() * 840, y: 60 + Math.random() * 380,
        r: 0.6 + Math.random() * 1.6, vx: (Math.random() - 0.5) * 0.08, vy: -0.03 - Math.random() * 0.1,
        a: 0.25 + Math.random() * 0.5, tw: Math.random() * Math.PI * 2,
      }));
    }
    drawDust(0);
  }

  function drawDust(dt) {
    const k = dust.width / (FRAME_W + PAD * 2);
    ctx.clearRect(0, 0, dust.width, dust.height);
    for (const m of motes) {
      m.x += m.vx * dt; m.y += m.vy * dt; m.tw += dt * 0.002;
      if (m.y < 50) { m.y = 440; m.x = 600 + Math.random() * 840; }
      if (m.x < 590) m.x = 1440; else if (m.x > 1440) m.x = 590;
      const alpha = m.a * (0.6 + 0.4 * Math.sin(m.tw));
      ctx.fillStyle = `rgba(170, 235, 230, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc((m.x + PAD) * k, (m.y + PAD) * k, m.r * k, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  let last = 0;
  function dustLoop(now) {
    if (!dustOn) return;
    drawDust(Math.min(50, now - (last || now)));
    last = now;
    requestAnimationFrame(dustLoop);
  }
  if (!reduceMotion) {
    new IntersectionObserver(([entry]) => {
      dustOn = entry.isIntersecting;
      if (dustOn) { last = 0; requestAnimationFrame(dustLoop); }
    }).observe(scene);
  }

  /* ---------------- Start ---------------- */

  fillSelect($("#site-lang"), siteLang);
  fillSelect($("#manual-lang"), manualLang);
  $("#site-lang").addEventListener("change", (e) => setSiteLang(e.target.value));
  $("#manual-lang").addEventListener("change", (e) => { manualLang = e.target.value; renderViewer(true, 0); });

  applySiteLang();
  measure();
  window.addEventListener("load", measure);
})();
