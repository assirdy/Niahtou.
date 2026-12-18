# Niahtou_ — MVP de chat anonyme

Prototype fonctionnel de discussion écrite aléatoire entre hommes et femmes, sans compte utilisateur.

## Prérequis
- Node.js 20 ou plus récent
- npm

## Lancer en local
```bash
npm install
npm start
```
Puis ouvrir http://localhost:3000.

## Ce que contient ce MVP
- Page d'accueil sombre et responsive
- Déclaration d'âge minimum de 19 ans
- Choix du genre et du genre recherché
- Mise en relation mutuelle (les deux personnes doivent rechercher le genre de l'autre)
- Chat texte en temps réel avec Socket.IO
- Suivant, quitter et signaler
- Pseudonymes aléatoires

## Limites importantes avant une ouverture publique
Ce projet est un MVP, pas encore un service prêt pour une large audience.

1. **Âge :** la case est une simple déclaration et ne vérifie pas réellement l'âge. Avant lancement public, choisir une méthode d'assurance de l'âge proportionnée et conforme aux règles applicables dans les pays ciblés.
2. **Modération :** le bouton de signalement écrit actuellement un événement dans les journaux du serveur et bloque la paire pendant la durée de vie du serveur. Il faut ajouter un traitement réel des signalements, une procédure de modération, des règles communautaires et une réponse aux urgences.
3. **Blocage :** les blocages sont temporaires et disparaissent au redémarrage. Un stockage sécurisé est nécessaire pour un blocage durable.
4. **Vie privée :** les messages ne sont pas enregistrés par l'application et les sessions sont en mémoire. L'hébergeur et l'infrastructure peuvent néanmoins traiter des données techniques (ex. adresse IP). Publier une politique de confidentialité exacte, définir les durées de conservation et sécuriser les journaux.
5. **Sécurité et abus :** ajouter une protection anti-bot, des limites de connexions et de messages, une surveillance, des sauvegardes des données de modération et des tests de charge.
6. **Production :** activer HTTPS, configurer les en-têtes de sécurité et les paramètres de proxy de l'hébergeur. Pour plusieurs instances serveur, remplacer les files d'attente en mémoire par un adaptateur partagé (ex. Redis).

## Déploiement
Le dossier peut être déployé sur un hébergeur Node.js qui prend en charge les connexions WebSocket (par exemple Render, Railway ou un VPS). Définir la commande de démarrage `npm start`. Le site ne devient public qu'après déploiement et configuration d'un nom de domaine.

## Modèle de fonctionnement
L'anonymat signifie ici que les utilisateurs ne voient pas l'identité civile des autres. Il ne faut pas promettre un anonymat absolu : les données techniques nécessaires au fonctionnement du service peuvent exister côté hébergeur.
