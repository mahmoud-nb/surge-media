import { focusPosition } from '@surge-media/client'
import { surgeImage } from '@surge-media/client/next'
import Image from 'next/image'
import Link from 'next/link'
import { surge } from '../lib/surge'

// Médias lus à chaque requête : pas de rendu au build (aucun core en CI).
export const dynamic = 'force-dynamic'

export default async function Home() {
  const { items } = await surge().media.list({ kind: 'image', limit: 6 })
  const first = items[0]
  return (
    <main>
      <h1>SurgeMedia × Next.js</h1>
      {!first
        ? <p>No public image in the test project: check `.env.local` and the project listing.</p>
        : (
            <>
              <section>
                <h2>Responsive image (sizes)</h2>
                <Image {...surgeImage(first)} sizes="(min-width: 1024px) 640px, (min-width: 768px) 50vw, 100vw" preload />
              </section>
              <section>
                <h2>Fixed size, densities</h2>
                <Image {...surgeImage(first, { width: 320 })} />
              </section>
              <section>
                <h2>Crop on the focal point (CSS: the loader only receives a width)</h2>
                <div className="crop">
                  <Image
                    src={first.urlTemplate ?? first.url}
                    alt={first.altText ?? ''}
                    fill
                    sizes="240px"
                    style={{ objectFit: 'cover', objectPosition: focusPosition(first, 1) }}
                  />
                </div>
              </section>
              <section>
                <h2>All images (client-side navigation)</h2>
                <ul>
                  {items.map(media => (
                    <li key={media.id}>
                      <Link href={`/media/${media.id}`}>
                        <Image {...surgeImage(media, { width: 200 })} />
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            </>
          )}
    </main>
  )
}
