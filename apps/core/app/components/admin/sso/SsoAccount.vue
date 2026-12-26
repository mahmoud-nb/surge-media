<script setup lang="ts">
/**
 * « Mon compte » › Authentification unique : relier son compte à son identité chez le fournisseur (parcours complet, retour
 * ici avec `?sso=<code>`), ou l'en délier. Absent quand aucun fournisseur n'est en service et qu'aucun lien n'existe.
 */
import { Link2, Link2Off } from '@lucide/vue'
import type { SsoResultCode } from '#shared/utils/sso'

const { t, locale } = useI18n()
const { $api } = useNuxtApp()
const { user } = useAuth()
const reauth = useReauth()
const { resultCode, clearResultCode, resultMessage, ssoErrorMessage } = useSso()

const { data, refresh } = await useApiFetch('/api/auth/sso/link')
const titleId = 'account-sso-title'
const name = computed(() => data.value?.name || t('sso.provider'))
const otherEmail = computed(() => {
  const email = data.value?.identity?.email
  return email && email !== user.value?.email ? email : null
})

const returned: SsoResultCode | null = resultCode()
const status = ref<{ variant: 'success' | 'error', message: string } | null>(
  returned ? { variant: returned === 'linked' ? 'success' : 'error', message: resultMessage(returned, data.value?.name) } : null,
)
const visible = computed(() => Boolean(data.value?.active || data.value?.identity || status.value))
const busy = ref<'link' | 'unlink' | null>(null)
const unlinkOpen = ref(false)

onMounted(async () => {
  if (!returned) return
  await clearResultCode()
  document.getElementById(titleId)?.focus()
})

async function link() {
  status.value = null
  busy.value = 'link'
  try {
    const { url } = await reauth.run(() => $api('/api/auth/sso/link', { method: 'POST' }))
    await navigateTo(url, { external: true })
  }
  catch (error) {
    busy.value = null
    if (!isReauthCancelled(error)) status.value = { variant: 'error', message: ssoErrorMessage(error) }
  }
}

async function unlink() {
  status.value = null
  busy.value = 'unlink'
  try {
    await reauth.run(() => $api('/api/auth/sso/link', { method: 'DELETE' }))
    status.value = { variant: 'success', message: t('sso.account.unlinked') }
    await refresh()
  }
  catch (error) {
    if (!isReauthCancelled(error)) status.value = { variant: 'error', message: ssoErrorMessage(error) }
  }
  finally {
    unlinkOpen.value = false
    busy.value = null
  }
}
</script>

<template>
  <section v-if="data && visible" :aria-labelledby="titleId" class="mt-12 grid max-w-3xl gap-4">
    <div class="grid gap-1">
      <div class="flex flex-wrap items-center gap-3">
        <h2 :id="titleId" tabindex="-1" class="text-xl font-semibold text-foreground outline-none">
          {{ t('sso.account.title') }}
        </h2>
        <UiBadge :variant="data.identity ? 'success' : 'neutral'">
          {{ t(data.identity ? 'sso.account.on' : 'sso.account.off') }}
        </UiBadge>
      </div>
      <p class="text-sm text-muted-foreground">
        {{ t('sso.account.description', { name }) }}
      </p>
    </div>

    <UiAlert v-if="status" :variant="status.variant" :live="status.variant === 'error' ? 'assertive' : 'polite'">
      {{ status.message }}
    </UiAlert>

    <div class="grid gap-4 rounded-xl border border-border bg-surface p-5">
      <template v-if="data.identity">
        <i18n-t keypath="sso.account.since" scope="global" tag="p" class="text-sm text-foreground">
          <template #date>
            <NuxtTime :datetime="data.identity.createdAt" :locale="locale" date-style="long" />
          </template>
        </i18n-t>
        <p v-if="otherEmail" class="text-sm break-words text-foreground">
          {{ t('sso.account.otherEmail', { name, email: otherEmail }) }}
        </p>
        <UiAlert v-if="!data.active" variant="warning">
          {{ t('sso.account.inactive') }}
        </UiAlert>
        <p v-if="!data.canUnlink" class="text-sm text-muted-foreground">
          {{ t('sso.account.onlyMethod') }}
        </p>
        <div v-else>
          <UiButton variant="outline" @click="unlinkOpen = true">
            <Link2Off aria-hidden="true" />
            {{ t('sso.account.unlink') }}
          </UiButton>
        </div>
      </template>
      <div v-else>
        <UiButton :disabled="!data.active" :loading="busy === 'link'" class="h-auto min-h-10 max-w-full py-2 whitespace-normal" @click="link">
          <Link2 aria-hidden="true" />
          {{ t('sso.account.link', { name }) }}
        </UiButton>
      </div>
    </div>

    <UiDialog v-model:open="unlinkOpen" :title="t('sso.account.unlinkTitle')" :description="t('sso.account.unlinkText', { name })">
      <template #actions>
        <UiButton variant="outline" autofocus @click="unlinkOpen = false">
          {{ t('common.cancel') }}
        </UiButton>
        <UiButton variant="destructive" :loading="busy === 'unlink'" @click="unlink">
          {{ t('sso.account.unlink') }}
        </UiButton>
      </template>
    </UiDialog>
  </section>
</template>
