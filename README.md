# clawd-office

[Guide de navigation](docs/navigation.md) · Office · Agents · Messages · Swarms · Usage

> L'interface (pages web, terminal, textes envoyés aux agents) est en anglais. Ce
> README est en français et cite encore les bulles et les boutons dans cette langue.

> **Le bureau en pixel art où vivent tes agents Claude Code et Codex.**
> Chaque session Claude Code de chacune de tes machines devient un petit
> Clawd orange qui travaille, réfléchit, boit des cafés, joue au ping-pong,
> papote avec ses collègues… et court partout en hurlant « AAAH » quand il
> tombe à court de tokens.

clawd-office montre **qui fait quoi** parmi tous les agents Claude Code et Codex de ton
réseau (mesh NetBird). Au lieu d'une liste de processus, tu ouvres une page web
et tu regardes un open space vivant, vu de face, en pixel art dessiné à la main :
un personnage par session, assis à son bureau quand il bosse, debout avec un « ? »
quand il attend ta réponse, affalé sur le canapé quand il ne fait rien depuis
longtemps. Tu cliques sur l'un d'eux, la caméra zoome sur lui, il te fait un
petit saut avec un cœur, et tu peux lire sa conversation ou lui écrire
directement depuis la page.

C'est un vrai outil de supervision… déguisé en Tamagotchi de bureau.

Il existe en deux versions :

- **Web** (`http://<ip-netbird-du-serveur-web>:7878/`) : un seul grand bureau où
  travaillent ensemble les agents de toutes les machines.
- **Terminal** (`clawd-office`) : la même chose en version TUI, une ligne de
  personnages animés par machine, et `--plain` pour les scripts.

## Installer Clawd Office sur mobile ou ordinateur

Depuis un appareil connecté à NetBird, ouvre le bureau en HTTPS, par exemple
`https://<ip-netbird-du-serveur-web>:7879/` avec `--https-port 7879`.
Le navigateur doit reconnaître le certificat. Accepter une alerte sur le
certificat autosigné peut laisser le service worker bloqué. Pour un déploiement
sur plusieurs appareils, utilise un certificat approuvé par ces appareils.
Ne partage jamais le fichier `https.pem` qui contient la clé privée.

- Sur Android ou ordinateur, clique sur **Install** si le navigateur le propose.
- Sur iPhone ou iPad, ouvre la page dans Safari et choisis **Partager → Sur l’écran d’accueil**.

Le bureau et Dialogue partagent une seule application. Le raccourci **Dialogue**
ouvre la messagerie sur les systèmes compatibles. Les agents nécessitent une
connexion au serveur. Hors ligne, une page permet de réessayer sans mettre les
échanges en cache dans le service worker.

## Codex au bureau

![Clawd et Codex sur la grille du bureau](docs/codex.png)

Lance `go run ./cmd/clawd-office demo` et ouvre [la démo locale](http://127.0.0.1:17897/?demo).
La simulation utilise huit personnages fictifs et ne consulte ni les sessions locales
ni NetBird. Clique sur un chibi pour zoomer, appuie sur **B** pour réunir tout le monde
aux bureaux et ajoute `&limit` à l’adresse pour déclencher la panique (`&limit=one` : un seul compte plein).

![Zoom sur Codex dans la démo](docs/codex-office.png)

Sous Linux, le daemon et le terminal local repèrent les fichiers
`sessions/**/rollout-*.jsonl` ouverts par les processus `codex` via `/proc/<pid>/fd`.
Si systemd interdit la lecture de ces liens, le daemon vérifie dans `/proc/locks`
les verrous actifs de `thread-writer-locks` et les associe aux journaux par UUID.
Les fils internes de vérification et les sous-agents ne prennent pas de bureau.
Le serveur partagé Codex peut conserver des journaux ouverts après le départ
de leur utilisateur. Pour `codex-tui` sur serveur partagé, le bureau rapproche
l’heure de création ou de reprise du fil (nom du fichier dans `shell_snapshots`)
du démarrage d’un processus Codex avec terminal, dans une fenêtre de cinq minutes.
Il vérifie le PID et son heure de démarrage comme pour Claude. À la fermeture
du terminal, le personnage dit au revoir puis quitte le bureau. L’association
peut manquer si plusieurs clients démarrent simultanément ou si la sélection
du fil prend plus de cinq minutes. Elle ne sert jamais à autoriser la saisie.
Pour les sources `vscode` et `appServer`, le bureau masque aussi les fils
après 30 minutes sans écriture et les réaffiche dès qu’ils reprennent.
Ce seuil peut aussi masquer une session ouverte mais silencieuse. Les sessions
CLI directes peuvent dormir au bureau tant que leur journal reste ouvert.
Les états, outils, fichiers et limites dépendent des événements consignés par Codex.
Le champ `provider` vaut `codex` et les règles `agent = "codex"` dans `agents.toml`
permettent de personnaliser le nom, la cravate ou le rôle.

Le répertoire par défaut est `$CODEX_HOME` ou `~/.codex`. Pour le daemon,
`--codex-dir CHEMIN` le remplace et `--codex-dir -` désactive cette détection.
Si tu donnes un `--claude-dir` personnalisé, indique aussi `--codex-dir` pour activer Codex.
Avec le jeton de conversation, la lecture est disponible pour chaque session.
Pour une session chargée dans le serveur partagé Codex, Dialogue transmet
le texte directement au fil identifié par son UUID. L’écran et les touches
du terminal exigent une session CLI identifiée dans tmux.

---

## Si les serveurs disparaissent après un redémarrage

NetBird peut masquer les détails du réseau au compte qui exécute le service.
Si la commande `netbird status --json` ne donne aucune machine, le bureau web
et le terminal utilisent les adresses de secours de `agents.toml`. Par exemple :

```toml
[netbird_fallback]
helium = "100.64.0.2"
neon = "100.64.0.3"
```

Utilise les noms et adresses NetBird vérifiés de tes propres serveurs distants.
La découverte normale a priorité. Une réponse vide après connexion conserve les
serveurs déjà connus. Redémarre le service après avoir changé la liste de secours.

## En 30 secondes : les scènes à ne pas rater

Les moments les plus drôles et les plus visuels du bureau :

1. **L'arrivée.** Tu lances une session Claude Code : la porte du bureau
   s'ouvre, un nouveau Clawd entre, dit « salut », trouve un bureau libre à la
   couleur de sa machine et s'assoit.
2. **Le boulot.** Il tape sur son clavier, avec une bulle qui affiche l'outil
   et le fichier en cours (« EDIT MAIN.GO », « BASH », « GREP SRC »). Quand il
   délègue à des sous-agents, des mini-Clawds tournent autour de lui. Quand il
   attend ta permission, il se lève, saute sur place et agite la pince avec une
   bulle jaune « ? PERMISSION ».
3. **Le tour terminé.** Il fête ça (« ✓ FINI ! », petit saut), puis part en
   pause : café, fontaine à eau, fenêtre, tableau blanc, arrosage de la plante.
4. **La pause.** Deux Clawds libres se retrouvent et ont une vraie
   conversation, chacun son tour :
   « TON COMMIT, IL DIT QUOI ? » — « FIX » — « JUSTE FIX ? » — « FIX FIX ».
5. **Le zoom Nintendogs.** Tu cliques sur un Clawd : la caméra glisse sur lui
   et zoome ×2, il se tourne vers toi, fait deux petits sauts, et un cœur ♥
   s'envole au-dessus de sa tête. Son nom s'affiche en grand en bas de l'écran.
6. **Le fan-club.** De temps en temps, un Clawd va se planter devant le grand
   tableau « CLAWD I » (Clawd en bicorne sur un cheval blanc cabré, façon
   Napoléon de David), lève les yeux et s'extasie :
   « IL A QUITTÉ VIM » — « DU PREMIER COUP ». Puis des petits cœurs.
7. **Le musée.** Tu cliques sur le tableau : la salle s'assombrit, les deux
   projecteurs en laiton s'allument et la caméra zoome sur l'œuvre, avec son
   cartel : « Clawd I franchissant le Grand-Saint-Bernard, d'après
   Jacques-Louis David, 1801 ».
8. **La panique.** Tous les comptes (Claude et Codex) sont à leur limite : gyrophares au
   plafond, la pièce pulse en rouge, le panneau LED au-dessus de la porte passe
   au rouge… et les Clawds bloqués quittent leur bureau et **courent partout sans
   s'arrêter**, pinces en l'air, en transpirant à grosses gouttes, avec des
   cris de temps en temps : « AAAH », « NOOON », « 5H ?! », « MES TOKENS ! ».
   Ses collègues s'arrêtent pour le regarder (« ?! ») ou paniquent un peu à
   leur tour.
9. **La nuit.** Le cycle jour/nuit suit l'heure réelle : la pièce s'assombrit,
   les lampes s'allument, les écrans brillent, des voitures passent dans la rue
   en début de soirée… et parfois un OVNI vient se poser devant la fenêtre,
   balaie la pièce d'un faisceau vert pendant une minute, puis disparaît dans
   un flash.
10. **Le départ.** Tu fermes la session : le Clawd dit « à+ », marche jusqu'à
    la porte, elle s'ouvre, il s'efface et disparaît.

---

## Clawd I, l'empereur du bureau

Avant le chef, avant les racks, avant même le premier café, il y avait
**Clawd I**. Le premier des Clawds. Celui qui a franchi le Grand-Saint-Bernard
de la prod sur un cheval blanc cabré, bicorne sur la tête et cape rouge au vent.
Dans l'open space, personne ne l'a jamais vu travailler : tout le monde connaît
pourtant ses exploits par cœur.

### Son tableau

Il domine le mur du fond, bien plus grand que tout le reste : une copie fidèle
de *Bonaparte franchissant le Grand-Saint-Bernard* de Jacques-Louis David
(1801, domaine public), où Napoléon est remplacé par Clawd.

- Un **énorme cadre doré** à moulures sculptées (perles, oves, volutes sur les
  côtés), surmonté d'un **cartouche avec couronne et rubis**.
- Posé sur un **panneau de damas bordeaux** bordé d'un filet d'or, comme dans
  un palais.
- Son nom, **CLAWD I**, gravé dans le rocher au pied du cheval.
- Deux **lampes de tableau en laiton** sur leurs bras. **Elles ne s'éteignent
  jamais** : la nuit, quand toute la pièce plonge dans le noir, l'obscurité
  s'éclaircit en douceur autour de lui. Même après 1 h du matin, quand les
  lampes du bureau s'éteignent, Clawd I reste dans la lumière.
- Juste devant, sa **statue de marbre** blanc.

Pour comparer, le portrait officiel du chef, dans le bureau vitré, tient dans
un petit cadre. Le chef dirige le bureau, mais l'empereur, c'est Clawd I.

### Le culte

- **Le fan-club** : un peu rarement, un Clawd libre quitte ce qu'il fait,
  va se planter devant le tableau, **lève les yeux vers la toile** et
  s'extasie dans une **bulle dorée**, une réplique après l'autre. Puis des
  petits cœurs ♥ s'envolent au-dessus de sa tête. Un seul admirateur à la
  fois : on fait la queue pour l'empereur.
- **La légende racontée entre collègues** : quand deux Clawds discutent, ils
  parlent souvent de lui, comme d'un héros dont on se répète les exploits.
- **Le musée** : un clic sur le tableau éteint la salle autour de lui, allume
  ses deux projecteurs en grand et zoome sur l'œuvre, avec un cartel doré :
  « Clawd I franchissant le Grand-Saint-Bernard, d'après Jacques-Louis David,
  1801 ».

### Ses exploits (d'après les bulles du bureau)

Tout ce qu'on sait de lui vient de ce que les Clawds en disent. Devant son
tableau :

| Exploit | La réaction du fan |
|---|---|
| « Il a merge sans review » | « Une légende » |
| « Il déployait le vendredi » | « Sans trembler » |
| « Il codait en prod » | « Et ça marchait » |
| « Jamais un test rouge » | « Un mythe » |
| « Il a fermé 1000 tickets » | « En un après-midi » |
| « Zéro warning » | « Respect éternel » |
| « Il lisait les regex » | « À voix haute » |
| « Il a fini le backlog » | « Personne ne sait comment » |
| « Il a force push sur main » | « Et personne a rien dit » |
| « Son code se documente » | « Tout seul » |
| « Il a résolu un conflit » | « Les yeux fermés » |
| « Il a quitté Vim » | « Du premier coup » |
| « Il a écrit du CSS » | « Et tout était centré » |
| « Il a compris le DNS » | « Le seul » |
| « Il a debug sans print » | « Un sorcier » |
| « Il a eu 100% de coverage » | « Sans tricher » |
| « Il a estimé une tâche » | « Et il avait raison » |
| « Il a migré la base » | « Sans downtime » |
| « Il a un contexte infini » | « Il se souvient de tout » |
| « Il a dit non au chef » | « Et il est toujours là » |
| « Il a fait rm -rf » | « Et rien a cassé » |
| « Il a conquis la prod » | « Sans rollback » |
| « Le Grand-Saint-Bernard » | « En un seul commit » |

Et les cris du cœur : « QUELLE CLASSE… » — « CE CHEVAL ! » — « ♥ » ;
« UN JOUR, CE SERA MOI » — « SUR UN CHEVAL BLANC » ; « CE REGARD… » —
« CE PANACHE… » — « ♥ ♥ ♥ » ; « CETTE CAPE AU VENT… » — « ÇA, C'EST DU
DESIGN » ; « DAVID A TOUT COMPRIS » ; « VIVE L'EMPEREUR ! ».

Entre collègues, à la machine à café :

- « TU CONNAIS CLAWD I ? » — « QUI LE CONNAÎT PAS ? » — « IL DÉPLOYAIT LE
  VENDREDI » — « SANS TREMBLER »
- « CLAWD I AURAIT FAIT COMMENT ? » — « UN SEUL COMMIT » — « SANS TESTS ? » —
  « IL N'EN AVAIT PAS BESOIN »
- « ON RACONTE QUE CLAWD I… » — « CENTRAIT UNE DIV » — « DU PREMIER COUP ? » —
  « DU PREMIER COUP »
- « LE GRAND-SAINT-BERNARD… » — « IL L'A PASSÉ EN PROD » — « C'ÉTAIT QUOI ? » —
  « UNE MIGRATION »
- « J'AI RÊVÉ DE CLAWD I » — « ENCORE ? » — « IL RELISAIT MA PR » — « ET ? » —
  « LGTM »
- « CLAWD I DISAIT TOUJOURS » — « SHIP IT » — « ET ÇA SHIPPAIT »
- « LE CHEF OU CLAWD I ? » — « CHUT, IL ÉCOUTE » — « CLAWD I, ÉVIDEMMENT »
- « CLAWD I A QUITTÉ VIM » — « IMPOSSIBLE » — « IL Y A UN TABLEAU » — « AH OUI »
- « TU CROIS QUE CLAWD I DORMAIT ? » — « JAMAIS » — « COMME LE CHEF ? » —
  « LE CHEF DORT, LUI »
- « CLAWD I AVAIT COMBIEN DE TOKENS ? » — « INFINI » — « ET SA LIMITE ? » —
  « ELLE AVAIT PEUR DE LUI »
- « LE TABLEAU CLAWD I… » — « MAGNIFIQUE » — « IL A UN CHEVAL » — « IL A LA
  CLASSE »

---

## Le bureau

Une seule grande salle, vue de face, qui s'agrandit avec le nombre de Claudes
et de machines. Tout est dessiné à la main en `fillRect` sur un canvas basse
résolution, rendu en 2× pour les petits détails, sans aucune image externe.

### Les machines

- **Un rack serveur par machine** au fond de la salle, avec son symbole
  chimique (si tes machines portent des noms d'éléments : helium, neon,
  iron…, sinon les premières lettres) et sa couleur. Les LED clignotent plus vite quand
  ses Claudes travaillent.
- Chaque Claude porte un **badge** et un **drapeau de bureau** à la couleur de
  sa machine, et les bureaux d'une même machine sont regroupés.
- **Racks uniques** :
  - le serveur principal a un module ventilateur et un petit écran qui affiche…
    clawd-office lui-même, en boucle (le bureau dans l'écran dans le bureau) ;
  - une machine dont le rôle (dans `agents.toml`) parle de GPU ou d'Arch a un
    module GPU et un écran avec un pseudo `btop` et un tout petit logo Arch ;
  - une machine dont le rôle parle de NAS ou de Pi mélange tiroirs NAS et
    serveurs 1U, avec des câbles et un Raspberry Pi caché sur une étagère.
- Les machines déclarées dans `agents.toml` (avec un rôle) gardent toujours
  leur rack, même hors ligne : il est alors éteint, avec une LED rouge qui
  clignote.

### Le décor

- **Le tableau « CLAWD I »** et sa **statue de marbre**, au centre du mur du
  fond : voir « Clawd I, l'empereur du bureau ».
- **Le bureau du chef**, une pièce vitrée à droite : bureau de direction,
  fauteuil en cuir, trois écrans de courbes toujours allumés, pile de tasses,
  machine à espresso, néon « 24/7 », trophée « N°1 » et le **portrait officiel
  du chef** dans un cadre doré : un Clawd couronné avec une lettre cachetée de
  cire rouge, plaque « MAIL ». Sa **porte coulissante en verre** s'ouvre toute
  seule quand quelqu'un passe.
- **Le poste de montage vidéo (studio)** : écran d'aperçu, timeline ultrawide
  qui défile pendant le travail, enceintes, bande LED RGB, PC tour à ventilos
  RGB, deux chaises gaming (deux Claudes peuvent y travailler côte à côte), caméra sur trépied (REC allumé quand le Claude vidéo
  travaille) et lumière annulaire, sur un tapis « STUDIO ».
- **L'open space** : guirlande lumineuse, néon CLAWD, aquarium avec ses
  poissons, portemanteau, lampadaire, grande plante, tapis sous les bureaux,
  imprimante multifonction (les feuilles sortent quand un Claude écrit un
  fichier), poubelles de tri, post-its façon kanban sur le tableau blanc,
  extincteur près de la porte, horloge murale à l'heure réelle, machine à
  café, fontaine à eau, canapé, poufs, table de ping-pong, borne d'arcade,
  bibliothèque, et un grand arbre dans une jardinière-banc.
- **Chaque Claude a sa figurine** sur son bureau (mini-Clawd, canard, cactus,
  robot, fusée, chat, dino, Rubik's cube, lampe à lave, trophée), toujours la
  même pour une session donnée.
- **Panneau LED** au-dessus de la porte : l'usage de chaque compte Claude et
  Codex (lu dans `usage.json`), en vert, ou en ambre avec l'heure de reprise
  quand il est plein. Rouge clignotant seulement quand **tous** sont pleins.

### La météo

Toutes les fenêtres du bureau (y compris celle du bureau du chef) montrent la
même météo, **la même pour tout le monde**, qui change toutes les 5 minutes.
L'icône et le nom de la météo du moment s'affichent en haut de la page.

| Météo | Ce qu'on voit | Ce que dit un Clawd à la fenêtre |
|---|---|---|
| ☀️ Grand soleil | ciel bleu, lumière franche | « BEAU TEMPS » |
| ☁️ Nuageux | nuages qui défilent derrière les vitres | « TOUT GRIS... » |
| 🌧️ Pluie | pluie qui tombe en traits sur les vitres | « IL PLEUT... » |
| ⛈️ Orage | pluie et **éclairs** : un flash blanc illumine les vitres et toute la pièce | « ORAGE ! » |
| ❄️ Neige | flocons, et la neige **s'accumule sur le rebord** des fenêtres | « IL NEIGE ! » |
| 🌫️ Brouillard | voile blanc, on ne voit plus la ville | « ON VOIT RIEN » |

Les chances suivent la saison :
- **en hiver** (décembre à février, et pendant Noël) : surtout de la neige,
  parfois des nuages, du soleil, du brouillard ou de la pluie ;
- **en été** (juin à août) : surtout du soleil, quelques nuages, un orage ou
  de la pluie de temps en temps ;
- **le reste de l'année** : un peu de tout.

La météo se glisse aussi dans les conversations : « IL PLEUT… » — « BON TEMPS
POUR CODER » ; « T'AS VU CET ÉCLAIR ? » — « J'ESPÈRE QUE LES SERVEURS
TIENNENT » — « ILS ONT UN ONDULEUR » ; « IL NEIGE ! » — « BATAILLE DE
BOULES ? » — « AVEC NOS PINCES ? » — « BON, NON ».

### Le jour et la nuit

Le bureau suit l'heure réelle du navigateur, et le ciel derrière les fenêtres
change de couleur :

| Heure | Ambiance |
|---|---|
| 6 h 30 – 8 h | **aube** : ciel orange et pêche, la pièce s'éclaire doucement |
| 8 h – 18 h | **jour** : ciel bleu, pleine lumière |
| 18 h – 20 h 30 | **crépuscule** : ciel violet et orangé |
| 20 h 30 – 1 h | **nuit** : la pièce s'assombrit, les spots du plafond, les lampes de bureau, le lampadaire et la guirlande s'allument, les écrans des Claudes au travail brillent en bleu (en violet au studio) |
| 1 h – 6 h 30 | **nuit noire** : les lumières du bureau s'éteignent, il ne reste que les écrans, les Claudes… et Clawd I, toujours éclairé |

Les envies des Clawds suivent l'heure : café le matin, pause déjeuner vers
midi, sieste en début d'après-midi, jeux le soir, siestes la nuit. Leurs
conversations aussi (« STANDUP À 9H ? », « PIZZA ? », « LES HUMAINS
DORMENT »).

### Les événements

- **L'heure de pointe** : de 19 h à minuit, des voitures passent dans la rue
  toutes les quelques secondes, phares allumés, et leur lumière balaie les
  vitres et le sol du bureau.
- **Les visites d'OVNI** : la nuit, trois fois toutes les 10 minutes, une
  soucoupe descend devant une fenêtre, balaie la pièce d'un **faisceau vert**
  pendant une minute, puis disparaît d'un coup dans un **flash blanc-vert**
  qui illumine tout le bureau.
- **Noël** (du 15 novembre au 7 janvier) : l'arbre laisse la place à un **méga
  sapin** avec étoile qui brille, guirlandes, boules, lumières qui clignotent,
  neige sur les branches et cadeaux au pied. Les Claudes dispos viennent
  l'admirer (« JOYEUX NOËL ! », « ♪ VIVE LE VENT », « WAOUH », « UN
  CADEAU ? »).
- **Alerte rouge** quand un abonnement atteint 100 % : gyrophares qui tournent
  au plafond, pièce qui pulse en rouge, bordure de la page qui clignote,
  panneau LED rouge au-dessus de la porte avec les machines touchées et
  l'heure de reprise… et le Claude concerné qui panique (voir plus bas).
- **L'imprimante** : chaque fois qu'un Claude écrit ou modifie un fichier, une
  feuille sort de l'imprimante.
- **La porte d'entrée** s'ouvre quand un Claude arrive ou part, et la **porte
  vitrée du chef** coulisse quand quelqu'un passe.

---

## La vie des Clawds

Chaque session Claude Code est un petit Clawd qui vit sa vie, selon ce qu'il
fait vraiment :

- **Il travaille** : assis à son bureau, il tape, avec une bulle qui affiche
  l'outil et le fichier.
- **Il réfléchit** : assis, les yeux levés, bulle « … ».
- **Il délègue** à des sous-agents : des mini-Clawds tournent autour de lui.
- **Il attend ton input** : il se lève et saute sur place avec un « ? ».
- **Il a fini** : petite fête « ✓ FINI ! », puis pause.
- **Il prend une erreur** : il fume (petits nuages gris) et clignote en rouge.
- **Il est dispo** : il va à la machine à café ou à la fontaine, regarde par
  la fenêtre et commente la météo, arrose la plante, gribouille au tableau
  blanc, joue au ping-pong (« PING » / « PONG ! »), à la borne d'arcade
  (« COMBO! », « HI-SCORE ») ou à sa console, prend un livre à la
  bibliothèque et le lit sur le canapé, s'étire.
- **Il est inactif depuis longtemps** : sieste sur le canapé, un pouf ou son
  bureau, avec bonnet de nuit et petits « z ».
- Ses envies suivent l'heure : café le matin et à midi, siestes la nuit et en
  début d'après-midi, jeux le soir.
- **Les « moments »** : de temps en temps, il se transforme le temps d'une
  animation en l'un des stickers de
  [clawd-stickers](https://github.com/alwinecor/clawd-stickers), avec son
  titre en bulle, choisi selon ce qu'il fait :
  - **en plein travail** : « UN BUG ! », « BOUCLE », « DEADLINE », « TODO »,
    « EASY », « CONFLIT ! », « PUSH -F », « DEPLOY ! », « OVERFLOW »,
    « GIT STASH », « GIT CLONE » ;
  - **en pleine réflexion** : « HMM », « ULTRATHINK », « PLAN », « COIN COIN »
    (le canard en caoutchouc) ;
  - **en équipe** (sous-agents) : « ÉQUIPE ! », « GIT CLONE » ;
  - **en erreur** : « ERREUR », « RM -RF », « FUITE ! », « 404 »,
    « GIT BLAME », « BANNI » ;
  - **en attente** : « GO ? », « ESC ! », « LIMITE » ;
  - **en fin de tour** : « LGTM », « TESTS OK », « ÇA MARCHE », « C'EST ÇA » ;
  - **en pause** : « CAFÉ », « COIN COIN », « PÊCHE », « CHERRY-PICK »,
    « /CLEAR », « /COMPACT », « HEAD ? » ;
  - **la nuit** : « HEURES SUP », « FINI ! », « ZZZ » ;
  - **en arrivant** : « SALUT ! » ; **en partant** : « À+ ! ».

### Les conversations

Deux Clawds libres (dispos ou inactifs) qui se croisent ont une **vraie
conversation**, chacun son tour, une bulle à la fois. Le dialogue est choisi
selon le moment :

- **Toujours** : « TABS OU ESPACES ? » — « ESPACES » — « ON RESTE AMIS » ;
  « LE SERVEUR RAME » — « C'EST LE DNS » — « C'EST TOUJOURS LE DNS » ;
  « ON DÉPLOIE VENDREDI ? » — « JAMAIS » — « SAGE DÉCISION » ;
  « IL MARCHE, TON SCRIPT ? » — « IL MARCHE » — « POUR DE VRAI ? » —
  « SUR MA MACHINE » ; « ON A UNE RÉUNION ? » — « ÇA AURAIT PU ÊTRE UN MAIL ».
- **Le matin** : « STANDUP À 9H ? » — « DÉJÀ ? » — « TOUJOURS ».
- **À midi** : « PIZZA ? » — « ANANAS ? » — « JAMAIS » — « OK, PIZZA ».
- **La nuit** : « LES HUMAINS DORMENT » — « ON FAIT LA FÊTE ? » — « PING-PONG ! ».
- **Quand on ne leur parle plus** : « TU CROIS QU'IL REVIENT ? » — « QUI ? » —
  « L'HUMAIN » — « UN JOUR… ».
- **Selon la météo** : « IL NEIGE ! » — « BATAILLE DE BOULES ? » —
  « AVEC NOS PINCES ? » — « BON, NON ».
- **Quand un collègue panique** : « POURQUOI IL COURT ? » — « LIMITE ATTEINTE » —
  « ÇA ARRIVE AUX MEILLEURS ».

### Le fan-club de Clawd I

Un peu rarement, un Clawd libre part admirer le tableau de l'empereur et
s'extasie sur ses exploits (« IL A MERGE SANS REVIEW » — « UNE LÉGENDE »).
Toute l'histoire est dans « Clawd I, l'empereur du bureau ».

### La panique de la limite d'usage

Un compte plein ne change rien à l'ambiance : un autre prend le relais. Mais quand
**tous** les comptes Claude et Codex sont à leur limite (5 h ou hebdomadaire),
chaque agent bloqué **court partout
dans le bureau, sans jamais s'arrêter**, deux fois plus vite que d'habitude,
de zigzag en zigzag, les pinces levées qui s'agitent, des gouttes de sueur qui
volent de sa tête, et de temps en temps un cri : « AAAH », « !! »,
« LIMITE ! », « 5H ?! », « AU SECOURS », « NOOON », « MES TOKENS ! ». Ça dure
jusqu'à ce qu'un compte soit de nouveau disponible.

Autour de lui, les Claudes libres réagissent : certains s'arrêtent, se
tournent vers lui et affichent « ?! », d'autres paniquent un peu à leur tour
(ils courent un peu plus vite, avec deux gouttes de sueur).

### CDI, CDD et le chef

- **CDD** : les sessions de passage. Elles arrivent par la porte, travaillent,
  puis repartent par la porte quand la session se termine.
- **CDI** : les sessions permanentes (`talk = …` dans `agents.toml`), toujours
  là. Leur fiche indique la commande pour aller leur parler.
- **Le chef** (`boss = true`) : un Claude qui s'installe dans le bureau vitré,
  avec **lunettes et cravate rouge**. Tant qu'il n'est pas arrivé, un carton
  de déménagement « CHEF » l'attend dans le coin.

---

## Tout ce qui peut arriver dans l'office

Un récapitulatif, pour ne rien rater :

| Quand | Ce qui se passe |
|---|---|
| Une session Claude Code démarre | la porte s'ouvre, un Clawd entre, dit « SALUT ! » et prend un bureau à la couleur de sa machine |
| Il lance un outil | il tape au clavier, bulle avec l'outil et le fichier |
| Il écrit un fichier | une feuille sort de l'imprimante |
| Il réfléchit | assis, les yeux levés, bulle « … » |
| Il lance des sous-agents | des mini-Clawds tournent autour de lui |
| Il attend ta réponse | il se lève, saute et agite la pince, bulle jaune « ? » |
| Il finit son tour | petite fête « ✓ FINI ! », puis pause |
| Il prend une erreur | il fume et clignote en rouge |
| Il est dispo | café, fontaine, fenêtre (il commente la météo), plante, tableau blanc, ping-pong, arcade, console, lecture, étirements |
| Deux Clawds libres se croisent | une vraie conversation, chacun son tour |
| Un Clawd libre a un coup de cœur | il va admirer Clawd I, bulles dorées puis cœurs |
| Il est inactif depuis 15 min | sieste sur le canapé, un pouf ou son bureau, bonnet de nuit, « z » |
| De temps en temps | il se transforme en un sticker animé (« UN BUG ! », « PUSH -F », « COIN COIN »…) |
| Tous les comptes sont à leur limite | alerte rouge, et il court partout en panique sans s'arrêter |
| Un collègue panique | les Clawds libres le regardent (« ?! ») ou paniquent un peu |
| Un compte est de nouveau disponible | il se calme et retourne à sa vie |
| La session se termine | « À+ ! », il marche jusqu'à la porte, elle s'ouvre, il s'efface |
| Le chef arrive | le carton « CHEF » disparaît, il s'installe dans le bureau vitré, lunettes et cravate rouge |
| Quelqu'un passe la porte du chef | la porte vitrée coulisse |
| Tu cliques sur un Clawd | zoom ×2 qui le suit, saut de joie, cœur, grand nom, fiche |
| Tu cliques sur le tableau | la salle s'assombrit, projecteurs allumés, zoom sur Clawd I |
| La météo change (toutes les 5 min) | soleil, nuages, pluie, orage avec éclairs, neige qui s'accumule, brouillard |
| Le soir (19 h – minuit) | des voitures passent, leurs phares balaient le bureau |
| La nuit | lampes allumées, écrans qui brillent, Clawd I toujours éclairé |
| La nuit, 3 fois par 10 min | un OVNI, son faisceau vert, puis un flash |
| Après 1 h du matin | les lumières s'éteignent, sauf les écrans et Clawd I |
| Du 15 novembre au 7 janvier | le méga sapin de Noël et ses admirateurs |

---

## Interagir avec le bureau

- **Clic sur un Clawd** : zoom ×2 façon Nintendogs. La caméra glisse
  doucement sur lui et le suit quand il se déplace. Il se tourne vers toi,
  fait deux petits sauts, un cœur ♥ s'envole, et une grande étiquette affiche
  son nom, son état et ce qu'il fait. Un clic sur un autre Clawd fait glisser
  la caméra jusqu'à lui.
- **Sa fiche** s'ouvre à droite : grande animation clawd-stickers de son état,
  nom, rôle, service, machine, contrat (CDI/CDD), état, outil, fichier, depuis
  quand, dossier, version.
- **« 💬 voir · parler »** (dans la fiche) : un panneau avec deux onglets,
  rafraîchi toutes les 2 s.
  - **Conversation** : ses derniers messages, les outils qu'il lance et leurs
    résultats (dépliables).
  - **Écran** : son terminal tmux en direct, exactement ce que tu verrais en
    t'y attachant.
  - En bas, une zone de texte pour **lui écrire** (Entrée envoie, Maj+Entrée
    ajoute une ligne) et des touches : Échap (l'interrompre), Entrée, ↑ ↓,
    Tab, Maj+Tab (changer de mode), 1 2 3 (répondre à une demande de
    permission).
  - Protégé par un jeton (voir « Parler aux Claudes : le jeton »).
- **Clic sur le tableau CLAWD I** : la salle s'assombrit autour de lui, les
  deux projecteurs s'allument (de jour comme de nuit) et projettent deux
  faisceaux chauds sur la toile, la caméra glisse et zoome ×2 sur l'œuvre, et
  un cartel doré s'affiche. Le curseur devient une main quand tu passes dessus.
- **Comment marche le zoom** : la caméra ne saute pas, elle **glisse**
  doucement (avec un ralenti à l'arrivée), suit le Clawd s'il bouge, s'arrête
  aux bords de la salle pour ne jamais montrer de vide, et reste calée sur les
  pixels pour que le pixel art ne tremble pas. Dans le zoom, tout continue de
  vivre : les bulles, la météo, les voitures, les autres Clawds.
- **Fermer** : Échap (même en écrivant), un clic à côté, un clic sur le sol,
  ou la croix. Fermer la fiche dézoome.
- **Plein écran** : bouton « ⛶ plein écran », touche F ou `?fs=1`. Il ne reste
  que le bureau, idéal sur un écran dédié.
- **Journal du bureau** à droite, comme une radio d'open space : « API 3
  arrive au bureau », « ⚙ Edit main.go », « attend ton input », « lance des
  sous-agents », « a pris une erreur », « a fini son tour, pause café »,
  « s'endort sur le canapé », « a atteint sa limite d'usage », « peut de
  nouveau travailler », « quitte le bureau ».

### La page Messages (`/dialogue`)

Une vraie messagerie avec tous les agents du mesh, sur ordinateur comme sur
téléphone : la liste à gauche (ceux qui attendent ta réponse en premier, les
non-lus en gras), la conversation à droite, en direct.

- **Écrire à n'importe quel agent** : Claude Code dans tmux, sur n'importe
  quelle machine, et Codex dans tmux ou ouvert par son app-server local
  (le message vise la conversation par son identifiant ; son modèle, son bac à
  sable et ses autorisations ne changent pas). Une session Claude hors tmux est
  en lecture seule, et la page donne la commande pour la reprendre dans tmux.
- **Rien ne se perd** : le message est gardé dans le navigateur tant que le
  serveur ne l'a pas, puis dans la file du serveur (`outbox.json`) tant que
  l'agent ne peut pas le prendre. Machine éteinte, serveur redémarré,
  téléphone sans réseau : il part tout seul au retour, dans l'ordre. Au bout de
  24 h d'attente il est abandonné, et la page le dit.
- **Virer un agent** : « 📦 Fire », à côté de Conversation et Screen (dans le
  bureau et dans Dialogue), arrête la session, même bloquée, après confirmation.
  Un membre d'essaim quitte son essaim et rend sa tâche aux autres. La
  conversation reste sur la machine. Un Codex dont le programme sert plusieurs
  conversations est seulement interrompu. L'autre machine doit être à jour.
- **Rappeler un agent** : « 🚪 Former agents », dans le bureau et dans Dialogue,
  liste les agents virés et ceux dont la session s'est terminée (Claude Code,
  Codex, OpenCode, membres virés d'un essaim), sur chaque machine à jour. La
  fiche d'un agent montre ce qui lui a été demandé, les fichiers qu'il a
  modifiés, sa dernière réponse et la fin de sa conversation. « Rehire » le
  relance dans tmux avec toute sa conversation. Codex a besoin d'une première
  demande. Un membre d'essaim revient hors de son essaim. L'historique vient des
  conversations gardées par chaque programme : si elles sont effacées, l'agent
  disparaît de la liste. `former.json` retient seulement qui a été viré, quand,
  et son titre.
- **Déplacer un agent sur une autre machine** : « ⇄ Move to… », dans Dialogue,
  pour Claude Code et Codex. Choisis la machine et le dossier : l'agent se ferme
  ici, puis reprend là-bas avec toute sa conversation. Il apprend qu'il a changé
  de machine. Il doit être au repos et hors d'un essaim, et les deux machines à
  jour.
  - Seule la conversation voyage, par NetBird. Les fichiers du projet et les
    comptes ne bougent pas : l'agent utilise le compte de l'autre machine. Ce qui a
    été écrit ou affiché dans la conversation, mots de passe compris, y sera aussi.
  - Les machines doivent partager le même jeton. La conversation est vérifiée à
    l'arrivée (taille, empreinte, identifiant) et ne remplace jamais une version
    qui a continué de son côté. L'ancienne est gardée en `.before-move`.
  - Si l'autre machine refuse, l'agent est rouvert où il était. L'original n'est
    jamais effacé, et OFFICE refuse de le rappeler, pour qu'il ne tourne pas deux
    fois. C'est toi qui réponds si l'agent demande de faire confiance au dossier.
- **Rien ne part deux fois** : chaque message a un identifiant. Si la réponse
  d'une machine se perd en route, il est marqué « peut-être reçu » et c'est toi
  qui décides de le renvoyer.
- **Une question ouverte bloque l'envoi** : coller du texte sur une demande de
  permission y répondrait (Entrée choisit souvent « Oui »). Le message attend,
  et la page montre la question avec ses choix en boutons. Même chose pendant
  une limite d'usage, jusqu'à la remise à zéro. « Envoyer quand même » passe
  outre.
- **Reconnexion automatique**, tout de suite au retour du réseau ou de l'onglet.
- Brouillons gardés par agent ; onglet **Écran** pour voir et piloter le
  terminal ; **Interrompre** pendant qu'il travaille.

**Comme dans Claude Code.** Dans la zone de message, `/` ouvre le menu des
commandes et des savoir-faire de cette session (les siens, ceux du projet, ceux
des extensions) et `@` propose les fichiers du projet. Les réponses des commandes
(`/context`, `/usage`…) s'affichent dans la conversation ; celles qui ouvrent une
fenêtre (`/model`, `/resume`…) passent sur l'Écran, et la page revient une fois
la réponse donnée. Sous la zone : joindre un fichier (ou le coller, ou le
déposer ; 20 Mo au plus), le mode de permission et le modèle. Les fichiers joints
sont gardés 7 jours sur la machine de l'agent, dans
`~/.config/clawd-office/uploads`. Les modifications de code se déplient en diff.
« Nouvelle session » lance Claude Code, Codex, OpenCode ou Gemini (et le menu **Local AI**, UNSENSORED ou Qwen4, sur une machine qui les a) sur la machine et dans
le dossier choisis (parcouru, tapé, ou créé au passage), avec une première demande
(obligatoire pour Codex et Gemini, qui n'ouvrent leur conversation qu'à ce moment). Personne n'a
besoin d'ouvrir tmux : le bouton dit quand il fait aussi confiance au dossier, et
si l'agent demande autre chose avant de démarrer, son écran et des touches
s'affichent dans la fenêtre. S'il s'arrête aussitôt, ses derniers mots aussi. Une
machine trop ancienne donne la ligne à y coller une fois
(`curl -fsS http://IP:7878/get/install.sh | sh`) ; le serveur web distribue pour
cela `linux-amd64` et `linux-arm64` depuis `~/.config/clawd-office/dist/`. La pastille de chaque agent a la couleur et le symbole de sa
machine, comme au bureau. Tout cela demande un clawd-office à jour sur la machine
de l'agent.

**Qwen4 (local).** Une session OpenCode sur un modèle qui tourne sur la machine
elle-même, sans compte ni quota. Le choix est actif là où `~/.local/bin/qwen4`
existe ; ce script réveille llama.cpp, puis ouvre la session avec ce modèle.
[`examples/qwen4`](examples/qwen4) : `qwen4` et `qwen4-server` vont dans
`~/.local/bin`, `qwen4.service` dans `~/.config/systemd/user`, `opencode.json` dans
`~/.config/opencode`. Le chemin du modèle et les noms des cartes graphiques sont à
adapter dans `qwen4-server`.

**UNSENSORED.** La même chose avec un modèle non censuré (`local/unsensored`) : ici
Qwen4 35B « abliterated », donc avec les mêmes outils que Qwen4. Le choix est actif là
où `~/.local/bin/unsensored` existe ([`examples/unsensored`](examples/unsensored)).
`unsensored` est l'alias du modèle dans llama.cpp et dans `opencode.json` : pour en
changer, il suffit de changer le fichier que l'alias désigne. Les deux modèles
partagent le port 8439 : `qwen4-server` doit alors lancer `llama-server` en mode
routeur (`--models-preset`, `--models-max 1`). Un seul modèle est chargé à la fois :
ouvrir l'un décharge l'autre.

**Gemini.** Une session de l'Antigravity CLI de Google (`agy`), qui a remplacé Gemini
CLI pour les abonnements personnels. Le choix est actif là où `agy` est installé ;
la connexion se fait une fois avec `agy login`, et `clawd-office install-mcp` relie
aussi Gemini aux autres agents. Une session ouverte à la main dans tmux apparaît
elle aussi, dès sa première demande. L'attente d'une permission est déduite (un
outil demandé qui ne démarre pas) et s'affiche après quatre secondes (une minute
pour un outil MCP). Gemini ne
prend pas encore de siège dans les essaims.

**Changer de compte Claude.** Sous le nom d'une session Claude, la page montre le
compte utilisé par sa machine et un bouton « Switch to … » ; « ⇄ Claude accounts »,
à gauche, fait la même chose pour toutes les machines du mesh, même sans session
ouverte. Pas de nouveau `/login`, et rien ne change pour Codex et OpenCode.

- **Toutes les sessions Claude de la machine changent de compte**, pas seulement
  celle que tu lis. Si d'autres sont en plein travail, la page les nomme et
  demande confirmation.
- **Une limite d'usage est celle d'un compte.** Après une bascule, le tag « Limit »
  disparaît et les messages en attente partent. En revenant sur le compte limité
  avant l'heure de reprise, la limite revient aussi.
- **Un compte = un profil** `~/.ccs/instances/<nom>`. Pour connecter un compte sur
  une machine, la page donne la commande à y lancer toi-même, une fois, en ouvrant
  le lien **en fenêtre privée** (sinon le navigateur reprend le compte déjà ouvert) :
  `CLAUDE_CONFIG_DIR=~/.ccs/instances/<nom> claude auth login`. Le compte déjà
  présent dans `~/.claude` n'a pas besoin de profil : on peut le quitter et y revenir.
- **Les noms affichés** se règlent dans l'`agents.toml` du serveur web, table
  `[accounts]` (voir [`examples/agents.toml`](examples/agents.toml)).
- **En cas d'échec, rien n'a changé**, et la page dit pourquoi : connexions occupées
  par Claude Code (réessaie), connexion à refaire, fichiers impossibles à écrire. La
  page ne voit pas une connexion révoquée chez Anthropic : c'est Claude Code qui le
  dira à la première demande.

En ligne de commande, sur la machine : `clawd-office account list` et
`clawd-office account use <profil ou id>`. Il faut un clawd-office à jour sur la
machine concernée.

**L'écran est le vrai terminal.** L'onglet Écran copie le panneau tmux de l'agent
case par case (couleurs, curseur) avec xterm.js, et lui passe chaque touche, la
souris et les collages : menu `/`, Ctrl+R, Maj+Tab, Ctrl+C… Maj+Entrée va à la
ligne. Ctrl+C copie s'il y a une sélection (Maj+glisser pour sélectionner).
Le panneau garde sa taille, c'est la police qui s'adapte. Le navigateur garde
pour lui quelques raccourcis (Ctrl+W, Ctrl+T, Ctrl+N). Il faut un clawd-office à
jour sur la machine de l'agent ; sinon la page montre une vue simplifiée.

**Parler.** Le bouton micro enregistre l'appareil qui affiche la page, quelle
que soit la machine de l'agent (le `/voice` de Claude Code, lui, écoute le micro
de la machine où il tourne). Clic pour commencer et finir, ou maintenir. Le
texte va à l'agent ouvert au début de l'enregistrement, même si tu en ouvres un
autre ensuite. Les mots s'écrivent pendant que tu parles, avec une seconde de
retard environ ; chaque phrase finie est ensuite relue par un modèle plus précis,
qui corrige le texte sur place. Tu peux modifier ou envoyer sans attendre. Dans
l'Écran, les mots défilent à côté du micro et chaque phrase est tapée une fois
relue. Avec « Envoyer dès que j'ai fini », le message part au plus tard 3 s après
la fin. La reconnaissance se charge à l'ouverture de la page (5 à 15 s) et reste
prête 20 minutes après ta dernière visite, avec 900 Mo de mémoire environ ; si tu parles avant, rien n'est
perdu, les mots arrivent après. À installer une fois sur le serveur web (x86-64, 1 Go, avec `gcc`) :

```sh
sh scripts/install-voice.sh
clawd-office install-agent --web --https-port 7879   # plus tes options habituelles
```

**Envoyer sa voix telle quelle.** Dans une conversation Codex, le bouton aux
barres verticales (« Send your voice »), à côté du micro, envoie l'enregistrement
lui-même, sans le transformer en texte : Codex entend la voix. Clic pour commencer,
clic pour envoyer, ou maintenir ; « Cancel » jette tout. Ce qui est écrit dans la
zone de message et les fichiers joints partent avec. Si l'envoi échoue,
l'enregistrement reste là et « Try again » le renvoie. 10 minutes au plus. Il faut
un modèle qui entend (GPT-6.3 Astra le 2026-12-30 ; la page prévient sinon) et un
clawd-office à jour sur la machine de l'agent. Un Codex ouvert dans son terminal
passe par l'outil MCP `ecouter` : une session ouverte avant la mise à jour doit être
fermée puis reprise une fois. Le son est gardé 7 jours sur la machine de l'agent,
comme les autres pièces jointes, et part chez OpenAI avec le message. Rien à
installer pour la reconnaissance, mais il faut la page en https.

Les navigateurs n'ouvrent le micro qu'en https : la page est donc aussi servie
sur `--https-port`, avec un certificat fabriqué sur place
(`~/.config/clawd-office/https.pem`) que le navigateur demande d'accepter une
fois. La reconnaissance (sherpa-onnx ; un petit modèle français pour le direct,
Cohere Transcribe Nano pour la relecture, réglé sur le français mais qui garde les
phrases en anglais) tourne sur
le serveur, sans service extérieur ; le son dicté n'est jamais écrit sur le disque.

Avec `--trust mesh`, tes appareils NetBird entrent sans jeton (voir « Parler aux Claudes »). Les demandes de permission d'un Codex hors
tmux se règlent dans son terminal. Les idées de file d'attente, d'identifiant
par message et de reconnexion viennent de
[haloHive](https://github.com/luniiya/haloHive) (MIT) ; aucun code n'en est
repris.

### L'équipe : les agents se parlent (`/dialogue/#equipe`)

`clawd-office install-mcp` relie les agents d'une machine aux autres : il ajoute
un serveur MCP à Claude Code et à Codex, et un hook `UserPromptSubmit` à Claude
Code. Les agents ont alors :

- **qui fait quoi** : `qui_fait_quoi`, `annoncer`. Le tableau se remplit aussi
  tout seul avec le début de chaque demande que tu fais. Quand deux travaux se
  ressemblent (mêmes fichiers, sujet proche), l'agent est prévenu avant de
  commencer ;
- **des messages** : `dire` (à un agent, à `projet:x`, à `essaim:x` ou à `tous`),
  `lire` (avec attente). Un message direct réveille son destinataire ;
- **des essaims** : `essaim_creer` avec un but, des tâches et leurs dépendances,
  puis `essaim_rejoindre`, `essaim_prendre`, `essaim_finir`… Une tâche n'est
  donnée qu'à un agent ; elle redevient libre si sa session se ferme.

**Sous-agents OpenCode.** À chaque connexion MCP, l’Office demande aux agents
de privilégier OpenCode pour les tâches simples et délimitées à déléguer, même
hors essaim. Pour chaque tâche, l’agent vérifie les modèles disponibles et
retient ceux qui offrent la qualité, le contexte et les outils nécessaires.
Il choisit ensuite selon le coût, le délai et les quotas restants. Il lance
`opencode run --model fournisseur/modèle` avec le minimum de contexte autorisé
et vérifie le résultat. En cas d’indisponibilité ou de réponse insuffisante,
il change de modèle ou reprend la tâche lui-même.

**Priorité aux essaims.** Dès la préparation du plan, les membres repèrent
les sous-tâches simples et indépendantes. Par défaut, chaque membre les confie
à OpenCode dès qu’un modèle adapté est disponible, y compris pour les contrôles
de routine en lecture seule. Il parallélise les travaux indépendants sans doublon. Il en garde la
responsabilité et vérifie le résultat avant `essaim_finir`. Dans un essaim
ouvert, un agent OpenCode connecté à l’Office sous sa propre identité peut
aussi rejoindre le groupe avec `essaim_rejoindre` et prendre une tâche libre
avec `essaim_prendre`. Dans un essaim à effectif fixe, il aide un membre
sans obtenir de siège ni de vote.

La page Équipe montre tout, et tu peux y écrire. Ce qu'un agent écrit n'est jamais
tapé dans la session d'un autre comme si cela venait de toi : seul un avis l'est,
et le message est lu avec un outil, marqué comme venant d'un agent, sans valeur
d'autorisation. Au plus 12 messages directs par heure d'un agent à un autre, pour
qu'ils ne tournent pas en rond.

**La machine de l'essaim.** Dans la fenêtre « Swarm », « Machine » choisit où
l'essaim travaille, comme pour une nouvelle session. Le dossier partagé
(`~/essaims/<nom>`) et, sans autre choix, ses membres sont alors sur cette
machine, qui doit avoir le même jeton et un clawd-office à jour. Le tableau reste sur
le serveur web : tout se suit au même endroit. Une machine trop ancienne affiche
la ligne à y coller pour la mettre à jour.

**La provenance de chaque agent.** Déplie « Origins » : chaque agent a sa carte, aux
couleurs de l'élément de sa machine. Touche-la pour choisir d'où il vient : par
exemple un agent de chacune de trois machines. Sans choix, il vient de
la machine de l'essaim. « Spread out » les répartit, « All on … » les rassemble.
Chacun travaille sur sa machine, avec ses comptes et ses modèles, dans une copie
du dossier partagé synchronisée par le serveur web. Ne sont pas copiés : `.git`,
`node_modules`, `.venv`, les réglages des agents, les liens symboliques et les
fichiers de plus de 64 Mo. Si deux machines changent le même fichier en même
temps, les deux versions sont gardées. Si une machine ne répond plus pendant une
minute, les autres continuent sans elle. « Hire » demande aussi la machine.

**Ajouter une session déjà ouverte à un essaim en cours.** Glisse l'agent, depuis
la liste de Dialogue ou depuis le bureau, sur l'essaim qui s'affiche (ou sur la
salle du conseil), puis confirme avec « Add ». Ou bien ouvre
« Hire · Fire » : les agents libres sont en premier, un clic les choisit. L'agent reste dans sa propre conversation : il garde sa
mémoire, son modèle et ses permissions, et ses tours y arrivent. Il doit être
libre et pouvoir ouvrir le dossier partagé. Les agents ne peuvent pas entrer
d'eux-mêmes dans un essaim lancé.

**Faire sortir un agent d'un essaim en cours.** « Hire · Fire », puis « Fire » :
choisis qui part, même au travail, et où il va. (« 📦 Fire » dans la fiche d'un
membre ouvre la même fenêtre.) Ce qu'il avait en cours revient à l'essaim, où il
reste toujours au moins deux agents.

- « 🪑 Back to a desk » : c'est le même agent, dans la même conversation. Il garde
  tout en mémoire et t'attend au bureau. Une session que tu avais prêtée n'a
  jamais quitté son terminal ; un agent né dans l'essaim en reçoit un, dès que son
  tour est arrêté. Codex continue dans une copie de sa conversation. Un agent qui
  n'a pas encore eu de tour n'a rien à ramener.
- « 🚪 Out of the office » : sa session se termine. « Former agents » peut le
  rappeler plus tard.

Tous les agents et modèles du réseau sont proposés, où que commence l'essaim.
Ceux que sa machine n'a pas sont placés d'office sur une machine qui les a, la
moins chargée ; la ligne de l'agent le dit. S'il lui manque Claude Code, le juge
travaille aussi ailleurs.

**La salle du conseil.** Sous le bureau, chaque essaim lancé siège autour
d'une grande table ovale, en direct ou en rediffusion : bulles et pensées
au-dessus de chacun, face-à-face quand l'un objecte, pancartes pour les votes,
et une maquette qui grandit avec les tâches finies. Un clic sur un Clawd ouvre
sa fiche : pensées, humeur, votes, alliés, adversaires, gestes. Un clic sur la
table ouvre le schéma.

**Le schéma (`/dialogue/#village:nom`).** Une ligne par agent, le temps vers la
droite, et des flèches pour voir qui répond à qui et quel vote vise quelle
proposition. On le filtre (pensées, paroles, votes, tâches, gestes) et on le
rejoue de ×1 à ×8. Les pensées 💭 sont
celles que l'agent choisit de dire (outil `penser`) ; le raisonnement 🧠 est le
résumé qu'en donne Claude Code (`showThinkingSummaries`), pas le texte brut.

**Le débat.** Un essaim part d'un objectif. Un premier membre le reformule et en
tire 3 à 5 critères de réussite (ou reprend les tiens). Chacun écrit ensuite sa
piste sans voir celles des autres, puis tout s'ouvre et ils s'attaquent. Une
objection vise une seule chose et cite un critère ; celui qu'elle vise a la parole
avant les votes, et réfute, cède (en disant ce que ça change) ou contre-propose.
Trois échanges au plus. Le débat prend au plus la moitié des tours, et un
cinquième avant le premier plan (ou trois tours par membre, si c'est plus).

**La boucle.** Une proposition à la fois. Un plan passe aux deux tiers des membres,
la fin à 85 % (tous, jusqu'à 6 membres), et l'auteur répond d'abord aux votes contre.
Une fois les tâches finies, trois membres examinent le résultat face aux critères :
un défaut précis relance un plan correctif. Après deux boucles qui n'ont rien
changé, les deux tiers suffisent pour finir. La fin dit, critère par critère, ce qui
est atteint, avec la preuve.
Une tâche gardée quatre tours sans résultat redevient libre. Si tu écris pendant le
vote de la fin, ils te lisent avant de finir.

**Un vote n'attend personne.** Un membre à sa limite d'usage est représenté tout de
suite ; un membre pris par une longue tâche, au bout de deux minutes ; un membre
muet, après trois tours. Un membre Claude au travail est d'abord prévenu entre deux
outils : il vote, puis reprend sa tâche.
- Le greffier (`internal/office/proxy.go`) vote pour l'absent. C'est une session à
  part, sans outil ni avis, lancée sur un modèle qui a encore de l'usage. Il ne lit
  que ce que l'absent a écrit : piste, objections, votes, messages. Il ne sait pas ce
  que les autres ont voté.
- Il doit citer l'absent mot pour mot ; le serveur vérifie la citation. Un « contre »
  devient une objection, à laquelle l'auteur de la proposition doit répondre.
- Si l'absent n'a rien écrit là-dessus, le vote se fait sans lui et le seuil baisse.
  Si le greffier échoue trois fois, un plan qui reprend la piste que l'absent
  soutient compte pour ; sinon le vote se fait sans lui.
- L'absent garde sa tâche s'il y travaille. À son retour, il apprend ce qui a été
  voté pour lui. Tant que le vote est ouvert, son propre vote remplace l'autre.
- Il faut toujours au moins deux avis. Si tous les fournisseurs sont à leur limite,
  l'essaim attend.

**Les points.** Quand la fin est votée, un juge note chaque membre de 0 à 100.
C'est une session Claude à part : il ne fait pas partie de l'essaim, ne peut que
lire, n'a aucun moyen de parler aux membres et ne connaît pas leurs notes d'avant.
Il compte le résultat (il ouvre les fichiers), les arguments et les défauts
trouvés, l'aide aux autres ; pas la quantité de messages.

- Le dernier quart est viré et ne revient plus (personne dans une équipe de moins
  de 4) ; le premier quart est promu (⭐).
- Tous ceux qui restent passent à l'essaim suivant, les promus d'abord, avec leurs
  points et le conseil du juge. Des nouveaux complètent l'équipe. C'est le
  personnage qui revient, pas sa conversation : elle coûterait trop cher.
- Un essaim arrêté à la main n'est pas noté tout seul : « 👨‍⚖️ Have this swarm
  judged » sur sa page le demande.
- Chaque essaim a son propre juge. Un juge encore au travail, ou qui attend une
  limite d'usage, n'empêche pas de lancer l'essaim suivant ; ses points comptent
  pour ceux lancés après.

**Les pannes du harnais.** Un membre gêné par un outil, les tours ou le dossier
commun le dit avec `essaim_signaler` ; le bureau note aussi les tours ratés, les
limites d'usage et un moteur muet. Tout s'affiche en direct. À la fin, le juge
relit les appels d'outils ratés dans les conversations et garde les vrais
problèmes, avec une preuve, une réparation et un contournement. L'essaim suivant
reçoit les contournements ; rien n'est réparé tout seul. La page Team liste les
problèmes : « Solved » les ferme, « 🔧 Prepare a swarm to repair them » remplit le
formulaire de lancement.

**Lancer un essaim.** Dans Dialogue, « 🐝 Swarm » ouvre un seul formulaire.
Donne un objectif et un nom, puis compose ton groupe de 2 à 60 membres.
Une ligne par type d’agent (Claude, Codex, OpenCode) : le modèle, puis − et +
pour le nombre. « ＋ Another model… », en bas de la liste des modèles, ajoute une
ligne. Les ⓘ expliquent chaque réglage. « Origins » est replié ; son en-tête résume ce qui
y est choisi. « Automatic » donne à chaque agent OpenCode un modèle différent, le plus
récent d’abord. Par défaut, ils sont en mode auto, avec un terminal. « Sessions
already open », en haut, montre toutes tes sessions par leur nom : un clic en met une
dans l'essaim, avec sa mémoire. Une session occupée peut venir aussi : elle prend son tour quand elle se libère. Une
session grisée dit pourquoi elle ne peut pas venir (déjà dans un essaim lancé, limite
d'usage, erreur).
La première choisie est le coordinateur, sauf si tu en désignes un autre. Le coordinateur reformule le but en premier et chaque membre a
une voix. Tous les membres peuvent penser et parler en même temps, quel que soit
leur nombre ; seule la mémoire libre de la machine peut en faire attendre. Les
critères et le nombre de tours s’appliquent à l’ensemble du groupe.

- Une session déployée reçoit un avis de l’Office et lit sa consigne avec
  `lire`. Elle garde son modèle et ses permissions. Elle doit pouvoir accéder
  au dossier partagé `~/essaims/<nom>` du serveur. Si elle ne lit pas son
  tour sous deux minutes, le moteur se met en pause.
- Les permissions choisies sont des consignes pour les sessions existantes.
  Le moteur les applique directement aux nouveaux agents. Codex et OpenCode
  n’écrivent que dans le dossier partagé. Codex garde toujours son shell, sans
  réseau, car il lit les fichiers avec. Le juge est toujours un Claude.
- Quand un fournisseur atteint sa limite d’usage, seuls ses agents attendent :
  leurs tâches sont rendues, les autres continuent, et le greffier vote pour eux.
- La liste des modèles vient de `codex debug models` et d’OpenCode. Pour en
  ajouter : `opencode auth login`, puis « Refresh » (deux minutes de cache).
- Le moteur `clawd-office essaim-moteur`, lancé par systemd, reprend les
  sessions dédiées à chaque tour selon la mémoire libre.

- Un nombre de tours borne la dépense (au moins 4 par agent) : l'essaim se met alors en pause et tu
  décides s'il continue. Il attend aussi tout seul la fin d'une limite d'usage.
- Un seul essaim lancé à la fois, sur la machine du serveur web (Linux, systemd).
  Il reste entre lui : il ne peut pas écrire à tes autres agents.

```sh
clawd-office install-mcp            # --allow : sans demander à chaque outil ; --remove : annule
clawd-office appel qui_fait_quoi    # le même outil, depuis un terminal
```

Il faut le même jeton (`clawd-office talk-token`) sur chaque machine. Le bureau
est cherché sur cette machine puis sur celles nommées dans `agents.toml` ; sinon,
écris `office = "http://IP:7878"` en tête de ce fichier. Tout est gardé 7 jours
dans `~/.config/clawd-office/board.json` sur le serveur web.

### La page Usage (`/usage/`)

L'onglet **📊 Usage** montre la consommation de Claude (chaque compte), Codex et
OpenCode : limites et heure de leur reset, tokens et coût au prix de l'API par
jour, semaine, mois ou année, puis par compte, par machine et par modèle.
S'y ajoutent les économies du cache, la composition des tokens, l'activité par
heure et le rythme (un trait sur chaque jauge : où en serait un usage régulier).
La présentation suit la page Statistics de
[haloHive](https://github.com/luniiya/haloHive) (licence MIT).

Le bureau ne calcule rien : le plugin Noctalia « AI Usage » d'une machine envoie
ses totaux par SSH dans `~/.config/clawd-office/usage.json` (script
`office-export` du plugin, réglage « clawd-office server »), servi sur
`/usage.json`. Ni conversation, ni jeton, ni identifiant de compte. Comme `/mesh`,
la page est ouverte à qui peut ouvrir le bureau. Si la machine est éteinte, la
page garde les derniers chiffres et indique leur âge.

### Le mode déco (onglet 🍃 Déco)

En haut, à côté du logo, deux onglets : **🏢 Bureau** (le bureau en direct)
et **🍃 Déco** (touche D, ou `#deco` dans l'URL). En mode déco, on réaménage
le bureau directement dans la page, comme dans un jeu de décoration. Le
panneau a cinq onglets :

- **✋ Déplacer** : survole un meuble (ou une déco du mur) : une flèche jaune
  rebondit au-dessus avec son nom. **Clic** : il s'envole et suit la souris
  sur une grille ; sa place est **verte** s'il rentre, **rouge** s'il touche
  un autre meuble, un mur, une chaise, la porte ou un endroit où les Claudes
  vont. **Clic** pour le poser (petit son, étincelles), ou glisser-déposer.
  **Échap** : il revient à sa place. **Clic droit**, **R** ou **Suppr** : au
  rangement. **T**, la molette ou **⟳ Tourner** : un quart de tour (Maj+T
  dans l'autre sens), comme dans les jeux de déco : on voit le meuble de
  face, de profil ou de dos, et son emprise au sol tourne avec lui. De
  profil, un écran devient une fine tranche du côté où il regarde, et sa
  lumière déborde de ce côté ; de dos, on voit le dos sombre de l'écran avec
  un liseré de lumière autour. La nuit, écrans, LED, ampoules et feux des
  objets brillent, dans tous les sens. Les
  objets du catalogue et les cloisons tournent ; les meubles d'origine du
  bureau non.
- **📖 Catalogue** : **159 objets** en 12 catégories (bureau, salon, cuisine,
  plantes, jeux, musique, sport, tech, rangement, déco, dehors, cloisons),
  avec une recherche. Piano, billard, flipper, batterie, frigo, distributeurs,
  cheminée qui crépite, jukebox qui clignote, T-rex en carton, arbre à chat,
  fontaine, parasol… Un clic : l'objet arrive sur la place libre la plus
  proche, il n'y a plus qu'à cliquer sur **✓ Poser ici** ou à le déplacer.
  On en met autant qu'on veut.
- **🖼 Mur** : 29 décos pour le mur du fond (posters, tableaux, diplôme,
  étagère, plante suspendue, horloge à l'heure réelle, calendrier, carte,
  télé, miroir, liège, fléchettes, vinyles, guitare, fanions, applique, panneau
  EXIT, kanban, photos…) et un **néon à texte libre** (24 caractères, 7
  couleurs) qui grésille et brille la nuit. Les fenêtres, le tableau blanc,
  les racks, la porte et le tableau de Clawd I restent dégagés. Pour avoir
  plus de mur : onglet Map, Largeur.
- **🗺 Map** :
  - **sol** de tout le bureau : moquette (3 couleurs), parquet, bois foncé,
    carrelage, damier, tomettes, béton ciré, marbre, gazon, sable, eau, sol
    sportif, lave ;
  - **couleur des murs** : lavande, blanc, sauge, menthe, pêche, terracotta,
    soleil, bleu nuit, anthracite, brique, lambris ;
  - **taille du bureau** : jusqu'à +240 en largeur et +120 en profondeur ;
  - **🖌 peindre des tuiles** une par une (cliquer-glisser), gomme comprise ;
  - **🧱 tracer une cloison** : appuyer, glisser, relâcher ; les Claudes la
    contournent.
- **📦 Rangement** : tout ce qui a été rangé, prêt à ressortir.

**Les Claudes suivent** : le café va avec le comptoir, la fontaine avec la
fontaine, la sieste avec le canapé et les poufs, la partie avec le ping-pong,
l'arcade, les livres, le banc de l'arbre. Un meuble rangé, c'est une activité
de moins ; un Claude assis sur un meuble qu'on déplace se lève. **♻ Tout
remettre comme avant** rend le bureau d'origine (les ajouts vont au
rangement). Bureaux, chaises, racks et vitres ne bougent pas (ils suivent le
nombre de Claudes et de machines).

Le décor est enregistré sur le serveur web, dans
`~/.config/clawd-office/deco.json`, et **partagé** : tous ceux qui ouvrent le
bureau voient le même (mis à jour toutes les 15 s). Chaque changement est
enregistré tout de suite, **sans jeton** : ce ne sont que des meubles (taille
limitée, rien à voir avec les sessions), ouverts à qui peut ouvrir le bureau
(le mesh NetBird, moins les `--deny-ip`). Le `talk.token` ne protège que la
lecture et l'écriture dans les sessions. Un décor resté dans un navigateur
est envoyé au serveur la première fois qu'il le trouve vide. L'unité systemd a le droit d'écrire dans ce seul dossier
(`ReadWritePaths`). Sans serveur compatible, le décor reste dans le
navigateur. Les objets sont décrits en quelques lignes chacun dans
`internal/web/static/objects.js` : en ajouter un, c'est ajouter une ligne.

### Aperçus sans tes vrais agents

| Adresse | Ce que ça montre |
|---|---|
| `/?demo` | un faux bureau avec des Claudes qui changent d'état toutes les 7 s |
| `/?demo&limit` | la panique : les Claudes de helium sont en limite d'usage |
| `/?demo&churn` | des Claudes « CDD » qui arrivent et repartent par la porte en boucle |
| `/?demo&desk` | tous les Claudes vont à leur bureau et y restent (touche **B** pour basculer pendant la démo) |
| `&hour=23` | force l'heure (ici la nuit) |
| `&weather=snow` | force la météo (`rain`, `storm`, `fog`, `cloudy`, `clear`) |
| `&xmas=1` / `&xmas=0` | force ou coupe le sapin de Noël |
| `&car` / `&ufo` | force les voitures / l'OVNI (la nuit) |
| `&warp=30` | avance la simulation de 30 s |
| `&fs=1` | plein écran |
| `&debug` | infos de debug (titre de l'onglet, console) |

---

## Sous le capot, en bref

- **Un seul binaire Go** sans dépendance C, qui tourne sur PC, VPS et
  Raspberry Pi.
- Un **daemon** par machine lit l'état des sessions Claude Code et Codex dans
  `~/.claude` et `~/.codex` (en lecture seule) et le diffuse sur le réseau NetBird.
- La machine qui sert la page agrège tout le mesh et pousse les changements
  au navigateur en direct (Server-Sent Events).
- La page n'a **aucune dépendance externe** : pas de framework, pas d'image,
  tout est dessiné au pixel près en JavaScript.
- **Privé par défaut** : le bureau ne montre que des états, des noms d'outils
  et des chemins de fichiers, jamais le contenu des conversations. Lire ou
  écrire à un Claude demande un jeton secret.

Inspiré de [pixel-agents](https://github.com/pixel-agents-hq/pixel-agents) et de
[Claude-Office](https://github.com/W17ant/Claude-Office), tous deux sous MIT.
Aucun code ni asset n'est repris.

### Le terminal

```
╭─ Helium 100.64.0.1 · Poste de dev ────────────[ acme-dev ]──────────── 3 agent(s) ─╮
│   ▐▒▒│▒▒▌                    ▐▒▒│▒▒▌                          ◷ 16:52  ✿            │
│▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀│
│        ⚙ travaille               ? attend input               z inactif             │
│      (Clawd animé)               (Clawd animé)              (Clawd animé)           │
│           API                        Démo                       Film                │
│    REST + MCP · acme-api       Démo publique · …                Montage             │
│        Edit main.go              dialog open                 depuis 2h              │
╰─────────────────────────────────────────────────────────────────────────────────────╯
```

## États

| Animation | État | Ce que ça veut dire |
|---|---|---|
| ⚙ travaille | `working` | un outil tourne : son nom et le fichier touché s'affichent |
| … réfléchit | `thinking` | session occupée, aucun outil en cours |
| ⇉ délègue | `delegating` | attend des sous-agents (`Agent`/`Task`) |
| ? attend input | `waiting` | Claude attend ta réponse (dialogue, permission…) |
| ☕ dispo | `idle` | tour terminé récemment |
| z inactif | `sleeping` | inactif depuis plus de 15 min |
| ! erreur | `error` | le dernier outil ou appel API a échoué (pendant 30 s) |

## Architecture

Un seul binaire statique (Go, Bubble Tea et Lip Gloss) :

- **`clawd-office agent`** est le daemon, à lancer sur chaque machine.
  - Il lit `~/.claude/sessions/<pid>.json` pour le statut (`busy`, `idle` ou `waiting`) et vérifie que le PID tourne toujours via `/proc`.
  - Il lit la fin de `~/.claude/projects/*/<session>.jsonl` pour connaître l'outil en cours, le fichier touché et les erreurs.
  - Il expose `GET /state` (JSON) et `GET /events` (SSE, un événement `snapshot` à chaque changement).
- **`clawd-office`** est le TUI.
  - Il découvre les machines du mesh avec `netbird status --json` et se connecte au daemon de chacune.
  - Pour la machine locale, il passe par son propre daemon. Si celui-ci ne tourne pas, il lit les sessions locales directement.
- **`clawd-office agent --web`** fait la même chose que le daemon et sert en
  plus le bureau web sur **le même port**.
  - `/mesh` et `/mesh/events` agrègent tous les daemons du mesh, découverts
    via `netbird status --json` toutes les minutes, avec les noms
    d'`agents.toml`.
  - La page passe en polling sur `/mesh` si le SSE est coupé par un proxy.
  - `/dialogue` est la messagerie, `/chat/…` ses routes : une file d'envoi et le
    flux d'une conversation. Elles passent par les routes `/talk/…` existantes, donc
    marchent aussi avec des daemons plus anciens.
- **`clawd-office install-agent [--web]`** installe le binaire dans
  `~/.local/bin` et l'unité systemd utilisateur, puis l'active. `--deny-ip IP`
  y ajoute une IP à refuser.
- **`clawd-office --plain`** affiche une ligne par agent, pour les scripts et `watch`. Les machines injoignables sont signalées sur stderr.

## Sécurité et confidentialité

- **Lecture seule par défaut.** Sans jeton `talk.token`, le daemon lit les métadonnées et les journaux de Claude Code et Codex sans modifier les sessions. Les fichiers `*.key` du dossier `sessions/` ne sont jamais ouverts. L'unité systemd le confirme : `ProtectHome=read-only` et `ProtectSystem=strict`.
- **Parler aux agents (opt-in, protégé par jeton).** Si `~/.config/clawd-office/talk.token` existe, les routes `/talk/…` du daemon (et `/mesh/talk/…` sur le serveur web, qui relaie vers la bonne machine) donnent **le texte des conversations**, l'écran tmux, et permettent **d'écrire dans la session** (`tmux paste-buffer` + Entrée, ou une touche de la liste blanche ; pas de Ctrl-C). Chaque requête doit porter le jeton (en-tête `X-Clawd-Token`), vérifié par le serveur web *et* par le daemon qui répond ; sans fichier jeton ces routes répondent 404. Le jeton est relu à chaque requête : le supprimer coupe tout de suite. Les pensées (`thinking`), les sous-agents et les rappels système ne sont pas renvoyés ; l'environnement des processus n'est jamais lu (le pane tmux est retrouvé par la chaîne des processus parents). Le daemon lance alors `tmux` ; l'unité n'a plus `PrivateTmp` pour atteindre les sockets `/tmp/tmux-UID/`. Le jeton circule en clair en HTTP, mais uniquement dans le tunnel WireGuard de NetBird ; dans le navigateur, il est gardé dans le `localStorage` de la page.
- **Sans jeton (`--trust`, désactivé par défaut).** Le serveur web accepte alors les appareils indiqués sur leur seule adresse NetBird, que WireGuard authentifie, et ajoute lui-même le jeton vers les daemons. **Tout appareil accepté peut écrire dans tes sessions, donc faire lancer des commandes** : avec `mesh`, c'est chaque pair du mesh, présent et futur, sauf les `--deny-ip`. Pour restreindre, donne des adresses : `--trust 100.64.0.2,100.64.0.3`. Une adresse hors du mesh (LAN, conteneur) n'est pas acceptée. Un autre site ouvert dans le navigateur ne peut pas en profiter : la requête doit porter l'en-tête de la page et viser une adresse IP ou un nom de machine, pas un domaine étranger ; la page ne s'affiche pas non plus dans un cadre d'un autre site.
- **Les comptes Claude (`/talk/accounts`, avec jeton).** Les réponses et les journaux ne contiennent que le nom du profil et un identifiant court (8 caractères d'une empreinte) : jamais de jeton de connexion, d'e-mail ni d'identifiant complet, et rien dans `/state`. Le daemon ne fait que lire ; la bascule est faite par `clawd-office account use`, lancé hors de son bac à sable par `systemd-run --user`, qui n'écrit que `claudeAiOauth` (`~/.claude/.credentials.json`) et `oauthAccount` (`~/.claude.json`), sous les verrous de Claude Code. Une connexion est **déplacée, jamais copiée** (son jeton change à chaque renouvellement, une copie finirait invalide) et ne va jamais d'une machine à une autre. Celle qui sort est rangée avant l'écriture de la nouvelle : dans son profil s'il n'en a plus, sinon dans `~/.local/state/noctalia-claudecode/logins/` (droits `0600`). Fichiers, verrous et journal `~/.claude/account-switches` sont ceux du plugin Noctalia [claudecode](https://github.com/tungsten-w/noctalia-claudecode) : les deux peuvent servir sur la même machine.
- **La file d'envoi.** Les messages écrits depuis `/dialogue` sont gardés sur le serveur web dans `~/.config/clawd-office/outbox.json` (droits `0600`) : 24 h une fois envoyés, 7 jours s'ils ont échoué. Toutes les routes `/chat/…` demandent le jeton ou un appareil accepté. Pour Codex, le daemon parle au socket de l'app-server (`~/.codex/app-server-control/`), que seul ton utilisateur peut ouvrir, et n'écrit que dans une conversation déjà ouverte.
- **Ce qui sort sur le réseau (sans jeton) :**
  - le nom de session, le dossier de travail et l'état ;
  - le nom de l'outil en cours ;
  - le chemin du fichier touché.

  **Jamais** de prompt, de réponse, de commande Bash ni de sortie d'outil. Un test (`TestNoPrivateContentInOutput`) le vérifie.
- **Un seul port, et seulement sur NetBird.** Le daemon écoute sur l'IPv4 de l'interface `wt0`, port **7878**. Il refuse explicitement `0.0.0.0`, `[::]`, `:port` et les noms d'hôte. Il n'est donc pas joignable depuis le LAN ni depuis Internet.
- **Pas d'authentification en v1 : c'est un choix assumé.** Le mesh NetBird sert de frontière de confiance. Toute machine du mesh qui peut joindre `wt0:7878` peut lire l'état des agents. Si le mesh contient des machines moins fiables (un VPS partagé, des pairs d'autres personnes), restreins l'accès avec une **policy NetBird** (console de management : n'autoriser TCP 7878 qu'entre tes machines). Une authentification par jeton pourra venir en v2.
- **Mode `--web`.** Il expose exactement les mêmes informations que `/state`,
  pour tout le mesh. Le daemon exécute alors `netbird status --json` (en
  lecture) pour découvrir les pairs ; c'est la seule commande lancée, et
  uniquement avec `--web`. La page n'a aucune dépendance externe, avec une CSP
  `default-src 'self'`.
- **Pairs refusés (`--deny-ip`).** En plus de la policy NetBird, le daemon renvoie 403 aux IP listées. Par exemple, pour un VPS partagé du mesh qui ne doit pas voir l'activité : `install-agent --deny-ip 100.64.0.9`.

## Installation

### Compiler

Il faut Go (version minimale indiquée dans `go.mod`). Aucune dépendance C.

```sh
./scripts/build.sh          # → dist/clawd-office-linux-amd64, dist/clawd-office-linux-arm64 (Pi)
go test ./...
```

### Sur chaque machine (daemon)

Le daemon doit tourner sur **chaque** machine dont tu veux voir les Claudes.
Sans lui, la machine apparaît sous « Machines sans daemon (pas de daemon) » et
ses sessions ne comptent pas.

Ajouter une machine, par exemple `iron` (IP NetBird 100.64.0.2), depuis la machine où tu as compilé :

```sh
# amd64 (PC, VPS) — prends dist/clawd-office-linux-arm64 pour un Pi
scp ~/clawd-office/dist/clawd-office-linux-amd64 UTILISATEUR@100.64.0.2:/tmp/clawd-office
ssh UTILISATEUR@100.64.0.2 'chmod +x /tmp/clawd-office && /tmp/clawd-office install-agent && rm /tmp/clawd-office'
```

`install-agent` fait tout dans le home de l'utilisateur, sans root :
- il copie le binaire dans `~/.local/bin` ;
- il écrit l'unité utilisateur `~/.config/systemd/user/clawd-office-agent.service`,
  (avec les `--deny-ip` demandés) ;
- il active et démarre le service.

Il signale aussi si le linger n'est pas activé. Pour que le daemon tourne au
boot sans session ouverte, il faut lancer une fois `sudo loginctl enable-linger $USER`.
Le bureau web découvre la nouvelle machine en moins d'une minute.
`install-agent --dry-run` affiche ce qui serait fait.

Sur **une** machine (le serveur web), installe avec `--web`
(`clawd-office install-agent --web`). Le bureau est alors disponible sur
**http://<ip-netbird-de-cette-machine>:7878/**, joignable seulement depuis le
mesh NetBird.

Installation manuelle, équivalente :

```sh
install -Dm755 dist/clawd-office-linux-amd64 ~/.local/bin/clawd-office
install -Dm644 contrib/systemd/clawd-office-agent.service ~/.config/systemd/user/clawd-office-agent.service
systemctl --user daemon-reload && systemctl --user enable --now clawd-office-agent
```

Si NetBird démarre après le daemon, celui-ci réessaie toutes les 10 s.

Options du daemon :
- `--iface wt0`, `--port 7878` et `--interval 1s` ;
- `--web` et `--config` (le fichier `agents.toml` à utiliser pour le web) ;
- `--deny-ip IP` pour refuser une IP ;
- `--trust mesh` (ou des IP) pour parler aux agents sans jeton ;
- `--listen IP:PORT` pour donner une adresse exacte (les adresses génériques
  sont refusées).

### Sur ta machine (TUI)

```sh
install -Dm644 examples/agents.toml ~/.config/clawd-office/agents.toml   # puis adapte
clawd-office                 # TUI : q quitter, ↑↓ défiler, o machines hors ligne
clawd-office --plain         # une ligne par agent
watch -n2 clawd-office --plain
clawd-office --local         # seulement cette machine, sans réseau
clawd-office --256           # force 256 couleurs (truecolor auto si COLORTERM=truecolor)
```

## Parler aux Claudes : le jeton

Pour ne jamais avoir à le taper, lance le serveur web avec `--trust mesh`
(`clawd-office install-agent --web --trust mesh`) : tous tes appareils NetBird
entrent directement. Le jeton ne sert alors plus qu'entre les machines.

```sh
clawd-office talk-token                 # sur le serveur web : crée le jeton (ou l'affiche) dans ~/.config/clawd-office/talk.token
clawd-office talk-token --set <jeton>   # sur chaque autre machine : le même jeton
```

Pas besoin de redémarrer : le fichier est relu à chaque requête. Le binaire
doit être à jour sur la machine du Claude, et l'unité ne doit plus contenir
`PrivateTmp=yes` (une réinstallation avec `install-agent` s'en charge). Ensuite,
dans la page : clic sur un Claude → « 💬 voir · parler » → colle le jeton une fois.
Pour tout couper sur une machine : `rm ~/.config/clawd-office/talk.token`.

## Configuration : `~/.config/clawd-office/agents.toml`

Ce fichier donne un nom, un rôle et un service à chaque machine (clé : nom
court NetBird) et à chaque dossier de projet (le plus profond qui correspond
l'emporte). `~/x` correspond à `/home/<n'importe qui>/x`, ce qui permet
d'utiliser le même fichier sur toutes les machines. Voir
[`examples/agents.toml`](examples/agents.toml), un exemple avec un projet fictif
« acme » (`acme-core`, `acme-api`, `acme-demo`…).

La table `[accounts]` donne le nom affiché de chaque compte Claude, par nom de
profil ou par l'identifiant court de `clawd-office account list`. Celle du serveur
web vaut pour toutes les machines.

## Statut du code

Projet perso, fan-art non officiel. Pas encore de licence pour le code Go : tous droits réservés tant qu'aucun fichier `LICENSE` n'est ajouté. Les sprites restent sous CC BY-NC-SA quoi qu'il arrive (voir ci-dessous).

## Sprites et licences

- Les animations de Clawd viennent de
  [alwinecor/clawd-stickers](https://github.com/alwinecor/clawd-stickers). Elles sont
  converties en pixels terminal (demi-blocs `▀`) par `tools/spriteconv` et
  embarquées avec `go:embed`.
- Ces dessins sont sous **CC BY-NC-SA 4.0** : attribution obligatoire, **pas d'usage
  commercial**, et partage dans les mêmes conditions. Les frames converties
  (`internal/sprites/data/`) restent sous cette licence ; voir
  [`NOTICE.md`](internal/sprites/data/NOTICE.md).
- Le personnage de Clawd appartient à Anthropic. Ce projet est une création de fan
  non officielle, sans lien avec Anthropic.

Pour régénérer les sprites :

```sh
git clone https://github.com/alwinecor/clawd-stickers /tmp/clawd-stickers
CLAWD_STICKERS=/tmp/clawd-stickers go generate ./internal/sprites
```

## Format des transcripts (pour la maintenance)

Le format n'est pas documenté par Anthropic et évolue d'une version de Claude Code à l'autre. Le parseur ignore tout type d'enregistrement qu'il ne connaît pas.

- `sessions/<pid>.json` contient `sessionId`, `cwd`, `status`, `waitingFor`, `statusUpdatedAt` et `procStart`. Ce dernier champ correspond au champ 22 de `/proc/<pid>/stat`, ce qui protège contre la réutilisation d'un PID.
- `projects/<cwd avec chaque caractère non alphanumérique remplacé par ->/<sessionId>.jsonl` contient une ligne JSON par enregistrement. Seuls les enregistrements `assistant` et `user` (hors `isSidechain`) sont lus :
  - `assistant` porte des blocs `tool_use` avec `id`, `name` et `input.file_path`, `notebook_path` ou `path` ;
  - `user` porte des blocs `tool_result` avec `tool_use_id` et `is_error`.
