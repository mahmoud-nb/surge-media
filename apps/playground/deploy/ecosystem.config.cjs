/**
 * PM2 : serveur de jetons du playground public sur le VPS de la démo (architecture-playground.md, § 8.1).
 * À copier dans /var/www/surgemedia/playground/, puis :
 *   pm2 start /var/www/surgemedia/playground/ecosystem.config.cjs && pm2 save
 * Le serveur lit le fichier .env de son dossier de travail (modèle : server.env.example) et n'écoute que
 * 127.0.0.1:3300 (Caddy relaie /api/*). Aucune dépendance à installer : dist-server/index.mjs est autonome.
 */
module.exports = {
  apps: [{
    name: 'surgemedia-playground',
    script: '/var/www/surgemedia/playground/server/index.mjs',
    cwd: '/var/www/surgemedia/playground',
    time: true,
    autorestart: true,
    restart_delay: 2000,
    kill_timeout: 6000, // arrêt propre (5 s au plus)
    max_memory_restart: '200M',
  }],
}
