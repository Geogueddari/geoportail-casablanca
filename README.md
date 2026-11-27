# Géoportail des équipements de Casablanca

Carte web interactive des équipements de santé et d'éducation de Casablanca (hôpitaux, cliniques, pharmacies, écoles, universités), construite sur des données OpenStreetMap chargées en temps réel.

## Fonctionnalités

**Cartographie**
- 5 thématiques activables (hôpitaux, cliniques, pharmacies, écoles, universités) avec compteurs.
- Trois représentations : points regroupés (clusters en anneau montrant la répartition par thématique), **heatmap** de densité et **grille hexagonale** (taille de cellule réglable, 300 m à 1,5 km).
- Quatre fonds de carte : sombre, clair, OpenStreetMap, satellite (Esri).
- **Contour de la commune de Casablanca** (OpenStreetMap) avec masque assombrissant l'extérieur ; les données sont filtrées sur ce périmètre.
- Légende dynamique, échelle métrique, coordonnées du curseur.

**Analyse spatiale (Turf.js)**
- **Proximité** : équipement le plus proche par thématique, distance, et comptage dans un rayon réglable (250 m à 3 km).
- **Zone d'étude** : polygone libre ou cercle dessiné sur la carte → surface, effectifs par thématique, densité au km².
- **Itinéraire intégré** (OSRM, serveurs FOSSGIS) : voiture, vélo ou à pied, départ/arrivée par clic, depuis une fiche ou « Ma position », marqueurs déplaçables, durée, distance et feuille de route en français. Limité à la commune de Casablanca.
- **Mesure** de distance multi-segments.
- **Géolocalisation** de l'utilisateur avec analyse de proximité automatique.
- Indicateurs en direct : total, équipements dans la vue, densité dans la vue.

**Aide à la décision**
- **Couverture du territoire** : pour une thématique et un seuil (250 m à 3 km), grille de 250 m sur la commune → part du territoire couverte, km² non couverts, distance médiane et point le plus éloigné ; zones mal desservies en rouge.
- **Statistiques par arrondissement** (16 arrondissements, limites OSM) : carte choroplèthe de la densité (équipements / km², classes par quantiles) et classement cliquable.

**Données**
- Recherche par nom (insensible aux accents) avec zoom et fiche détaillée (adresse, téléphone, horaires, itinéraire, lien OSM).
- Export **GeoJSON** et **CSV** (filtrés par thématiques actives et zone d'étude).
- **Permalien** : la vue (zoom, centre, couches, représentation, fond) est encodée dans l'URL.
- Données OpenStreetMap en direct (Overpass API, bascule automatique entre trois serveurs) ou instantané local `data/equipements.json`.
- **Impression / PDF** en A4 paysage avec titre, légende, échelle et sources.
- **Comparaison** par curseur entre le fond de carte et l'imagerie satellite.
- **Méthodologie** intégrée (sources, traitements, limites) et aperçu de partage (Open Graph).
- Interface **trilingue** français / anglais / arabe (mise en page de droite à gauche pour l'arabe).
- Interface responsive (panneau en tiroir sur mobile, barre d'icônes quand le panneau est replié).

## Stack

Leaflet 1.9 · Leaflet.markercluster · Leaflet.heat · Leaflet.draw · Turf.js · Overpass API · Python · HTML/CSS/JavaScript sans framework ni build.

## Lancer le projet

Aucune installation. Ouvrez `index.html` dans un navigateur, ou servez le dossier :

```bash
python -m http.server 8000
# puis http://localhost:8000
```

Pour un chargement instantané, générez l'instantané de données puis poussez-le :

```bash
python scripts/update_data.py   # écrit data/equipements.json
```

Publication sur GitHub Pages (Settings → Pages → branche `main`).

## Pistes d'évolution

- Calcul d'isochrones (temps de trajet à pied ou en voiture) via OSRM ou OpenRouteService.
- Agrégation par arrondissement (choroplèthe : équipements pour 10 000 habitants).
- Back-end Spring Boot + PostGIS et diffusion WMS/WFS via GeoServer.

## Données

© contributeurs OpenStreetMap, licence ODbL. La complétude dépend des contributions OSM.
