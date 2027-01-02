<script setup lang="ts">
/**
 * Réglages › Authentification unique (SSO) : état de la connexion par le fournisseur d'identité, adresse de retour à
 * déclarer chez lui, réglages (fournisseur, comptes, rôles, sécurité), puis essai obligatoire et activation. Essai et
 * activation portent sur les réglages enregistrés. L'essai quitte la page et y revient avec `?sso=<code>`.
 * Tout passe en mode sudo ; le secret client n'est jamais relu. Architecture : .claude/architecture-sso.md § 8 à 10.
 */
import { CircleCheck, CircleX, KeyRound, ShieldCheck } from '@lucide/vue'
import { SSO_NAME_MAX_LENGTH, ssoSettingsSchema } from '#shared/schemas/sso'
import type { SsoResultCode } from '#shared/utils/sso'

const { t, locale } = useI18n()
const { $api } = useNuxtApp()
const reauth = useReauth()
const { resultCode, clearResultCode, resultMessage, unavailableMessage, ssoErrorMessage } = useSso()

const { data, error, refresh } = await useApiFetch('/api/admin/sso')
type SsoView = NonNullable<typeof data.value>

const uid = useId()
const ids = { state: `${uid}-state`, provider: `${uid}-provider`, accounts: `${uid}-accounts`, roles: `${uid}-roles`, security: `${uid}-security`, test: `${uid}-test`, dirty: `${uid}-dirty` }
const FIELD_IDS = {
  name: `${uid}-name`,
  issuer: `${uid}-issuer`,
  clientId: `${uid}-client-id`,
  clientSecret: `${uid}-client-secret`,
  secretExpiresAt: `${uid}-secret-expires`,
  scopes: `${uid}-scopes`,
  domains: `${uid}-domains`,
  autoCreate: `${uid}-auto-create`,
  createGroups: `${uid}-create-groups`,
  groupsClaim: `${uid}-groups-claim`,
  roleMapping: `${uid}-role-mapping`,
} as const

const name = computed(() => data.value?.settings?.name || t('sso.provider'))

// ─── État ────────────────────────────────────────────────────────────────────

const badge = computed(() => {
  const view = data.value
  if (view?.active) return { variant: 'success' as const, text: t('sso.settings.state.active') }
  if (view?.settings?.enabled) return { variant: 'danger' as const, text: t('sso.settings.state.broken') }
  return { variant: 'neutral' as const, text: t(view?.settings ? 'sso.settings.state.off' : 'sso.settings.state.none') }
})

/** SurgeMedia ouvert à une autre adresse que NUXT_SITE_URL : le retour du fournisseur n'y retrouverait pas sa session. */
const otherHost = ref<{ here: string, site: string } | null>(null)
onMounted(() => {
  const site = data.value?.redirectUri ? new URL(data.value.redirectUri).host : null
  if (site && site !== window.location.host) otherHost.value = { here: window.location.host, site }
})

// ─── Formulaire ──────────────────────────────────────────────────────────────

const form = reactive(ssoFormFrom(data.value?.settings ?? null))
const { validate, message, clear, setError } = useFormValidation(ssoSettingsSchema, FIELD_IDS)
watch(() => form.roleMapping, () => clear('roleMapping'), { deep: true })
const enabled = computed(() => data.value?.settings?.enabled ?? false)
const asText = (value: SsoForm) => JSON.stringify(ssoInputFrom(value, false))
const dirty = computed(() => asText(form) !== asText(ssoFormFrom(data.value?.settings ?? null)))
const secretFromEnv = computed(() => data.value?.secret.source === 'env')
/** Changer de fournisseur ou d'identifiant client oublie le secret enregistré : il ne part jamais ailleurs. */
const keepsSecret = computed(() => {
  const view = data.value
  return Boolean(view?.secret.source && view.secret.readable && view.settings?.issuer === form.issuer.trim() && view.settings.clientId === form.clientId.trim())
})
const google = computed(() => isGoogleIssuer(form.issuer))

const roleModes = computed(() => SSO_ROLE_MODES.map(value => ({ value, label: t(`sso.settings.roleModes.${value}.label`), description: t(`sso.settings.roleModes.${value}.description`) })))
const reauthModes = computed(() => SSO_REAUTH_MODES.map(value => ({ value, label: t(`sso.settings.reauth.${value}.label`), description: t(`sso.settings.reauth.${value}.description`) })))
const passwordModes = computed(() => SSO_PASSWORD_LOGIN.map(value => ({ value, label: t(`sso.settings.passwordLogin.${value}.label`), description: t(`sso.settings.passwordLogin.${value}.description`) })))

/** Ce qu'il faut réunir avant de réserver le mot de passe aux comptes de secours. */
const requirements = computed(() => [
  { ok: data.value?.selfLinked ?? false, text: t('sso.settings.requirements.selfLinked') },
  { ok: (data.value?.accounts.emergency ?? 0) > 0, text: t('sso.settings.requirements.emergency') },
])

type Status = { variant: 'success' | 'error', message: string } | null
const formStatus = ref<Status>(null)
const saving = ref(false)

function applyView(view: SsoView) {
  data.value = view
  Object.assign(form, ssoFormFrom(view.settings))
}

async function save() {
  formStatus.value = null
  const input = validate(ssoInputFrom(form, enabled.value))
  const secretMissing = !form.clientSecret.trim() && !secretFromEnv.value && !keepsSecret.value
  if (secretMissing) setError('clientSecret', 'validation.required')
  if (!input || secretMissing) return
  saving.value = true
  try {
    applyView(await reauth.run(() => $api('/api/admin/sso', { method: 'PUT', body: input })) as SsoView)
    formStatus.value = { variant: 'success', message: t(data.value?.testedAt ? 'sso.settings.saved' : 'sso.settings.savedToTest') }
  }
  catch (caught) {
    if (!isReauthCancelled(caught)) formStatus.value = { variant: 'error', message: ssoErrorMessage(caught) }
  }
  finally {
    saving.value = false
  }
}

// ─── Essai, activation, arrêt, effacement ────────────────────────────────────

const returned = ref<SsoResultCode | null>(resultCode())
const testStatus = ref<Status>(null)
const busy = ref<'test' | 'enable' | 'disable' | 'remove' | null>(null)
const stopOpen = ref(false)
const removeOpen = ref(false)

// Retour d'un essai : le focus va au résultat, l'adresse perd son code.
onMounted(async () => {
  if (!returned.value) return
  if (returned.value !== 'tested') testStatus.value = { variant: 'error', message: resultMessage(returned.value, data.value?.settings?.name) }
  await clearResultCode()
  document.getElementById(ids.test)?.focus()
})

async function runTest() {
  testStatus.value = null
  busy.value = 'test'
  try {
    const { url } = await reauth.run(() => $api('/api/admin/sso/test', { method: 'POST' }))
    await navigateTo(url, { external: true })
  }
  catch (caught) {
    busy.value = null
    if (!isReauthCancelled(caught)) testStatus.value = { variant: 'error', message: ssoErrorMessage(caught) }
  }
}

async function setEnabled(value: boolean) {
  const settings = data.value?.settings
  if (!settings) return
  testStatus.value = null
  busy.value = value ? 'enable' : 'disable'
  try {
    applyView(await reauth.run(() => $api('/api/admin/sso', { method: 'PUT', body: { ...settings, enabled: value } })) as SsoView)
    testStatus.value = { variant: 'success', message: t(value ? 'sso.settings.enabled' : 'sso.settings.disabled', { name: name.value }) }
  }
  catch (caught) {
    if (!isReauthCancelled(caught)) testStatus.value = { variant: 'error', message: ssoErrorMessage(caught) }
  }
  finally {
    stopOpen.value = false
    busy.value = null
  }
}

async function remove() {
  testStatus.value = null
  busy.value = 'remove'
  try {
    applyView(await reauth.run(() => $api('/api/admin/sso', { method: 'DELETE' })) as SsoView)
    formStatus.value = { variant: 'success', message: t('sso.settings.removed') }
  }
  catch (caught) {
    if (!isReauthCancelled(caught)) testStatus.value = { variant: 'error', message: ssoErrorMessage(caught) }
  }
  finally {
    removeOpen.value = false
    busy.value = null
  }
}
</script>

<template>
  <UiAlert v-if="error" variant="error" live="assertive" :title="t('sso.settings.loadError')">
    <UiButton variant="outline" size="sm" class="mt-2" @click="refresh()">
      {{ t('common.retry') }}
    </UiButton>
  </UiAlert>

  <UiAlert v-else-if="data?.unavailable === 'demo'" variant="info" class="max-w-3xl">
    {{ unavailableMessage('demo') }}
  </UiAlert>

  <div v-else-if="data" class="grid max-w-3xl gap-6">
    <!-- État -->
    <section :aria-labelledby="ids.state" class="grid gap-4 rounded-xl border border-border bg-surface p-5">
      <div class="flex flex-wrap items-center gap-3">
        <h3 :id="ids.state" class="flex items-center gap-2 text-lg font-semibold text-foreground">
          <KeyRound class="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          {{ t('sso.settings.state.title') }}
        </h3>
        <UiBadge :variant="badge.variant">
          {{ badge.text }}
        </UiBadge>
      </div>

      <p v-if="data.active" class="text-sm text-foreground">
        {{ t('sso.settings.state.activeText', { name }) }}
        {{ t(`sso.settings.state.password.${data.settings?.passwordLogin ?? 'all'}`) }}
      </p>
      <UiAlert v-else-if="data.settings?.enabled && data.unavailable" variant="error" :title="t('sso.settings.state.brokenTitle')">
        {{ unavailableMessage(data.unavailable) }} {{ t('sso.settings.state.brokenText') }}
      </UiAlert>
      <p v-else class="text-sm text-foreground">
        {{ t(data.settings ? 'sso.settings.state.offText' : 'sso.settings.state.noneText') }}
      </p>

      <UiAlert v-if="data.active && data.evaluation" variant="info" :title="t('sso.settings.evaluationTitle')">
        {{ t('sso.settings.evaluation') }}
      </UiAlert>
      <UiAlert v-if="!data.licensed && !data.settings?.enabled" variant="info" :title="t('sso.settings.licenseTitle')">
        {{ t('sso.settings.license') }}
        <a href="#license" class="font-medium text-primary underline underline-offset-4">{{ t('sso.settings.licenseLink') }}</a>
      </UiAlert>
      <UiAlert v-if="!data.redirectUri" variant="warning">
        {{ unavailableMessage('site_url') }}
      </UiAlert>
      <UiAlert v-if="otherHost" variant="warning" :title="t('sso.settings.otherHostTitle')">
        {{ t('sso.settings.otherHost', otherHost) }}
      </UiAlert>
      <UiAlert v-if="!data.secret.encryptionKey && !secretFromEnv" variant="warning">
        {{ t('sso.errors.SSO_ENCRYPTION_KEY_MISSING') }}
      </UiAlert>

      <dl v-if="data.settings" class="grid gap-x-6 gap-y-3 border-t border-border pt-4 text-sm sm:grid-cols-2">
        <div class="grid gap-0.5">
          <dt class="text-muted-foreground">
            {{ t('sso.settings.state.linked') }}
          </dt>
          <dd class="font-medium text-foreground">
            {{ t('sso.settings.state.linkedCount', { count: data.accounts.linked }, data.accounts.linked) }}
          </dd>
        </div>
        <div class="grid gap-0.5">
          <dt class="text-muted-foreground">
            {{ t('sso.settings.state.tested') }}
          </dt>
          <dd class="font-medium text-foreground">
            <NuxtTime v-if="data.testedAt" :datetime="data.testedAt" :locale="locale" date-style="long" time-style="short" />
            <template v-else>
              {{ t('sso.settings.state.neverTested') }}
            </template>
          </dd>
        </div>
      </dl>

      <div v-if="data.redirectUri" class="border-t border-border pt-4">
        <UiCopyField :label="t('sso.settings.redirectUri')" :value="data.redirectUri" :hint="t('sso.settings.redirectUriHint')" />
      </div>
    </section>

    <!-- Réglages -->
    <form v-if="data.redirectUri" class="grid gap-8 rounded-xl border border-border bg-surface p-5" novalidate @submit.prevent="save">
      <section :aria-labelledby="ids.provider" class="grid gap-5">
        <div class="grid gap-1">
          <h3 :id="ids.provider" class="text-lg font-semibold text-foreground">
            {{ t('sso.settings.providerTitle') }}
          </h3>
          <p class="text-sm text-muted-foreground">
            {{ t('form.requiredNote') }}
          </p>
        </div>
        <UiFormField :id="FIELD_IDS.name" v-slot="field" :label="t('sso.settings.name')" :hint="t('sso.settings.nameHint')" :error="message('name')" required>
          <UiInput v-bind="field" v-model="form.name" autocomplete="off" :maxlength="SSO_NAME_MAX_LENGTH" @input="clear('name')" />
        </UiFormField>
        <UiFormField :id="FIELD_IDS.issuer" v-slot="field" :label="t('sso.settings.issuer')" :hint="t('sso.settings.issuerHint')" :error="message('issuer')" required>
          <UiInput v-bind="field" v-model="form.issuer" type="url" inputmode="url" autocomplete="off" autocapitalize="none" spellcheck="false" @input="clear('issuer')" />
        </UiFormField>
        <UiFormField :id="FIELD_IDS.clientId" v-slot="field" :label="t('sso.settings.clientId')" :hint="t('sso.settings.clientIdHint')" :error="message('clientId')" required>
          <UiInput v-bind="field" v-model="form.clientId" autocomplete="off" autocapitalize="none" spellcheck="false" @input="clear('clientId')" />
        </UiFormField>
        <p v-if="secretFromEnv" class="text-sm text-muted-foreground">
          {{ t('sso.settings.secretFromEnv') }}
        </p>
        <UiFormField
          v-else
          :id="FIELD_IDS.clientSecret"
          v-slot="field"
          :label="t('sso.settings.clientSecret')"
          :hint="t(keepsSecret ? 'sso.settings.clientSecretKept' : 'sso.settings.clientSecretHint')"
          :error="message('clientSecret')"
          :required="!keepsSecret"
        >
          <UiPasswordInput v-bind="field" v-model="form.clientSecret" autocomplete="new-password" @input="clear('clientSecret')" />
        </UiFormField>
        <UiFormField :id="FIELD_IDS.secretExpiresAt" v-slot="field" :label="t('sso.settings.secretExpiresAt')" :hint="t('sso.settings.secretExpiresAtHint', { days: SSO_SECRET_REMINDER_DAYS })" :error="message('secretExpiresAt')">
          <UiInput v-bind="field" v-model="form.secretExpiresAt" type="date" class="max-w-52" @input="clear('secretExpiresAt')" />
        </UiFormField>
        <UiFormField :id="FIELD_IDS.scopes" v-slot="field" :label="t('sso.settings.scopes')" :hint="t('sso.settings.scopesHint')" :error="message('scopes')">
          <UiInput v-bind="field" v-model="form.scopes" autocomplete="off" autocapitalize="none" spellcheck="false" @input="clear('scopes')" />
        </UiFormField>
      </section>

      <section :aria-labelledby="ids.accounts" class="grid gap-5 border-t border-border pt-6">
        <div class="grid gap-1">
          <h3 :id="ids.accounts" class="text-lg font-semibold text-foreground">
            {{ t('sso.settings.accountsTitle') }}
          </h3>
          <p class="text-sm text-muted-foreground">
            {{ t('sso.settings.accountsText') }}
          </p>
        </div>
        <UiFormField :id="FIELD_IDS.domains" v-slot="field" :label="t('sso.settings.domains')" :hint="t('sso.settings.domainsHint')" :error="message('domains')" :required="google">
          <UiTextarea v-bind="field" v-model="form.domains" rows="2" autocapitalize="none" spellcheck="false" @input="clear('domains')" />
        </UiFormField>
        <UiSwitch v-model="form.trustEmails" :label="t('sso.settings.trustEmails')" :description="t('sso.settings.trustEmailsHint')" />
        <div class="grid gap-2">
          <UiSwitch :id="FIELD_IDS.autoCreate" v-model="form.autoCreate" :label="t('sso.settings.autoCreate')" :description="t('sso.settings.autoCreateHint')" @update:model-value="clear('autoCreate')" />
          <p v-if="message('autoCreate')" class="text-sm font-medium text-destructive" role="alert">
            {{ message('autoCreate') }}
          </p>
        </div>
        <UiFormField :id="FIELD_IDS.createGroups" v-slot="field" :label="t('sso.settings.createGroups')" :hint="t('sso.settings.createGroupsHint')" :error="message('createGroups')">
          <UiTextarea v-bind="field" v-model="form.createGroups" rows="2" autocapitalize="none" spellcheck="false" @input="clear('createGroups')" />
        </UiFormField>
      </section>

      <section :aria-labelledby="ids.roles" class="grid gap-5 border-t border-border pt-6">
        <h3 :id="ids.roles" class="text-lg font-semibold text-foreground">
          {{ t('sso.settings.rolesTitle') }}
        </h3>
        <UiRadioCards v-model="form.roleMode" :legend="t('sso.settings.roleModes.legend')" :options="roleModes" :columns="2" />
        <UiFormField :id="FIELD_IDS.groupsClaim" v-slot="field" :label="t('sso.settings.groupsClaim')" :hint="t('sso.settings.groupsClaimHint')" :error="message('groupsClaim')" :required="form.roleMode === 'claim'">
          <UiInput v-bind="field" v-model="form.groupsClaim" autocomplete="off" autocapitalize="none" spellcheck="false" @input="clear('groupsClaim')" />
        </UiFormField>
        <AdminSsoRoleMapping v-if="form.roleMode === 'claim'" :id="FIELD_IDS.roleMapping" v-model="form.roleMapping" :error="message('roleMapping')" />
      </section>

      <section :aria-labelledby="ids.security" class="grid gap-5 border-t border-border pt-6">
        <h3 :id="ids.security" class="text-lg font-semibold text-foreground">
          {{ t('sso.settings.securityTitle') }}
        </h3>
        <UiRadioCards v-model="form.reauth" :legend="t('sso.settings.reauth.legend')" :hint="t('sso.settings.reauth.hint')" :options="reauthModes" :columns="2" />
        <UiAlert v-if="google && form.reauth === 'login'" variant="warning">
          {{ t('sso.settings.reauth.google') }}
        </UiAlert>
        <UiRadioCards v-model="form.passwordLogin" :legend="t('sso.settings.passwordLogin.legend')" :options="passwordModes" :columns="2" />
        <div v-if="form.passwordLogin === 'emergency'" class="grid gap-3 rounded-lg border border-border p-4 text-sm text-foreground">
          <p class="font-medium">
            {{ t('sso.settings.requirements.title') }}
          </p>
          <ul class="grid gap-2">
            <li v-for="item in requirements" :key="item.text" class="flex items-start gap-2">
              <CircleCheck v-if="item.ok" class="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
              <CircleX v-else class="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
              <span><span class="sr-only">{{ t(item.ok ? 'sso.settings.requirements.done' : 'sso.settings.requirements.missing') }} </span>{{ item.text }}</span>
            </li>
          </ul>
          <p v-if="data.accounts.unlinkedAdmins" class="font-medium">
            {{ t('sso.settings.requirements.unlinkedAdmins', { count: data.accounts.unlinkedAdmins }, data.accounts.unlinkedAdmins) }}
          </p>
        </div>
      </section>

      <div class="grid gap-4 border-t border-border pt-6">
        <UiAlert v-if="formStatus" :variant="formStatus.variant" :live="formStatus.variant === 'error' ? 'assertive' : 'polite'">
          {{ formStatus.message }}
        </UiAlert>
        <div>
          <UiButton type="submit" :loading="saving">
            {{ t('common.save') }}
          </UiButton>
        </div>
      </div>
    </form>

    <!-- Essai et activation -->
    <section v-if="data.settings" :aria-labelledby="ids.test" class="grid gap-4 rounded-xl border border-border bg-surface p-5">
      <div class="grid gap-1">
        <h3 :id="ids.test" tabindex="-1" class="flex items-center gap-2 text-lg font-semibold text-foreground outline-none">
          <ShieldCheck class="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          {{ t('sso.settings.testTitle') }}
        </h3>
        <p class="text-sm text-muted-foreground">
          {{ t('sso.settings.testText') }}
        </p>
      </div>

      <AdminSsoTestResult v-if="data.test" :result="data.test" :settings="data.settings" />
      <UiAlert v-if="testStatus" :variant="testStatus.variant" :live="testStatus.variant === 'error' ? 'assertive' : 'polite'">
        {{ testStatus.message }}
      </UiAlert>

      <p v-if="dirty" :id="ids.dirty" class="text-sm font-medium text-foreground">
        {{ t('sso.settings.dirty') }}
      </p>
      <div class="flex flex-wrap gap-3">
        <UiButton :variant="data.testedAt ? 'outline' : 'primary'" :disabled="dirty" :aria-describedby="dirty ? ids.dirty : undefined" :loading="busy === 'test'" @click="runTest">
          {{ t(data.testedAt ? 'sso.settings.testAgain' : 'sso.settings.test') }}
        </UiButton>
        <UiButton v-if="!enabled" :variant="data.testedAt ? 'primary' : 'outline'" :disabled="dirty || !data.testedAt" :aria-describedby="dirty ? ids.dirty : undefined" :loading="busy === 'enable'" @click="setEnabled(true)">
          {{ t('sso.settings.enable') }}
        </UiButton>
        <UiButton v-else variant="outline" :loading="busy === 'disable'" @click="stopOpen = true">
          {{ t('sso.settings.disable') }}
        </UiButton>
        <UiButton variant="ghost" @click="removeOpen = true">
          {{ t('sso.settings.remove') }}
        </UiButton>
      </div>

      <UiDialog v-model:open="stopOpen" :title="t('sso.settings.disableTitle')" :description="t('sso.settings.disableText', { name })">
        <UiAlert v-if="data.accounts.withoutPassword" variant="warning">
          {{ t('sso.settings.withoutPassword', { count: data.accounts.withoutPassword }, data.accounts.withoutPassword) }}
        </UiAlert>
        <template #actions>
          <UiButton variant="outline" autofocus @click="stopOpen = false">
            {{ t('common.cancel') }}
          </UiButton>
          <UiButton variant="destructive" :loading="busy === 'disable'" @click="setEnabled(false)">
            {{ t('sso.settings.disable') }}
          </UiButton>
        </template>
      </UiDialog>
      <UiDialog v-model:open="removeOpen" :title="t('sso.settings.removeTitle')" :description="t('sso.settings.removeText')">
        <UiAlert v-if="data.accounts.withoutPassword" variant="warning">
          {{ t('sso.settings.withoutPassword', { count: data.accounts.withoutPassword }, data.accounts.withoutPassword) }}
        </UiAlert>
        <template #actions>
          <UiButton variant="outline" autofocus @click="removeOpen = false">
            {{ t('common.cancel') }}
          </UiButton>
          <UiButton variant="destructive" :loading="busy === 'remove'" @click="remove">
            {{ t('sso.settings.remove') }}
          </UiButton>
        </template>
      </UiDialog>
    </section>
  </div>
</template>
