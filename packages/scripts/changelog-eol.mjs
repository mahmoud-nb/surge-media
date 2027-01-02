/**
 * Met un CHANGELOG aux fins de ligne du système avant que release-it y ajoute une version (crochet `after:bump`
 * du core et des librairies). @release-it/conventional-changelog cherche l'en-tête existant avec les fins de ligne
 * du système : sous Windows, il ne le reconnaît pas dans un fichier extrait en LF (.gitattributes) et l'écrit une
 * seconde fois. Git remet le fichier en LF au commit.
 *
 *   node packages/scripts/changelog-eol.mjs <CHANGELOG.md, relatif au dossier courant>
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { EOL } from 'node:os'

const file = process.argv[2]
if (!file) {
  console.error('Usage : node packages/scripts/changelog-eol.mjs <CHANGELOG.md>')
  process.exit(1)
}
writeFileSync(file, readFileSync(file, 'utf8').replace(/\r\n|\r|\n/g, EOL))
