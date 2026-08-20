/**
 * Funciones puras de SIMCE·PAES Insight.
 * Se usan en el navegador y en pruebas Node.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.SimceAnalytics = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const SKILL_ALIASES = [
    [/resolver/i, "Resolver problemas"],
    [/modelar|modelamiento/i, "Modelar"],
    [/representar/i, "Representar"],
    [/argumentar|comunicar/i, "Argumentar y comunicar"],
    [/localizar/i, "Localizar información"],
    [/interpretar|relacionar/i, "Interpretar y relacionar"],
    [/reflexionar|evaluar/i, "Reflexionar y evaluar"],
    [/analizar evidencia/i, "Analizar evidencia"],
    [/investigar/i, "Investigar"],
  ];

  const COURSE_COLORS = [
    "#2f6bff",
    "#ef8b2c",
    "#7657c8",
    "#16836f",
    "#c24e70",
    "#52627b",
    "#8fcf3f",
    "#d65f91",
  ];

  function nfmt(n, d = 0) {
    if (!Number.isFinite(Number(n))) return "—";
    return Number(n).toLocaleString("es-CL", {
      minimumFractionDigits: d,
      maximumFractionDigits: d,
    });
  }

  function grade(score) {
    const s = Number(score);
    if (!Number.isFinite(s)) return null;
    return Math.max(
      1,
      Math.min(
        7,
        s <= 230
          ? 1 + ((Math.max(150, s) - 150) / 80) * 3
          : 4 + ((Math.min(350, s) - 230) / 120) * 3,
      ),
    );
  }

  function level(score) {
    const s = Number(score);
    if (!Number.isFinite(s)) return "Sin dato";
    if (s >= 280) return "Avanzado";
    if (s >= 230) return "Adecuado";
    if (s >= 200) return "Elemental";
    return "Insuficiente";
  }

  function average(values) {
    const valid = (values || []).map(Number).filter(Number.isFinite);
    if (!valid.length) return null;
    return valid.reduce((sum, value) => sum + value, 0) / valid.length;
  }

  function clamp(value, min, max) {
    if (!Number.isFinite(value)) return null;
    return Math.min(max, Math.max(min, value));
  }

  function colorOf(name, palette = COURSE_COLORS) {
    const text = String(name || "");
    let hash = 0;
    for (let i = 0; i < text.length; i++) hash += text.charCodeAt(i);
    return palette[Math.abs(hash) % palette.length];
  }

  function deltaText(value, unit = "pp") {
    if (!Number.isFinite(value)) return "—";
    return `${value > 0 ? "+" : ""}${nfmt(value, 1)} ${unit}`;
  }

  function evaluationOrder(row) {
    const n = String(row?.evaluationName || row?.label || "").match(
      /(?:ensayo|simce|paes|prueba)\s*(\d+)/i,
    );
    return n ? Number(n[1]) : 999;
  }

  function formatDate(value) {
    if (!value) return "";
    const date = new Date(`${value}T12:00:00`);
    return Number.isNaN(date.getTime())
      ? String(value)
      : date.toLocaleDateString("es-CL");
  }

  function evaluationLabel(row) {
    const name = row?.evaluationName || row?.assessment || "Prueba";
    const date = row?.evaluationDate ? formatDate(row.evaluationDate) : "";
    return date ? `${name} · ${date}` : name;
  }

  function cleanTrialName(value, type = "") {
    const text = String(value || "")
      .replace(/\.pdf$/i, "")
      .replace(/^Informe\s+grupal\s*[-–:]?\s*/i, "")
      .replace(/\s+/g, " ")
      .trim();
    const match = text.match(/Ensayo\s*(?:N[°º.]?\s*)?(\d+)\s*(SIMCE|PAES)?/i);
    return match
      ? `Ensayo ${match[1]} ${(match[2] || type).toUpperCase()}`.trim()
      : text || type || "Ensayo";
  }

  function courseLevelName(course) {
    const match = String(course || "").match(
      /((?:I{1,3}|IV|V|VI|VII|VIII|\d{1,2})[°º]?\s*(?:Medio|B[aá]sico))/i,
    );
    return match
      ? match[1].replace(/\s+/g, " ").trim()
      : "Nivel sin identificar";
  }

  function normalizeCourse(text) {
    let match = String(text).match(
      /(?:^|[^A-ZÁÉÍÓÚÑ])((?:I{1,3}|IV|V|VI|VII|VIII|\d{1,2})[°º]?\s*(?:Medio|B[aá]sico))\s*([A-Z])(?=\s|[-_().]|$)/i,
    );
    if (match)
      return `${match[1].replace(/\s+/g, " ").trim()} ${match[2].toUpperCase()}`;
    match = String(text).match(
      /((?:I{1,3}|IV|V|VI|VII|VIII|\d{1,2})[°º]?\s*(?:Medio|B[aá]sico))/i,
    );
    return match
      ? match[1].replace(/\s+/g, " ").trim()
      : "Curso sin identificar";
  }

  function resolveCourse(source, course) {
    const fromSource = normalizeCourse(source);
    return fromSource === "Curso sin identificar"
      ? normalizeCourse(course)
      : fromSource;
  }

  function detectSubject(text) {
    const value = String(text || "");
    if (/matem[aá]tica\s*2|\bM2\b/i.test(value)) return "Matemática M2";
    if (/matem[aá]tica\s*1|\bM1\b/i.test(value)) return "Matemática M1";
    if (/ciencia|biolog|qu[ií]mica|f[ií]sica/i.test(value)) return "Ciencias";
    if (/historia|sociedad|ciudadan/i.test(value)) return "Historia";
    if (/leng|lect|comprensi/i.test(value)) return "Comprensión lectora";
    if (/matem/i.test(value)) return "Matemática";
    return "Otra asignatura";
  }

  function detectAssessment(text) {
    const value = String(text || "");
    if (/paes/i.test(value)) return "PAES";
    if (/simce/i.test(value)) return "SIMCE";
    return "Prueba";
  }

  function isEligibleTrial(itemOrText) {
    const text =
      typeof itemOrText === "string"
        ? itemOrText
        : [
            itemOrText?.assessment,
            itemOrText?.evaluationName,
            itemOrText?.source,
            itemOrText?.sourceSheet,
          ].join(" ");
    const type = detectAssessment(text);
    if (!/^(SIMCE|PAES)$/.test(type)) return false;
    if (/diagn[oó]stic|evaluaci[oó]n diagn[oó]stica/i.test(text)) return false;
    return (
      /ensayo/i.test(text) ||
      /\b(?:simce|paes)\s*(?:n[°º.]?\s*)?\d+\b/i.test(text)
    );
  }

  function canonicalSkill(text) {
    const value = String(text || "")
      .replace(/\s+/g, " ")
      .trim();
    for (const [pattern, label] of SKILL_ALIASES) {
      if (pattern.test(value)) return label;
    }
    return "";
  }

  function detectDate(text, lastModified) {
    let match = String(text).match(/(20\d{2})[-_.](\d{1,2})[-_.](\d{1,2})/);
    if (match)
      return `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
    match = String(text).match(/(\d{1,2})[-_.](\d{1,2})[-_.](20\d{2})/);
    if (match)
      return `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}`;
    return lastModified
      ? new Date(lastModified).toISOString().slice(0, 10)
      : "";
  }

  function linearForecast(values) {
    const ys = (values || []).map(Number).filter(Number.isFinite);
    const n = ys.length;
    if (!n) {
      return {
        next: null,
        slope: 0,
        r2: null,
        intercept: null,
        samples: 0,
        last: null,
        confidence: "sin datos",
      };
    }
    if (n === 1) {
      return {
        next: ys[0],
        slope: 0,
        r2: null,
        intercept: ys[0],
        samples: 1,
        last: ys[0],
        confidence: "línea base",
      };
    }
    let sumX = 0;
    let sumY = 0;
    let sumXY = 0;
    let sumXX = 0;
    for (let i = 0; i < n; i++) {
      sumX += i;
      sumY += ys[i];
      sumXY += i * ys[i];
      sumXX += i * i;
    }
    const denom = n * sumXX - sumX * sumX;
    const slope = denom ? (n * sumXY - sumX * sumY) / denom : 0;
    const intercept = (sumY - slope * sumX) / n;
    const next = intercept + slope * n;
    const meanY = sumY / n;
    let ssTot = 0;
    let ssRes = 0;
    for (let i = 0; i < n; i++) {
      const predicted = intercept + slope * i;
      ssTot += (ys[i] - meanY) ** 2;
      ssRes += (ys[i] - predicted) ** 2;
    }
    const r2 = ssTot ? 1 - ssRes / ssTot : 1;
    const confidence =
      n >= 4 && r2 >= 0.6 ? "alta" : n >= 3 && r2 >= 0.35 ? "media" : "baja";
    return {
      next,
      slope,
      r2,
      intercept,
      samples: n,
      last: ys[n - 1],
      confidence,
    };
  }

  function projectScore(values, min = 150, max = 350) {
    const forecast = linearForecast(values);
    return {
      ...forecast,
      next: clamp(forecast.next, min, max),
    };
  }

  function projectRate(values) {
    const forecast = linearForecast(values);
    return {
      ...forecast,
      next: clamp(forecast.next, 0, 100),
    };
  }

  function weightedMean(items) {
    const rows = (items || []).filter((item) =>
      Number.isFinite(Number(item.value)),
    );
    const weight = rows.reduce(
      (sum, item) => sum + Math.max(1, Number(item.weight) || 1),
      0,
    );
    if (!weight) return null;
    return (
      rows.reduce(
        (sum, item) =>
          sum + Number(item.value) * Math.max(1, Number(item.weight) || 1),
        0,
      ) / weight
    );
  }

  function studentKey(row) {
    return [
      row.course,
      row.subject,
      row.assessment,
      String(row.name || "")
        .replace(/\s+/g, " ")
        .trim()
        .toLocaleLowerCase("es"),
    ].join("|");
  }

  function rowIdentity(row) {
    return [
      row.source,
      row.evaluationName || "",
      row.evaluationDate || "",
      row.name,
      row.score,
      row.course,
      row.subject,
    ].join("|");
  }

  function skillIdentity(row) {
    return [
      row.source,
      row.evaluationName || "",
      row.evaluationDate || "",
      row.course,
      row.subject,
      row.skill,
    ].join("|");
  }

  function compareTrials(a, b) {
    return (
      String(a?.evaluationDate || a?.date || "").localeCompare(
        String(b?.evaluationDate || b?.date || ""),
      ) ||
      evaluationOrder(a) - evaluationOrder(b) ||
      String(a?.evaluationName || a?.label || "").localeCompare(
        String(b?.evaluationName || b?.label || ""),
        "es",
      )
    );
  }

  function groupBy(rows, keyFn) {
    const map = new Map();
    (rows || []).forEach((row) => {
      const key = keyFn(row);
      const list = map.get(key);
      if (list) list.push(row);
      else map.set(key, [row]);
    });
    return map;
  }

  function trialAverages(rows) {
    const groups = groupBy(rows || [], evaluationLabel);
    return [...groups.entries()]
      .map(([label, items]) => {
        const sample = items[0];
        const scores = items.map((row) => Number(row.score));
        const avg = average(scores);
        const pass =
          (items.filter((row) => Number(row.score) >= 230).length /
            (items.length || 1)) *
          100;
        return {
          label,
          name: sample?.evaluationName || sample?.assessment || label,
          date: sample?.evaluationDate || "",
          order: evaluationOrder(sample),
          n: items.length,
          avg,
          pass,
          scores,
        };
      })
      .sort(compareTrials);
  }

  function courseSummaries(rows) {
    const groups = groupBy(rows || [], (row) => row.course);
    return [...groups.entries()]
      .map(([course, items]) => {
        const trials = trialAverages(items);
        const forecast = projectScore(trials.map((item) => item.avg));
        const passForecast = projectRate(trials.map((item) => item.pass));
        const latest = trials.at(-1);
        return {
          course,
          n: items.length,
          avg: latest?.avg ?? average(items.map((row) => row.score)),
          pass: latest?.pass ?? null,
          trials,
          forecast,
          passForecast,
        };
      })
      .sort((a, b) => (b.avg || 0) - (a.avg || 0));
  }

  function bandCounts(rows) {
    const list = rows || [];
    return {
      insufficient: list.filter((row) => Number(row.score) < 200).length,
      elemental: list.filter(
        (row) => Number(row.score) >= 200 && Number(row.score) < 230,
      ).length,
      adequate: list.filter(
        (row) => Number(row.score) >= 230 && Number(row.score) < 280,
      ).length,
      advanced: list.filter((row) => Number(row.score) >= 280).length,
      total: list.length,
    };
  }

  function riskLabel(score, projected) {
    const current = Number(score);
    const next = Number.isFinite(projected) ? projected : current;
    if (next < 200) return "Alta";
    if (next < 230) return "Media";
    if (current < 230 && next >= 230) return "En salida";
    return "Monitorear";
  }

  return {
    COURSE_COLORS,
    nfmt,
    grade,
    level,
    average,
    clamp,
    colorOf,
    deltaText,
    evaluationOrder,
    evaluationLabel,
    formatDate,
    cleanTrialName,
    courseLevelName,
    normalizeCourse,
    resolveCourse,
    detectSubject,
    detectAssessment,
    isEligibleTrial,
    canonicalSkill,
    detectDate,
    linearForecast,
    projectScore,
    projectRate,
    weightedMean,
    studentKey,
    rowIdentity,
    skillIdentity,
    compareTrials,
    groupBy,
    trialAverages,
    courseSummaries,
    bandCounts,
    riskLabel,
  };
});
