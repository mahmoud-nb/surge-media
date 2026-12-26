---
question: "Le SSO et l’authentification à plusieurs facteurs sont-ils pris en charge ?"
order: 3
status: available
keywords: ["sso","authentification unique","saml","oidc","openid connect","entra","azure ad","google workspace","okta","keycloak","mfa","2fa","totp","passkey","annuaire","ldap","scim","double authentification","codes de secours"]
related:
  - label: "Authentification unique"
    href: "/guides/single-sign-on/"
  - label: "Tarifs"
    href: "/pricing/"
---
Oui, les deux.

- **Authentification unique (OpenID Connect)** : vos équipes se connectent à l’administration avec leur compte Microsoft Entra ID, Google Workspace, Okta ou Keycloak. Les rôles peuvent suivre les groupes de votre annuaire, et le mot de passe peut être réservé à des comptes de secours. Elle fait partie des offres Business et supérieures, et s’évalue gratuitement, sans clé.
- **Double authentification (TOTP)**, dans toutes les éditions : chaque compte l’active depuis « Mon compte » avec n’importe quelle application d’authentification, et reçoit dix codes de secours à usage unique. Un administrateur peut l’exiger pour les administrateurs ou pour tous ; les comptes concernés la configurent à leur prochaine connexion. Les secrets sont chiffrés en base. Chaque changement est inscrit au journal d’audit et signalé au titulaire par e-mail.

**SAML** n’est pas intégré : Keycloak ou Authentik peuvent faire le pont avec un annuaire SAML, et une prise en charge directe peut être développée sur demande. **SCIM** n’est pas disponible non plus : quand une personne part, désactivez son compte SurgeMedia en plus de son compte d’annuaire.
