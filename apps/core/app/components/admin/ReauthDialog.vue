<script setup lang="ts">
/**
 * Boîte de dialogue de confirmation d'identité, ouverte par useReauth().run() quand l'API exige une saisie récente
 * (403 REAUTH_REQUIRED). Deux façons, selon le compte : mot de passe, ou nouvelle identification chez le fournisseur
 * (SSO) dans une petite fenêtre qui se ferme seule. Échap ou « Annuler » abandonnent l'action ; une confirmation
 * réussie la rejoue, sans recharger la page. Case « Faire confiance à cet appareil » (décochée à chaque ouverture) si
 * l'option est active (NUXT_PUBLIC_TRUSTED_DEVICE_DAYS).
 *
 * La fenêtre annonce la fin du parcours par un BroadcastChannel : le lien `window.opener` peut être coupé par le
 * fournisseur, et `popup.closed` ne prouve alors plus rien. Au retour sur la page, l'état est aussi relu.
 */
import { SSO_RESULT_CODES, type SsoResultCode } from '#shared/utils/sso'
import { confirmPasswordSchema } from '#shared/schemas/credentials'

const { t } = useI18n()
const { $api } = useNuxtApp()
const { user } = useAuth()
const { open, methods, settle } = useReauth()
const { resultMessage } = useSso()
const trustDays = trustedDeviceDays(useRuntimeConfig().public.trustedDeviceDays)

const formId = useId()
const FIELD_IDS = { password: `${formId}-password` } as const
const trustHintId = `${formId}-trust-hint`
const form = reactive({ password: '', trustDevice: false })
const { validate, message, clear, setError } = useFormValidation(confirmPasswordSchema, FIELD_IDS)
const serverError = ref<string>()
const submitting = ref(false)

const provider = computed(() => methods.value.name || t('sso.provider'))
const description = computed(() => {
  if (methods.value.password) return t('reauth.description')
  return methods.value.sso ? t('reauth.sso.description', { name: provider.value }) : t('reauth.sso.impossible')
})

watch(open, (value) => {
  if (value) {
    form.password = ''
    form.trustDevice = false
    serverError.value = undefined
    clear('password')
  }
  else {
    stopWaiting()
    // Fermeture par Échap ou « Annuler » : l'action est abandonnée (sans effet si déjà confirmée).
    settle(false)
  }
})

async function onSubmit() {
  if (submitting.value) return
  serverError.value = undefined
  const input = validate(form)
  if (!input) return
  submitting.value = true
  try {
    await $api('/api/auth/confirm-password', { method: 'POST', body: { ...input, trustDevice: trustDays > 0 && form.trustDevice } })
    settle(true)
  }
  catch (error) {
    const { code, status, retryAfter } = apiError(error)
    if (code === 'PASSWORD_INCORRECT') setError('password', 'reauth.incorrect')
    else if (status === 429) serverError.value = t('reauth.tooManyAttempts', { minutes: Math.ceil((retryAfter ?? 60) / 60) })
    else serverError.value = t('common.unexpectedError')
  }
  finally {
    submitting.value = false
  }
}

// ─── Chez le fournisseur d'identité ──────────────────────────────────────────

const POPUP = { width: 520, height: 680 }
/** `window` : fenêtre ouverte ; `blocked` : le navigateur l'a bloquée, un lien vers un onglet la remplace. */
const waiting = ref<'window' | 'blocked' | null>(null)
let channel: BroadcastChannel | null = null

const confirmUrl = computed(() => {
  const query = new URLSearchParams({ purpose: 'confirm' })
  if (trustDays > 0 && form.trustDevice) query.set('trustDevice', 'true')
  return `/api/auth/sso/start?${query}`
})

function stopWaiting() {
  channel?.close()
  channel = null
  waiting.value = null
}

function onResult(code: unknown) {
  if (!waiting.value || !(SSO_RESULT_CODES as readonly unknown[]).includes(code)) return
  stopWaiting()
  if (code === 'confirmed') settle(true)
  else serverError.value = resultMessage(code as SsoResultCode, methods.value.name)
}

function openProvider() {
  serverError.value = undefined
  if (!channel) {
    channel = new BroadcastChannel(SSO_CHANNEL)
    channel.onmessage = event => onResult(event.data?.code)
  }
  const left = Math.round(window.screenX + Math.max(0, (window.outerWidth - POPUP.width) / 2))
  const top = Math.round(window.screenY + Math.max(0, (window.outerHeight - POPUP.height) / 2))
  const popup = window.open(confirmUrl.value, '_blank', `popup,width=${POPUP.width},height=${POPUP.height},left=${left},top=${top}`)
  // La page du fournisseur n'a pas à atteindre l'administration.
  if (popup) popup.opener = null
  waiting.value = popup ? 'window' : 'blocked'
}

/** Retour sur la page : la confirmation est peut-être faite, même si son message n'est pas arrivé. */
async function checkConfirmed() {
  if (!waiting.value || document.visibilityState !== 'visible') return
  const state = await $api('/api/auth/sso/link').catch(() => null)
  if (waiting.value && state?.confirm.done) onResult('confirmed')
}

onMounted(() => {
  window.addEventListener('focus', checkConfirmed)
  document.addEventListener('visibilitychange', checkConfirmed)
})
onBeforeUnmount(() => {
  window.removeEventListener('focus', checkConfirmed)
  document.removeEventListener('visibilitychange', checkConfirmed)
  stopWaiting()
})
</script>

<template>
  <UiDialog v-model:open="open" :title="methods.password && !methods.sso ? t('reauth.title') : t('reauth.sso.title')" :description="description">
    <div class="grid gap-4">
      <UiAlert v-if="serverError" variant="error" live="assertive">
        {{ serverError }}
      </UiAlert>

      <form v-if="methods.password" :id="formId" novalidate @submit.prevent="onSubmit">
        <!-- Identifiant associé, pour les gestionnaires de mots de passe. -->
        <input type="email" name="username" autocomplete="username" :value="user?.email ?? ''" hidden>
        <UiFormField :id="FIELD_IDS.password" v-slot="field" :label="t('reauth.password')" :error="message('password')" required>
          <UiPasswordInput
            v-bind="field"
            v-model="form.password"
            name="password"
            autocomplete="current-password"
            autofocus
            @input="clear('password')"
          />
        </UiFormField>
      </form>

      <div v-if="trustDays > 0 && (methods.password || methods.sso)" class="grid gap-1">
        <label class="flex cursor-pointer items-start gap-2.5 text-sm font-medium text-foreground">
          <input
            v-model="form.trustDevice"
            type="checkbox"
            name="trust-device"
            :aria-describedby="trustHintId"
            class="mt-0.5 size-4 shrink-0 accent-primary"
          >
          {{ t('reauth.trustDevice', { days: trustDays }, trustDays) }}
        </label>
        <p :id="trustHintId" class="pl-6.5 text-sm text-muted-foreground">
          {{ methods.password ? t('reauth.trustDeviceHint') : t('reauth.sso.trustDeviceHint') }}
        </p>
      </div>

      <div v-if="methods.sso && methods.password" class="grid justify-items-start gap-3 border-t border-border pt-4">
        <p class="text-sm text-muted-foreground">
          {{ t('reauth.sso.alternative') }}
        </p>
        <UiButton variant="outline" class="h-auto min-h-10 max-w-full py-2 whitespace-normal" @click="openProvider">
          {{ waiting ? t('reauth.sso.reopen') : t('reauth.sso.confirm', { name: provider }) }}
        </UiButton>
      </div>

      <div role="status" class="text-sm text-foreground">
        <p v-if="waiting === 'window'">
          {{ t('reauth.sso.waiting', { name: provider }) }}
        </p>
        <p v-else-if="waiting === 'blocked'">
          {{ t('reauth.sso.blocked') }}
          <a :href="confirmUrl" target="_blank" class="font-medium text-primary underline underline-offset-4">{{ t('reauth.sso.openTab') }}</a>
        </p>
      </div>
    </div>
    <template #actions>
      <UiButton variant="outline" @click="open = false">
        {{ t('common.cancel') }}
      </UiButton>
      <UiButton v-if="methods.password" type="submit" :form="formId" :loading="submitting">
        {{ t('reauth.confirm') }}
      </UiButton>
      <UiButton v-else-if="methods.sso" autofocus class="h-auto min-h-10 max-w-full shrink py-2 whitespace-normal" @click="openProvider">
        {{ waiting ? t('reauth.sso.reopen') : t('reauth.sso.confirm', { name: provider }) }}
      </UiButton>
    </template>
  </UiDialog>
</template>
