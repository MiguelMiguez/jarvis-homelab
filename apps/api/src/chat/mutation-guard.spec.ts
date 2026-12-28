import { claimsUnverifiedMutation, hasMutationIntent } from './mutation-guard.js';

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

  it('flags hallucinated mutation confirmations', () => {
    expect(
      claimsUnverifiedMutation(
        '✅ Recordatorio creado correctamente:\nTítulo: No puedo crear tareas\nFecha y hora: 2026-12-29 a las 15:00 UTC',
      ),
    ).toBe(true);
    expect(claimsUnverifiedMutation('Listo, ya creé la tarea en el proyecto.')).toBe(true);
    expect(claimsUnverifiedMutation('Se actualizó el recordatorio con el nuevo título.')).toBe(true);
    expect(claimsUnverifiedMutation('Ya prendí la tele del living.')).toBe(true);
  });

  it('does not flag honest errors, inability or approval-required replies', () => {
    expect(claimsUnverifiedMutation('⚠️ Error al crear la tarea: La herramienta no pudo crear la tarea.')).toBe(false);
    expect(claimsUnverifiedMutation('No pude eliminar el recordatorio porque no se encontró.')).toBe(false);
    expect(claimsUnverifiedMutation('No tengo acceso a la tele.')).toBe(false);
    expect(claimsUnverifiedMutation('No se creó ningún recordatorio.')).toBe(false);
    expect(claimsUnverifiedMutation('La acción quedó pendiente de aprobación en Aprobaciones.')).toBe(false);
    expect(claimsUnverifiedMutation('No se encontraron recordatorios pendientes.')).toBe(false);
  });
});
