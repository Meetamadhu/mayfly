/* Master GSAP timeline — 4:30 Mayfly cinematic with text-focus blur */
(function () {
  const NS = window.MayflyCine;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const params = new URLSearchParams(location.search);
  if (params.has("capture")) document.body.classList.add("capture");

  gsap.registerPlugin(MotionPathPlugin);

  const stage = document.getElementById("stage");
  const scenes = [...document.querySelectorAll(".scene")];
  const scrub = document.getElementById("scrub");
  const timeEl = document.getElementById("time");
  const btnPlay = document.getElementById("btn-play");
  const btnRestart = document.getElementById("btn-restart");
  const btnFs = document.getElementById("btn-fs");

  scenes.forEach((s) => NS.wrapWords(s));

  /* ---------- Atmosphere loops ---------- */
  if (!reduce) {
    gsap.utils.toArray(".sphere").forEach((el, i) => {
      gsap.to(el, {
        y: gsap.utils.random(-28, 28),
        x: gsap.utils.random(-18, 18),
        scale: gsap.utils.random(0.92, 1.08),
        duration: gsap.utils.random(4.5, 7.5),
        yoyo: true,
        repeat: -1,
        ease: "sine.inOut",
        delay: i * 0.35,
      });
    });

    gsap.utils.toArray(".trail").forEach((el, i) => {
      gsap.set(el, { xPercent: -40, opacity: 0 });
      gsap.to(el, {
        xPercent: 140,
        duration: gsap.utils.random(1.6, 2.4),
        repeat: -1,
        repeatDelay: gsap.utils.random(1.4, 3.0),
        ease: "none",
        delay: i * 0.85,
        onStart() {
          gsap.fromTo(el, { opacity: 0 }, { opacity: 0.85, duration: 0.3, yoyo: true, repeat: 1, repeatDelay: 0.9 });
        },
      });
    });

    const paths = gsap.utils.toArray(".circuit .c-path");
    const glows = gsap.utils.toArray(".circuit .c-glow");
    [...paths, ...glows].forEach((path, i) => {
      gsap.set(path, { strokeDasharray: 1, strokeDashoffset: 1 });
      gsap.to(path, {
        strokeDashoffset: 0,
        duration: 2.6,
        ease: "power2.inOut",
        delay: 0.12 * i,
        repeat: -1,
        repeatDelay: 3.5,
        yoyo: true,
      });
    });

    [".packet.p1", ".packet.p2", ".packet.p3", ".packet.p4"].forEach((sel, i) => {
      const path = paths[i % paths.length];
      if (!path) return;
      gsap.to(sel, {
        motionPath: { path, align: path, autoRotate: false, alignOrigin: [0.5, 0.5] },
        duration: 3.2 + i * 0.35,
        repeat: -1,
        ease: "none",
        opacity: 1,
        delay: i * 0.7,
      });
    });
  }

  function hideAllScenes() {
    scenes.forEach((s) => {
      gsap.set(s, { opacity: 0, zIndex: 1 });
      s.classList.remove("active");
    });
  }

  function words(sel) {
    return `${sel} .word`;
  }

  function revealWords(sel, at, dur = 0.65, stagger = 0.028) {
    master.to(words(sel), { opacity: 1, filter: "blur(0px)", y: 0, duration: dur, stagger, ease: "power2.out" }, at);
  }

  /* ---------- Master timeline ---------- */
  const master = gsap.timeline({ paused: true, defaults: { ease: "power3.inOut" } });

  gsap.set(".word", { opacity: 0, filter: "blur(8px)", y: "0.55em" });
  gsap.set("#s1 .logo-mark .lg-ring, #s1 .logo-mark .lg-m path, #s14 .logo-mark .lg-ring, #s14 .logo-mark .lg-m path", {
    strokeDasharray: 1,
    strokeDashoffset: 1,
  });
  gsap.set("#s1 .lg-d", { scale: 0, transformOrigin: "50% 50%" });
  gsap.set("#bar-always, #bar-mayfly", { width: "0%" });
  gsap.set("#n-always, #n-mayfly", { textContent: 0 });
  gsap.set(".diff-card, .col-card, .glass-pill, .state-card, .panel", { opacity: 0 });
  gsap.set(".rail", { opacity: 0, x: -36 });
  gsap.set(".rail-path path", { strokeDasharray: 1, strokeDashoffset: 1 });
  gsap.set(".rail-orb", { scale: 0.4, opacity: 0 });
  gsap.set(".diff-card", { y: 28, scale: 0.96 });
  gsap.set(".col-card", { y: 24 });
  gsap.set(".glass-pill", { x: -24 });
  gsap.set(".pill-stack.horizontal .glass-pill", { x: 0, y: 20 });
  gsap.set(".state-card", { scale: 0.92 });
  gsap.set(".panel", { x: -40, rotateY: 12 });
  gsap.set(".bridge-trail", { xPercent: -20, opacity: 0 });
  gsap.set(".bridge-path", { strokeDasharray: 1, strokeDashoffset: 1, opacity: 0 });
  gsap.set(".bridge-packet", { opacity: 0 });

  hideAllScenes();
  gsap.set("#s1", { opacity: 1, zIndex: 3 });

  const alwaysObj = { n: 0 };
  const mayflyObj = { n: 0 };
  let bridgeFlip = 0;

  /** Sweep light trails across the stage while scenes crossfade. */
  function bridgeLight(at, dur = 1.15) {
    const dir = bridgeFlip % 2 === 0 ? 1 : -1;
    bridgeFlip += 1;
    const startX = dir === 1 ? -30 : 130;
    const endX = dir === 1 ? 130 : -30;

    master.call(() => stage.classList.add("bridging"), at);
    master.call(() => stage.classList.remove("bridging"), at + dur + 0.05);

    master.fromTo(
      ".bridge-trail.bt1",
      { xPercent: startX, opacity: 0 },
      { xPercent: endX, opacity: 1, duration: dur, ease: "power2.inOut" },
      at
    );
    master.fromTo(
      ".bridge-trail.bt2",
      { xPercent: startX + dir * 12, opacity: 0 },
      { xPercent: endX - dir * 8, opacity: 0.9, duration: dur * 0.92, ease: "power2.inOut" },
      at + 0.08
    );
    master.fromTo(
      ".bridge-trail.bt3",
      { xPercent: startX - dir * 8, opacity: 0 },
      { xPercent: endX + dir * 6, opacity: 0.95, duration: dur * 1.05, ease: "power2.inOut" },
      at + 0.14
    );
    /* fade trails out as they exit */
    master.to(".bridge-trail", { opacity: 0, duration: 0.25, ease: "power1.in" }, at + dur - 0.2);

    const pathId = bridgeFlip % 2 === 0 ? "#bridge-path-a" : "#bridge-path-b";
    const packetSel = bridgeFlip % 2 === 0 ? ".bridge-packet.bp1" : ".bridge-packet.bp2";
    master.fromTo(
      pathId,
      { strokeDashoffset: 1, opacity: 0 },
      { strokeDashoffset: 0, opacity: 0.9, duration: dur * 0.85, ease: "power2.inOut" },
      at + 0.05
    );
    master.to(pathId, { opacity: 0, duration: 0.3, ease: "power1.in" }, at + dur - 0.15);

    if (!reduce) {
      master.fromTo(
        packetSel,
        { opacity: 0 },
        {
          opacity: 1,
          duration: dur * 0.85,
          ease: "none",
          motionPath: {
            path: pathId,
            align: pathId,
            autoRotate: false,
            alignOrigin: [0.5, 0.5],
          },
        },
        at + 0.05
      );
      master.to(packetSel, { opacity: 0, duration: 0.2 }, at + dur - 0.15);
    }
  }

  function fadeScene(fromId, toId, at, dur = 0.7) {
    /* light leaves the outgoing scene slightly before content fades */
    bridgeLight(at - 0.15, Math.max(dur + 0.45, 1.05));
    if (fromId) {
      master.to(`#${fromId}`, { opacity: 0, duration: dur, ease: "power2.inOut" }, at);
      master.to(`#${fromId}`, { scale: 0.985, duration: dur, ease: "power2.inOut" }, at);
      master.set(`#${fromId}`, { scale: 1, zIndex: 1 }, at + dur + 0.01);
    }
    if (toId) {
      master.set(`#${toId}`, { opacity: 0, zIndex: 3, scale: 1.02 }, at);
      master.to(`#${toId}`, { opacity: 1, scale: 1, duration: dur, ease: "power2.inOut" }, at + 0.08);
    }
  }

  /* ===== 1 Title 0–18 ===== */
  master.addLabel("s1", 0);
  master
    .to("#s1 .logo-mark .lg-ring", { strokeDashoffset: 0, duration: 1.5, ease: "power2.out" }, 0.3)
    .to("#s1 .logo-mark .lg-m path", { strokeDashoffset: 0, duration: 1.2, ease: "power2.out" }, 0.7)
    .to("#s1 .lg-d", { scale: 1, duration: 0.55, stagger: 0.08, ease: "back.out(1.6)" }, 1.4);
  revealWords("#s1 .wordmark", 1.8, 0.7, 0.06);
  revealWords("#s1 .h2", 3.0, 0.7, 0.035);
  revealWords("#s1 .lede:not(.detail)", 5.2, 0.65, 0.03);
  revealWords("#s1 .lede.detail", 8.0, 0.6, 0.02);
  master.fromTo("#s1 .scene-inner", { scale: 0.94 }, { scale: 1.02, duration: 16, ease: "sine.inOut" }, 0.4);
  fadeScene("s1", "s2", 17.2);

  /* ===== 2 Problem 18–42 ===== */
  master.addLabel("s2", 18);
  revealWords("#s2 .corner-label", 18.5);
  revealWords("#s2 .h2", 19.0, 0.7, 0.025);
  master.to("#s2 .diff-card", { opacity: 1, y: 0, scale: 1, duration: 0.75, stagger: 0.55, ease: "power3.out" }, 21.5);
  revealWords("#s2 .diff-card:nth-child(1) h3", 21.6);
  revealWords("#s2 .diff-card:nth-child(1) p", 22.4, 0.55, 0.018);
  revealWords("#s2 .diff-card:nth-child(2) h3", 26.5);
  revealWords("#s2 .diff-card:nth-child(2) p", 27.2, 0.55, 0.018);
  revealWords("#s2 .diff-card:nth-child(3) h3", 32.0);
  revealWords("#s2 .diff-card:nth-child(3) p", 32.7, 0.55, 0.018);
  fadeScene("s2", "s3", 41.2);

  /* ===== 3 Difference 42–62 ===== */
  master.addLabel("s3", 42);
  revealWords("#s3 .corner-label", 42.5);
  revealWords("#s3 .h2", 43.0, 0.7, 0.03);
  master.to("#s3 .col-card", { opacity: 1, y: 0, duration: 0.75, stagger: 0.35, ease: "power3.out" }, 45.0);
  revealWords("#s3 .col-card.bad h3", 45.1);
  revealWords("#s3 .col-card.bad > p", 45.8);
  revealWords("#s3 .col-card.bad li:nth-child(1)", 47.0);
  revealWords("#s3 .col-card.bad li:nth-child(2)", 48.5);
  revealWords("#s3 .col-card.bad li:nth-child(3)", 50.0);
  revealWords("#s3 .col-card.good h3", 51.5);
  revealWords("#s3 .col-card.good > p", 52.2);
  revealWords("#s3 .col-card.good li:nth-child(1)", 53.5);
  revealWords("#s3 .col-card.good li:nth-child(2)", 55.0);
  revealWords("#s3 .col-card.good li:nth-child(3)", 56.5);
  fadeScene("s3", "s4", 61.2);

  /* ===== 4 Idea 62–82 ===== */
  master.addLabel("s4", 62);
  revealWords("#s4 .corner-label", 62.5);
  revealWords("#s4 .h2", 63.0, 0.7, 0.03);
  master.to("#s4 .glass-pill", { opacity: 1, x: 0, duration: 0.65, stagger: 0.55, ease: "power3.out" }, 65.5);
  revealWords("#s4 .glass-pill:nth-child(1) strong", 65.6);
  revealWords("#s4 .glass-pill:nth-child(2) strong", 68.5);
  revealWords("#s4 .glass-pill:nth-child(3) strong", 71.5);
  revealWords("#s4 .glass-pill:nth-child(4) strong", 74.5);
  fadeScene("s4", "s5", 81.2);

  /* ===== 5 Solution 82–112 ===== */
  master.addLabel("s5", 82);
  revealWords("#s5 .corner-label", 82.5);
  revealWords("#s5 .h2", 83.0, 0.7, 0.028);
  master.to("#s5 .rail", { opacity: 1, x: 0, duration: 0.6, stagger: 0.85, ease: "power3.out" }, 85.5);
  master.to("#s5 .rail-path path", { strokeDashoffset: 0, duration: 0.9, stagger: 0.85, ease: "power2.out" }, 85.7);
  master.to("#s5 .rail-orb", { scale: 1, opacity: 1, duration: 0.4, stagger: 0.85, ease: "back.out(1.6)" }, 86.1);
  fadeScene("s5", "s6", 111.2);

  /* ===== 6 Under the hood 112–132 ===== */
  master.addLabel("s6", 112);
  revealWords("#s6 .corner-label", 112.5);
  revealWords("#s6 .h2", 113.0, 0.7, 0.028);
  master.to("#s6 .state-card", { opacity: 1, scale: 1, duration: 0.7, stagger: 0.4, ease: "power3.out" }, 116.0);
  revealWords("#s6 .state-card.awake strong", 116.1);
  revealWords("#s6 .state-card.awake p", 116.8);
  revealWords("#s6 .state-card.asleep strong", 119.0);
  revealWords("#s6 .state-card.asleep p", 119.7);
  revealWords("#s6 .state-card.building strong", 122.0);
  revealWords("#s6 .state-card.building p", 122.7);
  revealWords("#s6 .lede", 126.0, 0.65, 0.03);
  fadeScene("s6", "s7", 131.2);

  /* ===== 7 Cheap 132–155 ===== */
  master.addLabel("s7", 132);
  revealWords("#s7 .corner-label", 132.5);
  revealWords("#s7 .h2", 133.0, 0.7, 0.028);
  master.to("#s7 .diff-card", { opacity: 1, y: 0, scale: 1, duration: 0.65, stagger: 0.45, ease: "power3.out" }, 135.5);
  revealWords("#s7 .diff-card:nth-child(1) h3", 135.6);
  revealWords("#s7 .diff-card:nth-child(1) p", 136.3, 0.5, 0.018);
  revealWords("#s7 .diff-card:nth-child(2) h3", 139.5);
  revealWords("#s7 .diff-card:nth-child(2) p", 140.2, 0.5, 0.018);
  revealWords("#s7 .diff-card:nth-child(3) h3", 143.5);
  revealWords("#s7 .diff-card:nth-child(3) p", 144.2, 0.5, 0.018);
  revealWords("#s7 .diff-card:nth-child(4) h3", 147.5);
  revealWords("#s7 .diff-card:nth-child(4) p", 148.2, 0.5, 0.018);
  fadeScene("s7", "s8", 154.2);

  /* ===== 8 Saving 155–175 ===== */
  master.addLabel("s8", 155);
  revealWords("#s8 .corner-label", 155.5);
  revealWords("#s8 .h2", 156.0, 0.7, 0.03);
  master.to("#s8 .compare .card-glass", { opacity: 1, y: 0, duration: 0.7, stagger: 0.25, ease: "power3.out" }, 158.0);
  revealWords("#s8 .compare .card-glass:nth-child(1) h3", 158.1);
  revealWords("#s8 .compare .card-glass:nth-child(2) h3", 158.8);
  master
    .to("#bar-always", { width: "92%", duration: 1.6, ease: "power2.out" }, 160.5)
    .to(alwaysObj, {
      n: 92,
      duration: 1.6,
      ease: "power2.out",
      onUpdate() {
        document.getElementById("n-always").textContent = Math.round(alwaysObj.n);
      },
    }, 160.5)
    .to("#bar-mayfly", { width: "28%", duration: 1.6, ease: "power2.out" }, 161.2)
    .to(mayflyObj, {
      n: 28,
      duration: 1.6,
      ease: "power2.out",
      onUpdate() {
        document.getElementById("n-mayfly").textContent = Math.round(mayflyObj.n);
      },
    }, 161.2);
  fadeScene("s8", "s9", 174.2);

  /* ===== 9 Built 175–200 ===== */
  master.addLabel("s9", 175);
  revealWords("#s9 .corner-label", 175.5);
  revealWords("#s9 .h2", 176.0, 0.7, 0.03);
  master.to("#s9 .diff-card", { opacity: 1, y: 0, scale: 1, duration: 0.55, stagger: 0.35, ease: "power3.out" }, 178.0);
  for (let i = 1; i <= 6; i++) {
    const t = 178.0 + (i - 1) * 2.6;
    revealWords(`#s9 .diff-card:nth-child(${i}) h3`, t);
    revealWords(`#s9 .diff-card:nth-child(${i}) p`, t + 0.55, 0.5, 0.016);
  }
  fadeScene("s9", "s10", 199.2);

  /* ===== 10 Safe 200–218 ===== */
  master.addLabel("s10", 200);
  revealWords("#s10 .corner-label", 200.5);
  revealWords("#s10 .h2", 201.0, 0.7, 0.028);
  master.to("#s10 .glass-pill", { opacity: 1, y: 0, duration: 0.55, stagger: 0.35, ease: "power3.out" }, 204.0);
  for (let i = 1; i <= 6; i++) {
    revealWords(`#s10 .glass-pill:nth-child(${i}) strong`, 204.0 + (i - 1) * 0.9);
  }
  fadeScene("s10", "s11", 217.2);

  /* ===== 11 Status 218–232 ===== */
  master.addLabel("s11", 218);
  revealWords("#s11 .corner-label", 218.5);
  revealWords("#s11 .h2", 219.0, 0.7, 0.03);
  revealWords("#s11 .lede", 220.5);
  master.to("#s11 .panel", { opacity: 1, x: 0, rotateY: 0, duration: 0.7, stagger: 0.45, ease: "power3.out" }, 222.5);
  revealWords("#s11 .panel:nth-child(1) h3", 222.6);
  revealWords("#s11 .panel:nth-child(1) p", 223.2);
  revealWords("#s11 .panel:nth-child(2) h3", 225.5);
  revealWords("#s11 .panel:nth-child(2) p", 226.1);
  revealWords("#s11 .panel:nth-child(3) h3", 228.0);
  revealWords("#s11 .panel:nth-child(3) p", 228.6);
  fadeScene("s11", "s12", 231.2);

  /* ===== 12 Model 232–248 ===== */
  master.addLabel("s12", 232);
  revealWords("#s12 .corner-label", 232.5);
  revealWords("#s12 .h2", 233.0, 0.7, 0.04);
  master.to("#s12 .state-card", { opacity: 1, scale: 1, duration: 0.65, stagger: 0.4, ease: "power3.out" }, 235.0);
  revealWords("#s12 .state-card:nth-child(1) strong", 235.1);
  revealWords("#s12 .state-card:nth-child(1) p", 235.8);
  revealWords("#s12 .state-card:nth-child(2) strong", 238.0);
  revealWords("#s12 .state-card:nth-child(2) p", 238.7);
  revealWords("#s12 .state-card:nth-child(3) strong", 241.0);
  revealWords("#s12 .state-card:nth-child(3) p", 241.7);
  fadeScene("s12", "s13", 247.2);

  /* ===== 13 Next 248–260 ===== */
  master.addLabel("s13", 248);
  revealWords("#s13 .corner-label", 248.5);
  master.to("#s13 .rail", { opacity: 1, x: 0, duration: 0.6, stagger: 0.7, ease: "power3.out" }, 249.5);
  master.to("#s13 .rail-path path", { strokeDashoffset: 0, duration: 0.85, stagger: 0.7, ease: "power2.out" }, 249.7);
  master.to("#s13 .rail-orb", { scale: 1, opacity: 1, duration: 0.4, stagger: 0.7, ease: "back.out(1.6)" }, 250.0);
  fadeScene("s13", "s14", 259.2);

  /* ===== 14 Close 260–270 ===== */
  master.addLabel("s14", 260);
  master
    .to("#s14 .logo-mark .lg-ring", { strokeDashoffset: 0, duration: 1.1, ease: "power2.out" }, 260.3)
    .to("#s14 .logo-mark .lg-m path", { strokeDashoffset: 0, duration: 0.95, ease: "power2.out" }, 260.6);
  revealWords("#s14 .wordmark", 261.5, 0.7, 0.05);
  revealWords("#s14 .lede:not(.detail)", 263.0, 0.6, 0.03);
  revealWords("#s14 .lede.detail", 265.5, 0.6, 0.03);
  master.to("#s14 .logo-mark", { filter: "drop-shadow(0 0 42px rgba(61,223,180,0.55))", duration: 1.2, ease: "sine.inOut" }, 266.5);
  master.to({}, { duration: 0.01 }, NS.DURATION);

  /* ---------- Transport ---------- */
  let scrubbing = false;

  function syncUI() {
    const t = master.time();
    if (!scrubbing) scrub.value = String(Math.round((t / NS.DURATION) * 1000));
    timeEl.textContent = `${NS.formatTime(t)} / ${NS.formatTime(NS.DURATION)}`;
    btnPlay.textContent = master.paused() ? "Play" : "Pause";
    const beat = NS.sceneAt(t);
    scenes.forEach((s) => s.classList.toggle("active", s.id === beat.id));
    stage.classList.toggle("text-on", NS.shouldBlur(t));
    stage.classList.toggle("bridging", NS.isBridging(t));
  }

  master.eventCallback("onUpdate", syncUI);
  master.eventCallback("onComplete", () => {
    master.pause();
    syncUI();
  });

  function play() {
    if (master.progress() >= 1) master.restart();
    else master.play();
    syncUI();
  }

  btnPlay.addEventListener("click", () => {
    if (master.paused()) play();
    else {
      master.pause();
      syncUI();
    }
  });

  btnRestart.addEventListener("click", () => {
    alwaysObj.n = 0;
    mayflyObj.n = 0;
    document.getElementById("n-always").textContent = "0";
    document.getElementById("n-mayfly").textContent = "0";
    stage.classList.remove("text-on");
    master.restart();
    syncUI();
  });

  btnFs.addEventListener("click", () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
    else document.exitFullscreen?.();
  });

  scrub.addEventListener("pointerdown", () => {
    scrubbing = true;
  });
  scrub.addEventListener("pointerup", () => {
    scrubbing = false;
  });
  scrub.addEventListener("input", () => {
    const t = (Number(scrub.value) / 1000) * NS.DURATION;
    master.pause();
    master.time(t);
    syncUI();
  });

  document.addEventListener("keydown", (e) => {
    if (e.code === "Space") {
      e.preventDefault();
      btnPlay.click();
    } else if (e.key === "r" || e.key === "R") btnRestart.click();
    else if (e.key === "f" || e.key === "F") btnFs.click();
    else if (e.key === "c" || e.key === "C") document.body.classList.toggle("capture");
  });

  if (reduce) {
    master.pause(4);
    stage.classList.add("text-on");
    gsap.set(".word", { opacity: 1, filter: "blur(0px)", y: 0 });
    gsap.set("#s1 .logo-mark .lg-ring, #s1 .logo-mark .lg-m path", { strokeDashoffset: 0 });
    syncUI();
    return;
  }

  master.play(0);
  syncUI();

  window.MayflyCine.master = master;
  window.MayflyCine.play = play;
  window.MayflyCine.pause = () => {
    master.pause();
    syncUI();
  };
})();
