---
question: "Les images ont-elles un aperçu pendant le chargement ?"
order: 8
status: available
keywords: ["aperçu","placeholder","flou","lqip","thumbhash","blurhash","couleur moyenne","chargement","lcp","cls","décalage de mise en page"]
related:
  - label: "SDK et composants"
    href: "/reference/sdks/#aperçus-pendant-le-chargement"
  - label: "Nuxt Image, Next.js et Astro"
    href: "/reference/image-components/#aperçus-pendant-le-chargement"
---
Oui, depuis la version 0.3.0. Pour chaque image, et chaque vidéo ou son qui a une image d’affiche ou une pochette, le serveur calcule sa couleur moyenne et une [ThumbHash](https://evanw.github.io/thumbhash/), un aperçu flou qui tient en une trentaine de caractères. L’API renvoie les deux dans le champ `placeholder`, sans requête de plus.

Les composants Vue affichent la couleur derrière l’image pendant son chargement, puis la retirent : une trentaine d’octets de HTML par image. L’aperçu flou est à une option près (`placeholder="thumbhash"`, 4 à 6 Kio par image). Le client le décode pour les aperçus de Nuxt Image et de Next.js. Une image transparente n’a jamais de couleur, et la place est réservée dès le premier affichage : rien ne bouge quand l’image arrive.

Les médias envoyés avant la mise à jour reçoivent leur aperçu en tâche de fond, sans ralentir la diffusion.
