---
title: Single sign-on (SSO)
description: "Let your teams sign in to the SurgeMedia administration with their company account (OpenID Connect): Microsoft Entra ID, Google Workspace, Okta, Keycloak. Setup, roles, emergency accounts, leavers."
---

Your teams can sign in to the administration with their **company account**, through OpenID Connect: Microsoft Entra ID, Google Workspace, Okta, Keycloak or any other compatible provider. Available since SurgeMedia 0.6.0.

:::note[License]
In production, single sign-on requires a license key: it is part of the [Business plan and above](../../pricing/). You can try it in full, free and without a key, by declaring the use of your instance as **Evaluation** in **Settings › License**.
:::

It only concerns the administration. API keys, tokens and media delivery work as before.

## Before you start

- Your installation has a public HTTPS address, set in `NUXT_SITE_URL`.
- You can register an application with your identity provider, or know who can.
- You are an administrator of SurgeMedia.

## Turn it on

1. In **Settings › Single sign-on (SSO)**, copy the **redirect address**: `https://media.example.com/api/auth/sso/callback`.
2. Register SurgeMedia with your provider as a web application **with a client secret**, using this address. The details for each provider are [below](#set-up-your-provider).
3. Back in SurgeMedia, enter the display name, the provider address (issuer), the client ID and the client secret. Add the end date of the secret: the dashboard reminds you 30 days before, because an expired secret stops every sign-in through the provider.
4. Enter the **allowed domains**, for example `example.com`.
5. Save, then select **Test sign-in**. The page shows what the provider sent, and which account and role would result. The test creates nothing and opens no session.
6. Select **Enable sign-in**. The sign-in page now offers “Sign in with …”. Passwords keep working.

## Who gets in

| Person | What happens at the first sign-in |
| --- | --- |
| Already has a SurgeMedia account | The account is linked, if the email address is in an allowed domain and verified by the provider. |
| Administrator | Never linked automatically: they sign in with their password, then select **Link** in **My account**. |
| Has no account | Refused, unless you turn on **Create accounts automatically**, for your domains or for some groups only. The new account is an Editor, without any project. |

Afterwards, SurgeMedia recognizes people by their identifier at the provider, not by their email address: a change of address changes nothing.

People who sign in through the provider are not asked for a SurgeMedia two-factor code: require the second factor at the provider.

## Roles

By default, you set roles in SurgeMedia. They can also come from the provider: enter where to read the groups, then map each group to a role. The highest role wins. It is read again at each sign-in, and someone without a known group is refused.

Project members are always managed in SurgeMedia: see [Roles and responsibilities](../roles/).

## Set up your provider

We test the integration with Keycloak 26. The steps for the other providers follow their documentation, and the built-in test tells you if something is missing.

### Microsoft Entra ID

Provider address: `https://login.microsoftonline.com/<tenant ID>/v2.0`

1. In the [admin center](https://entra.microsoft.com), open **Entra ID › App registrations › New registration** and choose **Single tenant only**.
2. In **Authentication › Add Redirect URI › Web**, paste the redirect address.
3. In **Certificates & secrets › Client secrets**, create a secret and copy its **Value** at once: it is never displayed again. It lasts 24 months at most.
4. In **Token configuration › Add optional claim › ID**, add `auth_time`. Without it, people who have no password cannot confirm [sensitive actions](#sensitive-actions).
5. In SurgeMedia, turn on **This provider's addresses can be trusted**, because Entra ID does not say whether an address is verified. Do this only if people cannot change their own address in your directory.

For roles, prefer the **App roles** of your application: assign them in **Enterprise apps › Users and groups**, enter `roles` in **Where to read the groups**, and map the **Value** of each role. Groups work too, but Entra ID stops sending them beyond 200 per person, and sign-in is then refused.

### Google Workspace

Provider address: `https://accounts.google.com`

1. In the [Google Cloud console](https://console.cloud.google.com/auth/clients), create a client of type **Web application** and add the redirect address. Restrict the audience to your organization (**Internal**).
2. In SurgeMedia, enter your **allowed domains**: they are required, and SurgeMedia checks the organization stated by Google. A personal Gmail account is refused.
3. For sensitive actions, choose **Going through the provider is enough**: Google cannot enforce a new sign-in.

Google does not send groups: roles are set in SurgeMedia.

### Okta

Provider address: `https://<your-domain>.okta.com`

1. In **Applications › Create App Integration**, choose **OIDC - OpenID Connect**, then **Web Application**. Paste the redirect address in **Sign-in redirect URIs**, and limit the assignments to the people concerned.
2. Copy the client ID and the client secret from the **General** tab.
3. For roles, open **Sign On › OpenID Connect ID Token** and add a claim named `groups`, with a filter that keeps the useful groups (100 at most). In SurgeMedia, add `groups` to the **Additional scopes**.

### Keycloak

Provider address: `https://<host>/realms/<realm>`

1. In your realm, open **Clients › Create client** and choose **OpenID Connect**. Turn on **Client authentication**, keep **Standard flow**, and paste the redirect address in **Valid redirect URIs**.
2. Copy the client secret from the **Credentials** tab.
3. For roles, in the **Client scopes** tab of this client, open **`<client>-dedicated`** and add a **Group Membership** mapper: token claim name `groups`, **Full group path** off, **Add to ID token** on.

Your directory only speaks **SAML**? Keycloak or Authentik can stand between it and SurgeMedia. Native SAML can be developed on request: [write to us](mailto:licensing@surgeup.org?subject=SurgeMedia%20SAML).

## Sensitive actions

Creating a secret key, changing a role or managing members asks for a confirmation less than 10 minutes old. People without a password confirm at the provider, in a small window, and their action then resumes where it stopped.

By default, the provider must prove that the person has just signed in. If it cannot, as with Google, choose **Going through the provider is enough**. A session left open at the provider, on an unlocked computer, is then enough to confirm.

## Emergency accounts

You can reserve passwords for **emergency accounts**, so that everyone else always goes through the provider. SurgeMedia first checks that you will not lock yourself out: your own account must be linked, and at least one emergency account must be ready (an administrator with a password and two-factor authentication).

Keep the password and the recovery codes of this account in a safe place. Each of its sign-ins is recorded in the audit log and reported to administrators by email.

If the provider is down and no emergency account is usable, two commands on the server give access back:

```bash
npx surge-media sso disable                          # passwords work again for every account
npx surge-media user password-link admin@example.com # new password for this account, if needed
```

## When someone leaves

1. Disable the account **at the provider**: the person can no longer sign in.
2. Turn the account off **in SurgeMedia** too, from its page in **Users**. Its sessions close at once and its personal access tokens stop working.
3. Replace the secret API keys the person knew: they belong to the project.

Do not skip the second step. SurgeMedia is not told when an account is disabled at the provider: an open session lasts until its end (12 hours by default), and personal access tokens keep working.

## Good to know

- **Provider down**: nobody new can sign in, except emergency accounts. Open sessions, media delivery and the API continue.
- **License ended**: after the 30-day grace period, passwords work again for everyone. Nobody is locked out.
- **One provider** per installation.
- **Signing out** of SurgeMedia does not close the provider's session: the sign-in button may reopen the same account without asking anything. The sign-in page says so. On a shared computer, sign out of the provider too.
- **Changing accounts**: the **Use another account** link, under the sign-in button, asks the provider to let you choose the account or to ask for the sign-in again.
- **Visitors of your sites** are not concerned: your application signs them in, and gives them [delegated tokens](../security/#direct-uploads-with-delegated-tokens).

The [installation guide](https://github.com/mahmoud-nb/surge-media/blob/main/setup.md#718-single-sign-on-sso) covers the server side: internal certificate authority, client secret kept out of the database, troubleshooting.

## Related

- [Security & access control](../security/)
- [Roles and responsibilities](../roles/)
