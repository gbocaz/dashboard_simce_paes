(() => {
  "use strict";

  const A = globalThis.SimceAnalytics;
  if (!A) {
    console.error("No se cargó js/analytics.js");
    return;
  }

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const DEFAULT_SCHOOL = "Colegio Bicentenario Mary Ward";
  const DEFAULT_LOGO =
    "data:image/svg+xml," +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 72"><rect width="64" height="72" rx="10" fill="#14334f"/><path d="M32 12l20 9v18c0 12-9 21-20 26-11-5-20-14-20-26V21z" fill="#2f6bff"/><text x="32" y="42" text-anchor="middle" fill="#fff" font-size="13" font-family="Arial" font-weight="700">SP</text></svg>`,
    );

  let students = [];
  let skillResults = [];
  let assessment = "Todos";
  let accessRole =
    sessionStorage.getItem("simceAccessRole") ||
    (localStorage.getItem("simceAdminPinHash") ? "viewer" : "admin");
  let lastAIReport = null;
  let toastTimer = 0;
  const cache = {};

  function invalidate() {
    cache.currentKey = "";
    cache.progressKey = "";
    cache.forecastKey = "";
    cache.skillKey = "";
    cache.multiKey = "";
  }

  function toast(message) {
    const el = $("#notice");
    el.textContent = message;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 6000);
  }

  function escapeHtml(value) {
    return String(value ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  }

  function activeView() {
    return document.querySelector(".view.active")?.id || "dashboard";
  }

  function filterRows(rows, { course, subject, type, evaluation } = {}) {
    const c = course ?? $("#course")?.value ?? "Todos";
    const sub = subject ?? $("#subject")?.value ?? "Todos";
    const kind = type ?? assessment;
    const ev = evaluation ?? $("#evaluation")?.value ?? "Todos";
    return (rows || []).filter(
      (row) =>
        (c === "Todos" || c === "Sin cursos" || row.course === c) &&
        (sub === "Todos" || row.subject === sub) &&
        (kind === "Todos" || row.assessment === kind) &&
        (ev === "Todos" || A.evaluationLabel(row) === ev),
    );
  }

  function current() {
    const key = [
      students.length,
      $("#course")?.value,
      $("#subject")?.value,
      assessment,
      $("#evaluation")?.value,
    ].join("|");
    if (cache.currentKey === key) return cache.current;
    cache.currentKey = key;
    cache.current = filterRows(students);
    return cache.current;
  }

  function progressRows() {
    const key = [
      students.length,
      $("#course")?.value,
      $("#subject")?.value,
      assessment,
    ].join("|");
    if (cache.progressKey === key) return cache.progress;
    cache.progressKey = key;
    cache.progress = filterRows(students, { evaluation: "Todos" });
    return cache.progress;
  }

  function loadSaved() {
    try {
      const raw = JSON.parse(localStorage.getItem("simcePaesData") || "null");
      return Array.isArray(raw)
        ? raw.filter(A.isEligibleTrial).map((row) => ({
            ...row,
            course: A.resolveCourse(row.source, row.course),
            assessment: row.assessment || A.detectAssessment(row.source || ""),
            subject: row.subject || A.detectSubject(row.source || ""),
          }))
        : [];
    } catch {
      return [];
    }
  }

  function loadSavedSkills() {
    try {
      const rows = JSON.parse(localStorage.getItem("simcePaesSkills") || "[]");
      return Array.isArray(rows) ? rows.filter(A.isEligibleTrial) : [];
    } catch {
      return [];
    }
  }

  function updateStorage() {
    const el = $("#storageStatus");
    if (!el) return;
    const courses = new Set(
      [...students, ...skillResults].map((row) => row.course),
    );
    el.textContent = `${students.length} resultados y ${skillResults.length} indicadores de habilidades · ${courses.size} cursos`;
  }

  function saveData() {
    try {
      localStorage.setItem("simcePaesData", JSON.stringify(students));
      localStorage.setItem("simcePaesSkills", JSON.stringify(skillResults));
      localStorage.setItem(
        "simcePaesSchool",
        $("#school")?.value || DEFAULT_SCHOOL,
      );
      updateStorage();
      return true;
    } catch {
      toast(
        "El almacenamiento del navegador está lleno. Exporta un respaldo y elimina registros antiguos.",
      );
      return false;
    }
  }

  async function pinHash(pin) {
    if (window.crypto?.subtle) {
      const bytes = new TextEncoder().encode(`SIMCE-PAES:${pin}`);
      const digest = await window.crypto.subtle.digest("SHA-256", bytes);
      return [...new Uint8Array(digest)]
        .map((x) => x.toString(16).padStart(2, "0"))
        .join("");
    }
    return btoa(unescape(encodeURIComponent(`SIMCE-PAES:${pin}`)));
  }

  function applyRole() {
    const admin = accessRole === "admin";
    document.body.classList.toggle("viewerMode", !admin);
    $("#roleBadge").textContent = admin
      ? "🔐 Administrador"
      : "👁 Solo visualización";
    $("#accessButton").textContent = admin
      ? "Pasar a visualización"
      : "Ingresar como administrador";
    sessionStorage.setItem("simceAccessRole", accessRole);
    if (!admin && $("#settings").classList.contains("active"))
      setView("dashboard");
  }

  async function changeAccess() {
    if (accessRole === "admin") {
      accessRole = "viewer";
      applyRole();
      toast(
        "Modo Visualización activado. Los datos quedan protegidos contra cambios.",
      );
      return;
    }
    const saved = localStorage.getItem("simceAdminPinHash");
    if (!saved) {
      accessRole = "admin";
      applyRole();
      setView("settings");
      return toast("Cree un PIN de Administrador en Configuración.");
    }
    const pin = prompt("Ingrese el PIN de Administrador:");
    if (pin == null) return;
    if ((await pinHash(pin)) !== saved)
      return toast("PIN incorrecto. Se mantiene el modo Visualización.");
    accessRole = "admin";
    applyRole();
    toast("Acceso de Administrador habilitado.");
  }

  async function saveAdminPin() {
    const pin = $("#adminPin").value;
    const confirmPin = $("#adminPinConfirm").value;
    if (pin.length < 4)
      return toast("El PIN debe tener al menos 4 caracteres.");
    if (pin !== confirmPin) return toast("Los PIN no coinciden.");
    localStorage.setItem("simceAdminPinHash", await pinHash(pin));
    $("#adminPin").value = $("#adminPinConfirm").value = "";
    toast("PIN de Administrador guardado en este navegador.");
  }

  function setOptions(selector, values, fallback) {
    const element = $(selector);
    if (!element) return fallback;
    const old = element.value;
    const list = values.length ? values : [fallback];
    element.innerHTML = list
      .map((value) => `<option>${escapeHtml(value)}</option>`)
      .join("");
    element.value = list.includes(old) ? old : list.includes(fallback) ? fallback : list[0];
    return element.value;
  }

  function updateEvaluationOptions() {
    const el = $("#evaluation");
    if (!el) return;
    const old = el.value;
    const base = filterRows([...students, ...skillResults], {
      evaluation: "Todos",
    });
    const names = [...new Set(base.map(A.evaluationLabel))].sort((a, b) => {
      const sa = base.find((row) => A.evaluationLabel(row) === a);
      const sb = base.find((row) => A.evaluationLabel(row) === b);
      return A.compareTrials(sa, sb);
    });
    el.innerHTML = ["Todos", ...names]
      .map((x) => `<option>${escapeHtml(x)}</option>`)
      .join("");
    el.value = names.includes(old) ? old : "Todos";
  }

  function refreshSkillReportFilters() {
    const all = skillResults;
    const levels = [
      ...new Set(all.map((row) => A.courseLevelName(row.course)).filter(Boolean)),
    ].sort((a, b) => a.localeCompare(b, "es", { numeric: true }));
    const level = setOptions(
      "#skillLevel",
      levels.length ? levels : ["Sin niveles"],
      levels[0] || "Sin niveles",
    );
    const courses = [
      ...new Set(
        all
          .filter((row) => A.courseLevelName(row.course) === level)
          .map((row) => row.course)
          .filter(Boolean),
      ),
    ].sort((a, b) => a.localeCompare(b, "es", { numeric: true }));
    const course = setOptions(
      "#skillCourse",
      courses.length > 1 ? ["Todos los cursos del nivel", ...courses] : courses.length ? courses : ["Sin cursos"],
      courses.length > 1 ? "Todos los cursos del nivel" : courses[0] || "Sin cursos",
    );
    const courseRows = all.filter(
      (row) =>
        A.courseLevelName(row.course) === level &&
        (course === "Todos los cursos del nivel" || row.course === course),
    );
    const subjects = [...new Set(courseRows.map((row) => row.subject).filter(Boolean))];
    const subject = setOptions(
      "#skillSubject",
      subjects.length ? subjects : ["Todos"],
      subjects[0] || "Todos",
    );
    const subjectRows = courseRows.filter(
      (row) => subject === "Todos" || row.subject === subject,
    );
    const assessments = [
      ...new Set(subjectRows.map((row) => row.assessment).filter(Boolean)),
    ];
    setOptions(
      "#skillAssessment",
      assessments.length ? assessments : ["Todos"],
      assessments[0] || "Todos",
    );
  }

  function refreshCourses() {
    const previousCourse = $("#course").value;
    const allRows = [...students, ...skillResults];
    const courses = [...new Set(allRows.map((row) => row.course).filter(Boolean))];
    const courseOptions = courses.length ? ["Todos", ...courses] : ["Sin cursos"];
    $("#course").innerHTML = courseOptions
      .map((c) => `<option>${escapeHtml(c)}</option>`)
      .join("");
    $("#course").value = courseOptions.includes(previousCourse)
      ? previousCourse
      : courseOptions[0];
    const subjects = ["Todos", ...new Set(allRows.map((row) => row.subject).filter(Boolean))];
    $("#subject").innerHTML = subjects
      .map((x) => `<option>${escapeHtml(x)}</option>`)
      .join("");
    const assessments = [
      "Todos",
      ...new Set(allRows.map((row) => row.assessment).filter(Boolean)),
    ];
    $("#compareAssessment").innerHTML = assessments
      .map((x) => `<option>${escapeHtml(x)}</option>`)
      .join("");
    $("#compareSubject").innerHTML = subjects
      .map((x) => `<option>${escapeHtml(x)}</option>`)
      .join("");
    const available = new Set(
      allRows.map((row) => row.assessment).filter(Boolean),
    );
    $$("[data-test]").forEach((button) => {
      const disabled =
        button.dataset.test !== "Todos" && !available.has(button.dataset.test);
      button.disabled = disabled;
      button.classList.toggle("disabledTab", disabled);
    });
    if (assessment !== "Todos" && !available.has(assessment)) {
      assessment = "Todos";
      $$("[data-test]").forEach((button) =>
        button.classList.toggle("on", button.dataset.test === "Todos"),
      );
    }
    $("#valid").textContent =
      students.length || skillResults.length
        ? `✓ ${students.length} resultados · ${skillResults.length} habilidades`
        : "Sin datos cargados";
    invalidate();
    updateEvaluationOptions();
    refreshSkillReportFilters();
    updateStorage();
    render();
  }

  function setView(view) {
    if (view === "settings" && accessRole !== "admin") {
      toast("La Configuración requiere acceso de Administrador.");
      view = "dashboard";
    }
    $$(".view").forEach((el) => el.classList.toggle("active", el.id === view));
    $$(".nav button").forEach((el) =>
      el.classList.toggle("active", el.dataset.view === view),
    );
    render();
  }

  function studentTable(rows, title) {
    const forecasts = studentForecastMap(progressRows());
    return `<article class="panel tablePanel"><div class="eyebrow">DETALLE DE RESULTADOS</div><h2>${escapeHtml(title)}</h2><div class="scroll"><table><thead><tr><th>Curso</th><th>Estudiante</th><th>Área</th><th>Prueba / habilidad</th><th>Logro</th><th>Puntaje</th><th>Nota</th><th>Evolución</th><th>Pronóstico</th><th>Nivel</th><th>Prioridad</th></tr></thead><tbody>${rows
      .map((row) => {
        const delta = row.previous == null ? 0 : row.score - row.previous;
        const lvl = A.level(row.score);
        const lc = {
          Avanzado: "advanced",
          Adecuado: "adequate",
          Elemental: "elemental",
          Insuficiente: "insufficient",
        }[lvl];
        const projected = forecasts.get(A.studentKey(row))?.next;
        const priority = A.riskLabel(row.score, projected);
        const pc =
          priority === "Alta"
            ? "high"
            : priority === "Media"
              ? "medium"
              : "low";
        return `<tr><td><b>${escapeHtml(row.course)}</b></td><td><b>${escapeHtml(row.name)}</b></td><td>${escapeHtml(row.subject)}</td><td>${escapeHtml(row.evaluationName || row.assessment || "")}</td><td>${row.achievement == null ? "—" : A.nfmt(row.achievement, 1) + "%"}</td><td><b>${A.nfmt(row.score)}</b></td><td>${A.nfmt(A.grade(row.score), 1)}</td><td class="${delta > 0 ? "up" : delta < 0 ? "down" : ""}">${delta > 0 ? "+" : ""}${delta || "—"}</td><td>${Number.isFinite(projected) ? A.nfmt(projected) : "—"}</td><td><span class="pill ${lc}">${lvl}</span></td><td><span class="priority ${pc}">${priority}</span></td></tr>`;
      })
      .join("")}</tbody></table></div></article>`;
  }

  function studentForecastMap(rows) {
    const map = new Map();
    A.groupBy(rows, A.studentKey).forEach((items, key) => {
      const sorted = items.slice().sort(A.compareTrials);
      map.set(key, A.projectScore(sorted.map((row) => row.score)));
    });
    return map;
  }

  function buildForecast() {
    const rows = progressRows();
    const key = cache.progressKey + "|forecast";
    if (cache.forecastKey === key) return cache.forecast;
    const trials = A.trialAverages(rows);
    const scoreForecast = A.projectScore(trials.map((item) => item.avg));
    const passForecast = A.projectRate(trials.map((item) => item.pass));
    const forecasts = studentForecastMap(rows);
    const latestByStudent = new Map();
    rows.forEach((row) => {
      const keyName = A.studentKey(row);
      const current = latestByStudent.get(keyName);
      if (!current || A.compareTrials(row, current) > 0)
        latestByStudent.set(keyName, row);
    });
    let projectedRisk = 0;
    latestByStudent.forEach((row, keyName) => {
      const next = forecasts.get(keyName)?.next;
      if ((Number.isFinite(next) ? next : row.score) < 230) projectedRisk++;
    });
    const skillData = skillComparisonData({ report: false });
    const skillForecasts = (skillData.rows || [])
      .map((row) => {
        const series = [];
        if (Number.isFinite(row.previousValue)) series.push(row.previousValue);
        if (Number.isFinite(row.currentValue)) series.push(row.currentValue);
        return {
          skill: row.skill,
          current: row.currentValue,
          delta: row.delta,
          forecast: A.projectRate(series),
        };
      })
      .sort((a, b) => (a.forecast.next ?? 999) - (b.forecast.next ?? 999));
    cache.forecastKey = key;
    cache.forecast = {
      trials,
      scoreForecast,
      passForecast,
      projectedRisk,
      studentCount: latestByStudent.size,
      skillForecasts,
    };
    return cache.forecast;
  }

  function renderForecast() {
    const data = buildForecast();
    const { trials, scoreForecast, passForecast, projectedRisk, studentCount, skillForecasts } =
      data;
    const nextScore = scoreForecast.next;
    $("#forecastScore").textContent = Number.isFinite(nextScore)
      ? A.nfmt(nextScore)
      : "—";
    $("#forecastScoreDetail").textContent =
      scoreForecast.samples < 2
        ? "Se necesitan al menos dos ensayos"
        : `Confianza ${scoreForecast.confidence} · R² ${A.nfmt((scoreForecast.r2 || 0) * 100)}%`;
    $("#forecastSlope").textContent =
      scoreForecast.samples < 2
        ? "—"
        : A.deltaText(scoreForecast.slope, "pts");
    $("#forecastSlopeDetail").textContent =
      scoreForecast.slope > 0.5
        ? "Trayectoria de alza"
        : scoreForecast.slope < -0.5
          ? "Trayectoria de baja"
          : "Trayectoria estable";
    $("#forecastPass").textContent = Number.isFinite(passForecast.next)
      ? `${A.nfmt(passForecast.next)}%`
      : "—";
    $("#forecastPassDetail").textContent = `${projectedRisk} de ${studentCount} seguirían bajo 230`;
    $("#forecastRisk").textContent = studentCount ? String(projectedRisk) : "—";
    $("#forecastTitle").textContent = `Proyección · ${$("#course").value} · ${$("#subject").value}`;
    const max = Math.max(350, nextScore || 0, ...trials.map((item) => item.avg || 0));
    const points = trials.map((item) => ({
      label: item.name,
      date: item.date,
      avg: item.avg,
      projected: false,
    }));
    if (Number.isFinite(nextScore))
      points.push({
        label: "Próximo ensayo",
        date: "",
        avg: nextScore,
        projected: true,
      });
    $("#forecastChart").innerHTML = points.length
      ? points
          .map(
            (item) =>
              `<div class="timePoint"><b>${A.nfmt(item.avg)}</b><i style="height:${Math.max(8, (item.avg / max) * 100)}%;opacity:${item.projected ? 0.45 : 1}"></i><span>${escapeHtml(item.label)}<small>${item.projected ? "Proyección" : item.date ? A.formatDate(item.date) : ""}</small></span></div>`,
          )
          .join("")
      : '<div class="emptyState"><b>Sin historial</b>Carga dos o más ensayos para proyectar.</div>';
    const weak = skillForecasts.filter((item) => Number.isFinite(item.forecast.next)).slice(0, 5);
    $("#forecastSkills").innerHTML = weak.length
      ? `<table><thead><tr><th>Habilidad</th><th>Logro actual</th><th>Cambio</th><th>Pronóstico</th></tr></thead><tbody>${weak
          .map(
            (item) =>
              `<tr><td><b>${escapeHtml(item.skill)}</b></td><td>${Number.isFinite(item.current) ? `${A.nfmt(item.current, 1)}%` : "—"}</td><td class="${item.delta < 0 ? "down" : item.delta > 0 ? "up" : ""}">${A.deltaText(item.delta)}</td><td>${A.nfmt(item.forecast.next, 1)}%</td></tr>`,
          )
          .join("")}</tbody></table>`
      : "";
  }

  function renderDashboard() {
    const rows = current();
    renderProgress();
    renderForecast();
    if (!rows.length) {
      ["#avg", "#grade", "#pass", "#improved"].forEach(
        (sel) => ($(sel).textContent = "—"),
      );
      $("#passDetail").textContent = "Sin registros";
      $("#risk").textContent = "Sin datos para analizar";
      $("#bars").innerHTML =
        '<div class="emptyState"><b>Sin datos</b>Sube planillas o cambia los filtros.</div>';
      $("#warning").textContent = "";
      $("#attention").innerHTML =
        '<div class="emptyState"><b>No hay resultados cargados</b>Los análisis aparecerán después de importar archivos.</div>';
      return;
    }
    const avg = A.average(rows.map((row) => row.score));
    const pass = rows.filter((row) => row.score >= 230).length;
    const improved = rows.filter(
      (row) => row.previous != null && row.score > row.previous,
    ).length;
    $("#avg").textContent = A.nfmt(avg);
    $("#grade").textContent = A.nfmt(A.grade(avg), 1);
    $("#pass").textContent = A.nfmt((pass / rows.length) * 100) + "%";
    $("#passDetail").textContent = `${pass} de ${rows.length}`;
    $("#improved").textContent = improved;
    $("#risk").textContent = `${rows.length - pass} estudiantes bajo la meta`;
    const bands = [
      ["150–199", 150, 199, "#ef6b55"],
      ["200–229", 200, 229, "#f59e42"],
      ["230–279", 230, 279, "#2f6bff"],
      ["280–350", 280, 350, "#9edb4d"],
    ].map((band) => ({
      label: band[0],
      color: band[3],
      n: rows.filter((row) => row.score >= band[1] && row.score <= band[2]).length,
    }));
    const max = Math.max(1, ...bands.map((band) => band.n));
    $("#bars").innerHTML = bands
      .map(
        (band) =>
          `<div class="bar"><b>${band.n}</b><i style="height:${Math.max(7, (band.n / max) * 100)}%;background:${band.color}"></i><span>${band.label}</span></div>`,
      )
      .join("");
    $("#warning").innerHTML = `⚠️ <b>${bands[0].n} estudiantes</b> bajo 200 puntos requieren prioridad.`;
    const sorted = [...rows].sort((a, b) => a.score - b.score);
    $("#attention").innerHTML = studentTable(
      sorted.slice(0, 8),
      "Estudiantes que requieren atención",
    );
  }

  function renderProgress() {
    const rows = progressRows();
    const groups = A.trialAverages(rows);
    const max = Math.max(350, ...groups.map((item) => item.avg || 0));
    $("#progressTitle").textContent = `${assessment === "Todos" ? "SIMCE y PAES" : assessment} · ${$("#course").value} · ${$("#subject").value}`;
    $("#timeline").innerHTML = groups.length
      ? groups
          .map((item, index) => {
            const delta = index ? item.avg - groups[index - 1].avg : null;
            return `<div class="timePoint"><b>${A.nfmt(item.avg)}</b>${delta == null ? "" : `<em class="delta ${delta >= 0 ? "up" : "down"}">${delta >= 0 ? "+" : ""}${A.nfmt(delta)}</em>`}<i style="height:${Math.max(8, (item.avg / max) * 100)}%"></i><span>${escapeHtml(item.name)}<small>${item.date ? A.formatDate(item.date) : "Secuencia del archivo"} · ${item.n} resultados</small></span></div>`;
          })
          .join("")
      : '<div class="emptyState"><b>Sin ensayos comparables</b>Carga dos o más ensayos del mismo curso para ver el avance.</div>';
  }

  function renderStudents() {
    const rows = [...current()].sort((a, b) => a.score - b.score);
    $("#allStudents").innerHTML = rows.length
      ? studentTable(rows, `${rows.length} estudiantes`)
      : '<div class="emptyState"><b>No hay resultados cargados</b>Los análisis aparecerán después de importar archivos.</div>';
  }

  function skillComparisonData(options = {}) {
    const reportMode = options.report === true;
    const course =
      options.course ??
      (reportMode ? $("#skillCourse")?.value : $("#course").value);
    const subject =
      options.subject ??
      (reportMode ? $("#skillSubject")?.value : $("#subject").value);
    const selectedAssessment =
      options.assessment ??
      (reportMode ? $("#skillAssessment")?.value || "Todos" : assessment);
    const selectedEvaluation =
      options.current ??
      (reportMode ? "Último ensayo" : $("#evaluation")?.value || "Todos");
    const derived = students
      .filter((row) => row.skill && Number.isFinite(Number(row.achievement)))
      .map((row) => ({ ...row, skill: A.canonicalSkill(row.skill) }));
    const base = [...skillResults, ...derived].filter(
      (row) =>
        row.skill &&
        (course === "Todos" ||
          course === "Sin cursos" ||
          row.course === course) &&
        (subject === "Todos" || row.subject === subject) &&
        (selectedAssessment === "Todos" || row.assessment === selectedAssessment),
    );
    const evaluations = [
      ...A.groupBy(
        base,
        (row) => `${row.assessment}|||${A.evaluationLabel(row)}`,
      ).entries(),
    ]
      .map(([key, rows]) => {
        const [type, label] = key.split("|||");
        return {
          type,
          label,
          rows,
          date: rows[0]?.evaluationDate || "",
          order: A.evaluationOrder(rows[0]),
        };
      })
      .sort(A.compareTrials);
    let currentEvaluation =
      selectedEvaluation === "Todos" || selectedEvaluation === "Último ensayo"
        ? evaluations.at(-1)
        : [...evaluations]
            .reverse()
            .find((item) => item.label === selectedEvaluation);
    if (!currentEvaluation)
      return { rows: [], previous: null, current: null, evaluations: [] };
    const currentIndex = evaluations.indexOf(currentEvaluation);
    const previousEvaluation = evaluations
      .slice(0, currentIndex)
      .reverse()
      .find((item) => item.type === currentEvaluation.type);
    const summarize = (evaluation) => {
      const map = new Map();
      (evaluation?.rows || []).forEach((row) => {
        const values = map.get(row.skill) || [];
        values.push({
          value: Number(row.achievement),
          weight: Math.max(1, Number(row.itemCount) || 1),
        });
        map.set(row.skill, values);
      });
      return new Map(
        [...map].map(([skill, values]) => [
          skill,
          {
            value: A.weightedMean(values),
            count: values.reduce((sum, item) => sum + item.weight, 0),
          },
        ]),
      );
    };
    const currentMap = summarize(currentEvaluation);
    const previousMap = summarize(previousEvaluation);
    const rows = [...new Set([...currentMap.keys(), ...previousMap.keys()])].map(
      (skill) => {
        const currentItem = currentMap.get(skill);
        const previousItem = previousMap.get(skill);
        const currentValue = currentItem?.value;
        const previousValue = previousItem?.value;
        const delta =
          Number.isFinite(currentValue) && Number.isFinite(previousValue)
            ? currentValue - previousValue
            : null;
        return {
          skill,
          currentValue,
          previousValue,
          delta,
          relativeChange:
            Number.isFinite(delta) && previousValue > 0
              ? (delta / previousValue) * 100
              : null,
          currentCount: currentItem?.count || 0,
          previousCount: previousItem?.count || 0,
        };
      },
    );
    const sort = options.sort || (reportMode ? $("#skillSort")?.value : "decline");
    const sorters = {
      decline: (a, b) => (a.delta ?? 999) - (b.delta ?? 999),
      increase: (a, b) => (b.delta ?? -999) - (a.delta ?? -999),
      current: (a, b) => (b.currentValue ?? -1) - (a.currentValue ?? -1),
      name: (a, b) => a.skill.localeCompare(b.skill, "es"),
    };
    rows.sort(sorters[sort] || sorters.decline);
    return {
      rows,
      previous: previousEvaluation,
      current: currentEvaluation,
      evaluations,
    };
  }

  function skillLongitudinalData(options = {}) {
    const course = options.course || $("#skillCourse")?.value || "Sin cursos";
    const subject = $("#skillSubject")?.value || "Todos";
    const selectedAssessment = $("#skillAssessment")?.value || "Todos";
    const cacheKey = [skillResults.length, course, subject, selectedAssessment, $("#skillSort")?.value].join("|");
    if (!options.course && cache.skillKey === cacheKey) return cache.skill;
    const base = skillResults.filter(
      (row) =>
        row.skill &&
        Number.isFinite(Number(row.achievement)) &&
        row.course === course &&
        (subject === "Todos" || row.subject === subject) &&
        (selectedAssessment === "Todos" || row.assessment === selectedAssessment),
    );
    const summarizeSkills = (rows) => {
      const grouped = new Map();
      rows.forEach((row) => {
        const skill = A.canonicalSkill(row.skill) || row.skill;
        const weight = Math.max(1, Number(row.itemCount) || 1);
        const current = grouped.get(skill) || { sum: 0, count: 0 };
        current.sum += Number(row.achievement) * weight;
        current.count += weight;
        grouped.set(skill, current);
      });
      return new Map(
        [...grouped].map(([skill, item]) => [
          skill,
          { value: item.sum / item.count, count: item.count },
        ]),
      );
    };
    const evaluations = [
      ...A.groupBy(
        base,
        (row) =>
          `${row.assessment}|||${A.evaluationLabel(row)}|||${row.evaluationDate || ""}`,
      ).entries(),
    ]
      .map(([key, rows]) => {
        const [type, rawLabel, date] = key.split("|||");
        const first = rows[0];
        const map = summarizeSkills(rows);
        const total = [...map.values()].reduce((sum, item) => sum + item.count, 0);
        const calculated = total
          ? [...map.values()].reduce(
              (sum, item) => sum + item.value * item.count,
              0,
            ) / total
          : null;
        const suppliedAchievement = rows.find((row) =>
          Number.isFinite(Number(row.groupAchievement)),
        )?.groupAchievement;
        const suppliedScore = rows.find((row) =>
          Number.isFinite(Number(row.groupScore)),
        )?.groupScore;
        return {
          type,
          course,
          rawLabel,
          label: A.cleanTrialName(first?.evaluationName || rawLabel, type),
          date,
          evaluationDate: date,
          evaluationName: first?.evaluationName,
          order: A.evaluationOrder(first || {}),
          map,
          score: Number.isFinite(Number(suppliedScore))
            ? Number(suppliedScore)
            : null,
          achievement: Number.isFinite(Number(suppliedAchievement))
            ? Number(suppliedAchievement)
            : calculated,
          skillCount: map.size,
          itemCount: total,
          source: first?.source || "",
        };
      })
      .sort(A.compareTrials);
    evaluations.forEach((item, index) => {
      const prior = evaluations[index - 1];
      item.scoreDelta =
        prior && Number.isFinite(item.score) && Number.isFinite(prior.score)
          ? item.score - prior.score
          : null;
      item.achievementDelta =
        prior &&
        Number.isFinite(item.achievement) &&
        Number.isFinite(prior.achievement)
          ? item.achievement - prior.achievement
          : null;
    });
    const sort = $("#skillSort")?.value || "decline";
    const rows = [...new Set(evaluations.flatMap((item) => [...item.map.keys()]))]
      .map((skill) => {
        const values = evaluations.map((evaluation, index) => {
          const item = evaluation.map.get(skill);
          const prior = index ? evaluations[index - 1].map.get(skill) : null;
          const delta = item && prior ? item.value - prior.value : null;
          return {
            value: item?.value ?? null,
            count: item?.count || 0,
            delta,
            relativeChange:
              delta != null && prior?.value > 0 ? (delta / prior.value) * 100 : null,
          };
        });
        const series = values.map((item) => item.value).filter(Number.isFinite);
        return {
          skill,
          values,
          latestValue: values.at(-1)?.value ?? null,
          latestDelta: values.at(-1)?.delta ?? null,
          totalDelta:
            Number.isFinite(values[0]?.value) &&
            Number.isFinite(values.at(-1)?.value)
              ? values.at(-1).value - values[0].value
              : null,
          forecast: A.projectRate(series),
        };
      });
    const sorters = {
      decline: (a, b) => (a.latestDelta ?? 999) - (b.latestDelta ?? 999),
      increase: (a, b) => (b.latestDelta ?? -999) - (a.latestDelta ?? -999),
      current: (a, b) => (b.latestValue ?? -1) - (a.latestValue ?? -1),
      name: (a, b) => a.skill.localeCompare(b.skill, "es"),
    };
    rows.sort(sorters[sort] || sorters.decline);
    const result = {
      course,
      evaluations,
      rows,
      first: evaluations[0],
      latest: evaluations.at(-1),
      scoreForecast: A.projectScore(evaluations.map((item) => item.score)),
      achievementForecast: A.projectRate(
        evaluations.map((item) => item.achievement),
      ),
    };
    if (!options.course) {
      cache.skillKey = cacheKey;
      cache.skill = result;
    }
    return result;
  }

  function skillMultiCourseData() {
    const level = $("#skillLevel")?.value;
    const selected = $("#skillCourse")?.value;
    const cacheKey = [skillResults.length, level, selected, $("#skillSubject")?.value, $("#skillAssessment")?.value, $("#skillSort")?.value].join("|");
    if (cache.multiKey === cacheKey) return cache.multi;
    const candidates = [
      ...new Set(
        skillResults
          .filter((row) => A.courseLevelName(row.course) === level)
          .map((row) => row.course),
      ),
    ].sort((a, b) => a.localeCompare(b, "es", { numeric: true }));
    const courses =
      selected === "Todos los cursos del nivel"
        ? candidates
        : candidates.filter((course) => course === selected);
    const series = courses
      .map((course) => skillLongitudinalData({ course }))
      .filter((item) => item.rows.length);
    const trials = [
      ...new Set(
        series.flatMap((item) => item.evaluations.map((evaluation) => evaluation.label)),
      ),
    ].sort((a, b) => {
      const na = Number((a.match(/\d+/) || [999])[0]);
      const nb = Number((b.match(/\d+/) || [999])[0]);
      return na - nb || a.localeCompare(b, "es");
    });
    const skills = [
      ...new Set(series.flatMap((item) => item.rows.map((row) => row.skill))),
    ].sort((a, b) => a.localeCompare(b, "es"));
    const result = {
      level,
      courses: series.map((item) => item.course),
      series,
      trials,
      skills,
    };
    cache.multiKey = cacheKey;
    cache.multi = result;
    return result;
  }

  function renderSkillsMulti(multi) {
    const { level, courses, series, trials, skills } = multi;
    const colorOf = (course) =>
      A.COURSE_COLORS[Math.max(0, courses.indexOf(course)) % A.COURSE_COLORS.length];
    const evaluationFor = (dataset, trial) =>
      dataset.evaluations.find((item) => item.label === trial);
    const skillValue = (dataset, skill, trial) =>
      evaluationFor(dataset, trial)?.map.get(skill)?.value ?? null;
    const latestItems = series.map((item) => item.latest).filter(Boolean);
    const avgScore = A.average(latestItems.map((item) => item.score));
    const avgScoreDelta = A.average(latestItems.map((item) => item.scoreDelta));
    const avgAchievement = A.average(latestItems.map((item) => item.achievement));
    const firstAchievement = A.average(series.map((item) => item.first?.achievement));
    const achievementForecast = A.projectRate(
      series.flatMap((item) => item.evaluations.map((row) => row.achievement)),
    );
    const allRows = series.flatMap((dataset) =>
      dataset.rows.map((row) => ({ ...row, course: dataset.course })),
    );
    const largestDrop = allRows
      .filter((row) => row.latestDelta < -0.49)
      .sort((a, b) => a.latestDelta - b.latestDelta)[0];
    $("#skillTitle").textContent = `${level} · ${courses.length} cursos · ${trials.length} pruebas diferentes`;
    $("#skillCourseLegend").innerHTML = courses
      .map(
        (course) =>
          `<span><i style="background:${colorOf(course)}"></i>${escapeHtml(course)}</span>`,
      )
      .join("");
    $("#skillTrialSequence").innerHTML = trials
      .map((trial, index) => {
        const covered = courses.filter((course) =>
          evaluationFor(
            series.find((item) => item.course === course),
            trial,
          ),
        ).length;
        return `<span class="trialChip">${index + 1}. ${escapeHtml(trial)}<small>${covered}/${courses.length} cursos</small></span>`;
      })
      .join("");
    $("#skillKpiScore").textContent = Number.isFinite(avgScore) ? A.nfmt(avgScore, 1) : "—";
    $("#skillKpiScoreDelta").textContent = A.deltaText(avgScoreDelta, "pts");
    $("#skillKpiCurrent").textContent = Number.isFinite(avgAchievement)
      ? `${A.nfmt(avgAchievement, 1)}%`
      : "—";
    $("#skillKpiDelta").textContent =
      Number.isFinite(avgAchievement) && Number.isFinite(firstAchievement)
        ? A.deltaText(avgAchievement - firstAchievement)
        : "—";
    $("#skillKpiDrop").textContent = largestDrop
      ? A.deltaText(largestDrop.latestDelta)
      : "—";
    $("#skillKpiDropDetail").textContent = largestDrop
      ? `${largestDrop.course} · ${largestDrop.skill}`
      : "Sin descensos recientes";
    $("#skillKpiForecast").textContent = Number.isFinite(achievementForecast.next)
      ? `${A.nfmt(achievementForecast.next, 1)}%`
      : "—";
    $("#skillKpiForecastDetail").textContent = `Confianza ${achievementForecast.confidence}`;
    const metricChart = (selector, field, suffix, min, max) => {
      const marks = series.flatMap((dataset) =>
        dataset.evaluations
          .filter((item) => Number.isFinite(item[field]))
          .map((item) => ({ ...item, course: dataset.course })),
      );
      $(selector).innerHTML = marks.length
        ? marks
            .map((item) => {
              const height = Math.max(
                3,
                Math.min(150, ((item[field] - min) / (max - min)) * 150),
              );
              const delta = item[`${field}Delta`];
              return `<div class="metricBar"><b>${A.nfmt(item[field], 1)}${suffix}</b><em>${delta == null ? "Base" : A.deltaText(delta, suffix === "%" ? "pp" : "pts")}</em><i style="height:${height}px;background:${colorOf(item.course)};border-color:${colorOf(item.course)}"></i><span><b>${escapeHtml(item.course)}</b><br>${escapeHtml(item.label)}</span></div>`;
            })
            .join("")
        : '<div class="emptyState">Sin información grupal disponible</div>';
    };
    metricChart("#skillScoreChart", "score", "", 150, 350);
    metricChart("#skillOverallChart", "achievement", "%", 0, 100);
    $("#skillBars").className = "skillTrendGrid";
    $("#skillBars").innerHTML = skills
      .map((skill) => {
        return `<article class="skillTrendCard"><header><b>${escapeHtml(skill)}</b><small>${trials.length} pruebas</small></header>${series
          .map((dataset) => {
            const values = trials.map((trial) => skillValue(dataset, skill, trial));
            return `<div class="courseSkillRow"><b style="color:${colorOf(dataset.course)}">${escapeHtml(dataset.course)}</b><div class="courseValues">${values
              .map((value, index) => {
                const previous = index ? values[index - 1] : null;
                const delta =
                  Number.isFinite(value) && Number.isFinite(previous)
                    ? value - previous
                    : null;
                return `<div class="courseValue" style="--course-color:${colorOf(dataset.course)}"><b>${Number.isFinite(value) ? `${A.nfmt(value, 1)}%` : "—"}</b><small>${escapeHtml(trials[index])}</small><small>${index ? A.deltaText(delta) : "Línea base"}</small></div>`;
              })
              .join("")}</div></div>`;
          })
          .join("")}</article>`;
      })
      .join("");
    $("#skillAlert").innerHTML = largestDrop
      ? `<small>MAYOR DESCENSO RECIENTE</small><strong>${escapeHtml(largestDrop.skill)}</strong><p>${escapeHtml(largestDrop.course)} bajó ${A.nfmt(Math.abs(largestDrop.latestDelta), 1)} pp respecto de su prueba anterior.</p>`
      : '<small>LECTURA DEL NIVEL</small><strong>Sin descensos recientes</strong><p>No se detectaron bajas superiores a 0,5 pp en la última comparación disponible de cada curso.</p>';
    const evolutionHead = trials
      .map(
        (trial, index) =>
          `<th>${escapeHtml(trial)}</th>${index ? `<th>Δ ${index}→${index + 1}</th>` : ""}`,
      )
      .join("");
    $("#skillTable").innerHTML = `<table><thead><tr><th>Curso</th><th>Habilidad</th>${evolutionHead}<th>Cambio total</th><th>Pronóstico</th></tr></thead><tbody>${series
      .flatMap((dataset) =>
        skills.map((skill) => {
          const values = trials.map((trial) => skillValue(dataset, skill, trial));
          const forecast = A.projectRate(values);
          return `<tr><td><b style="color:${colorOf(dataset.course)}">${escapeHtml(dataset.course)}</b></td><td>${escapeHtml(skill)}</td>${values
            .map((value, index) => {
              const previous = index ? values[index - 1] : null;
              const delta =
                Number.isFinite(value) && Number.isFinite(previous)
                  ? value - previous
                  : null;
              return `<td>${Number.isFinite(value) ? `${A.nfmt(value, 1)}%` : "—"}</td>${index ? `<td class="${delta < 0 ? "down" : delta > 0 ? "up" : ""}">${A.deltaText(delta)}</td>` : ""}`;
            })
            .join("")}<td>${Number.isFinite(values[0]) && Number.isFinite(values.at(-1)) ? A.deltaText(values.at(-1) - values[0]) : "—"}</td><td>${Number.isFinite(forecast.next) ? `${A.nfmt(forecast.next, 1)}%` : "—"}</td></tr>`;
        }),
      )
      .join("")}</tbody></table>`;
    const summaries = series.flatMap((dataset) =>
      dataset.evaluations.map((item) => ({ ...item, course: dataset.course })),
    );
    $("#skillTrialTable").innerHTML = `<table><thead><tr><th>Curso</th><th>Prueba</th><th>Fecha</th><th>Puntaje</th><th>Δ puntaje</th><th>Logro</th><th>Δ logro</th></tr></thead><tbody>${summaries
      .map(
        (item) =>
          `<tr><td><b style="color:${colorOf(item.course)}">${escapeHtml(item.course)}</b></td><td>${escapeHtml(item.label)}</td><td>${item.date ? A.formatDate(item.date) : "—"}</td><td>${Number.isFinite(item.score) ? A.nfmt(item.score, 0) : "—"}</td><td>${A.deltaText(item.scoreDelta, "pts")}</td><td>${Number.isFinite(item.achievement) ? `${A.nfmt(item.achievement, 1)}%` : "—"}</td><td>${A.deltaText(item.achievementDelta)}</td></tr>`,
      )
      .join("")}</tbody></table>`;
    const gapRows = skills.flatMap((skill) =>
      trials.map((trial) => {
        const values = series.map((dataset) => ({
          course: dataset.course,
          value: skillValue(dataset, skill, trial),
        }));
        const valid = values
          .filter((item) => Number.isFinite(item.value))
          .sort((a, b) => b.value - a.value);
        const gap = valid.length > 1 ? valid[0].value - valid.at(-1).value : null;
        return `<tr><td>${escapeHtml(skill)}</td><td>${escapeHtml(trial)}</td>${values
          .map(
            (item) =>
              `<td>${Number.isFinite(item.value) ? `${A.nfmt(item.value, 1)}%` : "—"}</td>`,
          )
          .join("")}<td>${gap == null ? "—" : `${A.nfmt(gap, 1)} pp`}</td><td>${valid[0] ? escapeHtml(valid[0].course) : "—"}</td></tr>`;
      }),
    );
    $("#skillGapTable").innerHTML = `<table><thead><tr><th>Habilidad</th><th>Prueba</th>${courses
      .map((course) => `<th>${escapeHtml(course)}</th>`)
      .join("")}<th>Brecha mayor-menor</th><th>Mayor logro</th></tr></thead><tbody>${gapRows.join("")}</tbody></table>`;
  }

  function renderSkills() {
    const multi = skillMultiCourseData();
    if (
      $("#skillCourse")?.value === "Todos los cursos del nivel" &&
      multi.series.length > 1
    ) {
      renderSkillsMulti(multi);
      return;
    }
    const data =
      $("#skillCourse")?.value === "Todos los cursos del nivel" &&
      multi.series.length === 1
        ? multi.series[0]
        : skillLongitudinalData();
    const { rows, evaluations, first, latest } = data;
    $("#skillTitle").textContent = latest
      ? `${latest.type} · ${$("#skillCourse").value} · ${$("#skillSubject").value} · ${evaluations.length} ensayo${evaluations.length === 1 ? "" : "s"}`
      : "Evolución de habilidades en todos los ensayos";
    $("#skillCourseLegend").innerHTML = latest
      ? `<span><i style="background:${A.COURSE_COLORS[0]}"></i>${escapeHtml(data.course)}</span>`
      : "";
    if (!rows.length) {
      $("#skillBars").innerHTML =
        '<div class="emptyState"><b>Sin datos de habilidades</b>Carga informes grupales de ensayos SIMCE o PAES que incluyan habilidad y porcentaje de logro.</div>';
      $("#skillTable").innerHTML = "";
      $("#skillAlert").innerHTML =
        "<small>MAYOR DESCENSO</small><strong>Sin comparación</strong><p>Se requieren indicadores de habilidades del curso.</p>";
      [
        "#skillKpiScore",
        "#skillKpiScoreDelta",
        "#skillKpiCurrent",
        "#skillKpiDelta",
        "#skillKpiDrop",
        "#skillKpiForecast",
      ].forEach((selector) => ($(selector).textContent = "—"));
      $("#skillTrialSequence").innerHTML = "";
      $("#skillScoreChart").innerHTML =
        '<div class="emptyState">Sin puntajes grupales</div>';
      $("#skillOverallChart").innerHTML =
        '<div class="emptyState">Sin porcentajes grupales</div>';
      $("#skillTrialTable").innerHTML = "";
      $("#skillGapTable").innerHTML = "";
      $("#skillKpiDropDetail").textContent = "Sin comparación";
      $("#skillKpiForecastDetail").textContent = "Sin comparación";
      return;
    }
    $("#skillTrialSequence").innerHTML = evaluations
      .map(
        (item, index) =>
          `<span class="trialChip">${index + 1}. ${escapeHtml(item.label)}<small>${item.date ? A.formatDate(item.date) : "sin fecha"}</small></span>`,
      )
      .join("");
    const renderMetric = (selector, field, suffix, min, max) => {
      const available = evaluations.filter((item) => Number.isFinite(item[field]));
      $(selector).innerHTML = available.length
        ? available
            .map((item) => {
              const value = item[field];
              const delta = item[`${field}Delta`];
              const height = Math.max(
                3,
                Math.min(150, ((value - min) / (max - min)) * 150),
              );
              return `<div class="metricBar"><b>${A.nfmt(value, 1)}${suffix}</b><em>${delta == null ? "Línea base" : A.deltaText(delta, suffix === "%" ? "pp" : "pts")}</em><i style="height:${height}px"></i><span>${escapeHtml(item.label)}<br>${item.date ? A.formatDate(item.date) : ""}</span></div>`;
            })
            .join("")
        : '<div class="emptyState"><b>Sin dato grupal</b>Vuelve a subir el informe grupal para incorporar esta métrica.</div>';
    };
    renderMetric("#skillScoreChart", "score", "", 150, 350);
    renderMetric("#skillOverallChart", "achievement", "%", 0, 100);
    $("#skillBars").className = "skillTrendGrid";
    $("#skillBars").innerHTML = rows
      .map(
        (row) =>
          `<article class="skillTrendCard"><header><b>${escapeHtml(row.skill)}</b><span class="skillDelta ${row.latestDelta < -0.49 ? "down" : row.latestDelta > 0.49 ? "up" : "flat"}">${A.deltaText(row.latestDelta)}</span></header><div class="trialBars">${row.values
            .map(
              (item, index) =>
                `<div class="trialBar"><b>${Number.isFinite(item.value) ? `${A.nfmt(item.value, 1)}%` : "—"}</b><em>${index ? A.deltaText(item.delta) : "Base"}</em><i style="height:${Number.isFinite(item.value) ? Math.max(2, item.value) : 0}%"></i><span>${escapeHtml(evaluations[index].label)}</span></div>`,
            )
            .join("")}</div></article>`,
      )
      .join("");
    const drops = rows.filter((row) => row.latestDelta < -0.49);
    const largestDrop = [...drops].sort((a, b) => a.latestDelta - b.latestDelta)[0];
    const prior = evaluations.at(-2);
    $("#skillKpiScore").textContent = Number.isFinite(latest.score)
      ? A.nfmt(latest.score, 0)
      : "—";
    $("#skillKpiScoreDelta").textContent = A.deltaText(latest.scoreDelta, "pts");
    $("#skillKpiCurrent").textContent = Number.isFinite(latest.achievement)
      ? `${A.nfmt(latest.achievement, 1)}%`
      : "—";
    $("#skillKpiDelta").textContent =
      first !== latest &&
      Number.isFinite(first?.achievement) &&
      Number.isFinite(latest.achievement)
        ? A.deltaText(latest.achievement - first.achievement)
        : "—";
    $("#skillKpiDrop").textContent = largestDrop
      ? `${A.nfmt(largestDrop.latestDelta, 1)} pp`
      : "—";
    $("#skillKpiDropDetail").textContent = largestDrop
      ? largestDrop.skill
      : prior
        ? "No hubo descensos"
        : "Sin comparación";
    $("#skillKpiForecast").textContent = Number.isFinite(data.achievementForecast.next)
      ? `${A.nfmt(data.achievementForecast.next, 1)}%`
      : "—";
    $("#skillKpiForecastDetail").textContent = `Confianza ${data.achievementForecast.confidence}`;
    $("#skillAlert").innerHTML = largestDrop
      ? `<small>MAYOR DESCENSO RECIENTE</small><strong>${escapeHtml(largestDrop.skill)}</strong><p>Entre ${escapeHtml(prior.label)} y ${escapeHtml(latest.label)} bajó ${A.nfmt(Math.abs(largestDrop.latestDelta), 1)} puntos porcentuales. Pronóstico: ${Number.isFinite(largestDrop.forecast.next) ? `${A.nfmt(largestDrop.forecast.next, 1)}%` : "sin serie"}.</p>`
      : `<small>LECTURA DEL CAMBIO</small><strong>${prior ? "Sin descensos recientes" : "Primer ensayo"}</strong><p>${prior ? "Ninguna habilidad bajó más de 0,5 puntos porcentuales frente al ensayo anterior." : "Este ensayo queda como línea base para las próximas comparaciones."}</p>`;
    const head = evaluations
      .map(
        (item, index) =>
          `<th>${escapeHtml(item.label)}<br><small>${item.date ? A.formatDate(item.date) : ""}</small></th>${index ? `<th>Δ ${index}→${index + 1}</th>` : ""}`,
      )
      .join("");
    $("#skillTable").innerHTML = `<table><thead><tr><th>Habilidad</th>${head}<th>Cambio total</th><th>Pronóstico</th></tr></thead><tbody>${rows
      .map(
        (row) =>
          `<tr><td><b>${escapeHtml(row.skill)}</b></td>${row.values
            .map(
              (item, index) =>
                `<td>${Number.isFinite(item.value) ? `${A.nfmt(item.value, 1)}%` : "—"}</td>${index ? `<td class="${item.delta < 0 ? "down" : item.delta > 0 ? "up" : ""}">${A.deltaText(item.delta)}</td>` : ""}`,
            )
            .join("")}<td class="${row.totalDelta < 0 ? "down" : row.totalDelta > 0 ? "up" : ""}">${A.deltaText(row.totalDelta)}</td><td>${Number.isFinite(row.forecast.next) ? `${A.nfmt(row.forecast.next, 1)}%` : "—"}</td></tr>`,
      )
      .join("")}</tbody></table>`;
    $("#skillTrialTable").innerHTML = `<table><thead><tr><th>Prueba</th><th>Fecha</th><th>Puntaje</th><th>Δ puntaje</th><th>Logro</th><th>Δ logro</th><th>Habilidades</th><th>Fuente</th></tr></thead><tbody>${evaluations
      .map(
        (item) =>
          `<tr><td><b>${escapeHtml(item.label)}</b></td><td>${item.date ? A.formatDate(item.date) : "—"}</td><td>${Number.isFinite(item.score) ? A.nfmt(item.score, 0) : "—"}</td><td>${A.deltaText(item.scoreDelta, "pts")}</td><td>${Number.isFinite(item.achievement) ? `${A.nfmt(item.achievement, 1)}%` : "—"}</td><td>${A.deltaText(item.achievementDelta)}</td><td>${item.skillCount}</td><td>${escapeHtml(item.source)}</td></tr>`,
      )
      .join("")}</tbody></table>`;
    $("#skillGapTable").innerHTML =
      '<div class="emptyState"><b>Comparación de un solo curso</b>Selecciona “Todos los cursos del nivel” para ver las brechas entre secciones.</div>';
  }

  function renderCompare() {
    const type = $("#compareAssessment")?.value || "Todos";
    const subject = $("#compareSubject")?.value || "Todos";
    const preBase = students.filter(
      (row) =>
        (type === "Todos" || row.assessment === type) &&
        (subject === "Todos" || row.subject === subject),
    );
    const oldEv = $("#compareEvaluation")?.value || "Todos";
    const evaluations = ["Todos", ...new Set(preBase.map(A.evaluationLabel))];
    $("#compareEvaluation").innerHTML = evaluations
      .map((x) => `<option>${escapeHtml(x)}</option>`)
      .join("");
    if (evaluations.includes(oldEv)) $("#compareEvaluation").value = oldEv;
    const ev = $("#compareEvaluation").value;
    const base = preBase.filter(
      (row) => ev === "Todos" || A.evaluationLabel(row) === ev,
    );
    const groups = A.courseSummaries(base);
    const max = Math.max(350, ...groups.map((item) => item.avg || 0));
    $("#compareCount").textContent = `${groups.length} cursos · ${base.length} registros`;
    $("#compareTitle").textContent = `${type} · ${subject} · ${ev}`;
    $("#compareChart").innerHTML = groups.length
      ? groups
          .map(
            (item) =>
              `<div class="compareBar"><b>${A.nfmt(item.avg)}</b><i style="height:${Math.max(8, ((item.avg || 0) / max) * 100)}%;background:${A.colorOf(item.course)}"></i><span><i class="courseDot" style="background:${A.colorOf(item.course)}"></i>${escapeHtml(item.course)}</span></div>`,
          )
          .join("")
      : "<p>No hay datos para esta selección.</p>";
    $("#compareCards").innerHTML = groups
      .map((item) => {
        const next = item.forecast.next;
        return `<article class="courseCard" style="border-top:4px solid ${A.colorOf(item.course)}"><h3><i class="courseDot" style="background:${A.colorOf(item.course)}"></i>${escapeHtml(item.course)}</h3><strong>${A.nfmt(item.avg)}</strong><small>Promedio · Nota ${A.nfmt(A.grade(item.avg), 1)}</small><div class="miniTrack"><i style="width:${item.pass || 0}%;background:${A.colorOf(item.course)}"></i></div><small>${A.nfmt(item.pass)}% sobre 230 · ${item.n} registros</small><small>Pronóstico: ${Number.isFinite(next) ? A.nfmt(next) : "—"} · ${A.deltaText(item.forecast.slope, "pts")}/ensayo</small><button class="deleteCourse" data-admin-only data-delete-course="${escapeHtml(item.course)}">Eliminar este curso</button></article>`;
      })
      .join("");
    $$("[data-delete-course]").forEach(
      (button) => (button.onclick = () => deleteCourse(button.dataset.deleteCourse)),
    );
  }

  function deleteCourse(course) {
    if (accessRole !== "admin")
      return toast("Esta acción requiere acceso de Administrador.");
    if (!confirm(`¿Eliminar todos los datos de ${course}?`)) return;
    students = students.filter((row) => row.course !== course);
    skillResults = skillResults.filter((row) => row.course !== course);
    saveData();
    refreshCourses();
    toast(`${course} fue eliminado del historial.`);
  }

  function render() {
    const view = activeView();
    if (view === "dashboard") renderDashboard();
    else if (view === "students") renderStudents();
    else if (view === "compare") renderCompare();
    else if (view === "skills") renderSkills();
  }

  function parseSheetV2(buf, name, lastModified) {
    const wb = XLSX.read(buf, { type: "array" });
    const out = [];
    const course = A.normalizeCourse(name);
    const baseSubject = A.detectSubject(name);
    const fileDate = A.detectDate(name, lastModified);
    const batch = `${name}|${Date.now()}`;
    Object.entries(wb.Sheets).forEach(([sheet, ws]) => {
      const rows = XLSX.utils.sheet_to_json(ws, {
        header: 1,
        defval: null,
        raw: true,
      });
      if (!rows.length) return;
      let headerIndex = rows.findIndex((row) =>
        (row || []).some((value) =>
          /nombres?|alumno|estudiante/i.test(String(value)),
        ),
      );
      if (headerIndex < 0) headerIndex = 0;
      const top = rows[headerIndex] || [];
      const sub = rows[headerIndex + 1] || [];
      const ni = top.findIndex((value) =>
        /nombres?|alumno|estudiante/i.test(String(value)),
      );
      const ai = top.findIndex((value) => /apellido/i.test(String(value)));
      const scoreCols = [];
      for (let c = 0; c < Math.max(top.length, sub.length); c++) {
        if (/cal\.|puntaje|resultado/i.test(String(sub[c]))) {
          let p = c;
          while (p >= 0 && !top[p]) p--;
          scoreCols.push({
            score: c,
            achievement:
              c > 0 && /logro|porcentaje/i.test(String(sub[c - 1])) ? c - 1 : null,
            label: String(top[p] || `Evaluación ${scoreCols.length + 1}`).trim(),
          });
        }
      }
      if (!scoreCols.length) {
        for (let c = 0; c < top.length; c++)
          if (/puntaje|resultado|promedio/i.test(String(top[c])))
            scoreCols.push({
              score: c,
              achievement: null,
              label: String(top[c]),
            });
      }
      rows.slice(headerIndex + 1).forEach((row, rowIndex) => {
        const first = String(row?.[ni] ?? "").trim();
        const last = String(row?.[ai] ?? "").trim();
        const student = `${first} ${last}`.trim();
        if (!student) return;
        const extraColumns = {};
        top.forEach((header, c) => {
          if (
            header != null &&
            c !== ni &&
            c !== ai &&
            !scoreCols.some((sc) => sc.score === c || sc.achievement === c) &&
            row?.[c] != null
          )
            extraColumns[String(header).trim()] = row[c];
        });
        scoreCols.forEach((sc) => {
          const score = Number(row?.[sc.score]);
          if (!Number.isFinite(score) || score < 100 || score > 1000) return;
          const raw = sc.achievement == null ? NaN : Number(row?.[sc.achievement]);
          const achievement = Number.isFinite(raw) ? (raw <= 1 ? raw * 100 : raw) : null;
          const text = `${sc.label} ${name}`;
          out.push({
            id: out.length + 1,
            name: student,
            score,
            previous: null,
            achievement,
            subject:
              baseSubject !== "Otra asignatura"
                ? baseSubject
                : A.detectSubject(text),
            course,
            assessment: A.detectAssessment(text),
            evaluationName: sc.label,
            evaluationDate: A.detectDate(sc.label) || fileDate,
            source: name,
            sourceSheet: sheet,
            sourceBatch: batch,
            importedAt: new Date().toISOString(),
            extra: {
              row: rowIndex + headerIndex + 2,
              col: sc.score,
              columns: extraColumns,
            },
          });
        });
      });
    });
    return out;
  }

  function nearbyIndex(items, bin = 6) {
    const map = new Map();
    items.forEach((item) => {
      const key = Math.round(item.y / bin);
      const bucket = map.get(key);
      if (bucket) bucket.push(item);
      else map.set(key, [item]);
    });
    return (y, x0, x1, tol = 10) => {
      const center = Math.round(y / bin);
      const out = [];
      for (let i = center - 2; i <= center + 2; i++) {
        const bucket = map.get(i);
        if (!bucket) continue;
        bucket.forEach((item) => {
          if (item.x >= x0 && item.x < x1 && Math.abs(item.y - y) <= tol)
            out.push(item);
        });
      }
      return out.sort((a, b) => b.y - a.y || a.x - b.x);
    };
  }

  async function parsePDF(file) {
    if (!globalThis.pdfjsLib)
      throw Error(
        "El lector PDF todavía no está disponible. Espera unos segundos o revisa Internet.",
      );
    const pdf = await pdfjsLib.getDocument({
      data: new Uint8Array(await file.arrayBuffer()),
    }).promise;
    let text = "";
    const pages = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      const items = content.items
        .filter((item) => String(item.str || "").trim())
        .map((item) => ({
          text: String(item.str).trim(),
          x: Number(item.transform?.[4] || 0),
          y: Number(item.transform?.[5] || 0),
        }));
      pages.push(items);
      text += items.map((item) => item.text).join(" ") + "\n";
    }
    const title = `${text.slice(0, 700)} ${file.name}`;
    if (!A.isEligibleTrial(title))
      throw Error(
        `${file.name}: se omitió porque no corresponde a un ensayo SIMCE o PAES.`,
      );
    const subject =
      A.detectSubject(title) === "Otra asignatura"
        ? "Documento PDF"
        : A.detectSubject(title);
    const evaluation = A.detectAssessment(title);
    const course = A.normalizeCourse(title);
    const evaluationName =
      (file.name.match(/Ensayo\s*(?:N[°º.]?\s*)?\d+\s*(?:SIMCE|PAES)?[^-]*/i) ||
        [])[0]?.trim() || evaluation;
    const evaluationDate = A.detectDate(text, file.lastModified);
    const groupSummary = text.match(
      /Resultados\s+generales[\s\S]{0,300}?(\d{3})[\s\S]{0,140}?Logro:\s*(\d{1,3})%/i,
    );
    const groupScore = groupSummary ? Number(groupSummary[1]) : null;
    const groupAchievement = groupSummary ? Number(groupSummary[2]) : null;
    const out = [];
    const skillRows = [];
    pages.forEach((items) => {
      const lookup = nearbyIndex(items);
      items
        .filter((item) => item.x > 550 && /^\d{3}$/.test(item.text))
        .forEach((scoreItem) => {
          const student = `${lookup(scoreItem.y, 52, 148).map((item) => item.text).join(" ")} ${lookup(scoreItem.y, 148, 245).map((item) => item.text).join(" ")}`
            .replace(/\s+/g, " ")
            .trim();
          const achievementItem = lookup(scoreItem.y, 515, 550, 5).find((item) =>
            /^\d{1,3}%$/.test(item.text),
          );
          if (student.length < 4) return;
          out.push({
            id: out.length + 1,
            name: student.slice(0, 100),
            score: Number(scoreItem.text),
            previous: null,
            achievement: achievementItem
              ? Number(achievementItem.text.replace("%", ""))
              : null,
            subject,
            course,
            assessment: evaluation,
            evaluationName,
            evaluationDate,
            source: file.name,
            sourceBatch: `${file.name}|${file.lastModified}`,
            importedAt: new Date().toISOString(),
          });
        });
      items
        .filter(
          (item) => item.x >= 32 && item.x <= 70 && /^\d{1,3}%$/.test(item.text),
        )
        .forEach((achievementItem) => {
          const skillText = lookup(achievementItem.y, 520, 2000, 9)
            .map((item) => item.text)
            .join(" ");
          const skill = A.canonicalSkill(skillText);
          if (!skill) return;
          skillRows.push({
            course,
            subject,
            assessment: evaluation,
            evaluationName,
            evaluationDate,
            skill,
            achievement: Number(achievementItem.text.replace("%", "")),
            groupScore,
            groupAchievement,
            source: file.name,
            importedAt: new Date().toISOString(),
          });
        });
    });
    const skills = [...new Set(skillRows.map((row) => row.skill))].map((skill) => {
      const rows = skillRows.filter((row) => row.skill === skill);
      return {
        ...rows[0],
        achievement:
          rows.reduce((sum, row) => sum + row.achievement, 0) / rows.length,
        itemCount: rows.length,
      };
    });
    return { students: out, skills };
  }

  function recomputePrevious() {
    A.groupBy(students, A.studentKey).forEach((group) => {
      group.sort(
        (a, b) =>
          A.compareTrials(a, b) ||
          String(a.importedAt || "").localeCompare(String(b.importedAt || "")) ||
          Number(a.extra?.col || 0) - Number(b.extra?.col || 0),
      );
      group.forEach((row, index) => {
        row.previous = index ? group[index - 1].score : null;
      });
    });
  }

  async function loadFiles(files) {
    if (accessRole !== "admin")
      return toast("La carga de archivos requiere acceso de Administrador.");
    if (!files.length) return;
    try {
      const incoming = [];
      const incomingSkills = [];
      const omitted = [];
      for (let index = 0; index < files.length; index++) {
        const file = files[index];
        $("#valid").textContent = `Procesando ${index + 1} de ${files.length}: ${file.name}`;
        await new Promise((resolve) => requestAnimationFrame(resolve));
        if (/\.xlsx?$/i.test(file.name)) {
          if (!globalThis.XLSX)
            throw Error("No se pudo cargar el lector de Excel. Revisa Internet.");
          const parsed = parseSheetV2(
            await file.arrayBuffer(),
            file.name,
            file.lastModified,
          );
          const accepted = parsed.filter(A.isEligibleTrial);
          incoming.push(...accepted);
          if (!accepted.length) omitted.push(file.name);
        } else if (/\.pdf$/i.test(file.name)) {
          try {
            const parsed = await parsePDF(file);
            incoming.push(...parsed.students.filter(A.isEligibleTrial));
            incomingSkills.push(...parsed.skills.filter(A.isEligibleTrial));
            if (!parsed.students.length && !parsed.skills.length)
              omitted.push(file.name);
          } catch (error) {
            if (/se omiti[oó]/i.test(error.message)) omitted.push(file.name);
            else throw error;
          }
        }
      }
      if (!incoming.length && !incomingSkills.length)
        throw Error(
          "No encontré ensayos SIMCE o PAES válidos. Las pruebas y diagnósticos fueron excluidos.",
        );
      const existing = new Set(students.map(A.rowIdentity));
      const fresh = incoming.filter((row) => !existing.has(A.rowIdentity(row)));
      students = [...students, ...fresh].map((row, index) => ({
        ...row,
        id: index + 1,
      }));
      let freshSkillCount = 0;
      let updatedSkillCount = 0;
      const skillIndex = new Map(
        skillResults.map((row, index) => [A.skillIdentity(row), index]),
      );
      incomingSkills.forEach((row) => {
        const key = A.skillIdentity(row);
        const index = skillIndex.get(key);
        if (index >= 0) {
          skillResults[index] = { ...skillResults[index], ...row };
          updatedSkillCount++;
        } else {
          skillIndex.set(key, skillResults.length);
          skillResults.push(row);
          freshSkillCount++;
        }
      });
      recomputePrevious();
      saveData();
      refreshCourses();
      $("#valid").textContent = `✓ ${fresh.length} resultados · ${freshSkillCount} habilidades nuevas · ${updatedSkillCount} actualizadas`;
      toast(
        `${fresh.length} resultados, ${freshSkillCount} habilidades nuevas y ${updatedSkillCount} actualizadas.${omitted.length ? ` ${omitted.length} archivo(s) de pruebas o diagnósticos fueron excluidos.` : ""}`,
      );
    } catch (error) {
      toast("No se pudo leer: " + error.message);
    }
  }

  function buildPlanContext() {
    const rows = current();
    const history = progressRows();
    const avg = A.average(rows.map((row) => row.score));
    const pass = rows.filter((row) => row.score >= 230).length;
    const bands = A.bandCounts(rows);
    const trials = A.trialAverages(history);
    const forecast = buildForecast();
    const skills = skillComparisonData().rows;
    const summaries = A.courseSummaries(history);
    const forecasts = studentForecastMap(history);
    const byStudent = [...A.groupBy(rows, (row) => row.name).entries()]
      .map(([name, items]) => {
        const mean = A.average(items.map((row) => row.score));
        const sample = items[0];
        const projected = forecasts.get(A.studentKey(sample))?.next;
        const weak = items
          .slice()
          .sort(
            (a, b) =>
              (a.achievement ?? a.score) - (b.achievement ?? b.score),
          )
          .slice(0, 3)
          .map((row) => `${row.evaluationName || row.subject}: ${row.score}`)
          .join(", ");
        return {
          name,
          mean,
          projected,
          position: mean < avg ? "BAJO PROMEDIO" : "SOBRE/IGUAL PROMEDIO",
          weak,
        };
      })
      .sort((a, b) => a.mean - b.mean);
    return {
      course: $("#course").value,
      subject: $("#subject").value,
      assessment,
      evaluation: $("#evaluation").value,
      rows,
      avg,
      pass,
      count: rows.length,
      bands,
      trials,
      forecast,
      skills,
      summaries,
      byStudent,
    };
  }

  function markdownTable(header, rows) {
    const sep = header.map(() => "---");
    return [
      `| ${header.join(" | ")} |`,
      `| ${sep.join(" | ")} |`,
      ...rows.map((row) => `| ${row.join(" | ")} |`),
    ].join("\n");
  }

  function skillAction(skill) {
    const map = {
      "Resolver problemas":
        "Taller de problemas en dos pasos con representación y verificación.",
      Modelar:
        "Traducir situaciones cotidianas a expresiones, tablas o gráficos.",
      Representar:
        "Comparar registros numérico, tabular y gráfico de un mismo dato.",
      "Argumentar y comunicar":
        "Explicar oralmente y por escrito el procedimiento elegido.",
      "Localizar información":
        "Lectura guiada con marcas de pistas explícitas en el texto.",
      "Interpretar y relacionar":
        "Inferencias cortas comparando dos fragmentos o datos.",
      "Reflexionar y evaluar":
        "Juicio sobre propósito, evidencia y validez de un texto o resultado.",
      "Analizar evidencia":
        "Leer tablas o experimentos y extraer una conclusión respaldada.",
      Investigar:
        "Diseñar una pregunta, un procedimiento simple y un registro de datos.",
    };
    return map[skill] || "Refuerzo focalizado con modelamiento y práctica guiada.";
  }

  function buildLocalRemedial(ctx) {
    const weakSkills = [...(ctx.skills || [])]
      .filter((row) => Number.isFinite(row.currentValue))
      .sort(
        (a, b) =>
          (a.delta ?? 0) - (b.delta ?? 0) ||
          (a.currentValue ?? 0) - (b.currentValue ?? 0),
      );
    const prioritySkills = weakSkills.slice(0, 3);
    const next = ctx.forecast.scoreForecast.next;
    const slope = ctx.forecast.scoreForecast.slope;
    const courseLines = ctx.summaries
      .map(
        (item) =>
          `${item.course}: promedio ${A.nfmt(item.avg)}, proyección ${Number.isFinite(item.forecast.next) ? A.nfmt(item.forecast.next) : "sin serie"}`,
      )
      .join("; ");
    const trialLine = ctx.trials
      .map(
        (item) =>
          `${item.name} (${item.date ? A.formatDate(item.date) : "sin fecha"}): ${A.nfmt(item.avg)}`,
      )
      .join(" → ");
    const weekSkills = [
      prioritySkills[0]?.skill || "Habilidad de menor logro",
      prioritySkills[1]?.skill || prioritySkills[0]?.skill || "Consolidación",
      prioritySkills[2]?.skill || "Integración de habilidades débiles",
      "Evaluación de salida y reenseñanza",
    ];
    const individual = ctx.byStudent.map((student) => [
      student.name,
      String(Math.round(student.mean)),
      student.position === "BAJO PROMEDIO"
        ? "Bajo el promedio del curso"
        : "En o sobre el promedio del curso",
      student.mean < 230
        ? `Refuerzo en ${prioritySkills[0]?.skill || "ejes débiles"} con práctica guiada y monitoreo semanal.`
        : "Mantener ritmo con problemas de mayor complejidad y rol de tutor de pares.",
      student.mean >= 230
        ? "Profundizar con tareas de modelamiento y argumentación."
        : "Cierre de brecha hacia 230 con ítems similares al ensayo.",
      "Por verificar en currículum vigente",
    ]);
    const skillTable = weakSkills.slice(0, 12).map((row) => [
      row.skill,
      Number.isFinite(row.previousValue) ? `${A.nfmt(row.previousValue, 1)}%` : "Sin base",
      Number.isFinite(row.currentValue) ? `${A.nfmt(row.currentValue, 1)}%` : "—",
      row.delta == null ? "Sin comparación" : A.deltaText(row.delta),
      row.delta < -0.49 || row.currentValue < 50 ? "Alta" : row.currentValue < 65 ? "Media" : "Monitoreo",
      skillAction(row.skill),
    ]);
    const weeks = weekSkills.map((skill, index) => [
      String(index + 1),
      index === 3
        ? "Verificar avance y reenseñar nudos"
        : `Elevar logro en ${skill}`,
      skill,
      skillAction(skill),
      "Guías breves, pizarra, ítems liberados y trabajo en duplas",
      index === 3
        ? "Al menos 60% de logro en la habilidad priorizada"
        : `Subir el logro de ${skill} respecto del último ensayo`,
      index === 3 ? "Ensayo corto de salida" : "Ticket de salida de 3 ítems",
    ]);
    return [
      "## Resumen ejecutivo",
      `El curso ${ctx.course} en ${ctx.subject} (${ctx.assessment}, ${ctx.evaluation}) registra ${ctx.count} resultados y un promedio de ${A.nfmt(ctx.avg)} puntos, equivalente a nota ${A.nfmt(A.grade(ctx.avg), 1)}. ${ctx.pass} resultados superan la meta 230. El pronóstico del siguiente ensayo es ${Number.isFinite(next) ? A.nfmt(next) : "aún no estimable"} (${A.deltaText(slope, "pts")} por ensayo, confianza ${ctx.forecast.scoreForecast.confidence}). Prioridad de habilidades: ${prioritySkills.map((row) => `${row.skill} (${A.nfmt(row.currentValue, 1)}%, ${A.deltaText(row.delta)})`).join("; ") || "sin serie de habilidades"}.`,
      "## Diagnóstico del curso",
      `Distribución: ${ctx.bands.insufficient} insuficiente, ${ctx.bands.elemental} elemental, ${ctx.bands.adequate} adecuado y ${ctx.bands.advanced} avanzado. Evolución: ${trialLine || "un solo ensayo"}. Promedios por curso: ${courseLines || ctx.course}. ${ctx.forecast.projectedRisk} estudiantes seguirían bajo 230 si se mantiene la trayectoria individual.`,
      "## Plan individual por estudiante",
      markdownTable(
        [
          "Estudiante",
          "Puntaje",
          "Situación",
          "Acción diferenciada",
          "Profundización",
          "Referencia curricular",
        ],
        individual,
      ),
      "## Habilidades y contenidos prioritarios",
      skillTable.length
        ? markdownTable(
            [
              "Habilidad",
              "Ensayo anterior",
              "Ensayo actual",
              "Variación en pp",
              "Prioridad",
              "Acción sugerida",
            ],
            skillTable,
          )
        : "No hay indicadores de habilidades para esta selección. Suba informes grupales para priorizar por habilidad.",
      "## Vinculación curricular Mineduc",
      "Alinear las tres habilidades más débiles con los Objetivos de Aprendizaje vigentes de la asignatura y el nivel. Por verificar en currículum vigente los números de OA. Privilegiar tareas de los Planes y Programas y no confundir puntaje SIMCE o PAES con porcentaje de logro.",
      "## Plan remedial de 4 semanas",
      markdownTable(
        [
          "Semana",
          "Objetivo",
          "Habilidad prioritaria",
          "Actividades",
          "Recursos",
          "Indicador de logro",
          "Evaluación",
        ],
        weeks,
      ),
      "## Materiales y actividades",
      `- Semana 1: ítems de ${weekSkills[0]} con modelamiento en voz alta y corrección inmediata.`,
      `- Semana 2: estaciones de ${weekSkills[1]} diferenciadas por nivel (insuficiente, elemental, adecuado).`,
      `- Semana 3: integración de habilidades débiles en un mismo problema o texto.`,
      "- Semana 4: ensayo breve, análisis de errores y reenseñanza de los dos nudos más frecuentes.",
      "## Indicadores y evaluación de salida",
      `Meta de proceso: acercar el promedio a 230 y reducir el riesgo proyectado (${ctx.forecast.projectedRisk} estudiantes). Meta de habilidad: detener la baja en ${prioritySkills[0]?.skill || "la habilidad más débil"} y subir al menos 3 pp si la base actual lo permite. El pronóstico no es una promesa: se actualiza con cada nuevo ensayo.`,
    ].join("\n\n");
  }

  function renderPlanContext(ctx) {
    $("#aiContext").innerHTML = [
      ["Curso", ctx.course],
      ["Prueba", ctx.evaluation],
      ["Asignatura", ctx.subject],
      ["Resultados", String(ctx.count)],
      ["Promedio", A.nfmt(ctx.avg)],
      ["Pronóstico", Number.isFinite(ctx.forecast.scoreForecast.next) ? A.nfmt(ctx.forecast.scoreForecast.next) : "—"],
    ]
      .map(
        ([label, value]) =>
          `<div><small>${escapeHtml(label)}</small><b>${escapeHtml(value)}</b></div>`,
      )
      .join("");
  }

  function compactAIPrompt(ctx) {
    const skills = (ctx.skills || [])
      .slice(0, 12)
      .map(
        (row) =>
          `${row.skill}: anterior ${Number.isFinite(row.previousValue) ? `${A.nfmt(row.previousValue, 1)}%` : "sin base"}, actual ${A.nfmt(row.currentValue, 1)}%, variación ${row.delta == null ? "sin comparación" : A.deltaText(row.delta)}`,
      )
      .join("; ");
    const courses = ctx.summaries
      .map(
        (item) =>
          `${item.course} promedio ${A.nfmt(item.avg)} proyección ${Number.isFinite(item.forecast.next) ? A.nfmt(item.forecast.next) : "—"}`,
      )
      .join("; ");
    const studentsLine = ctx.byStudent
      .slice(0, 25)
      .map(
        (row) =>
          `${row.name} | ${A.nfmt(row.mean)} | ${row.position} | pronóstico ${Number.isFinite(row.projected) ? A.nfmt(row.projected) : "—"}`,
      )
      .join("; ");
    return `Eres especialista chileno en evaluación y planificación remedial. Trabaja SOLO con estos datos observados.
Selección: tipo ${ctx.assessment}; ensayo ${ctx.evaluation}; asignatura ${ctx.subject}; curso ${ctx.course}; ${ctx.count} resultados; promedio ${A.nfmt(ctx.avg)}; ${ctx.pass} sobre 230; distribución insuficiente ${ctx.bands.insufficient}, elemental ${ctx.bands.elemental}, adecuado ${ctx.bands.adequate}, avanzado ${ctx.bands.advanced}.
Promedios de curso: ${courses || ctx.course}.
Evolución: ${ctx.trials.map((item) => `${item.name}: ${A.nfmt(item.avg)}`).join(" → ")}.
Pronóstico del siguiente ensayo: ${Number.isFinite(ctx.forecast.scoreForecast.next) ? A.nfmt(ctx.forecast.scoreForecast.next) : "sin serie"}, ritmo ${A.deltaText(ctx.forecast.scoreForecast.slope, "pts")}, confianza ${ctx.forecast.scoreForecast.confidence}. Riesgo proyectado bajo 230: ${ctx.forecast.projectedRisk} estudiantes.
Habilidades (porcentaje de logro, no puntaje): ${skills || "sin indicadores"}.
Estudiantes prioritarios (copia cada nombre EXACTAMENTE): ${studentsLine}.
Genera un PLAN REMEDIAL profesional para un informe docente chileno. Alinea con Bases Curriculares y Planes y Programas. Solo menciona números de OA cuando estés seguro; si no, escribe “Por verificar en currículum vigente”. Distingue puntaje SIMCE/PAES de porcentaje de logro. No inventes resultados. Usa exactamente: ## Resumen ejecutivo; ## Diagnóstico del curso; ## Plan individual por estudiante; ## Habilidades y contenidos prioritarios; ## Vinculación curricular Mineduc; ## Plan remedial de 4 semanas; ## Materiales y actividades; ## Indicadores y evaluación de salida.
REGLA DE FORMATO: en “Plan individual por estudiante” responde únicamente con una tabla Markdown columnas Estudiante | Puntaje | Situación | Acción diferenciada | Profundización | Referencia curricular. En “Habilidades y contenidos prioritarios” tabla Habilidad | Ensayo anterior | Ensayo actual | Variación en pp | Prioridad | Acción sugerida. En “Plan remedial de 4 semanas” tabla Semana | Objetivo | Habilidad prioritaria | Actividades | Recursos | Indicador de logro | Evaluación, con exactamente cuatro filas. Incluye una fila por estudiante informado. Cada celda, máximo 25 palabras. No uses HTML ni bloques de código.`;
  }

  async function testAI() {
    const key = $("#api").value.trim();
    if (!key) return toast("Ingresa la API Key de OpenRouter.");
    $("#connection").className = "status";
    $("#connection").textContent = "Conectando…";
    try {
      const response = await fetch("https://openrouter.ai/api/v1/models", {
        headers: { Authorization: "Bearer " + key },
      });
      if (!response.ok) throw Error("clave no aceptada");
      $("#connection").className = "status ok";
      $("#connection").textContent = "✓ Conexión verificada";
    } catch (error) {
      $("#connection").className = "status bad";
      $("#connection").textContent = "⚠ No se pudo conectar: " + error.message;
    }
  }

  async function runAI() {
    const ctx = buildPlanContext();
    if (!ctx.count) return toast("No hay datos en la selección actual.");
    const localText = buildLocalRemedial(ctx);
    setView("ai");
    renderPlanContext(ctx);
    lastAIReport = { ...ctx, text: localText, source: "local" };
    $("#modelTitle").textContent = "PLAN BASADO EN DATOS";
    $("#planSource").textContent = "Datos locales";
    $("#aiOutput").innerHTML = formatAI(localText, ctx);
    const weak = ctx.skills[0]?.skill || "revisar habilidades";
    $("#aiSummary").innerHTML = `<b>Plan basado en habilidades y promedios</b><br>${ctx.byStudent.filter((row) => row.mean < ctx.avg).length} estudiantes bajo el promedio; prioridad: ${escapeHtml(weak)}; pronóstico ${Number.isFinite(ctx.forecast.scoreForecast.next) ? A.nfmt(ctx.forecast.scoreForecast.next) : "—"}. <button class="secondary" onclick="document.querySelector('[data-view=ai]').click()">Ver informe</button>`;
    const key = $("#api").value.trim();
    if (!key) {
      toast(
        "Plan generado con los datos del curso. Configure OpenRouter si desea redacción con IA.",
      );
      return;
    }
    $("#modelTitle").textContent = $("#model").value;
    $("#planSource").textContent = "IA redactando…";
    try {
      const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + key,
          "Content-Type": "application/json",
          "X-Title": "SIMCE PAES Insight",
        },
        body: JSON.stringify({
          model: $("#model").value,
          messages: [{ role: "user", content: compactAIPrompt(ctx) }],
        }),
      });
      const payload = await response.json();
      if (!response.ok)
        throw Error((payload.error && payload.error.message) || "Error de OpenRouter");
      const text = payload.choices?.[0]?.message?.content || localText;
      lastAIReport = { ...ctx, text, source: "ai" };
      $("#planSource").textContent = "IA + datos";
      $("#aiOutput").innerHTML = formatAI(text, ctx);
      toast("Plan remedial redactado con IA a partir de habilidades y promedios.");
    } catch (error) {
      $("#planSource").textContent = "Datos locales";
      toast("Se mantiene el plan local: " + error.message);
    }
  }

  function parseMarkdownTable(lines) {
    const cells = (line) =>
      line
        .trim()
        .replace(/^\|/, "")
        .replace(/\|$/, "")
        .split("|")
        .map((x) => cleanAIText(x));
    const parsed = lines.map(cells);
    if (parsed.length < 2) return null;
    const separator = parsed.findIndex(
      (row, i) => i > 0 && row.every((x) => /^:?-{3,}:?$/.test(x)),
    );
    const header = parsed[0];
    const rows = parsed.filter(
      (row, i) =>
        i > 0 && i !== separator && !row.every((x) => /^:?-{3,}:?$/.test(x)),
    );
    return header.length && rows.length ? { header, rows } : null;
  }

  function cleanAIText(value) {
    return String(value ?? "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]*>/g, "")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/\*\*/g, "")
      .replace(/[ \t]+/g, " ")
      .replace(/\s*\n\s*/g, "\n")
      .trim();
  }

  function normalizeAITable(table, context = {}) {
    const title = cleanAIText(table.title);
    if (/plan individual/i.test(title)) {
      const sourceRows = table.rows || [];
      const list = context.byStudent || [];
      const rows = list.length
        ? list.map((student, index) => {
            const source = sourceRows[index] || [];
            return [
              cleanAIText(student.name),
              String(Math.round(student.mean)),
              student.position === "BAJO PROMEDIO"
                ? "Bajo el promedio del curso"
                : "En o sobre el promedio del curso",
              cleanAIText(source[3] || "Acción por definir"),
              cleanAIText(source[4] || "Profundización por definir"),
              cleanAIText(source[5] || "Por verificar en currículum vigente"),
            ];
          })
        : sourceRows.map((row) => row.map(cleanAIText));
      return {
        title: "Plan individual por estudiante",
        header: [
          "Estudiante",
          "Puntaje",
          "Situación",
          "Acción diferenciada",
          "Profundización",
          "Referencia curricular",
        ],
        rows,
      };
    }
    if (/plan remedial de 4 semanas/i.test(title)) {
      return {
        title: "Plan remedial de 4 semanas",
        header: [
          "Semana",
          "Objetivo",
          "Habilidad prioritaria",
          "Actividades",
          "Recursos",
          "Indicador de logro",
          "Evaluación",
        ],
        rows: (table.rows || []).slice(0, 4).map((row, index) => [
          String(index + 1),
          ...row.slice(1, 7).map(cleanAIText),
        ]),
      };
    }
    return {
      title,
      header: table.header.map(cleanAIText),
      rows: table.rows.map((row) => row.map(cleanAIText)),
    };
  }

  function extractAITables(text) {
    const lines = String(text).split(/\r?\n/);
    const tables = [];
    let heading = "Tabla del plan pedagógico";
    for (let i = 0; i < lines.length; i++) {
      const title = lines[i].trim().match(/^#{1,3}\s+(.+)/);
      if (title) {
        heading = title[1].replace(/\*\*/g, "");
        continue;
      }
      if (!/^\s*\|.*\|\s*$/.test(lines[i])) continue;
      const block = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
        block.push(lines[i]);
        i++;
      }
      i--;
      const table = parseMarkdownTable(block);
      if (table) tables.push({ title: heading, ...table });
    }
    return tables;
  }

  function formatAI(text, context = {}) {
    const inline = (line) =>
      escapeHtml(line).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
    let html = "";
    let sectionOpen = false;
    let listOpen = false;
    let number = 0;
    let currentHeading = "";
    const intro = [];
    const closeList = () => {
      if (listOpen) html += "</ul>";
      listOpen = false;
    };
    const flushIntro = () => {
      if (!intro.length) return;
      html += `<div class="planIntro">${intro.map((x) => `<p>${inline(x)}</p>`).join("")}</div>`;
      intro.length = 0;
    };
    const lines = String(text).split(/\r?\n/);
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index].trim();
      const h2 = line.match(/^#{1,2}\s+(.+)/);
      const h3 = line.match(/^###\s+(.+)/);
      const bullet = line.match(/^(?:[-*]|\d+\.)\s+(.+)/);
      if (/^\|.*\|$/.test(line)) {
        const block = [];
        while (index < lines.length && /^\s*\|.*\|\s*$/.test(lines[index])) {
          block.push(lines[index]);
          index++;
        }
        index--;
        const parsedTable = parseMarkdownTable(block);
        const table = parsedTable
          ? normalizeAITable({ title: currentHeading, ...parsedTable }, context)
          : null;
        closeList();
        flushIntro();
        if (!sectionOpen) {
          number++;
          html += `<section class="planSection"><h2><span>${String(number).padStart(2, "0")}</span>Plan pedagógico</h2>`;
          sectionOpen = true;
        }
        if (table)
          html += `<div class="planTableWrap"><table class="planTable"><thead><tr>${table.header.map((cell) => `<th>${inline(cell)}</th>`).join("")}</tr></thead><tbody>${table.rows.map((row) => `<tr>${table.header.map((_, i) => `<td>${inline(row[i] || "")}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
      } else if (h2) {
        flushIntro();
        closeList();
        if (sectionOpen) html += "</section>";
        number++;
        currentHeading = cleanAIText(h2[1]);
        html += `<section class="planSection"><h2><span>${String(number).padStart(2, "0")}</span>${inline(h2[1])}</h2>`;
        sectionOpen = true;
      } else if (h3) {
        closeList();
        html += `<h3>${inline(h3[1])}</h3>`;
      } else if (bullet) {
        flushIntro();
        if (!sectionOpen) {
          number++;
          html += `<section class="planSection"><h2><span>${String(number).padStart(2, "0")}</span>Orientaciones</h2>`;
          sectionOpen = true;
        }
        if (!listOpen) html += "<ul>";
        listOpen = true;
        html += `<li>${inline(bullet[1])}</li>`;
      } else if (line) {
        closeList();
        if (sectionOpen) html += `<p>${inline(line)}</p>`;
        else intro.push(line);
      }
    }
    flushIntro();
    closeList();
    if (sectionOpen) html += "</section>";
    return html || '<div class="planIntro">Sin respuesta.</div>';
  }

  function download(name, text, type = "text/plain") {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function pdfChrome(doc, title, subtitle) {
    const width = doc.internal.pageSize.getWidth();
    const height = doc.internal.pageSize.getHeight();
    const header = (extra) => {
      doc.setFillColor(18, 45, 98);
      doc.rect(0, 0, width, 18, "F");
      doc.setTextColor(255, 255, 255);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(12);
      doc.text(title, 14, 11.5);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.text(extra || subtitle, width - 14, 11.5, { align: "right" });
      doc.setTextColor(28, 35, 51);
    };
    const addFooters = () => {
      const total = doc.internal.getNumberOfPages();
      for (let i = 1; i <= total; i++) {
        doc.setPage(i);
        doc.setDrawColor(215, 222, 235);
        doc.line(14, height - 11, width - 14, height - 11);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7);
        doc.setTextColor(90, 99, 115);
        doc.text(
          "SIMCE·PAES Insight · © Gabriel Eduardo Bocaz Salamanca",
          14,
          height - 6,
        );
        doc.text(`Página ${i} de ${total}`, width - 14, height - 6, {
          align: "right",
        });
      }
    };
    return { width, height, header, addFooters };
  }

  function exportRows() {
    const forecasts = studentForecastMap(progressRows());
    return current().map((row) => ({
      Curso: row.course,
      Evaluación: row.assessment,
      Asignatura: row.subject,
      Prueba: row.evaluationName || "",
      Estudiante: row.name,
      Puntaje: row.score,
      Nota: Number((A.grade(row.score) || 0).toFixed(1)),
      Logro: row.achievement ?? "",
      Anterior: row.previous ?? "",
      Pronostico: Number.isFinite(forecasts.get(A.studentKey(row))?.next)
        ? Number(forecasts.get(A.studentKey(row)).next.toFixed(1))
        : "",
      Nivel: A.level(row.score),
      Archivo: row.source,
    }));
  }

  function exportXlsx() {
    const data = exportRows();
    const comparison = skillComparisonData();
    const skills = comparison.rows.map((row) => ({
      Curso: $("#course").value,
      Asignatura: $("#subject").value,
      Evaluación_anterior: comparison.previous?.label || "Sin anterior",
      Evaluación_actual: comparison.current?.label || "Sin selección",
      Habilidad: row.skill,
      Porcentaje_anterior: Number.isFinite(row.previousValue)
        ? Number(row.previousValue.toFixed(1))
        : "",
      Porcentaje_actual: Number.isFinite(row.currentValue)
        ? Number(row.currentValue.toFixed(1))
        : "",
      Variación_pp: row.delta == null ? "" : Number(row.delta.toFixed(1)),
      Lectura:
        row.delta == null
          ? "Sin base comparable"
          : row.delta < -0.49
            ? "Descendió"
            : row.delta > 0.49
              ? "Mejoró"
              : "Se mantuvo",
    }));
    if (!data.length && !skills.length) return toast("No hay datos para exportar.");
    const wb = XLSX.utils.book_new();
    if (data.length)
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data), "Resultados");
    if (skills.length)
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(skills),
        "Avance habilidades",
      );
    const forecast = buildForecast();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet([
        {
          Pronostico_puntaje: forecast.scoreForecast.next,
          Ritmo_pts: forecast.scoreForecast.slope,
          Confianza: forecast.scoreForecast.confidence,
          Proyeccion_sobre_230: forecast.passForecast.next,
          Riesgo_proyectado: forecast.projectedRisk,
        },
      ]),
      "Pronostico",
    );
    XLSX.writeFile(
      wb,
      `Resultados_${assessment}_${$("#subject").value}_${$("#course").value}.xlsx`,
    );
  }

  function skillExportRows() {
    const multi = skillMultiCourseData();
    const round = (value) =>
      Number.isFinite(value) ? Number(value.toFixed(1)) : "";
    if (
      $("#skillCourse")?.value === "Todos los cursos del nivel" &&
      multi.series.length > 1
    ) {
      const valueFor = (dataset, skill, trial) =>
        dataset.evaluations.find((item) => item.label === trial)?.map.get(skill)
          ?.value ?? null;
      const summaryRows = multi.series.flatMap((dataset) =>
        dataset.evaluations.map((item, index) => ({
          Nivel: multi.level,
          Curso: dataset.course,
          Orden: index + 1,
          Prueba: item.label,
          Fecha: item.date || "",
          Puntaje_grupal: round(item.score),
          Diferencia_puntaje: round(item.scoreDelta),
          Logro_grupal_porcentaje: round(item.achievement),
          Diferencia_logro_pp: round(item.achievementDelta),
          Habilidades: item.skillCount,
          Fuente: item.source,
        })),
      );
      const matrixRows = multi.series.flatMap((dataset) =>
        multi.skills.map((skill) => {
          const result = { Nivel: multi.level, Curso: dataset.course, Habilidad: skill };
          const values = multi.trials.map((trial) => valueFor(dataset, skill, trial));
          multi.trials.forEach((trial, index) => {
            result[`${index + 1}_${trial}_porcentaje`] = round(values[index]);
            if (index)
              result[`Diferencia_${index}_${index + 1}_pp`] =
                Number.isFinite(values[index]) && Number.isFinite(values[index - 1])
                  ? round(values[index] - values[index - 1])
                  : "";
          });
          result.Cambio_total_pp =
            Number.isFinite(values[0]) && Number.isFinite(values.at(-1))
              ? round(values.at(-1) - values[0])
              : "";
          result.Pronostico = round(A.projectRate(values).next);
          return result;
        }),
      );
      const differenceRows = multi.series.flatMap((dataset) =>
        multi.skills.flatMap((skill) =>
          multi.trials.slice(1).map((trial, index) => {
            const previous = valueFor(dataset, skill, multi.trials[index]);
            const currentValue = valueFor(dataset, skill, trial);
            const delta =
              Number.isFinite(previous) && Number.isFinite(currentValue)
                ? currentValue - previous
                : null;
            return {
              Nivel: multi.level,
              Curso: dataset.course,
              Habilidad: skill,
              Desde: multi.trials[index],
              Hasta: trial,
              Porcentaje_anterior: round(previous),
              Porcentaje_actual: round(currentValue),
              Diferencia_pp: round(delta),
              Lectura:
                delta == null
                  ? "Sin base comparable"
                  : delta < -0.49
                    ? "Descendió"
                    : delta > 0.49
                      ? "Mejoró"
                      : "Se mantuvo",
            };
          }),
        ),
      );
      const gapRows = multi.skills.flatMap((skill) =>
        multi.trials.map((trial) => {
          const values = multi.series.map((dataset) => ({
            course: dataset.course,
            value: valueFor(dataset, skill, trial),
          }));
          const valid = values
            .filter((item) => Number.isFinite(item.value))
            .sort((a, b) => b.value - a.value);
          const result = { Nivel: multi.level, Habilidad: skill, Prueba: trial };
          values.forEach((item) => (result[item.course] = round(item.value)));
          result.Brecha_mayor_menor_pp =
            valid.length > 1 ? round(valid[0].value - valid.at(-1).value) : "";
          result.Curso_mayor_logro = valid[0]?.course || "";
          return result;
        }),
      );
      return {
        multi,
        data: { rows: matrixRows },
        summaryRows,
        matrixRows,
        differenceRows,
        gapRows,
      };
    }
    const data =
      $("#skillCourse")?.value === "Todos los cursos del nivel" &&
      multi.series.length === 1
        ? multi.series[0]
        : skillLongitudinalData();
    const { evaluations, rows } = data;
    const summaryRows = evaluations.map((item, index) => ({
      Orden: index + 1,
      Curso: $("#skillCourse").value,
      Asignatura: $("#skillSubject").value,
      Tipo: item.type,
      Prueba: item.label,
      Fecha: item.date || "",
      Puntaje_grupal: round(item.score),
      Diferencia_puntaje: round(item.scoreDelta),
      Logro_grupal_porcentaje: round(item.achievement),
      Diferencia_logro_pp: round(item.achievementDelta),
      Habilidades_informadas: item.skillCount,
      Preguntas: item.itemCount,
      Fuente: item.source,
    }));
    const matrixRows = rows.map((row) => {
      const result = { Habilidad: row.skill };
      evaluations.forEach((item, index) => {
        result[`${index + 1}_${item.label}_porcentaje`] = round(row.values[index].value);
        if (index)
          result[`Diferencia_${index}_${index + 1}_pp`] = round(row.values[index].delta);
      });
      result.Cambio_total_pp = round(row.totalDelta);
      result.Pronostico = round(row.forecast.next);
      return result;
    });
    const differenceRows = rows.flatMap((row) =>
      row.values.slice(1).map((item, index) => ({
        Curso: $("#skillCourse").value,
        Asignatura: $("#skillSubject").value,
        Habilidad: row.skill,
        Desde: evaluations[index].label,
        Hasta: evaluations[index + 1].label,
        Porcentaje_anterior: round(row.values[index].value),
        Porcentaje_actual: round(item.value),
        Diferencia_pp: round(item.delta),
        Cambio_relativo_porcentaje: round(item.relativeChange),
        Lectura:
          item.delta == null
            ? "Sin base comparable"
            : item.delta < -0.49
              ? "Descendió"
              : item.delta > 0.49
                ? "Mejoró"
                : "Se mantuvo",
      })),
    );
    return { data, summaryRows, matrixRows, differenceRows, gapRows: [] };
  }

  function exportSkillReportXlsx() {
    const { data, summaryRows, matrixRows, differenceRows, gapRows } =
      skillExportRows();
    if (!data.rows.length) return toast("No hay habilidades para exportar.");
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(summaryRows),
      "Resumen pruebas",
    );
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(matrixRows),
      "Matriz habilidades",
    );
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(differenceRows),
      "Diferencias",
    );
    if (gapRows?.length)
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(gapRows),
        "Brechas entre cursos",
      );
    XLSX.writeFile(
      wb,
      `Informe_habilidades_${$("#skillCourse").value}_${$("#skillSubject").value}.xlsx`.replace(
        /[^a-z0-9áéíóúñü°_.-]+/gi,
        "_",
      ),
    );
  }

  function exportSkillMultiPdf(multi) {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: "landscape", unit: "mm" });
    const school = $("#school").value;
    const chrome = pdfChrome(
      doc,
      "Informe comparativo de habilidades",
      `${school} · ${multi.level}`,
    );
    const valueFor = (dataset, skill, trial) =>
      dataset.evaluations.find((item) => item.label === trial)?.map.get(skill)
        ?.value ?? null;
    chrome.header(`${school} · ${multi.level}`);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.text("Resumen de todas las pruebas por curso", 14, 28);
    const summary = multi.series.flatMap((dataset) =>
      dataset.evaluations.map((item) => [
        dataset.course,
        item.label,
        item.date ? A.formatDate(item.date) : "—",
        Number.isFinite(item.score) ? A.nfmt(item.score, 0) : "—",
        item.scoreDelta == null
          ? "—"
          : `${item.scoreDelta > 0 ? "+" : ""}${A.nfmt(item.scoreDelta, 1)} pts`,
        Number.isFinite(item.achievement) ? `${A.nfmt(item.achievement, 1)}%` : "—",
        A.deltaText(item.achievementDelta),
      ]),
    );
    doc.autoTable({
      startY: 34,
      margin: { left: 14, right: 14, bottom: 16 },
      head: [["Curso", "Prueba", "Fecha", "Puntaje", "Δ puntaje", "Logro", "Δ logro"]],
      body: summary,
      styles: { fontSize: 8, cellPadding: 2.5 },
      headStyles: { fillColor: [18, 45, 98] },
      alternateRowStyles: { fillColor: [247, 249, 253] },
    });
    doc.addPage("a4", "landscape");
    chrome.header("Brechas entre cursos por prueba");
    const gapBody = multi.skills.flatMap((skill) =>
      multi.trials.map((trial) => {
        const values = multi.series.map((dataset) => valueFor(dataset, skill, trial));
        const valid = values.filter(Number.isFinite);
        const gap = valid.length > 1 ? Math.max(...valid) - Math.min(...valid) : null;
        return [
          skill,
          trial,
          ...values.map((value) =>
            Number.isFinite(value) ? `${A.nfmt(value, 1)}%` : "—",
          ),
          gap == null ? "—" : `${A.nfmt(gap, 1)} pp`,
        ];
      }),
    );
    doc.autoTable({
      startY: 28,
      margin: { left: 14, right: 14, bottom: 16 },
      head: [["Habilidad", "Prueba", ...multi.courses, "Brecha"]],
      body: gapBody,
      styles: { fontSize: 7.5, cellPadding: 2.2 },
      headStyles: { fillColor: [18, 45, 98] },
      alternateRowStyles: { fillColor: [247, 249, 253] },
    });
    chrome.addFooters();
    doc.save(
      `Informe_habilidades_${multi.level}_${multi.courses.length}_cursos.pdf`.replace(
        /[^a-z0-9áéíóúñü°_.-]+/gi,
        "_",
      ),
    );
  }

  function exportSkillReportPdf() {
    const multi = skillMultiCourseData();
    if (
      $("#skillCourse")?.value === "Todos los cursos del nivel" &&
      multi.series.length > 1
    )
      return exportSkillMultiPdf(multi);
    const { data } = skillExportRows();
    const { evaluations, rows } = data;
    if (!rows.length) return toast("No hay habilidades para exportar.");
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: "landscape", unit: "mm" });
    const chrome = pdfChrome(
      doc,
      "Informe grupal de habilidades",
      `${$("#school").value} · ${$("#skillCourse").value}`,
    );
    chrome.header();
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.text(
      `${evaluations.length} ensayos comparados · pronóstico ${Number.isFinite(data.achievementForecast?.next) ? `${A.nfmt(data.achievementForecast.next, 1)}%` : "sin serie"}`,
      14,
      28,
    );
    doc.autoTable({
      startY: 34,
      margin: { left: 14, right: 14, bottom: 16 },
      head: [["Prueba", "Fecha", "Puntaje", "Δ puntaje", "Logro grupal", "Δ logro", "Habilidades"]],
      body: evaluations.map((item) => [
        item.label,
        item.date ? A.formatDate(item.date) : "—",
        Number.isFinite(item.score) ? A.nfmt(item.score, 0) : "—",
        A.deltaText(item.scoreDelta, "pts"),
        Number.isFinite(item.achievement) ? `${A.nfmt(item.achievement, 1)}%` : "—",
        A.deltaText(item.achievementDelta),
        item.skillCount,
      ]),
      styles: { fontSize: 8, cellPadding: 2.5 },
      headStyles: { fillColor: [18, 45, 98] },
      alternateRowStyles: { fillColor: [247, 249, 253] },
    });
    doc.addPage("a4", "landscape");
    chrome.header();
    const matrixHead = ["Habilidad"];
    evaluations.forEach((item, index) => {
      matrixHead.push(item.label);
      if (index) matrixHead.push(`Δ ${index}→${index + 1}`);
    });
    matrixHead.push("Cambio total", "Pronóstico");
    doc.autoTable({
      startY: 28,
      margin: { left: 14, right: 14, bottom: 16 },
      head: [matrixHead],
      body: rows.map((row) => {
        const cells = [row.skill];
        row.values.forEach((item, index) => {
          cells.push(Number.isFinite(item.value) ? `${A.nfmt(item.value, 1)}%` : "—");
          if (index)
            cells.push(
              item.delta == null
                ? "—"
                : `${item.delta > 0 ? "+" : ""}${A.nfmt(item.delta, 1)} pp`,
            );
        });
        cells.push(A.deltaText(row.totalDelta));
        cells.push(
          Number.isFinite(row.forecast.next) ? `${A.nfmt(row.forecast.next, 1)}%` : "—",
        );
        return cells;
      }),
      styles: { fontSize: evaluations.length > 5 ? 6.2 : 7.5, cellPadding: 2 },
      headStyles: { fillColor: [18, 45, 98] },
      alternateRowStyles: { fillColor: [247, 249, 253] },
    });
    chrome.addFooters();
    doc.save(
      `Informe_habilidades_${$("#skillCourse").value}_${evaluations.length}_ensayos.pdf`.replace(
        /[^a-z0-9áéíóúñü°_.-]+/gi,
        "_",
      ),
    );
  }

  function exportPdfV2() {
    const rows = current();
    if (!rows.length) return toast("No hay datos para exportar.");
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
    const school = $("#school").value || "Establecimiento";
    const chrome = pdfChrome(doc, "LABORATORIO DE DATOS · SIMCE / PAES", school);
    const avg = A.average(rows.map((row) => row.score));
    const pass =
      (rows.filter((row) => row.score >= 230).length / rows.length) * 100;
    const progress = A.trialAverages(progressRows());
    const forecast = buildForecast();
    chrome.header(school);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(18);
    doc.text("Informe de resultados, avance y pronóstico", 14, 31);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(83, 91, 108);
    doc.text(`${$("#course").value} · ${$("#subject").value} · ${assessment}`, 14, 38);
    const cards = [
      ["RESULTADOS", String(rows.length)],
      ["PROMEDIO", A.nfmt(avg)],
      ["SOBRE 230", `${A.nfmt(pass, 1)}%`],
      [
        "PRONÓSTICO",
        Number.isFinite(forecast.scoreForecast.next)
          ? A.nfmt(forecast.scoreForecast.next)
          : "—",
      ],
    ];
    cards.forEach((card, i) => {
      const x = 14 + i * 48;
      doc.setFillColor(244, 247, 252);
      doc.roundedRect(x, 46, 43, 22, 2, 2, "F");
      doc.setFontSize(7);
      doc.setTextColor(91, 103, 124);
      doc.text(card[0], x + 4, 53);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(14);
      doc.setTextColor(18, 45, 98);
      doc.text(card[1], x + 4, 63);
      doc.setFont("helvetica", "normal");
    });
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.setTextColor(28, 35, 51);
    doc.text("Avance entre ensayos", 14, 80);
    if (progress.length) {
      const chartX = 14;
      const chartY = 86;
      const chartW = 180;
      const chartH = 38;
      const slot = chartW / progress.length;
      progress.forEach((item, i) => {
        const h = Math.max(3, Math.min(chartH, ((item.avg - 150) / 200) * chartH));
        const x = chartX + i * slot + Math.max(2, slot * 0.18);
        const w = Math.max(4, slot * 0.64);
        doc.setFillColor(47, 107, 255);
        doc.roundedRect(x, chartY + chartH - h, w, h, 1, 1, "F");
        doc.setFontSize(7);
        doc.setTextColor(28, 35, 51);
        doc.text(A.nfmt(item.avg), x + w / 2, chartY + chartH - h - 2, {
          align: "center",
        });
      });
    }
    const skillComparison = skillComparisonData();
    const forecasts = studentForecastMap(progressRows());
    doc.autoTable({
      startY: 135,
      margin: { left: 14, right: 14, top: 24, bottom: 16 },
      head: [["Prueba", "Estudiante", "Puntaje", "Nota", "Pronóstico", "Nivel"]],
      body: [...rows]
        .sort((a, b) => a.score - b.score)
        .map((row) => [
          row.evaluationName || row.assessment,
          row.name,
          A.nfmt(row.score),
          A.nfmt(A.grade(row.score), 1),
          Number.isFinite(forecasts.get(A.studentKey(row))?.next)
            ? A.nfmt(forecasts.get(A.studentKey(row)).next)
            : "—",
          A.level(row.score),
        ]),
      styles: { fontSize: 7.2, cellPadding: 2.1 },
      headStyles: { fillColor: [18, 45, 98] },
      alternateRowStyles: { fillColor: [247, 249, 253] },
      didDrawPage: (info) => {
        if (info.pageNumber > 1) chrome.header(school);
      },
    });
    if (skillComparison.rows.length) {
      doc.addPage("a4", "landscape");
      chrome.header(school);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(13);
      doc.text("Avance de habilidades entre ensayos", 14, 28);
      doc.autoTable({
        startY: 34,
        margin: { left: 14, right: 14, bottom: 16 },
        head: [["Habilidad", "Anterior", "Actual", "Variación", "Lectura"]],
        body: skillComparison.rows.map((row) => [
          row.skill,
          Number.isFinite(row.previousValue)
            ? `${A.nfmt(row.previousValue, 1)}%`
            : "Sin base",
          `${A.nfmt(row.currentValue, 1)}%`,
          A.deltaText(row.delta),
          row.delta == null
            ? "Primer registro comparable"
            : row.delta < -0.49
              ? `Descendió ${A.nfmt(Math.abs(row.delta), 1)} pp`
              : row.delta > 0.49
                ? `Mejoró ${A.nfmt(row.delta, 1)} pp`
                : "Se mantuvo estable",
        ]),
        styles: { fontSize: 9, cellPadding: 3 },
        headStyles: { fillColor: [18, 45, 98] },
        alternateRowStyles: { fillColor: [247, 249, 253] },
      });
    }
    chrome.addFooters();
    doc.save(
      `Informe_${assessment}_${$("#course").value}_${$("#evaluation").value}.pdf`.replace(
        /[^a-z0-9áéíóúñü°_-]+/gi,
        "_",
      ),
    );
  }

  function comparisonRows() {
    const type = $("#compareAssessment").value;
    const subject = $("#compareSubject").value;
    const ev = $("#compareEvaluation").value;
    const base = students.filter(
      (row) =>
        (type === "Todos" || row.assessment === type) &&
        (subject === "Todos" || row.subject === subject) &&
        (ev === "Todos" || A.evaluationLabel(row) === ev),
    );
    return A.courseSummaries(base).map((item) => ({
      Curso: item.course,
      Promedio: Number((item.avg || 0).toFixed(1)),
      Nota: Number((A.grade(item.avg) || 0).toFixed(1)),
      Aprobación: Number((item.pass || 0).toFixed(1)),
      Pronostico: Number.isFinite(item.forecast.next)
        ? Number(item.forecast.next.toFixed(1))
        : "",
      Ritmo_pts: Number(item.forecast.slope.toFixed(1)),
      Registros: item.n,
    }));
  }

  function exportCompareXlsx() {
    const data = comparisonRows();
    if (!data.length) return toast("No hay comparación para exportar.");
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data), "Comparación");
    XLSX.writeFile(
      wb,
      `Comparacion_${$("#compareAssessment").value}_${$("#compareSubject").value}.xlsx`,
    );
  }

  function exportComparePdf() {
    const data = comparisonRows();
    if (!data.length) return toast("No hay comparación para exportar.");
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF();
    const chrome = pdfChrome(doc, "Comparación de cursos", $("#school").value);
    chrome.header();
    doc.setFontSize(14);
    doc.text("Comparación de cursos y pronóstico", 14, 28);
    doc.autoTable({
      startY: 34,
      head: [Object.keys(data[0])],
      body: data.map(Object.values),
      styles: { fontSize: 8 },
      headStyles: { fillColor: [47, 107, 255] },
    });
    chrome.addFooters();
    doc.save("Comparacion_cursos.pdf");
  }

  function exportAIPdf() {
    const text = lastAIReport?.text || $("#aiOutput").innerText;
    if (!text || /Aún no hay/.test(text))
      return toast("Primero genera el plan remedial.");
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: "mm", format: "a4" });
    const report = lastAIReport || buildPlanContext();
    const aiTables = extractAITables(text).map((table) =>
      normalizeAITable(table, report),
    );
    const chrome = pdfChrome(doc, "PLAN REMEDIAL · ANÁLISIS PEDAGÓGICO", report.course);
    chrome.header();
    doc.setFont("helvetica", "bold");
    doc.setFontSize(16);
    doc.text("Plan de mejora pedagógica", 14, 31);
    doc.autoTable({
      startY: 37,
      margin: { left: 14, right: 14, bottom: 15 },
      head: [["Curso", "Evaluación", "Prueba", "Asignatura"]],
      body: [[report.course, report.assessment, report.evaluation, report.subject]],
      styles: { fontSize: 8.5, cellPadding: 2.6 },
      headStyles: { fillColor: [47, 107, 255] },
    });
    doc.autoTable({
      startY: doc.lastAutoTable.finalY + 5,
      head: [["Resultados", "Promedio", "Pronóstico", "Sobre 230"]],
      body: [[
        report.count,
        A.nfmt(report.avg),
        Number.isFinite(report.forecast?.scoreForecast?.next)
          ? A.nfmt(report.forecast.scoreForecast.next)
          : "—",
        `${report.pass}`,
      ]],
      styles: { fontSize: 9, cellPadding: 3 },
      headStyles: { fillColor: [18, 45, 98] },
    });
    for (const table of aiTables) {
      doc.addPage("a4", "landscape");
      const wide = pdfChrome(doc, "PLAN REMEDIAL · ANÁLISIS PEDAGÓGICO", table.title);
      wide.header();
      doc.setFont("helvetica", "bold");
      doc.setFontSize(13);
      doc.text(table.title, 14, 28);
      doc.autoTable({
        startY: 34,
        margin: { left: 10, right: 10, bottom: 14 },
        head: [table.header],
        body: table.rows,
        styles: {
          fontSize: table.header.length > 6 ? 7.3 : 7.6,
          cellPadding: 2.1,
          valign: "top",
          overflow: "linebreak",
        },
        headStyles: { fillColor: [18, 45, 98] },
        alternateRowStyles: { fillColor: [247, 249, 253] },
        rowPageBreak: "avoid",
        showHead: "everyPage",
      });
    }
    chrome.addFooters();
    doc.save(
      `Plan_remedial_${report.course}_${report.evaluation}.pdf`.replace(
        /[^a-z0-9áéíóúñü°_.-]+/gi,
        "_",
      ),
    );
  }

  function bind() {
    $$(".nav button").forEach(
      (button) => (button.onclick = () => setView(button.dataset.view)),
    );
    $("#accessButton").onclick = changeAccess;
    $("#savePin").onclick = saveAdminPin;
    $$("[data-test]").forEach((button) => {
      button.onclick = () => {
        if (button.disabled) return;
        $$("[data-test]").forEach((el) => el.classList.remove("on"));
        button.classList.add("on");
        assessment = button.dataset.test;
        invalidate();
        updateEvaluationOptions();
        render();
      };
    });
    $("#pick").onclick = () => $("#files").click();
    $("#pickSkills").onclick = () => $("#files").click();
    $("#drop").onclick = () => $("#files").click();
    $("#files").onchange = (event) => loadFiles([...event.target.files]);
    $("#drop").ondragover = (event) => {
      event.preventDefault();
      event.currentTarget.classList.add("drag");
    };
    $("#drop").ondragleave = (event) =>
      event.currentTarget.classList.remove("drag");
    $("#drop").ondrop = (event) => {
      event.preventDefault();
      event.currentTarget.classList.remove("drag");
      loadFiles([...event.dataTransfer.files]);
    };
    $("#course").onchange = () => {
      invalidate();
      updateEvaluationOptions();
      render();
    };
    $("#subject").onchange = () => {
      invalidate();
      updateEvaluationOptions();
      render();
    };
    $("#evaluation").onchange = () => {
      invalidate();
      render();
    };
    ["#skillLevel", "#skillCourse", "#skillSubject", "#skillAssessment"].forEach(
      (selector) => {
        $(selector).onchange = () => {
          cache.skillKey = "";
          cache.multiKey = "";
          refreshSkillReportFilters();
          renderSkills();
        };
      },
    );
    $("#skillSort").onchange = () => {
      cache.skillKey = "";
      cache.multiKey = "";
      renderSkills();
    };
    $("#compareAssessment").onchange = renderCompare;
    $("#compareSubject").onchange = renderCompare;
    $("#compareEvaluation").onchange = renderCompare;
    $("#school").oninput = (event) => {
      $("#schoolTop").textContent = event.target.value;
      localStorage.setItem("simcePaesSchool", event.target.value);
    };
    $("#api").value = sessionStorage.getItem("simceOpenRouterKey") || "";
    $("#api").oninput = (event) =>
      sessionStorage.setItem("simceOpenRouterKey", event.target.value);
    $("#model").value =
      localStorage.getItem("simceOpenRouterModel") || $("#model").value;
    $("#model").onchange = (event) =>
      localStorage.setItem("simceOpenRouterModel", event.target.value);
    $("#logoBtn").onclick = () => $("#logoFile").click();
    $("#logoFile").onchange = (event) => {
      const file = event.target.files[0];
      if (!file) return;
      if (file.size > 2e6) return toast("El logo supera 2 MB.");
      const reader = new FileReader();
      reader.onload = () => {
        ["#brandLogo", "#topLogo", "#logoPreview"].forEach(
          (selector) => ($(selector).src = reader.result),
        );
        localStorage.setItem("simcePaesLogo", reader.result);
      };
      reader.readAsDataURL(file);
    };
    $("#testAI").onclick = testAI;
    $("#runAI").onclick = runAI;
    $("#rerun").onclick = runAI;
    $("#exportXlsx").onclick = exportXlsx;
    $("#exportPdf").onclick = exportPdfV2;
    $("#exportCompareXlsx").onclick = exportCompareXlsx;
    $("#exportComparePdf").onclick = exportComparePdf;
    $("#exportSkillXlsx").onclick = exportSkillReportXlsx;
    $("#exportSkillPdf").onclick = exportSkillReportPdf;
    $("#exportAIPdf").onclick = exportAIPdf;
    $("#exportAI").onclick = () =>
      download(
        `Informe_${assessment}_${$("#subject").value}_${new Date().toISOString().slice(0, 10)}.html`,
        `<!doctype html><html lang="es"><meta charset="utf-8"><title>Plan de mejora pedagógica</title><style>body{font:14px/1.65 Arial,sans-serif;max-width:950px;margin:38px auto;padding:0 24px;color:#1c2333;background:#f4f7fb}header{background:#122d62;color:white;padding:25px;border-radius:14px}h1{margin:0 0 6px}.meta{display:grid;grid-template-columns:repeat(4,1fr);gap:9px;margin:16px 0}.meta div,.planSection{background:white;border:1px solid #dfe6f1;border-radius:12px;padding:15px}.planSection{margin:12px 0}.planSection h2{color:#122d62}.planTable{width:100%;border-collapse:collapse;font-size:11px}.planTable th{background:#122d62;color:white;text-align:left;padding:8px}.planTable td{padding:8px;border-bottom:1px solid #e6ebf3}</style><header><h1>Plan de mejora pedagógica</h1><div>${escapeHtml($("#school").value)}</div></header><div class="meta"><div><small>Curso</small><b>${escapeHtml($("#course").value)}</b></div><div><small>Evaluación</small><b>${escapeHtml(assessment)}</b></div><div><small>Prueba</small><b>${escapeHtml($("#evaluation").value)}</b></div><div><small>Asignatura</small><b>${escapeHtml($("#subject").value)}</b></div></div>${$("#aiOutput").innerHTML}<footer>Generado con SIMCE·PAES Insight · © Gabriel Eduardo Bocaz Salamanca</footer></html>`,
        "text/html",
      );
    $("#exportData").onclick = () =>
      download(
        `Respaldo_SIMCE_PAES_${new Date().toISOString().slice(0, 10)}.json`,
        JSON.stringify(
          {
            version: 5,
            exportedAt: new Date().toISOString(),
            school: $("#school").value,
            students,
            skillResults,
          },
          null,
          2,
        ),
        "application/json",
      );
    $("#importData").onclick = () => $("#backupFile").click();
    $("#backupFile").onchange = async (event) => {
      try {
        const payload = JSON.parse(await event.target.files[0].text());
        if (!Array.isArray(payload.students)) throw Error();
        students = payload.students
          .map((row) => ({
            ...row,
            course: A.resolveCourse(row.source, row.course),
            assessment: row.assessment || A.detectAssessment(row.source || ""),
            subject: row.subject || A.detectSubject(row.source || ""),
          }))
          .filter(A.isEligibleTrial);
        skillResults = Array.isArray(payload.skillResults)
          ? payload.skillResults.filter(A.isEligibleTrial)
          : [];
        recomputePrevious();
        $("#school").value = payload.school || $("#school").value;
        $("#schoolTop").textContent = $("#school").value;
        saveData();
        refreshCourses();
        toast("Respaldo importado correctamente.");
      } catch {
        toast("El respaldo JSON no es válido.");
      }
    };
    $("#clearData").onclick = () => {
      if (confirm("¿Eliminar todos los resultados guardados en este navegador?")) {
        students = [];
        skillResults = [];
        localStorage.removeItem("simcePaesData");
        localStorage.removeItem("simcePaesSkills");
        refreshCourses();
        toast("Historial eliminado.");
      }
    };
  }

  function init() {
    const logo = localStorage.getItem("simcePaesLogo") || DEFAULT_LOGO;
    ["#brandLogo", "#topLogo", "#logoPreview"].forEach(
      (selector) => ($(selector).src = logo),
    );
    const savedSchool = localStorage.getItem("simcePaesSchool");
    if (savedSchool) {
      $("#school").value = savedSchool;
      $("#schoolTop").textContent = savedSchool;
    }
    $("#year").textContent = new Date().getFullYear();
    students = loadSaved();
    skillResults = loadSavedSkills();
    recomputePrevious();
    bind();
    refreshCourses();
    applyRole();
  }

  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", init);
  else init();
})();
