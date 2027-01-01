# La pièce de Clawd, à l’accueil de Messages

Les quatre images `internal/web/static/dialogue/room-{night,dawn,day,dusk}.png` sont rendues par [pixelcore](https://github.com/xikhar/pixelcore) (MIT) : lumière calculée, aucun coût à l’exécution. `scene.py <lumière>` écrit `brief.json`, le plan de la scène.

`room.js` les mélange selon l’heure (`?hour=19` pour essayer) et dessine par-dessus Clawd, le soleil, la lune et les nuages. Clawd travaille quand un agent travaille ; sinon il se repose le jour et dort la nuit.

La fenêtre rayée, les couleurs et les animations viennent d'un thème jour / nuit du même auteur. Polices : Pixelify Sans et Press Start 2P (OFL, `fonts-OFL.txt`).

Pour la refaire, avec `S` le dossier du skill pixelcore :

```sh
node $S/scripts/new-project.mjs scene --kind still --size 480x160 && cd scene
python3 ../scene.py night   # puis dawn, day, dusk
node $S/scripts/refkit.mjs plan --brief brief.json --out plan.json
node $S/scripts/preview.mjs main.js --t 0 --out room-night.png
```
