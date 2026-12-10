/** Links and identifiers shared by the site's components. Change them here, not in the pages. */
export const REPOSITORY_URL = 'https://github.com/mahmoud-nb/surge-media';
export const CHANGELOG_URL = `${REPOSITORY_URL}/blob/main/apps/core/CHANGELOG.md`;
export const ISSUES_URL = `${REPOSITORY_URL}/issues`;
export const LICENSE_URL = `${REPOSITORY_URL}/blob/main/LICENSE`;
/** Public playground of the front-end packages, one address per language (`/en`, `/fr`). */
export const PLAYGROUND_URL = 'https://playground.usesurgemedia.com';
/** Playground home in the site's language (`undefined` = root locale, English). */
export const playgroundUrl = (locale: string | undefined): string => `${PLAYGROUND_URL}/${locale ?? 'en'}`;
/** Commercial licensing contact, as stated in the LICENSE file. */
export const SALES_URL = 'mailto:licensing@surgeup.org?subject=SurgeMedia%20commercial%20license';
/** General contact of Surge Up, the publisher. */
export const CONTACT_URL = 'mailto:contact@surgeup.org?subject=SurgeMedia';
/** Order a plan by email (no online checkout yet): the subject names the plan, the reply is an invoice. */
export const orderUrl = (plan: string): string =>
  `mailto:licensing@surgeup.org?subject=${encodeURIComponent(`SurgeMedia ${plan} license`)}`;
