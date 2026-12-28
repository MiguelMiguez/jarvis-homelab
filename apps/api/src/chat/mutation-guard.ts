function normalizeForGuard(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Verbs that express creating/mutating/deleting/controlling state when combined with a known
 * entity or device target. Conversational requests like "escribí un poema" or "resumí esto"
 * must NOT match.
 */
const MUTATION_VERB_RE =
  /\b(crea|creame|create|crear|agrega|agregame|agregale|anade|anadir|edita|editame|medites|modifica|modificame|actualiza|actualizame|renombra|cambia|cambiame|elimina|eliminame|borra|borrame|quita|quitame|completa|completame|marca|marcame|programa|programame|establece|establecemos|fija|agenda|agendame|recorda|recordame|acordame|acordate|guarda|guardame|subi|subime|archiva|archivame|cerra|cerrame|prende|prendeme|enciende|encendeme|encender|prender|apaga|apagame|apagar|pausa|pausame|reproduci|pone|poneme|cancela|cancelame|detene|detener|reinicia|reiniciame|manda|mandame|envia|enviame|notifica|notificame|avisa|avisame|olvida|olvidate)\b/;

const MUTATION_TARGET_RE =
  /\b(recordatorio|recordatorios|recordadorio|recordadorios|tarea|tareas|proyecto|proyectos|nota|notas|recuerdo|recuerdos|memoria|automatizacion|automatizaciones|rutina|evento|calendario|agenda|pagina|notion|issue|pull request|tele|tv|televisor|luz|luces|aire|ventilador|enchufe|escena|script|spotify|musica|cancion|descarga|descargas|contenedor|servicio|backup|gaming|notificacion|ntfy)\b/;

/** Negation/error indicators that mean a reply is reporting failure or inability, NOT false success. */
const NEGATION_OR_ERROR_RE =
  /\b(no se pudo|no pude|no puedo|no se creo|no se actualizo|no se modifico|no se edito|no se elimino|no se borro|no se completo|no se guardo|no se ejecuto|no se encontro|no encontre|no tengo acceso|no tengo permisos|error al|fallo|no he creado|no he actualizado|no he eliminado|no cree|no actualice|no elimine|pendiente de aprobacion|aprobaciones|requiere aprobacion|no esta configurad[oa])\b/;

/** Explicit claims that a write/mutation/control action already succeeded in this turn. */
const POSITIVE_MUTATION_CLAIM_RE =
  /\b((?:recordatorio|tarea|proyecto|nota|recuerdo|automatizacion|evento|pagina|issue|notificacion)\s+(?:cread[oa]|actualizad[oa]|modificad[oa]|editad[oa]|eliminad[oa]|borrad[oa]|completad[oa]|guardad[oa]|agregad[oa]|archivad[oa]|enviad[oa]|programad[oa])|(?:cread[oa]|actualizad[oa]|modificad[oa]|editad[oa]|eliminad[oa]|borrad[oa]|completad[oa]|guardad[oa]|agregad[oa]|archivad[oa]|enviad[oa]|programad[oa]|establecid[oa]|renombrad[oa])\s+(?:correctamente|con exito|exitosamente)|se\s+(?:creo|actualizo|modifico|edito|elimino|borro|completo|guardo|agrego|archivo|envio|programo|renombro|encendio|prendio|apago|cancelo|reinicio)|(?:he|ya)\s+(?:creado|actualizado|modificado|editado|eliminado|borrado|completado|guardado|agregado|archivado|enviado|programado|renombrado|encendido|prendido|apagado|cancelado|reiniciado)|ya\s+(?:cree|actualice|modifique|edite|elimine|borre|complete|guarde|agregue|archive|envie|programe|renombre|encendi|prendi|apague|cancele|reinicie)|(?:listo|hecho)[,!.]?\s+(?:ya\s+)?(?:cree|actualice|modifique|edite|elimine|borre|complete|guarde|agregue|encendi|prendi|apague|cancele))\b/;

/**
 * Returns true when the user prompt explicitly asks to create, edit, delete, schedule, notify or
 * control an entity/device. Used to buffer assistant output so hallucinated confirmations can be
 * intercepted before reaching the user.
 */
export function hasMutationIntent(userMessage: string): boolean {
  const normalized = normalizeForGuard(userMessage);
  if (!normalized) return false;
  return MUTATION_VERB_RE.test(normalized) && MUTATION_TARGET_RE.test(normalized);
}

/**
 * Returns true when an assistant reply claims that a mutation succeeded, while skipping honest
 * error, inability, or pending-approval responses.
 */
export function claimsUnverifiedMutation(assistantText: string): boolean {
  const trimmed = assistantText.trim();
  if (!trimmed) return false;

  // Split BEFORE collapsing newlines so a negation inside a later line (e.g. a reminder title like
  // "Título: No puedo crear tareas") never masks a hallucinated confirmation on the header line.
  const segments = trimmed
    .split(/(?:[\r\n.!?;]|✅|⚠️)+/u)
    .map((s) => normalizeForGuard(s))
    .filter(Boolean);

  for (const segment of segments) {
    if (NEGATION_OR_ERROR_RE.test(segment)) continue;
    if (POSITIVE_MUTATION_CLAIM_RE.test(segment)) return true;
  }

  // Catch checkmark + affirmative action phrase even when split weirdly across segments.
  if (trimmed.includes('✅')) {
    for (const segment of segments) {
      if (NEGATION_OR_ERROR_RE.test(segment)) continue;
      if (
        /\b(cread[oa]|actualizad[oa]|modificad[oa]|editad[oa]|eliminad[oa]|borrad[oa]|completad[oa]|guardad[oa]|agregad[oa]|encendid[oa]|prendid[oa]|apagad[oa]|listo|exito|correctamente)\b/.test(
          segment,
        )
      ) {
        return true;
      }
    }
  }

  return false;
}
