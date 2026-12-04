/* Scene timing + helpers — 4.5 minute Mayfly cinematic */
window.MayflyCine = window.MayflyCine || {};

(function (NS) {
  NS.DURATION = 270; // 4:30

  NS.SCENES = [
    { id: "s1", start: 0, end: 18, label: "Title" },
    { id: "s2", start: 18, end: 42, label: "Problem" },
    { id: "s3", start: 42, end: 62, label: "Difference" },
    { id: "s4", start: 62, end: 82, label: "Idea" },
    { id: "s5", start: 82, end: 112, label: "Solution" },
    { id: "s6", start: 112, end: 132, label: "Under the hood" },
    { id: "s7", start: 132, end: 155, label: "Cheap" },
    { id: "s8", start: 155, end: 175, label: "Saving" },
    { id: "s9", start: 175, end: 200, label: "Built" },
    { id: "s10", start: 200, end: 218, label: "Safe" },
    { id: "s11", start: 218, end: 232, label: "Status" },
    { id: "s12", start: 232, end: 248, label: "Model" },
    { id: "s13", start: 248, end: 260, label: "Next" },
    { id: "s14", start: 260, end: 270, label: "Close" },
  ];

  NS.wrapWords = function wrapWords(root) {
    root.querySelectorAll("[data-stagger]").forEach((el) => {
      if (el.dataset.wrapped === "1") return;
      const text = el.textContent.trim();
      el.textContent = "";
      text.split(/(\s+)/).forEach((token) => {
        if (/^\s+$/.test(token)) {
          el.appendChild(document.createTextNode(token));
          return;
        }
        const span = document.createElement("span");
        span.className = "word";
        span.textContent = token;
        el.appendChild(span);
      });
      el.dataset.wrapped = "1";
    });
  };

  NS.placeOrbiters = function placeOrbiters(wrap) {
    if (!wrap) return;
    const orbiters = [...wrap.querySelectorAll(".orbiter")];
    const size = Math.min(wrap.clientWidth || 340, wrap.clientHeight || 340);
    const radii = [0.28, 0.39, 0.48, 0.39];
    orbiters.forEach((el, i) => {
      const angle = (i / Math.max(orbiters.length, 1)) * Math.PI * 2 - Math.PI / 2;
      const r = radii[i % radii.length];
      el.dataset.angle = String(angle);
      el.dataset.radius = String(r);
      const x = Math.cos(angle) * r * size;
      const y = Math.sin(angle) * r * size;
      el.style.left = "50%";
      el.style.top = "50%";
      el.style.transform = `translate(-50%, -50%) translate(${x}px, ${y}px)`;
    });
  };

  NS.updateOrbiters = function updateOrbiters(wrap, delta) {
    if (!wrap) return;
    const size = Math.min(wrap.clientWidth || 340, wrap.clientHeight || 340);
    wrap.querySelectorAll(".orbiter").forEach((el, i) => {
      const base = Number(el.dataset.angle || 0);
      const r = Number(el.dataset.radius || 0.4);
      const speed = 1 + i * 0.12;
      const ang = base + delta * speed;
      const x = Math.cos(ang) * r * size;
      const y = Math.sin(ang) * r * size;
      el.style.transform = `translate(-50%, -50%) translate(${x}px, ${y}px)`;
    });
  };

  NS.formatTime = function formatTime(sec) {
    const s = Math.max(0, Math.min(NS.DURATION, sec));
    const m = Math.floor(s / 60);
    const r = Math.floor(s % 60);
    return `${m}:${String(r).padStart(2, "0")}`;
  };

  NS.sceneAt = function sceneAt(t) {
    return NS.SCENES.find((s) => t >= s.start && t < s.end) || NS.SCENES[NS.SCENES.length - 1];
  };

  /* Scene-bridge windows where light trails are mid-sweep (for seek sync). */
  NS.BRIDGE_WINDOWS = [
    [17.05, 18.4],
    [41.05, 42.4],
    [61.05, 62.4],
    [81.05, 82.4],
    [111.05, 112.4],
    [131.05, 132.4],
    [154.05, 155.4],
    [174.05, 175.4],
    [199.05, 200.4],
    [217.05, 218.4],
    [231.05, 232.4],
    [247.05, 248.4],
    [259.05, 260.4],
  ];

  NS.isBridging = function isBridging(t) {
    return NS.BRIDGE_WINDOWS.some(([a, b]) => t >= a && t < b);
  };

  /* Intervals where background should blur (text on screen). Inclusive start, exclusive end. */
  NS.BLUR_WINDOWS = [
    [0.8, 16.8],
    [18.4, 40.5],
    [42.4, 60.5],
    [62.4, 80.5],
    [82.4, 110.5],
    [112.4, 130.5],
    [132.4, 153.5],
    [155.4, 173.5],
    [175.4, 198.5],
    [200.4, 216.5],
    [218.4, 230.5],
    [232.4, 246.5],
    [248.4, 258.5],
    [260.4, 269.5],
  ];

  NS.shouldBlur = function shouldBlur(t) {
    return NS.BLUR_WINDOWS.some(([a, b]) => t >= a && t < b);
  };
})(window.MayflyCine);
