import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

/** Classes conditionnelles, conflits Tailwind résolus (la dernière l'emporte), comme dans le core. */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}
