import { AudioLines, Blend, Blocks, Crop, Film, Focus, FormInput, House, Image, KeyRound, LayoutGrid, Layers, Link2, Lock, Package, Shapes, TriangleAlert, Upload } from '@lucide/vue'
import type { Component } from 'vue'
import type { MessageKey } from '../i18n'

/** Arborescence de la navigation (architecture-playground.md, § 6.1). */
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
    items: [
      { label: 'nav.items.home', icon: House, route: 'home' },
      { label: 'nav.items.install', icon: Package, route: 'install' },
      { label: 'nav.items.frameworks', icon: Blocks, route: 'frameworks' },
    ],
  },
  {
    id: 'components',
    label: 'nav.sections.components',
    items: [
      { label: 'nav.items.images', icon: Image, route: 'images' },
      { label: 'nav.items.videos', icon: Film, route: 'videos' },
      { label: 'nav.items.audio', icon: AudioLines, route: 'audio' },
      { label: 'nav.items.media', icon: Shapes, route: 'media' },
      { label: 'nav.items.browse', icon: LayoutGrid, route: 'browse' },
      { label: 'nav.items.upload', icon: Upload, route: 'upload' },
    ],
  },
  {
    id: 'recipes',
    label: 'nav.sections.recipes',
    items: [
      { label: 'nav.items.private', icon: Lock, route: 'private' },
      { label: 'nav.items.productForm', icon: FormInput, route: 'product-form' },
      { label: 'nav.items.publishableKey', icon: KeyRound, route: 'publishable-key' },
      { label: 'nav.items.fallbacks', icon: TriangleAlert, route: 'fallbacks' },
      { label: 'nav.items.focalPoint', icon: Focus, route: 'focal-point' },
      { label: 'nav.items.artDirection', icon: Layers, route: 'art-direction' },
      { label: 'nav.items.placeholders', icon: Blend, route: 'placeholders' },
    ],
  },
  {
    id: 'tools',
    label: 'nav.sections.tools',
    items: [{ label: 'nav.items.urlBuilder', icon: Link2, route: 'url-builder' }],
  },
  {
    id: 'soon',
    label: 'nav.sections.soon',
    items: [
      { label: 'nav.items.edit', icon: Crop },
    ],
  },
]
