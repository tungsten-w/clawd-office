# Retrouver les fonctions du bureau

| Vue | Adresse | Fonctions |
|---|---|---|
| Office | `/` | Bureau animé, décoration, alertes et journal |
| Agents | `/dialogue/#agents` | Sessions par projet et recherche par nom, machine, dossier ou modèle |
| Messages | `/dialogue/` | Arbre des sessions et sous-agents, terminal, fichiers, voix, comptes Claude |
| Swarms | `/dialogue/#swarms` | Composition de l’équipe, essaims actifs, en pause ou fermés, votes, points et problèmes |
| Performance | `/performance/#nom` | Efficacité des membres d’un essaim en direct : points par tour, courbe des points, détail |
| Local AI | `/dialogue/#new-local` | Lancer un modèle local : UNSENSORED ou Qwen4 |
| Usage | `/usage/` | Consommation par période, compte, machine et modèle |

## Aller partout au clavier

**Ctrl+K** (ou **⌘K**, ou le bouton **Go to**) ouvre la même recherche sur toutes les pages : agents par sujet, nom, machine ou dossier, pages, **New session** et **New swarm**. Les agents qui attendent une réponse sont en tête. Les accents sont facultatifs. Dans le terminal, Ctrl+K reste au terminal. Le code est dans `internal/web/static/palette.js`.

## Agents

Chaque ligne montre le portrait, le sujet de la session, son état et sa machine ([plan coté](agent-row-sheet.html)). Les compteurs **waiting** et **errors** ouvrent les listes filtrées `#waiting` et `#errors`. **Former agents** ouvre `#former` pour retrouver une session fermée. **Team activity** conserve le tableau de coordination et son adresse historique `#equipe`. Les sous-agents restent attachés à leur parent dans **Messages**.

## Messages

Sans conversation ouverte, la page montre la pièce de Clawd, éclairée selon l’heure ([sa scène](clawd-room/README.md)), et propose les six sessions les plus utiles. **Team messages** ouvre `#messages`. Choisis explicitement le destinataire avant d’envoyer. Si une actualisation retire le destinataire, le texte reste dans le formulaire et l’envoi est bloqué jusqu’à une nouvelle sélection. **Everyone** est un choix explicite. Les comptes se gèrent dans **Claude accounts**.

## Swarms

Les objectifs et les tâches sont résumés : un clic affiche le texte entier et le résultat. **New swarm** ouvre le choix des sièges, des modèles et des sessions déjà ouvertes. **History** mène à `#history`. Les anciens liens `#recap:identifiant` et `#village:nom` ouvrent toujours le bilan et le conseil.

## Messages épinglés

Un agent écrit à l’utilisateur avec `dire`, destinataire `utilisateur`. Le message reste en haut de toutes les pages, plein écran compris, jusqu’à **Answer** ou **Done**. Dans un essaim, la réponse part à tous les membres.

## Développement

Le CSS commun est dans `internal/web/static/navigation.css`. Le routeur vit dans `dialogue/dialogue.js`, l’annuaire dans `dialogue/directory.js` et le tableau collectif dans `dialogue/team.js`.

Avec Go et Node dans le PATH, exécute depuis `tests/browser` les commandes `npm ci`, `npx playwright-core install chromium` puis `npm test`. Le serveur local éphémère et les données fictives permettent de vérifier les écrans de 390 et 1 366 pixels sans toucher aux sessions.
