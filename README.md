# SIMCE·PAES Insight

Plataforma local de análisis de ensayos SIMCE y PAES. Los archivos se procesan en el computador; los resultados quedan en el navegador.

## Cómo usarla

1. Abra `index.html` en el navegador (no requiere servidor).
2. En modo Administrador, cargue Excel o PDF de ensayos SIMCE/PAES.
3. Filtre por curso, asignatura y ensayo.
4. Revise el dashboard, el **pronóstico** del siguiente ensayo y el informe de habilidades.
5. Genere el plan remedial: se arma con habilidades y promedios del curso. Si configura OpenRouter, la IA lo redacta como informe docente.

## Qué hay en esta versión

- Pronóstico del siguiente ensayo a partir de la tendencia real (no inventa puntajes).
- Plan remedial basado en habilidades, promedios de curso y proyección.
- Renderizado solo de la vista activa y caché de cálculos para ganar rapidez.
- Lógica analítica extraída en `js/analytics.js` (también se puede probar con Node).

## Pruebas

```bash
node test/analytics.test.js
```

Diseñado y desarrollado por Gabriel Eduardo Bocaz Salamanca.
