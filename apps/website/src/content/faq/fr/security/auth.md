---
question: "Comment les utilisateurs s’authentifient-ils ?"
order: 2
status: available
keywords: ["authentification","connexion","mot de passe","argon2","session","sudo","invitation"]
related:
  - label: "Rôles et responsabilités"
    href: "/guides/roles/"
---
Par e-mail et mot de passe, ou avec leur compte d’entreprise grâce à l’[authentification unique](../guides/single-sign-on/) (offres Business et supérieures). Les comptes sont créés par invitation : il n’y a pas d’inscription publique. Les mots de passe sont hachés en argon2id, et les sessions sont stockées côté serveur et révocables à tout moment.

Les actions sensibles, comme créer une clé secrète, changer le rôle d’un utilisateur ou supprimer un projet, redemandent le mot de passe (ou une confirmation chez le fournisseur d’identité), et les tentatives de connexion sont limitées.
