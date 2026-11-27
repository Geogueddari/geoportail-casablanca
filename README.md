# Géoportail des équipements de Casablanca

Carte web interactive des équipements de santé et d'éducation de Casablanca (hôpitaux, cliniques, pharmacies, écoles, universités), construite sur des données OpenStreetMap chargées en temps réel.

## Fonctionnalités

- **Données OSM à jour** : une GitHub Action interroge l'Overpass API chaque semaine et publie un instantané (`data/equipements.json`) ; en secours, la carte interroge Overpass en direct.
- **5 couches thématiques** activables, avec regroupement des points (clustering) coloré par catégorie.
- **Recherche** par nom, avec zoom automatique et fiche d'information (adresse, téléphone, horaires, lien OSM).
- **Analyse de proximité** (Turf.js) : un clic sur la carte calcule l'équipement le plus proche de chaque couche active, la distance, et le nombre d'équipements dans un rayon réglable (250 m à 3 km).
- **Statistiques** par catégorie.
- **Export GeoJSON** des couches actives, réutilisable dans QGIS.
- Deux fonds de carte (OSM, Carto clair), échelle métrique, interface responsive (mobile).

## Stack

Leaflet 1.9 · Leaflet.markercluster · Turf.js · Overpass API · Python · GitHub Actions · HTML/CSS/JavaScript sans framework ni build.

## Lancer le projet

Aucune installation. Ouvrez `index.html` dans un navigateur, ou servez le dossier :

```bash
python -m http.server 8000
# puis http://localhost:8000
```

Publication possible directement sur GitHub Pages (Settings → Pages → branche `main`).

## Pistes d'évolution

- Calcul d'isochrones (temps de trajet à pied ou en voiture) via OSRM ou OpenRouteService.
- Agrégation par arrondissement (choroplèthe : équipements pour 10 000 habitants).
- Back-end Spring Boot + PostGIS et diffusion WMS/WFS via GeoServer.

## Données

© contributeurs OpenStreetMap, licence ODbL. La complétude dépend des contributions OSM.
