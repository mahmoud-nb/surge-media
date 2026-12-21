<script setup lang="ts">
/** Onglet « Statistiques » d'un projet : statistiques de diffusion de ses médias (`media:read`). */
definePageMeta({ layout: 'admin' })

const { t } = useI18n()
const route = useRoute()

const projectId = computed(() => String(route.params.id))
const { data, error, refresh } = await useApiFetch(() => `/api/admin/projects/${projectId.value}`)
if (error.value?.statusCode === 404) {
  throw createError({ statusCode: 404, statusMessage: 'Project not found', fatal: true })
}
const project = computed(() => data.value?.project)
const { spaces } = useAnalyticsSpaces()

useSeoMeta({ title: () => (project.value ? t('stats.meta.project', { name: project.value.name }) : t('projects.list.title')) })
</script>

<template>
  <div class="mx-auto max-w-6xl">
    <UiAlert v-if="error" variant="error" live="assertive" :title="t('projects.overview.loadError')">
      <UiButton variant="outline" size="sm" class="mt-2" @click="refresh()">
        {{ t('common.retry') }}
      </UiButton>
    </UiAlert>

    <template v-else-if="project">
      <AdminProjectHeader :project="project" :scopes="data?.scopes ?? []" />
      <h2 class="sr-only">
        {{ t('stats.title') }}
      </h2>
      <UiAlert v-if="spaces && !spaces.enabled" variant="info" :title="t('stats.disabledTitle')">
        {{ t('stats.disabledText') }}
      </UiAlert>
      <AdminStatsView v-else :project-id="project.id" :heading-level="3" />
    </template>
  </div>
</template>
