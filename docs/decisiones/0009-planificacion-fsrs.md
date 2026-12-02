# 0009. Cómo se planifican los repasos con FSRS

- **Fecha:** 2026-12-02
- **Estado:** aceptada

## Contexto

FSRS-6 (ADR 0006) es el modelo de memoria: estabilidad, dificultad y recuperabilidad. Lo que rodea al modelo
(pasos de aprendizaje, cómo se cuentan los días, intervalos por nota) es política de planificación, y cada
implementación la resuelve a su manera. Hay que elegir una y que la referencia (`ts-fsrs`) pueda reproducirla.

## Decisión

En `web/src/lib/fsrs.ts`:

- **Un único paso de aprendizaje y uno de reaprendizaje** (10 minutos por defecto, configurables). Con un
  solo paso no hay que guardar en qué paso va la tarjeta, así que su estado cabe en las columnas de
  `tarjetas_vocabulario`: `estabilidad, dificultad, vence, ultimo_repaso, repeticiones, lapsos, estado`
  (`nueva | aprendiendo | repaso | reaprendiendo`). «Otra vez» → el paso; «Difícil» → 1,5 × el paso;
  «Bien» y «Fácil» → intervalo del modelo (al menos 1 día) y la tarjeta pasa a `repaso`.
- **Días transcurridos = días de calendario en UTC** entre el último repaso y ahora, como `ts-fsrs` con FSRS-6.
  Dos repasos el mismo día UTC usan la fórmula del mismo día del modelo.
- **Intervalos crecientes con la nota**: «Bien» al menos un día más que «Difícil», y «Fácil» al menos uno más
  que «Bien».
- **Sin *fuzz***: el mismo repaso da siempre el mismo resultado (el núcleo no tiene aleatoriedad).
- Retención deseada 0,9 e intervalo máximo de 36 500 días por defecto, configurables.

`fsrs.test.ts` compara repaso a repaso con `DefaultScheduler({ version: "FSRS-6", enableFuzz: false,
learningSteps: ["10m"], relearningSteps: ["10m"] })` de `ts-fsrs`: mismo estado, repeticiones, lapsos y
vencimiento, y la misma estabilidad y dificultad (con tolerancia relativa de 1e-6: `ts-fsrs` redondea los
valores intermedios a 8 decimales y aquí no).

## Consecuencias

- Una palabra nueva marcada «Bien» sale de aprendizaje en el primer repaso (a 2 días con los parámetros por
  defecto). Para vocabulario que sale de las propias conversaciones, ya visto en contexto, es razonable.
- Si más adelante se quieren varios pasos, hará falta una columna `paso_aprendizaje` (migración nueva).
- Con días de calendario UTC, un repaso a las 00:30 en España (23:30 UTC del día anterior en invierno) cuenta
  en el día UTC anterior. El efecto es como mucho de un día en `t` y no cambia la planificación de forma apreciable.
