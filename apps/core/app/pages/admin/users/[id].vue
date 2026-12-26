<script setup lang="ts">
import { ArrowLeft, KeyRound, Link2Off, LogOut, MonitorX, ShieldOff, Trash2 } from '@lucide/vue'
import { NAME_MAX_LENGTH, updateUserSchema } from '#shared/schemas/users'
import { SSO_ERROR_CODES } from '#shared/utils/sso'

/**
 * Fiche d'un compte. Administrateur (users:manage) : profil, rôle, statut, liens, sessions, lien avec le fournisseur
 * d'identité (SSO), compte de secours et suppression. Gestionnaire (users:invite) : fiche en lecture d'un compte qu'il a invité, avec un
 * nouveau lien d'invitation tant qu'elle n'est pas acceptée.
 */
definePageMeta({ layout: 'admin', permission: 'users:invite' })

interface PasswordLink {
  path: string
  purpose: 'INVITATION' | 'RESET'
  expiresAt: string | Date
  email: string
}

interface StatusMessage {
  variant: 'success' | 'error'
  message: string
}

const { t, locale } = useI18n()
const { errorFallback } = useDemoErrors()
const { ssoErrorMessage } = useSso()
const route = useRoute()
const { $api } = useNuxtApp()
const { user: currentUser, refresh: refreshSession, can } = useAuth()
const isAdmin = computed(() => can('users:manage'))
const flash = useFlash()
const initialFlash = flash.consume()

const userId = computed(() => String(route.params.id))
const { data, error, refresh } = await useApiFetch(() => `/api/admin/users/${userId.value}`)
if (error.value?.statusCode === 404) {
  throw createError({ statusCode: 404, statusMessage: 'User not found', fatal: true })
}

const user = computed(() => data.value?.user)
const isSelf = computed(() => user.value?.id === currentUser.value?.id)
const providerName = computed(() => data.value?.signIn.provider ?? t('sso.provider'))
/** Rôle donné par le fournisseur d'identité : il se change chez lui. */
const roleManaged = computed(() => data.value?.sso?.roleManaged ?? false)
/** Compte de secours : seulement si un fournisseur est réglé, ou pour retirer un choix ancien. */
const showEmergency = computed(() => Boolean(data.value?.signIn.provider || user.value?.emergencyLogin))
const displayName = computed(() => user.value?.name || user.value?.email || '')

useSeoMeta({ title: () => displayName.value || t('users.list.title') })

/** Message traduit d'une erreur métier de l'API. */
function userErrorMessage(err: unknown): string {
  const { code } = apiError(err)
  if (code === 'SELF_ACTION') return t('users.errors.selfAction')
  if (code === 'LAST_ADMIN') return t('users.errors.lastAdmin')
  if (code === 'INVITATION_ACCEPTED') return t('users.errors.invitationAccepted')
  if ((SSO_ERROR_CODES as readonly string[]).includes(code ?? '')) return ssoErrorMessage(err)
  return errorFallback(err)
}

// ─── Profil ──────────────────────────────────────────────────────────────────

const FIELD_IDS = { name: 'user-name', role: 'user-role' } as const
const form = reactive<{ name: string, role: Role | '', isActive: boolean, emergencyLogin: boolean }>({ name: '', role: '', isActive: true, emergencyLogin: false })
watch(user, (value) => {
  if (value) Object.assign(form, { name: value.name ?? '', role: value.role, isActive: value.isActive, emergencyLogin: value.emergencyLogin })
}, { immediate: true })

const { validate, message, clear } = useFormValidation(updateUserSchema, FIELD_IDS)
const profileStatus = ref<StatusMessage | null>(null)
// Rôle, statut, lien de mot de passe, double authentification et suppression : mot de passe redemandé (mode sudo).
const reauth = useReauth()
const saving = ref(false)

async function saveProfile() {
  profileStatus.value = null
  // Son propre compte : ni rôle, ni désactivation (le serveur l'impose aussi).
  const input = validate(isSelf.value ? { name: form.name, emergencyLogin: form.emergencyLogin } : { ...form })
  if (!input) return

  saving.value = true
  try {
    await reauth.run(async () => {
      await $api(`/api/admin/users/${userId.value}`, { method: 'PATCH', body: input })
    })
    await refresh()
    if (isSelf.value) await refreshSession()
    profileStatus.value = { variant: 'success', message: t('users.edit.saved') }
  }
  catch (err) {
    if (!isReauthCancelled(err)) profileStatus.value = { variant: 'error', message: userErrorMessage(err) }
  }
  finally {
    saving.value = false
  }
}

// ─── Accès : lien de mot de passe et sessions ───────────────────────────────

const link = ref<PasswordLink | null>((initialFlash?.payload?.invitation as PasswordLink | undefined) ?? null)
const accessStatus = ref<StatusMessage | null>(null)
const generating = ref(false)
const revoking = ref(false)

async function generateLink() {
  accessStatus.value = null
  link.value = null
  generating.value = true
  try {
    const result = await reauth.run(() => $api(`/api/admin/users/${userId.value}/password-link`, { method: 'POST' }))
    link.value = { ...result, email: user.value?.email ?? '' }
    await refresh()
  }
  catch (err) {
    if (!isReauthCancelled(err)) accessStatus.value = { variant: 'error', message: userErrorMessage(err) }
  }
  finally {
    generating.value = false
  }
}

const revokingDevices = ref(false)

// ─── Double authentification : réinitialisation par un administrateur (mode sudo) ──

const { mfaErrorMessage } = useMfaErrors()
const mfaResetOpen = ref(false)
const resettingMfa = ref(false)

async function resetMfa() {
  accessStatus.value = null
  resettingMfa.value = true
  try {
    await reauth.run(() => $api(`/api/admin/users/${userId.value}/mfa`, { method: 'DELETE' }))
    mfaResetOpen.value = false
    accessStatus.value = { variant: 'success', message: t('users.mfa.resetDone') }
    await refresh()
  }
  catch (err) {
    mfaResetOpen.value = false
    if (!isReauthCancelled(err)) accessStatus.value = { variant: 'error', message: mfaErrorMessage(err) }
  }
  finally {
    resettingMfa.value = false
  }
}

// ─── Fournisseur d'identité (SSO) : délier le compte (mode sudo) ─────────────

const unlinkOpen = ref(false)
const unlinking = ref(false)

async function unlinkSso() {
  accessStatus.value = null
  unlinking.value = true
  try {
    await reauth.run(() => $api(`/api/admin/users/${userId.value}/sso`, { method: 'DELETE' }))
    accessStatus.value = { variant: 'success', message: t('sso.users.unlinked') }
    await refresh()
  }
  catch (err) {
    if (!isReauthCancelled(err)) accessStatus.value = { variant: 'error', message: userErrorMessage(err) }
  }
  finally {
    unlinkOpen.value = false
    unlinking.value = false
  }
}

/** Retire la confiance de tous les appareils du compte : ses actions sensibles redemanderont le mot de passe. */
async function revokeDevices() {
  accessStatus.value = null
  revokingDevices.value = true
  try {
    const { revoked } = await $api(`/api/admin/users/${userId.value}/trusted-devices`, { method: 'DELETE' })
    accessStatus.value = { variant: 'success', message: t('users.access.devicesRevoked', { count: revoked }, revoked) }
    await refresh()
  }
  catch (err) {
    accessStatus.value = { variant: 'error', message: userErrorMessage(err) }
  }
  finally {
    revokingDevices.value = false
  }
}

async function revokeSessions() {
  accessStatus.value = null
  revoking.value = true
  try {
    const { revoked } = await $api(`/api/admin/users/${userId.value}/sessions`, { method: 'DELETE' })
    accessStatus.value = { variant: 'success', message: t('users.access.sessionsRevoked', { count: revoked }, revoked) }
    await refresh()
  }
  catch (err) {
    accessStatus.value = { variant: 'error', message: userErrorMessage(err) }
  }
  finally {
    revoking.value = false
  }
}

// ─── Suppression ─────────────────────────────────────────────────────────────

const deleteOpen = ref(false)
const deleting = ref(false)
const deleteError = ref<string>()

async function deleteUser() {
  deleteError.value = undefined
  deleting.value = true
  try {
    await reauth.run(async () => {
      await $api(`/api/admin/users/${userId.value}`, { method: 'DELETE' })
    })
    flash.set({ variant: 'success', message: t('users.delete.success', { email: user.value?.email ?? '' }) })
    deleteOpen.value = false
    await navigateTo('/admin/users')
  }
  catch (err) {
    if (!isReauthCancelled(err)) deleteError.value = userErrorMessage(err)
  }
  finally {
    deleting.value = false
  }
}
</script>

<template>
  <div class="mx-auto max-w-4xl">
    <NuxtLink to="/admin/users" class="mb-4 inline-flex items-center gap-1.5 rounded-lg text-sm font-medium text-muted-foreground hover:text-foreground">
      <ArrowLeft class="size-4" aria-hidden="true" />
      {{ isAdmin ? t('users.backToList') : t('users.backToInvitations') }}
    </NuxtLink>

    <UiAlert v-if="error" variant="error" live="assertive" :title="t('users.edit.loadError')">
      <UiButton variant="outline" size="sm" class="mt-2" @click="refresh()">
        {{ t('common.retry') }}
      </UiButton>
    </UiAlert>

    <template v-else-if="user && data">
      <AdminPageHeader :title="displayName" :description="user.name ? user.email : undefined">
        <template #actions>
          <AdminUserStatusBadge :status="user.status" />
        </template>
      </AdminPageHeader>

      <div class="grid gap-6">
        <UiAlert v-if="initialFlash" :variant="initialFlash.variant" live="polite">
          {{ initialFlash.message }}
        </UiAlert>

        <AdminPasswordLinkPanel v-if="link" v-bind="link" :user-id="userId" />

        <!-- Profil -->
        <section aria-labelledby="profile-title" class="rounded-xl border border-border bg-surface p-6 shadow-xs">
          <h2 id="profile-title" class="text-lg font-semibold text-foreground">
            {{ t('users.edit.profileTitle') }}
          </h2>
          <template v-if="!isAdmin">
            <dl class="mt-5 grid gap-4 text-sm sm:grid-cols-3">
              <div class="grid gap-1">
                <dt class="text-muted-foreground">
                  {{ t('users.fields.email') }}
                </dt>
                <dd class="font-medium break-all text-foreground">
                  {{ user.email }}
                </dd>
              </div>
              <div class="grid gap-1">
                <dt class="text-muted-foreground">
                  {{ t('users.fields.name') }}
                </dt>
                <dd class="font-medium text-foreground">
                  {{ user.name || t('admin.dashboard.account.noName') }}
                </dd>
              </div>
              <div class="grid gap-1">
                <dt class="text-muted-foreground">
                  {{ t('users.fields.role') }}
                </dt>
                <dd class="font-medium text-foreground">
                  {{ t(`roles.${user.role}.label`) }}
                </dd>
              </div>
            </dl>
            <p class="mt-4 text-sm text-muted-foreground">
              {{ t('users.view.readOnlyNote') }}
            </p>
          </template>
          <form v-else class="mt-5 grid gap-6" novalidate @submit.prevent="saveProfile">
            <UiAlert v-if="profileStatus" :variant="profileStatus.variant" :live="profileStatus.variant === 'error' ? 'assertive' : 'polite'">
              {{ profileStatus.message }}
            </UiAlert>

            <dl class="grid gap-1 text-sm">
              <dt class="font-medium text-foreground">
                {{ t('users.fields.email') }}
              </dt>
              <dd class="break-all text-muted-foreground">
                {{ user.email }}
              </dd>
            </dl>

            <UiFormField :id="FIELD_IDS.name" v-slot="field" :label="t('users.fields.name')" :hint="t('users.fields.nameHint')" :error="message('name')" class="max-w-md">
              <UiInput v-bind="field" v-model="form.name" name="name" autocomplete="off" :maxlength="NAME_MAX_LENGTH" @input="clear('name')" />
            </UiFormField>

            <AdminRoleField
              :id="FIELD_IDS.role"
              v-model="form.role"
              :legend="t('users.fields.role')"
              :hint="isSelf ? t('users.edit.selfRoleHint') : roleManaged ? t('sso.users.roleManaged', { name: providerName }) : undefined"
              :error="message('role')"
              :disabled="isSelf || roleManaged"
            />

            <UiSwitch
              v-model="form.isActive"
              :label="t('users.fields.active')"
              :description="isSelf ? t('users.edit.selfActiveHint') : t('users.fields.activeHint')"
              :disabled="isSelf"
            />

            <UiSwitch v-if="showEmergency" v-model="form.emergencyLogin" :label="t('sso.users.emergency')" :description="t('sso.users.emergencyHint')" />

            <div class="flex justify-end">
              <UiButton type="submit" :loading="saving">
                {{ t('common.save') }}
              </UiButton>
            </div>
          </form>
        </section>

        <!-- Projets -->
        <section aria-labelledby="projects-title" class="rounded-xl border border-border bg-surface p-6 shadow-xs">
          <h2 id="projects-title" class="text-lg font-semibold text-foreground">
            {{ t('users.view.projectsTitle') }}
          </h2>
          <ul v-if="data.projects.length" class="mt-4 divide-y divide-border rounded-lg border border-border text-sm">
            <li v-for="project in data.projects" :key="project.id" class="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <span class="flex flex-wrap items-center gap-2">
                <NuxtLink :to="`/admin/projects/${project.id}/members`" class="font-medium text-primary underline-offset-4 hover:underline">
                  {{ project.name }}
                </NuxtLink>
                <UiBadge v-if="project.archivedAt">
                  {{ t('projects.status.archived') }}
                </UiBadge>
              </span>
              <span class="text-muted-foreground">{{ project.role ? t(`projectRoles.${project.role}.label`) : '' }}</span>
            </li>
          </ul>
          <p v-else class="mt-2 text-sm text-muted-foreground">
            {{ isAdmin ? t('users.view.noProjects') : t('users.view.noSharedProjects') }}
          </p>
        </section>

        <!-- Accès et sécurité -->
        <section aria-labelledby="access-title" class="rounded-xl border border-border bg-surface p-6 shadow-xs">
          <h2 id="access-title" class="text-lg font-semibold text-foreground">
            {{ t('users.access.title') }}
          </h2>

          <dl class="mt-5 grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <div class="grid content-start gap-1">
              <dt class="text-muted-foreground">
                {{ t('users.access.password') }}
              </dt>
              <dd class="font-medium text-foreground">
                {{ user.hasPassword ? t('users.access.passwordSet') : user.ssoLinked ? t('sso.users.noPassword') : t('users.access.passwordPending') }}
              </dd>
            </div>
            <div v-if="isAdmin && (data.sso || data.signIn.provider)" class="grid content-start gap-1">
              <dt class="text-muted-foreground">
                {{ t('sso.users.label') }}
              </dt>
              <dd class="font-medium text-foreground">
                <template v-if="data.sso">
                  {{ t('sso.users.linkedOn', { date: new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(data.sso.createdAt)) }) }}
                  <span v-if="data.sso.email && data.sso.email !== user.email" class="block font-normal break-all text-muted-foreground">{{ data.sso.email }}</span>
                </template>
                <template v-else>
                  {{ t('sso.users.notLinked') }}
                </template>
              </dd>
            </div>
            <div class="grid content-start gap-1">
              <dt class="text-muted-foreground">
                {{ t('users.columns.lastLogin') }}
              </dt>
              <dd class="font-medium text-foreground">
                <NuxtTime v-if="user.lastLoginAt" :datetime="user.lastLoginAt" :locale="locale" date-style="medium" time-style="short" />
                <span v-else>{{ t('users.list.never') }}</span>
              </dd>
            </div>
            <div v-if="isAdmin" class="grid content-start gap-1">
              <dt class="text-muted-foreground">
                {{ t('users.access.sessions') }}
              </dt>
              <dd class="font-medium text-foreground">
                {{ data.activeSessions }}
              </dd>
            </div>
            <div v-if="data.trustedDevices !== null" class="grid content-start gap-1">
              <dt class="text-muted-foreground">
                {{ t('users.access.trustedDevices') }}
              </dt>
              <dd class="font-medium text-foreground">
                {{ data.trustedDevices }}
              </dd>
            </div>
            <div class="grid content-start gap-1">
              <dt class="text-muted-foreground">
                {{ t('users.mfa.label') }}
              </dt>
              <dd class="font-medium text-foreground">
                <template v-if="data.mfa">
                  {{ t('users.mfa.enabledOn', { date: new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date(data.mfa.enabledAt ?? Date.now())) }) }}
                  <span class="block font-normal text-muted-foreground">{{ t('users.mfa.codesLeft', { count: data.mfa.recoveryCodesLeft }, data.mfa.recoveryCodesLeft) }}</span>
                </template>
                <template v-else>
                  {{ user.mfaEnabled ? t('users.mfa.on') : t('users.mfa.off') }}
                </template>
              </dd>
            </div>
          </dl>

          <p v-if="data.pendingLink" class="mt-4 text-sm text-muted-foreground">
            <i18n-t :keypath="`users.access.pending.${data.pendingLink.purpose === 'INVITATION' ? 'invitation' : 'reset'}`" tag="span" scope="global">
              <template #date>
                <NuxtTime :datetime="data.pendingLink.expiresAt" :locale="locale" date-style="long" time-style="short" />
              </template>
            </i18n-t>
          </p>

          <UiAlert v-if="accessStatus" :variant="accessStatus.variant" :live="accessStatus.variant === 'error' ? 'assertive' : 'polite'" class="mt-4">
            {{ accessStatus.message }}
          </UiAlert>

          <p v-if="!isAdmin && user.status === 'active'" class="mt-4 text-sm text-muted-foreground">
            {{ t('users.access.invitationAccepted') }}
          </p>
          <p v-if="!data.signIn.passwordAllowed" class="mt-4 text-sm text-muted-foreground">
            {{ t('sso.users.passwordRestricted', { name: providerName }) }}
          </p>
          <div v-if="isAdmin || (user.status === 'invited' && data.signIn.passwordAllowed)" class="mt-5 flex flex-wrap gap-3">
            <UiButton v-if="data.signIn.passwordAllowed" variant="outline" :disabled="!user.isActive" :loading="generating" @click="generateLink">
              <KeyRound aria-hidden="true" />
              {{ user.status === 'invited' ? t('users.access.newInvitation') : t('users.access.resetLink') }}
            </UiButton>
            <UiButton v-if="isAdmin" variant="outline" :disabled="data.activeSessions === 0" :loading="revoking" @click="revokeSessions">
              <LogOut aria-hidden="true" />
              {{ isSelf ? t('users.access.revokeOtherSessions') : t('users.access.revokeSessions') }}
            </UiButton>
            <UiButton v-if="data.trustedDevices !== null" variant="outline" :disabled="data.trustedDevices === 0" :loading="revokingDevices" @click="revokeDevices">
              <MonitorX aria-hidden="true" />
              {{ t('users.access.revokeDevices') }}
            </UiButton>
            <UiButton v-if="isAdmin && user.mfaEnabled && !isSelf" variant="outline" @click="mfaResetOpen = true">
              <ShieldOff aria-hidden="true" />
              {{ t('users.mfa.reset') }}
            </UiButton>
            <UiButton v-if="data.sso && !isSelf" variant="outline" @click="unlinkOpen = true">
              <Link2Off aria-hidden="true" />
              {{ t('sso.users.unlink') }}
            </UiButton>
          </div>
          <UiDialog v-model:open="unlinkOpen" :title="t('sso.users.unlinkTitle')" :description="t('sso.users.unlinkText', { email: user.email, name: providerName })">
            <template #actions>
              <UiButton variant="outline" autofocus @click="unlinkOpen = false">
                {{ t('common.cancel') }}
              </UiButton>
              <UiButton variant="destructive" :loading="unlinking" @click="unlinkSso">
                {{ t('sso.users.unlink') }}
              </UiButton>
            </template>
          </UiDialog>
          <UiDialog
            v-model:open="mfaResetOpen"
            :title="t('users.mfa.resetTitle')"
            :description="t('users.mfa.resetDescription', { email: user.email })"
          >
            <template #actions>
              <UiButton variant="outline" autofocus @click="mfaResetOpen = false">
                {{ t('common.cancel') }}
              </UiButton>
              <UiButton variant="destructive" :loading="resettingMfa" @click="resetMfa">
                {{ t('users.mfa.resetConfirm') }}
              </UiButton>
            </template>
          </UiDialog>
          <p v-if="!user.isActive" class="mt-3 text-sm text-muted-foreground">
            {{ isAdmin ? t('users.access.inactiveHint') : t('users.access.inactiveByAdmin') }}
          </p>
        </section>

        <!-- Suppression -->
        <section v-if="isAdmin && !isSelf" aria-labelledby="danger-title" class="rounded-xl border border-destructive/40 bg-surface p-6 shadow-xs">
          <h2 id="danger-title" class="text-lg font-semibold text-foreground">
            {{ t('users.delete.title') }}
          </h2>
          <p class="mt-2 text-sm text-muted-foreground">
            {{ t('users.delete.description') }}
          </p>
          <UiButton variant="destructive" class="mt-4" @click="deleteOpen = true">
            <Trash2 aria-hidden="true" />
            {{ t('users.delete.open') }}
          </UiButton>

          <UiDialog
            v-model:open="deleteOpen"
            :title="t('users.delete.confirmTitle')"
            :description="t('users.delete.confirmDescription', { email: user.email })"
          >
            <UiAlert v-if="deleteError" variant="error" live="assertive">
              {{ deleteError }}
            </UiAlert>
            <template #actions>
              <UiButton variant="outline" autofocus @click="deleteOpen = false">
                {{ t('common.cancel') }}
              </UiButton>
              <UiButton variant="destructive" :loading="deleting" @click="deleteUser">
                {{ t('users.delete.confirm') }}
              </UiButton>
            </template>
          </UiDialog>
        </section>
      </div>
    </template>
  </div>
</template>
