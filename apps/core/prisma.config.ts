import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'prisma/config'
import { migrationConnection, readDatabaseEnv } from './shared/database'

// Prisma 7 ne charge plus le fichier .env automatiquement. Les variables déjà
// définies dans l'environnement (CI, Docker, CLI surge-media) restent prioritaires.
const envFile = fileURLToPath(new URL('.env', import.meta.url))
if (existsSync(envFile)) {
  process.loadEnvFile(envFile)
}

const { provider, url } = readDatabaseEnv()
// TLS : même exigence que le serveur. Le moteur de migration, lancé par ce processus, hérite de SSL_CERT_FILE.
const connection = migrationConnection(provider, url)
if (connection.caFile) process.env.SSL_CERT_FILE = connection.caFile

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    // Un historique de migrations par fournisseur : le SQL généré n'est pas portable.
    path: `prisma/migrations/${provider}`,
  },
  datasource: {
    url: connection.url,
  },
})
