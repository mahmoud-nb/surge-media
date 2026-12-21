import { surgeImage } from '@surge-media/client/next'
import Image from 'next/image'
import Link from 'next/link'
import { surge } from '../../../lib/surge'

export const dynamic = 'force-dynamic'

export default async function MediaPage({ params }: { params: Promise<{ id: string }> }) {
  const media = await surge().media.get((await params).id)
  return (
    <main>
      <Link href="/">Back</Link>
      <h1>{media.title ?? media.filename}</h1>
      <Image {...surgeImage(media)} sizes="(min-width: 1024px) 960px, 100vw" />
    </main>
  )
}
