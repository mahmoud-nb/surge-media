---
question: "SurgeMedia envoie-t-il des notifications (webhooks) ?"
order: 8
status: available
keywords: ["webhook","événement","notification","callback","bus","standard webhooks","signature"]
related:
  - label: "Guide des webhooks"
    href: "/guides/webhooks/"
---
Oui, depuis la version 0.3.0. Chaque projet peut enregistrer jusqu’à 20 destinations HTTPS qui reçoivent un `POST` signé quand ses médias changent : envoi, modification, corbeille, restauration, suppression, et fin du traitement d’une vidéo ou d’un son (réussite ou échec).

Les messages suivent le format ouvert **Standard Webhooks** : `verifyWebhook()` de `@surge-media/client/server`, ou les bibliothèques officielles du standard, les vérifient en quelques lignes. SurgeMedia réessaie pendant environ 3 jours, désactive une destination qui échoue sans cesse en prévenant les propriétaires du projet, et garde un historique des livraisons depuis lequel renvoyer. Les réseaux internes sont refusés sauf si l’exploitant les ouvre.
