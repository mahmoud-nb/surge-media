<script setup lang="ts">
/**
 * Fin d'une confirmation chez le fournisseur d'identité, dans la petite fenêtre ouverte par <AdminReauthDialog> :
 * annonce le résultat à la page qui attend, puis se ferme. Le message ne donne aucun droit (la page rejoue l'action,
 * que le serveur accepte ou refuse). Si le navigateur refuse la fermeture, le texte dit quoi faire.
 */
definePageMeta({ layout: false })

const { t } = useI18n()
const { resultCode, resultMessage } = useSso()
const code = resultCode() ?? 'expired'
const confirmed = code === 'confirmed'
const title = computed(() => (confirmed ? t('sso.done.title') : t('sso.done.failedTitle')))

useSeoMeta({ title: () => title.value, robots: 'noindex, nofollow' })

let timer: ReturnType<typeof setTimeout> | undefined
onMounted(() => {
  const channel = new BroadcastChannel(SSO_CHANNEL)
  channel.postMessage({ code })
  // Le temps que le message parte.
  timer = setTimeout(() => {
    channel.close()
    window.close()
  }, 150)
})
onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <main id="main" class="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 px-6 py-10">
    <AppLogo class="self-start" />
    <h1 class="text-2xl font-semibold tracking-tight text-foreground">
      {{ title }}
    </h1>
    <UiAlert :variant="confirmed ? 'success' : 'error'">
      {{ resultMessage(code) }}
    </UiAlert>
    <p class="text-muted-foreground">
      {{ confirmed ? t('sso.done.close') : t('sso.done.failedClose') }}
    </p>
  </main>
</template>
