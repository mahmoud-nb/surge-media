import { cancel, confirm } from '@clack/prompts'
import type { CliContext } from '../database'

/**
 * Questions posées sans personne pour répondre : script, tâche planifiée, « docker compose exec -T ». L'entrée se termine,
 * la question reste en suspens, et Node s'arrêterait avec le code 0 : la commande semblerait réussie sans avoir rien fait.
 * Une réponse envoyée par un script (`echo y | surge-media …`) reste acceptée : le terminal n'est donc pas exigé.
 */
export const NO_ANSWER = Symbol('no answer')

/** Réponse à une question de `@clack/prompts`, ou NO_ANSWER si l'entrée standard se termine avant. */
export async function answerTo<T>(question: Promise<T>): Promise<T | typeof NO_ANSWER> {
  const { stdin } = process
  let ended!: () => void
  const end = new Promise<typeof NO_ANSWER>((resolve) => {
    ended = () => resolve(NO_ANSWER)
  })
  if (stdin.readableEnded) ended()
  else stdin.once('end', ended)
  try {
    return await Promise.race([question, end])
  }
  finally {
    stdin.off('end', ended)
  }
}

/**
 * Confirmation d'une commande sans `--yes`, « Non » par défaut. Faux : refusée ou interrompue, c'est annoncé. Sans
 * réponse, la commande s'arrête avec le code 1 ; à appeler avant toute écriture, le message dit que rien n'a changé.
 */
export async function confirmed(ctx: CliContext, message: string): Promise<boolean> {
  const answer = await answerTo(confirm({ message, initialValue: false }))
  if (answer === NO_ANSWER) stopUnanswered(ctx)
  if (answer === true) return true
  cancel(ctx.t('cancelled'))
  return false
}

export function stopUnanswered(ctx: CliContext): never {
  cancel(ctx.t('needsYes'))
  process.exit(1)
}
