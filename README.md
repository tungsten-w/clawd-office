<div align="center">

# 🦀 clawd-office

**Le bureau en pixel art où vivent tes agents Claude Code, Codex, Gemini et OpenCode.**

![Le bureau en pleine journée : chaque personnage est une vraie session](docs/images/office-day.gif)

![Go](https://img.shields.io/badge/Go-un_seul_binaire-00ADD8?logo=go&logoColor=white)
![Linux](https://img.shields.io/badge/Linux-PC_·_VPS_·_Raspberry_Pi-333?logo=linux&logoColor=white)
![Pages sans dépendance](https://img.shields.io/badge/pages-sans_framework-d97757)
[![Version Blood](https://img.shields.io/badge/version_Blood-expérimentale-b3261e)](https://github.com/tungsten-w/clawd-office-blood)

[Essayer](#-essayer-en-une-minute) · [Installer](#-installer) · [Guide complet](docs/guide.md) · [Navigation](docs/navigation.md) · [Version Blood 🩸](https://github.com/tungsten-w/clawd-office-blood)

</div>

---

Chaque session de chacune de tes machines devient un petit personnage. Il tape quand il travaille,
se lève avec un « ? » quand il attend ta réponse, prend un café quand il a fini, et dort sur le
canapé quand il ne fait rien. Un clic dessus, et tu lis sa conversation ou tu lui écris.

C'est un vrai outil de supervision… déguisé en Tamagotchi de bureau.

## 🏢 Le bureau vit tout seul

| La nuit tombe à l'heure réelle | La salle du conseil attend les essaims |
|:---:|:---:|
| ![Le bureau la nuit, lampes allumées](docs/images/night.png) | ![La grande table ovale du conseil](docs/images/council.png) |

Météo, voitures, sapin de Noël, OVNI de minuit, et **Clawd I**, l'empereur du bureau, sur son cheval
blanc. Et quand tous tes comptes sont à leur limite…

<div align="center">

![Alerte rouge : gyrophares, et les agents courent partout](docs/images/office-panic.gif)

*« MY TOKENS! »*

</div>

## 💬 Parle à tes agents, d'où tu veux

![La page Messages : les sessions à gauche, la conversation à droite](docs/images/messages.png)

- **Messages** : la conversation, le vrai terminal, les fichiers, la voix. Aussi sur téléphone.
- **New session** : ouvre un agent sur n'importe quelle machine, ou déménage-le vers une autre.
- **Ctrl+K** : va à n'importe quel agent ou page en quelques lettres.

![La page Agents, par projet](docs/images/agents.png)

## 🐝 Fais-les travailler en essaim

Donne un but. Les agents proposent des pistes, débattent, votent un plan, se partagent les tâches,
puis un juge note chacun.

![La page Performance d'un essaim en direct](docs/images/performance.png)

## 🎨 Toute la famille

Chaque modèle a son personnage.

<div align="center">
<img src="docs/opencode-go-chibis.png" alt="34 personnages en pixel art, un par modèle" width="720">
</div>

## 🚀 Essayer en une minute

Il faut [Go](https://go.dev/dl/). La démo est entièrement inventée : elle ne lit aucune de tes sessions.

```sh
git clone https://github.com/tungsten-w/clawd-office
cd clawd-office
go run ./cmd/clawd-office demo
```

Puis ouvre **http://127.0.0.1:17897/?demo**. Ajoute `&limit` pour la panique, `&hour=23` pour la nuit,
`&weather=snow` pour la neige ou `&ufo&hour=23` pour l'OVNI.

## 📦 Installer

clawd-office tourne sous Linux et relie tes machines par [NetBird](https://netbird.io).

```sh
./scripts/build.sh                                        # les programmes vont dans dist/
./dist/clawd-office-linux-amd64 install-agent --web       # la machine qui sert la page
./dist/clawd-office-linux-amd64 install-agent             # chacune des autres machines
clawd-office talk-token                                   # le jeton pour lire et écrire aux agents
```

La page est sur `http://<ip-netbird>:7878/`. Sur un Raspberry Pi, prends `clawd-office-linux-arm64`.
Tu préfères le terminal ? Lance simplement `clawd-office`.

👉 Tous les détails : [installation](docs/guide.md#installation) ·
[le jeton](docs/guide.md#parler-aux-claudes--le-jeton) ·
[réglages](docs/guide.md#configuration--configclawd-officeagentstoml) ·
[architecture](docs/guide.md#architecture)

## 🔒 Privé par défaut

Sans jeton, le réseau ne voit que le nom des sessions, leur dossier, leur état, l'outil en cours et le
fichier touché. **Jamais** un message, une réponse ou une commande. Le programme n'écoute que sur
NetBird. [En savoir plus](docs/guide.md#sécurité-et-confidentialité).

## 🩸 La version Blood

Tout clawd-office existe aussi réécrit en [Blood](https://github.com/anomalyco/blood), un langage
encore en pré-alpha : **[clawd-office-blood](https://github.com/tungsten-w/clawd-office-blood)**.
C'est une expérience ; pour tous les jours, garde cette version-ci.

## ❤️ Crédits

- Les animations de Clawd viennent de [clawd-stickers](https://github.com/alwinecor/clawd-stickers)
  d'alwinecor, sous **CC BY-NC-SA 4.0** : pas d'usage commercial
  ([notice](internal/sprites/data/NOTICE.md)).
- Inspiré de [pixel-agents](https://github.com/pixel-agents-hq/pixel-agents) et de
  [Claude-Office](https://github.com/W17ant/Claude-Office).
- Clawd appartient à Anthropic. Ce projet est une création de fan, sans lien avec Anthropic. Le code
  n'a pas encore de licence : tous droits réservés.

<sub>Les images de cette page viennent de la démo et de données inventées.</sub>
