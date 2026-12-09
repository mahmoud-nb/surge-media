import { AudioLines, Crop, Film, House, Image, KeyRound, LayoutGrid, Lock, TriangleAlert, Upload } from '@lucide/vue'
import type { Component } from 'vue'
import type { MessageKey } from '../i18n'

/** Arborescence de la navigation (architecture-playground.md, § 6.1). Les ateliers des composants arrivent en PG-3. */
export interface NavItem {
  label: MessageKey
  icon: Component
  /** Nom de la route ; absent pour une entrée « Bientôt » (sans lien). */
  route?: string
}

export interface NavSection {
  id: string
  label: MessageKey
  items: NavItem[]
}

export const NAVIGATION: NavSection[] = [
  {
    id: 'start',
    label: 'nav.sections.start',
    items: [{ label: 'nav.items.home', icon: House, route: 'home' }],
  },
  {
    id: 'components',
    label: 'nav.sections.components',
    items: [
      { label: 'nav.items.images', icon: Image, route: 'images' },
      { label: 'nav.items.videos', icon: Film, route: 'videos' },
      { label: 'nav.items.audio', icon: AudioLines, route: 'audio' },
      { label: 'nav.items.upload', icon: Upload, route: 'upload' },
    ],
  },
  {
    id: 'recipes',
    label: 'nav.sections.recipes',
    items: [
      { label: 'nav.items.private', icon: Lock, route: 'private' },
      { label: 'nav.items.publishableKey', icon: KeyRound, route: 'publishable-key' },
      { label: 'nav.items.fallbacks', icon: TriangleAlert, route: 'fallbacks' },
    ],
  },
  {
    id: 'soon',
    label: 'nav.sections.soon',
    items: [
      { label: 'nav.items.browse', icon: LayoutGrid },
      { label: 'nav.items.edit', icon: Crop },
    ],
  },
]
