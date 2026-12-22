---
question: "Quelles données SurgeMedia garde-t-il sur les visiteurs ?"
order: 4
status: available
keywords: ["statistiques","mesure d’audience","traceur","cookie","consentement","adresse ip","visiteurs","geoip","pays","vie privée"]
related:
  - label: "Guide des statistiques"
    href: "/guides/statistics/"
---
Aucune qui permette de les identifier. Depuis la version 0.4.0, SurgeMedia compte ce qu’il diffuse sous forme de **totaux** par espace et par média, au fil du temps : requêtes, octets, formats, domaine du site d’affichage, type de client. Ni adresse IP, ni caractéristiques du navigateur, ni identifiant de visiteur ne sont conservés avec ces chiffres, et les médias sont servis sans cookie.

Deux options vont plus loin, et toutes deux restent inactives tant que vous ne les mettez pas en place : les vues et les lectures mesurées par les composants front, sans cookie ni stockage dans le navigateur, et les pays, recherchés dans une base GeoIP que vous installez sur votre propre serveur. Dans les deux cas, seuls des totaux sont enregistrés.

Des adresses IP sont enregistrées ailleurs, pour la sécurité : sessions de l’administration, journal d’audit et journaux de votre propre serveur web. Faites confirmer l’ensemble par votre DPO au regard de votre politique de confidentialité ; le guide d’installation propose un paragraphe à adapter.
