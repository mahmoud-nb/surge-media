---
question: "How do users sign in?"
order: 2
status: available
keywords: ["authentication","login","password","argon2","session","sudo","invitation"]
related:
  - label: "Roles & responsibilities"
    href: "/guides/roles/"
---
With an email address and a password, or with their company account through [single sign-on](../guides/single-sign-on/) (Business plan and above). Accounts are created by invitation: there is no public sign-up. Passwords are hashed with argon2id, and sessions are stored server-side and can be revoked at any time.

Sensitive actions, such as creating a secret key, changing a user's role or deleting a project, ask for the password again (or a confirmation at the identity provider), and sign-in attempts are rate-limited.
