"use strict";

const assert = require("assert");
const A = require("../js/analytics.js");

assert.strictEqual(A.canonicalSkill("Resolver problemas matemáticos"), "Resolver problemas");
assert.strictEqual(A.canonicalSkill("Modelamiento matemático"), "Modelar");
assert.strictEqual(A.canonicalSkill("Tema libre"), "");

assert.strictEqual(A.normalizeCourse("Informe 2° Medio A SIMCE"), "2° Medio A");
assert.strictEqual(A.courseLevelName("II Medio B"), "II Medio");
assert.strictEqual(A.detectSubject("Ensayo PAES Matemática M1"), "Matemática M1");
assert.strictEqual(A.detectAssessment("Ensayo 3 SIMCE Lenguaje"), "SIMCE");
assert.equal(A.isEligibleTrial("Ensayo 2 SIMCE Matemática"), true);
assert.equal(A.isEligibleTrial("Evaluación diagnóstica SIMCE"), false);
assert.equal(A.isEligibleTrial("Prueba común de unidad"), false);

assert.ok(Math.abs(A.grade(230) - 4) < 0.01);
assert.strictEqual(A.level(190), "Insuficiente");
assert.strictEqual(A.level(240), "Adecuado");

assert.strictEqual(A.average([10, 20, 30]), 20);
assert.strictEqual(A.average([]), null);

const up = A.linearForecast([200, 210, 220]);
assert.ok(up.slope > 9 && up.slope < 11);
assert.ok(up.next > 228 && up.next < 232);
assert.strictEqual(up.confidence, "media");

const projected = A.projectScore([400, 410]);
assert.strictEqual(projected.next, 350);

const rates = A.projectRate([40, 50, 60]);
assert.ok(rates.next > 69 && rates.next < 71);

assert.strictEqual(A.deltaText(-3.2), "-3,2 pp");
assert.strictEqual(A.nfmt(230.4, 0), "230");
assert.strictEqual(A.riskLabel(210, 205), "Media");
assert.strictEqual(A.riskLabel(210, 235), "En salida");

const trials = A.trialAverages([
  { course: "II Medio A", score: 200, evaluationName: "Ensayo 1 SIMCE", evaluationDate: "2026-03-01", assessment: "SIMCE" },
  { course: "II Medio A", score: 220, evaluationName: "Ensayo 1 SIMCE", evaluationDate: "2026-03-01", assessment: "SIMCE" },
  { course: "II Medio A", score: 240, evaluationName: "Ensayo 2 SIMCE", evaluationDate: "2026-05-01", assessment: "SIMCE" },
]);
assert.strictEqual(trials.length, 2);
assert.strictEqual(trials[0].avg, 210);
assert.strictEqual(trials[1].avg, 240);

const bands = A.bandCounts([{ score: 180 }, { score: 210 }, { score: 250 }, { score: 300 }]);
assert.deepStrictEqual(bands, {
  insufficient: 1,
  elemental: 1,
  adequate: 1,
  advanced: 1,
  total: 4,
});

console.log("analytics.test.js: ok");
