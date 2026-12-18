# ADR-0001: Registrar decisiones con ADR

- Estado: Aceptada
- Fecha: 2026-12-18

## Contexto
Proyecto personal de largo plazo, mantenido por una persona con apoyo de agentes de IA.
Sin registro, las razones de cada elección se pierden y los agentes tienden a agregar
tecnologías innecesarias.

## Decisión
Usar ADRs en Markdown en `docs/decisions/`, numerados, con alternativas, ventajas y
desventajas. Toda tecnología nueva requiere un ADR (regla en `CLAUDE.md`).

## Alternativas consideradas
- Wiki externa: separa la documentación del código.
- Sin registro formal: rápido, pero sin trazabilidad.

## Ventajas
- Versionado junto al código; legible por humanos y agentes.

## Desventajas / riesgos
- Requiere disciplina para mantenerlos al día.

## Consecuencias
Los agentes deben consultar y respetar los ADR aceptados.
