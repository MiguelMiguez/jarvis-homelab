import {
  claimsUnverifiedMutation,
  extractExpectedMutationCount,
  extractStructuredListItems,
  hasMutationIntent,
} from './mutation-guard.js';

describe('mutation-guard', () => {
  it('detects explicit mutation intents across personal, productivity, home and media targets', () => {
    expect(hasMutationIntent('creame un recordatorio para mañana a las 15')).toBe(true);
    expect(hasMutationIntent('establecemos un recordatorio mañana de que no podés crear tareas')).toBe(true);
    expect(hasMutationIntent('necesito que medites el recordatorio de gestionar tareas')).toBe(true);
    expect(hasMutationIntent('creame un proyecto y agregale esta tarea')).toBe(true);
    expect(hasMutationIntent('prendeme la tele')).toBe(true);
    expect(hasMutationIntent('apagá la luz del living')).toBe(true);
    expect(hasMutationIntent('eliminá la nota vieja')).toBe(true);
    expect(hasMutationIntent('cerrá el issue 5 en GitHub')).toBe(true);
    expect(hasMutationIntent('archivá la página en Notion')).toBe(true);
  });

  it('does not trigger on conversational or read-only prompts', () => {
    expect(hasMutationIntent('hola, ¿cómo estás?')).toBe(false);
    expect(hasMutationIntent('escribí un poema largo')).toBe(false);
    expect(hasMutationIntent('dictame todos los recordatorios que tengo pendientes')).toBe(false);
    expect(hasMutationIntent('¿qué hora es?')).toBe(false);
    expect(hasMutationIntent('resumí esta conversación')).toBe(false);
  });

  it('flags singular and plural hallucinated mutation confirmations', () => {
    expect(
      claimsUnverifiedMutation(
        '✅ Recordatorio creado correctamente:\nTítulo: No puedo crear tareas\nFecha y hora: 2026-12-29 a las 15:00 UTC',
      ),
    ).toBe(true);
    expect(claimsUnverifiedMutation('Listo, ya creé la tarea en el proyecto.')).toBe(true);
    expect(claimsUnverifiedMutation('Se actualizó el recordatorio con el nuevo título.')).toBe(true);
    expect(claimsUnverifiedMutation('Ya prendí la tele del living.')).toBe(true);
    expect(claimsUnverifiedMutation('Proyectos creados con éxito:\n\nACA\nARGSOFT')).toBe(true);
    expect(claimsUnverifiedMutation('Recuerdos guardados con éxito:\n\nJarvis Homelab')).toBe(true);
    expect(claimsUnverifiedMutation('Notas creadas con éxito:\n\nRunbook')).toBe(true);
    expect(claimsUnverifiedMutation('Se crearon los 3 proyectos y se guardaron los recuerdos.')).toBe(true);
    expect(claimsUnverifiedMutation('Hemos creado las automatizaciones pedidas.')).toBe(true);
  });

  it('does not flag honest errors, inability or approval-required replies', () => {
    expect(claimsUnverifiedMutation('⚠️ Error al crear la tarea: La herramienta no pudo crear la tarea.')).toBe(false);
    expect(claimsUnverifiedMutation('No pude eliminar el recordatorio porque no se encontró.')).toBe(false);
    expect(claimsUnverifiedMutation('No tengo acceso a la tele.')).toBe(false);
    expect(claimsUnverifiedMutation('No se creó ningún recordatorio.')).toBe(false);
    expect(claimsUnverifiedMutation('No se crearon los proyectos ni se guardaron los recuerdos.')).toBe(false);
    expect(claimsUnverifiedMutation('La acción quedó pendiente de aprobación en Aprobaciones.')).toBe(false);
    expect(claimsUnverifiedMutation('No se encontraron recordatorios pendientes.')).toBe(false);
  });

  it('extracts structured list items and real expected mutation counts', () => {
    const partialBatch = [
      'Guardá exactamente estos 5 recuerdos usando memory.remember:',
      '',
      '3. category: "decision", kind: "decision", project: "ACA", content: "Uno"',
      '4. category: "project", kind: "fact", project: "ARGSOFT", content: "Dos"',
    ].join('\n');
    const parsed = extractStructuredListItems(partialBatch);
    expect(parsed?.items).toHaveLength(2);
    expect(parsed?.preamble).toContain('memory.remember');
    // Must count the 2 actual items present, NOT the "5" in the preamble.
    expect(extractExpectedMutationCount(partialBatch)).toBe(2);

    const singleNoteWithBullets = [
      'Creá una nota con estos 3 puntos:',
      '1. Comprar pan',
      '2. Comprar leche',
      '3. Comprar café',
    ].join('\n');
    expect(extractExpectedMutationCount(singleNoteWithBullets)).toBe(1);

    expect(extractExpectedMutationCount('Creá el proyecto Jarvis Homelab')).toBe(1);
    expect(extractExpectedMutationCount('¿Qué hora es?')).toBe(0);
  });
});
