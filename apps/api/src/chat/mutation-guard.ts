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
  /\b(recordatorio|recordatorios|recordadorio|recordadorios|tarea|tareas|proyecto|proyectos|nota|notas|recuerdo|recuerdos|memoria|memorias|automatizacion|automatizaciones|rutina|rutinas|evento|eventos|calendario|agenda|pagina|paginas|notion|issue|issues|pull request|tele|tv|televisor|luz|luces|aire|ventilador|enchufe|escena|script|spotify|musica|cancion|descarga|descargas|contenedor|servicio|backup|gaming|notificacion|notificaciones|ntfy)\b/;

const PLURAL_TARGET_RE =
  /\b(recordatorios|recordadorios|tareas|proyectos|notas|recuerdos|memorias|automatizaciones|rutinas|eventos|paginas|issues|notificaciones)\b/;

const SINGULAR_ENTITY_WITH_POINTS_RE =
  /\b(?:una?|1)\s+(?:nota|tarea|proyecto|recuerdo|recordatorio|pagina|automatizacion|evento)\b/;

const STRUCTURED_KV_RE =
  /\b(?:name|title|titulo|nombre|content|contenido|description|descripcion|category|categoria|kind|project|projectname|tags)\s*:/i;

const LIST_ITEM_LINE_RE = /^(?:\s*)(?:\d+[.)]\s+|[-*•]\s+)(.+)$/;

/** Negation/error indicators that mean a reply is reporting failure or inability, NOT false success. */
const NEGATION_OR_ERROR_RE =
  /\b(no se pudo|no pude|no puedo|no se creo|no se crearon|no se actualizo|no se actualizaron|no se modifico|no se modificaron|no se edito|no se editaron|no se elimino|no se eliminaron|no se borro|no se borraron|no se completo|no se completaron|no se guardo|no se guardaron|no se ejecuto|no se ejecutaron|no se encontro|no encontre|no tengo acceso|no tengo permisos|error al|fallo|no he creado|no he actualizado|no he eliminado|no he guardado|no cree|no actualice|no elimine|no guarde|pendiente de aprobacion|aprobaciones|requiere aprobacion|no esta configurad[oa])\b/;

/** Explicit claims (singular or plural) that write/mutation/control actions succeeded in this turn. */
const POSITIVE_MUTATION_CLAIM_RE =
  /\b((?:recordatorios?|tareas?|proyectos?|notas?|recuerdos?|memorias?|automatizacion(?:es)?|eventos?|paginas?|issues?|notificacion(?:es)?)\s+(?:cread[oa]s?|actualizad[oa]s?|modificad[oa]s?|editad[oa]s?|eliminad[oa]s?|borrad[oa]s?|completad[oa]s?|guardad[oa]s?|agregad[oa]s?|archivad[oa]s?|enviad[oa]s?|programad[oa]s?|renombrad[oa]s?|registrad[oa]s?)|(?:cread[oa]s?|actualizad[oa]s?|modificad[oa]s?|editad[oa]s?|eliminad[oa]s?|borrad[oa]s?|completad[oa]s?|guardad[oa]s?|agregad[oa]s?|archivad[oa]s?|enviad[oa]s?|programad[oa]s?|establecid[oa]s?|renombrad[oa]s?|registrad[oa]s?)\s+(?:correctamente|con exito|exitosamente)|se\s+(?:creo|crearon|actualizo|actualizaron|modifico|modificaron|edito|editaron|elimino|eliminaron|borro|borraron|completo|completaron|guardo|guardaron|agrego|agregaron|archivo|archivaron|envio|enviaron|programo|programaron|renombro|renombraron|encendio|prendio|apago|cancelo|reinicio)|(?:he|ya|hemos)\s+(?:creado|actualizado|modificado|editado|eliminado|borrado|completado|guardado|agregado|archivado|enviado|programado|renombrado|encendido|prendido|apagado|cancelado|reiniciado)|ya\s+(?:cree|actualice|modifique|edite|elimine|borre|complete|guarde|agregue|archive|envie|programe|renombre|encendi|prendi|apague|cancele|reinicie)|(?:listo|hecho)[,!.]?\s+(?:ya\s+)?(?:cree|actualice|modifique|edite|elimine|borre|complete|guarde|agregue|encendi|prendi|apague|cancele))\b/;

export interface StructuredList {
  preamble: string;
  items: string[];
}

/**
 * Extracts a structured numbered (`1. ...`, `2) ...`) or bulleted (`- ...`, `* ...`) list
 * along with its preamble instructions. Returns null when fewer than 2 list items exist.
 */
export function extractStructuredListItems(userMessage: string): StructuredList | null {
  const lines = userMessage.split(/\r?\n/);
  const preambleLines: string[] = [];
  const items: string[] = [];
  let inList = false;

  for (const line of lines) {
    const trimmed = line.trim();
    const match = LIST_ITEM_LINE_RE.exec(line);
    if (match) {
      inList = true;
      items.push(trimmed);
      continue;
    }
    if (!inList) {
      if (trimmed) preambleLines.push(trimmed);
      continue;
    }
    if (trimmed && items.length > 0) {
      items[items.length - 1] = `${items[items.length - 1]}\n${trimmed}`;
    }
  }

  if (items.length < 2) return null;
  return {
    preamble: preambleLines.join('\n').trim(),
    items,
  };
}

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
 * Estimates how many concrete write mutations are requested by the user message.
 * Uses the actual list items present (e.g. "creá estos 5 recuerdos" with only items 3 and 4 → 2).
 * Avoids miscounting a single entity whose body contains a numbered list ("creá una nota con 3 puntos").
 */
export function extractExpectedMutationCount(userMessage: string): number {
  if (!hasMutationIntent(userMessage)) return 0;

  const list = extractStructuredListItems(userMessage);
  if (!list) return 1;

  const preambleNorm = normalizeForGuard(list.preamble);
  const itemsLookStructured = list.items.some((item) => STRUCTURED_KV_RE.test(item));
  const itemsHaveOwnMutationVerb = list.items.filter((item) => hasMutationIntent(item)).length >= 2;
  const asksPluralEntities = PLURAL_TARGET_RE.test(preambleNorm);
  const asksSingleEntity = SINGULAR_ENTITY_WITH_POINTS_RE.test(preambleNorm) && !itemsLookStructured && !itemsHaveOwnMutationVerb;

  if (asksSingleEntity) return 1;
  if (itemsLookStructured || asksPluralEntities || itemsHaveOwnMutationVerb) {
    return list.items.length;
  }
  return 1;
}

/**
 * Returns true when an assistant reply claims that one or more mutations succeeded, while skipping
 * honest error, inability, or pending-approval responses.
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
        /\b(cread[oa]s?|actualizad[oa]s?|modificad[oa]s?|editad[oa]s?|eliminad[oa]s?|borrad[oa]s?|completad[oa]s?|guardad[oa]s?|agregad[oa]s?|encendid[oa]s?|prendid[oa]s?|apagad[oa]s?|listo|exito|correctamente)\b/.test(
          segment,
        )
      ) {
        return true;
      }
    }
  }

  return false;
}
