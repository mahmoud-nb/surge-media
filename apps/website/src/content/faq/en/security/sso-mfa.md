---
question: "Are SSO and multi-factor authentication supported?"
order: 3
status: available
keywords: ["sso","single sign-on","saml","oidc","openid connect","entra","azure ad","google workspace","okta","keycloak","mfa","2fa","totp","passkey","directory","ldap","scim","two-factor","recovery codes"]
related:
  - label: "Single sign-on"
    href: "/guides/single-sign-on/"
  - label: "Pricing"
    href: "/pricing/"
---
Yes, both.

- **Single sign-on (OpenID Connect)**: your teams sign in to the administration with their Microsoft Entra ID, Google Workspace, Okta or Keycloak account. Roles can follow the groups of your directory, and passwords can be reserved for emergency accounts. It is part of the Business plan and above, and free to evaluate without a key.
- **Two-factor authentication (TOTP)**, in every edition: each account turns it on from “My account” with any authenticator app and receives ten single-use recovery codes. An administrator can require it for administrators or for everyone; affected accounts set it up at their next sign-in. Secrets are encrypted in the database, and every change is recorded in the audit log and reported to the account holder by email.

**SAML** is not built in: Keycloak or Authentik can bridge a SAML directory, and native support can be developed on request. **SCIM** is not available either: when someone leaves, turn their SurgeMedia account off as well as their directory account.
